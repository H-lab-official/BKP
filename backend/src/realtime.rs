use crate::{auth, core::*, entities::locks as lock_entity, seats};
use axum::{
    Extension, Json,
    extract::{Query, State},
    response::sse::{Event, KeepAlive, Sse},
};
use chrono::{Duration, Utc};
use sea_orm::{ConnectionTrait, DbBackend, Set, Statement, entity::*, query::*};
use serde_json::{Value, json};
use std::{collections::HashMap, convert::Infallible};

pub async fn broadcast_presence(state: &AppState) {
    let users: Vec<_> = state.presence.read().await.values().cloned().collect();
    broadcast(state, "presence", json!({"users":users}));
}
pub async fn broadcast_locks(state: &AppState, seat: &str) {
    if let Ok(locks) = seats::active_locks(state, seat).await {
        broadcast(state, "locks", json!({"seatId":seat,"locks":locks}));
    }
}
struct Cleanup {
    state: AppState,
    id: String,
}
impl Drop for Cleanup {
    fn drop(&mut self) {
        let state = self.state.clone();
        let id = self.id.clone();
        tokio::spawn(async move {
            state.presence.write().await.remove(&id);
            let old = lock_entity::Entity::find()
                .filter(lock_entity::Column::ClientId.eq(&id))
                .all(&state.db)
                .await
                .unwrap_or_default();
            let _ = lock_entity::Entity::delete_many()
                .filter(lock_entity::Column::ClientId.eq(&id))
                .exec(&state.db)
                .await;
            for row in old {
                broadcast_locks(&state, &row.seat_id).await;
            }
            broadcast_presence(&state).await;
        });
    }
}
pub async fn events(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Query(query): Query<HashMap<String, String>>,
) -> Sse<impl futures::Stream<Item = Result<Event, Infallible>>> {
    let id = uuid::Uuid::new_v4().to_string();
    let mut receiver = state.events.subscribe();
    state.presence.write().await.insert(
        id.clone(),
        Presence {
            client_id: id.clone(),
            user: auth.user.display_name.clone(),
            zone: query.get("zone").cloned().unwrap_or_default(),
            seat_id: query.get("seat_id").cloned().unwrap_or_default(),
            user_id: auth.user.id,
            session_hash: auth.session_hash.clone(),
        },
    );
    let users: Vec<_> = state.presence.read().await.values().cloned().collect();
    broadcast_presence(&state).await;
    let guard = Cleanup {
        state: state.clone(),
        id: id.clone(),
    };
    let stream = async_stream::stream! {
        let _guard=guard;
        yield Ok(Event::default().event("hello").data(json!({"clientId":id,"users":users}).to_string()));
        let mut check=tokio::time::interval(std::time::Duration::from_secs(20));
        loop{tokio::select!{
            _=check.tick()=>{
                if !state.presence.read().await.contains_key(&id) || !matches!(auth::authenticate(&state,&auth.session_hash).await,Ok(Some(_))){break;}
            },
            result=receiver.recv()=>match result{
                Ok((event,data))=>yield Ok(Event::default().event(event).data(data.to_string())),
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_))=>yield Ok(Event::default().event("workspace_reset").data("{}")),
                Err(_)=>break,
            }
        }}
    };
    Sse::new(stream).keep_alive(KeepAlive::new().interval(std::time::Duration::from_secs(15)))
}
async fn owned(state: &AppState, auth: &Auth, id: &str) -> ApiResult<()> {
    if !state
        .presence
        .read()
        .await
        .get(id)
        .is_some_and(|p| p.user_id == auth.user.id && p.session_hash == auth.session_hash)
    {
        return Err(AppError::forbidden());
    }
    Ok(())
}
pub async fn presence(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let id = text(&body["clientId"]);
    owned(&state, &auth, &id).await?;
    if let Some(row) = state.presence.write().await.get_mut(&id) {
        if let Some(v) = body.get("zone") {
            row.zone = text(v).chars().take(60).collect();
        }
        if let Some(v) = body.get("seatId") {
            row.seat_id = text(v).chars().take(60).collect();
        }
    }
    broadcast_presence(&state).await;
    Ok(Json(json!({"ok":true})))
}
pub async fn locks(
    State(state): State<AppState>,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    Ok(Json(
        json!({"locks":seats::active_locks(&state,query.get("seat_id").map(String::as_str).unwrap_or("")).await?}),
    ))
}
pub async fn acquire(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let seat = text(&body["seatId"]);
    let area = text(&body["area"]);
    let key = text(&body["itemKey"]);
    let id = text(&body["clientId"]);
    owned(&state, &auth, &id).await?;
    if seat.is_empty()
        || seat.len() > 50
        || area.is_empty()
        || area.len() > 50
        || key.is_empty()
        || key.len() > 64
    {
        return Err(AppError::bad("ข้อมูล lock ไม่ถูกต้อง"));
    }
    let tx = begin(&state, &auth, &info).await?;
    tx.query_one(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [format!("lock:{seat}:{area}:{key}").into()],
    ))
    .await?;
    let existing = lock_entity::Entity::find()
        .filter(lock_entity::Column::SeatId.eq(&seat))
        .filter(lock_entity::Column::Area.eq(&area))
        .filter(lock_entity::Column::ItemKey.eq(&key))
        .lock_exclusive()
        .one(&tx)
        .await?;
    if let Some(ref old) = existing
        && old.expires_at > Utc::now()
        && old.client_id != id
    {
        return Ok(Json(json!({"ok":false,"holder":old})));
    }
    let mut model = existing
        .map(Into::into)
        .unwrap_or(lock_entity::ActiveModel {
            seat_id: Set(seat.clone()),
            area: Set(area),
            item_key: Set(key),
            ..Default::default()
        });
    model.user_name = Set(auth.user.display_name);
    model.client_id = Set(id);
    model.locked_at = Set(Some(Utc::now()));
    model.expires_at = Set(Utc::now() + Duration::seconds(45));
    let row = model.save(&tx).await?;
    let row: lock_entity::Model = row.try_into_model()?;
    tx.commit().await?;
    broadcast_locks(&state, &seat).await;
    Ok(Json(json!({"ok":true,"lock":row})))
}
pub async fn release(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let id = text(&body["clientId"]);
    owned(&state, &auth, &id).await?;
    let seat = text(&body["seatId"]);
    let result = lock_entity::Entity::delete_many()
        .filter(lock_entity::Column::ClientId.eq(id))
        .filter(lock_entity::Column::SeatId.eq(&seat))
        .filter(lock_entity::Column::Area.eq(text(&body["area"])))
        .filter(lock_entity::Column::ItemKey.eq(text(&body["itemKey"])))
        .exec(&state.db)
        .await?;
    broadcast_locks(&state, &seat).await;
    Ok(Json(json!({"ok":true,"released":result.rows_affected})))
}
pub fn start_sweeper(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(10));
        loop {
            tick.tick().await;
            if let Ok(expired) = lock_entity::Entity::find()
                .filter(lock_entity::Column::ExpiresAt.lt(Utc::now()))
                .all(&state.db)
                .await
            {
                let _ = lock_entity::Entity::delete_many()
                    .filter(lock_entity::Column::ExpiresAt.lt(Utc::now()))
                    .exec(&state.db)
                    .await;
                for seat in expired
                    .iter()
                    .map(|l| &l.seat_id)
                    .collect::<std::collections::HashSet<_>>()
                {
                    broadcast_locks(&state, seat).await;
                }
            }
        }
    });
}
