use crate::{
    core::*,
    entities::{locks, zones},
};
use axum::{
    Extension, Json,
    extract::{Path, Query, State},
};
use chrono::Utc;
use sea_orm::{DatabaseTransaction, Set, entity::*, query::*, sea_query::Expr};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

pub async fn ordered<C: sea_orm::ConnectionTrait>(
    db: &C,
    seat: Option<&str>,
) -> ApiResult<Vec<zones::Model>> {
    let mut query = zones::Entity::find();
    if let Some(seat) = seat {
        query = query.filter(zones::Column::SeatId.eq(seat));
    }
    let mut rows = query.all(db).await?;
    rows.sort_by(|a, b| {
        a.seat_id
            .cmp(&b.seat_id)
            .then(number(&a.zone_data["tabOrder"]).cmp(&number(&b.zone_data["tabOrder"])))
            .then(a.area.cmp(&b.area))
    });
    Ok(rows)
}
pub async fn list(
    State(state): State<AppState>,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    Ok(Json(json!(
        ordered(&state.db, query.get("seat_id").map(String::as_str)).await?
    )))
}
pub async fn summaries(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let rows = zones::Entity::find()
        .select_only()
        .column(zones::Column::SeatId)
        .column_as(zones::Column::Id.count(), "zone_count")
        .column_as(Expr::cust("MAX(zone_data->'project'->>'name')"), "name")
        .group_by(zones::Column::SeatId)
        .order_by_asc(zones::Column::SeatId)
        .into_json()
        .all(&state.db)
        .await?;
    Ok(Json(json!({"seats":rows})))
}
pub async fn plan(
    State(state): State<AppState>,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    let seat = query.get("seat_id").map(String::as_str).unwrap_or("");
    let rows = ordered(&state.db, Some(seat)).await?;
    let locks = active_locks(&state, seat).await?;
    Ok(Json(json!({"seatId":seat,"zones":rows,"locks":locks})))
}
pub async fn active_locks(state: &AppState, seat: &str) -> ApiResult<Vec<locks::Model>> {
    Ok(locks::Entity::find()
        .filter(locks::Column::SeatId.eq(seat))
        .filter(locks::Column::ExpiresAt.gt(Utc::now()))
        .all(&state.db)
        .await?)
}
pub async fn locked_zone(
    tx: &DatabaseTransaction,
    id: i32,
    version: Option<i64>,
) -> ApiResult<zones::Model> {
    let row = zones::Entity::find_by_id(id)
        .lock_exclusive()
        .one(tx)
        .await?
        .ok_or_else(AppError::missing)?;
    if version.is_some_and(|v| v != i64::from(row.version.unwrap_or(1))) {
        return Err(AppError::conflict("มีคนแก้โซนนี้แล้ว กรุณาโหลดข้อมูลล่าสุด"));
    }
    Ok(row)
}
pub async fn unlocked(
    tx: &DatabaseTransaction,
    state: &AppState,
    auth: &Auth,
    zone: &zones::Model,
    keys: Option<&HashSet<String>>,
) -> ApiResult<()> {
    let own: HashSet<_> = state
        .presence
        .read()
        .await
        .values()
        .filter(|p| p.session_hash == auth.session_hash)
        .map(|p| p.client_id.clone())
        .collect();
    let locks = locks::Entity::find()
        .filter(locks::Column::SeatId.eq(&zone.seat_id))
        .filter(locks::Column::Area.eq(&zone.area))
        .filter(locks::Column::ExpiresAt.gt(Utc::now()))
        .all(tx)
        .await?;
    for lock in locks {
        if !own.contains(&lock.client_id)
            && keys.is_none_or(|k| k.contains(&lock.item_key) || lock.item_key == "meta")
        {
            return Err(AppError::conflict(&format!(
                "ที่นั่งกำลังถูก {} แก้ไข กรุณาลองใหม่",
                lock.user_name
            )));
        }
    }
    Ok(())
}
pub async fn update_data(
    tx: &DatabaseTransaction,
    zone: zones::Model,
    data: Value,
) -> ApiResult<zones::Model> {
    let version = zone.version.unwrap_or(1);
    let mut model: zones::ActiveModel = zone.into();
    model.zone_data = Set(data);
    model.version = Set(Some(version + 1));
    model.status = Set(Some("draft".into()));
    model.updated_at = Set(Some(Utc::now().naive_utc()));
    Ok(model.update(tx).await?)
}
pub async fn save(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let seat = text(&body["seat_id"]);
    let area = text(&body["area"]).trim().to_uppercase();
    if seat.is_empty()
        || seat.chars().count() > 50
        || area.is_empty()
        || area.chars().count() > 50
        || !body["zone_data"].is_object()
    {
        return Err(AppError::bad("กรุณาระบุ Seat ID, Area และข้อมูลโซน"));
    }
    let tx = begin(&state, &auth, &info).await?;
    // Serializes missing-row upserts too, avoiding duplicate logical zones under concurrent imports.
    use sea_orm::{ConnectionTrait, DbBackend, Statement};
    tx.query_one(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [format!("{seat}:{area}").into()],
    ))
    .await?;
    let old = zones::Entity::find()
        .filter(zones::Column::SeatId.eq(&seat))
        .filter(zones::Column::Area.eq(&area))
        .lock_exclusive()
        .one(&tx)
        .await?;
    let row = if let Some(old) = old {
        if body.get("baseVersion").is_none() && body["overwrite"] != true {
            return Err(AppError::conflict(
                "ชื่อโซนนี้มีอยู่แล้ว กรุณายืนยันการเขียนทับหรือส่ง version ล่าสุด",
            ));
        }
        if body
            .get("baseVersion")
            .is_some_and(|v| number(v) != i64::from(old.version.unwrap_or(1)))
        {
            return Err(AppError::conflict("version conflict"));
        }
        unlocked(&tx, &state, &auth, &old, None).await?;
        let mut data = body["zone_data"].clone();
        data["area"] = json!(area);
        update_data(&tx, old, data).await?
    } else {
        let mut data = body["zone_data"].clone();
        data["area"] = json!(area);
        zones::ActiveModel {
            seat_id: Set(seat),
            area: Set(area),
            zone_data: Set(data),
            created_by: Set(Some(auth.user.display_name.clone())),
            status: Set(Some("draft".into())),
            version: Set(Some(1)),
            ..Default::default()
        }
        .insert(&tx)
        .await?
    };
    tx.commit().await?;
    broadcast(
        &state,
        "workspace_reset",
        json!({"changedBy":auth.user.username}),
    );
    Ok(Json(json!(row)))
}
pub async fn delete(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Path(id): Path<i32>,
) -> ApiResult<Json<Value>> {
    let tx = begin(&state, &auth, &info).await?;
    let zone = locked_zone(&tx, id, None).await?;
    unlocked(&tx, &state, &auth, &zone, None).await?;
    zones::Entity::delete_by_id(id).exec(&tx).await?;
    tx.commit().await?;
    broadcast(&state, "workspace_reset", json!({}));
    Ok(Json(json!({"ok":true})))
}
pub async fn status(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Path(id): Path<i32>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let status = text(&body["status"]);
    if !["draft", "ready", "posted"].contains(&status.as_str()) {
        return Err(AppError::bad("สถานะไม่ถูกต้อง"));
    }
    let tx = begin(&state, &auth, &info).await?;
    let zone = locked_zone(&tx, id, body.get("baseVersion").map(number)).await?;
    let mut model: zones::ActiveModel = zone.into();
    model.status = Set(Some(status));
    model.updated_at = Set(Some(Utc::now().naive_utc()));
    let zone = model.update(&tx).await?;
    tx.commit().await?;
    broadcast(&state, "zone_update", json!({"zone":zone}));
    Ok(Json(json!(zone)))
}
pub async fn meta(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Path(id): Path<i32>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    if !body["patch"].is_object() {
        return Err(AppError::bad("ข้อมูลตั้งค่าไม่ถูกต้อง"));
    }
    let tx = begin(&state, &auth, &info).await?;
    let zone = locked_zone(&tx, id, body.get("baseVersion").map(number)).await?;
    unlocked(&tx, &state, &auth, &zone, None).await?;
    let mut data = zone.zone_data.clone();
    for (key, value) in body["patch"].as_object().unwrap() {
        data[key] = value.clone();
    }
    let zone = update_data(&tx, zone, data).await?;
    tx.commit().await?;
    broadcast(&state, "zone_update", json!({"zone":zone}));
    Ok(Json(json!({"ok":true,"zone":zone,"version":zone.version})))
}
pub async fn apply_items(
    tx: &DatabaseTransaction,
    state: &AppState,
    auth: &Auth,
    zone: zones::Model,
    updates: &[Value],
) -> ApiResult<(zones::Model, usize)> {
    let keys: HashSet<_> = updates.iter().map(|v| text(&v["itemKey"])).collect();
    unlocked(tx, state, auth, &zone, Some(&keys)).await?;
    let mut data = zone.zone_data.clone();
    let mut changed = 0;
    let patches: HashMap<_, _> = updates
        .iter()
        .map(|u| (text(&u["itemKey"]), &u["patch"]))
        .collect();
    if let Some(items) = data["items"].as_array_mut() {
        for (index, item) in items.iter_mut().enumerate() {
            let key = item.get("idIndex").map(text).unwrap_or(index.to_string());
            if let Some(patch) = patches
                .get(&key)
                .or_else(|| patches.get(&text(&item["name"])))
            {
                for (field, value) in patch
                    .as_object()
                    .ok_or_else(|| AppError::bad("ข้อมูลที่นั่งไม่ถูกต้อง"))?
                {
                    match field.as_str() {
                        "label" | "name" => item["name"] = json!(text(value)),
                        "seatNo" => {
                            item["seatNo"] = if value.is_null() {
                                Value::Null
                            } else {
                                json!(number(value))
                            }
                        }
                        "channel" | "pixelId" => item[field] = json!(number(value)),
                        "ignore" => item["ignore"] = json!(value.as_bool().unwrap_or(false)),
                        "status" => {
                            let status = text(value);
                            if !["free", "booked", "removed"].contains(&status.as_str()) {
                                return Err(AppError::bad("สถานะที่นั่งไม่ถูกต้อง"));
                            }
                            item["status"] = json!(status);
                            item["ignore"] = json!(status == "removed");
                        }
                        _ => {}
                    }
                }
                changed += 1;
            }
        }
    }
    if changed == 0 {
        return Err(AppError::bad("ไม่พบที่นั่งที่เลือก"));
    }
    let row = update_data(tx, zone, data).await?;
    Ok((row, changed))
}
pub async fn items(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Path(id): Path<i32>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let updates = body["updates"]
        .as_array()
        .ok_or_else(|| AppError::bad("กรุณาระบุที่นั่งที่แก้ไข"))?;
    let tx = begin(&state, &auth, &info).await?;
    let zone = locked_zone(&tx, id, body.get("baseVersion").map(number)).await?;
    let (zone, changed) = apply_items(&tx, &state, &auth, zone, updates).await?;
    tx.commit().await?;
    broadcast(&state, "zone_update", json!({"zone":zone}));
    Ok(Json(
        json!({"ok":true,"zone":zone,"changed":changed,"version":zone.version}),
    ))
}
pub async fn reorder(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let seat = text(&body["seat_id"]);
    let orders = body["orders"]
        .as_array()
        .ok_or_else(|| AppError::bad("กรุณาระบุลำดับโซน"))?;
    let tx = begin(&state, &auth, &info).await?;
    let mut rows = zones::Entity::find()
        .filter(zones::Column::SeatId.eq(&seat))
        .order_by_asc(zones::Column::Id)
        .lock_exclusive()
        .all(&tx)
        .await?;
    for row in rows.drain(..) {
        if let Some(order) = orders
            .iter()
            .find(|o| text(&o["area"]).to_uppercase() == row.area)
        {
            let mut data = row.zone_data.clone();
            data["tabOrder"] = json!(number(&order["tabOrder"]));
            update_data(&tx, row, data).await?;
        }
    }
    tx.commit().await?;
    broadcast(&state, "workspace_reset", json!({}));
    Ok(Json(json!({"ok":true})))
}
pub async fn copy(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let source = text(&body["source_seat_id"]);
    let target = text(&body["target_seat_id"]);
    if source.is_empty() || target.is_empty() || source == target || target.chars().count() > 50 {
        return Err(AppError::bad("กรุณาระบุ Seat A และ Seat B ที่ต่างกัน"));
    }
    let tx = begin(&state, &auth, &info).await?;
    use sea_orm::{ConnectionTrait, DbBackend, Statement};
    tx.query_one(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [format!("copy:{target}").into()],
    ))
    .await?;
    let sources = ordered(&tx, Some(&source)).await?;
    let mut copied = 0;
    let mut skipped = 0;
    let mut overwritten = 0;
    for row in &sources {
        let existing = zones::Entity::find()
            .filter(zones::Column::SeatId.eq(&target))
            .filter(zones::Column::Area.eq(&row.area))
            .lock_exclusive()
            .one(&tx)
            .await?;
        if existing.is_some() && body["overwrite"] != true {
            skipped += 1;
            continue;
        }
        let mut data = row.zone_data.clone();
        data.as_object_mut().unwrap().remove("model");
        data["seatId"] = json!(target.parse::<i64>().unwrap_or(0));
        if let Some(items) = data["items"].as_array_mut() {
            for item in items {
                if let Some(object) = item.as_object_mut() {
                    object.remove("model");
                }
                item["zoningId"] = json!(0);
            }
        }
        if let Some(existing) = existing {
            unlocked(&tx, &state, &auth, &existing, None).await?;
            update_data(&tx, existing, data).await?;
            overwritten += 1;
        } else {
            zones::ActiveModel {
                seat_id: Set(target.clone()),
                area: Set(row.area.clone()),
                zone_data: Set(data),
                created_by: Set(Some(auth.user.display_name.clone())),
                status: Set(Some("draft".into())),
                version: Set(Some(1)),
                ..Default::default()
            }
            .insert(&tx)
            .await?;
        }
        copied += 1;
    }
    tx.commit().await?;
    broadcast(&state, "workspace_reset", json!({}));
    Ok(Json(
        json!({"success":true,"copied":copied,"skipped":skipped,"overwritten":overwritten,"totalSource":sources.len(),"message":format!("คัดลอก {copied} โซน · ข้าม {skipped} โซน")}),
    ))
}
