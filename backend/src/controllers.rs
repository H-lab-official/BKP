use crate::{
    core::*,
    entities::{controller_plans as plans, controller_revisions as revisions, logs},
};
use axum::{
    Extension, Json,
    extract::{Path, Query, State},
};
use chrono::Utc;
use sea_orm::{
    ConnectionTrait, DatabaseTransaction, DbBackend, Set, Statement, entity::*, query::*,
};
use serde_json::{Value, json};
use std::collections::HashMap;

pub(crate) fn template() -> Value {
    serde_json::from_str(include_str!("../../frontend/src/data/controller-plan.json"))
        .expect("controller template")
}
pub(crate) fn check_seat(seat: &str) -> ApiResult<()> {
    if template()["taskId"] != seat {
        return Err(AppError::bad("ไม่พบต้นแบบ Controller สำหรับงานนี้"));
    }
    Ok(())
}
pub(crate) fn validate(data: &Value) -> ApiResult<Value> {
    let base = template();
    let radius = data["nearRadius"]
        .as_f64()
        .filter(|v| v.is_finite() && (20.0..=600.0).contains(v))
        .ok_or_else(|| AppError::bad("ระยะใกล้ต้องอยู่ในช่วง 20–600 หน่วยผัง"))?;
    if data["templateVersion"] != base["createdAt"] {
        return Err(AppError::bad("ต้นแบบแผนไม่ตรงกับระบบ กรุณาโหลดใหม่"));
    }
    let overrides = data["overrides"]
        .as_object()
        .ok_or_else(|| AppError::bad("ข้อมูล Controller ไม่ครบ"))?;
    let controllers = base["controllers"].as_array().unwrap();
    if overrides.len() != controllers.len() {
        return Err(AppError::bad("ต้องบันทึก Controller ครบทั้ง 70 เครื่อง"));
    }
    let mut normalized = serde_json::Map::new();
    for c in controllers {
        let id = c["id"].as_str().unwrap();
        let entry = overrides
            .get(id)
            .ok_or_else(|| AppError::bad("รายการ Controller ไม่ตรงกับต้นแบบ"))?;
        let channel = entry["channel"]
            .as_i64()
            .filter(|n| (1..=72).contains(n))
            .ok_or_else(|| AppError::bad("Channel ต้องเป็นจำนวนเต็ม 1–72"))?;
        let x = entry["position"]["x"]
            .as_f64()
            .filter(|n| n.is_finite() && (43.0..=1157.0).contains(n))
            .ok_or_else(|| AppError::bad("ตำแหน่ง X ไม่อยู่ในผัง"))?;
        let y = entry["position"]["y"]
            .as_f64()
            .filter(|n| n.is_finite() && (13.0..=757.0).contains(n))
            .ok_or_else(|| AppError::bad("ตำแหน่ง Y ไม่อยู่ในผัง"))?;
        normalized.insert(
            id.into(),
            json!({"channel":channel,"position":{"x":x,"y":y}}),
        );
    }
    let mut result =
        json!({"templateVersion":base["createdAt"],"nearRadius":radius,"overrides":normalized});
    if let Some(report) = data["autoResult"].as_object() {
        let mut risks = 0i64;
        for i in 0..controllers.len() {
            for j in i + 1..controllers.len() {
                let a = &result["overrides"][controllers[i]["id"].as_str().unwrap()];
                let b = &result["overrides"][controllers[j]["id"].as_str().unwrap()];
                let dx =
                    a["position"]["x"].as_f64().unwrap() - b["position"]["x"].as_f64().unwrap();
                let dy =
                    a["position"]["y"].as_f64().unwrap() - b["position"]["y"].as_f64().unwrap();
                if dx.hypot(dy) <= radius
                    && (number(&a["channel"]) - number(&b["channel"])).abs() < 10
                {
                    risks += 1;
                }
            }
        }
        let before = report.get("before").and_then(Value::as_i64);
        if before.is_some_and(|n| n >= risks && n <= 2415)
            && report.get("after").and_then(Value::as_i64) == Some(risks)
        {
            let unique: std::collections::HashSet<_> = result["overrides"]
                .as_object()
                .unwrap()
                .values()
                .map(|v| number(&v["channel"]))
                .collect();
            result["autoResult"] = json!({"before":before,"after":risks,"radius":radius,"uniqueChannels":unique.len(),"optimal":risks==0});
        }
    }
    Ok(result)
}
pub async fn get(
    State(state): State<AppState>,
    Path(seat): Path<String>,
) -> ApiResult<Json<Value>> {
    check_seat(&seat)?;
    Ok(Json(
        json!({"plan":plans::Entity::find_by_id(seat).one(&state.db).await?}),
    ))
}
async fn write(
    state: &AppState,
    auth: &Auth,
    info: &RequestInfo,
    seat: &str,
    body: &Value,
    restore: Option<&str>,
) -> ApiResult<plans::Model> {
    check_seat(seat)?;
    let expected = body["baseVersion"]
        .as_i64()
        .filter(|n| *n >= 0)
        .ok_or_else(|| AppError::bad("กรุณาส่ง version ของแผน"))?;
    let tx = begin(state, auth, info).await?;
    tx.query_one(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [format!("controller-plan:{seat}").into()],
    ))
    .await?;
    let old = plans::Entity::find_by_id(seat.to_owned())
        .lock_exclusive()
        .one(&tx)
        .await?;
    let current = old.as_ref().map_or(0, |p| p.version);
    if expected != i64::from(current) {
        return Err(AppError::conflict(
            "ทีมมีแผน Controller เวอร์ชันใหม่ กรุณาโหลดล่าสุดก่อนบันทึก",
        ));
    }
    let data = if let Some(id) = restore {
        admin(auth)?;
        if body["confirm"] != "RESTORE" {
            return Err(AppError::bad("กรุณายืนยัน RESTORE"));
        }
        let revision = revisions::Entity::find_by_id(id.to_owned())
            .filter(revisions::Column::SeatId.eq(seat))
            .one(&tx)
            .await?
            .ok_or_else(AppError::missing)?;
        validate(&revision.data)?
    } else {
        validate(&body["data"])?
    };
    let version = current
        .checked_add(1)
        .ok_or_else(|| AppError::bad("version เกินขอบเขต"))?;
    let now = Utc::now();
    let row = if let Some(previous) = old.clone() {
        let mut model: plans::ActiveModel = previous.into();
        model.data = Set(data.clone());
        model.version = Set(version);
        model.updated_by = Set(auth.user.username.clone());
        model.updated_at = Set(now);
        model.update(&tx).await?
    } else {
        plans::ActiveModel {
            seat_id: Set(seat.into()),
            data: Set(data.clone()),
            version: Set(version),
            updated_by: Set(auth.user.username.clone()),
            updated_at: Set(now),
        }
        .insert(&tx)
        .await?
    };
    let action = if restore.is_some() {
        "controller_plan.restore"
    } else {
        "controller_plan.save"
    };
    revisions::ActiveModel {
        id: Set(uuid::Uuid::new_v4().to_string()),
        seat_id: Set(seat.into()),
        version: Set(version),
        data: Set(data),
        created_by: Set(auth.user.username.clone()),
        created_at: Set(now),
        action: Set(action.into()),
        restored_from: Set(restore.map(str::to_owned)),
    }
    .insert(&tx)
    .await?;
    record(
        &tx,
        auth,
        info,
        seat,
        action,
        old.as_ref().map(|v| json!(v)),
        json!(row),
        restore,
    )
    .await?;
    tx.commit().await?;
    broadcast(
        state,
        "controller_plan_update",
        json!({"seatId":seat,"version":version}),
    );
    Ok(row)
}
pub(crate) async fn record(
    tx: &DatabaseTransaction,
    auth: &Auth,
    info: &RequestInfo,
    seat: &str,
    action: &str,
    before: Option<Value>,
    after: Value,
    restored: Option<&str>,
) -> ApiResult<()> {
    logs::ActiveModel {
        user_id: Set(Some(auth.user.id)),
        username: Set(auth.user.username.clone()),
        action: Set(action.into()),
        seat_id: Set(Some(seat.into())),
        details: Set(json!({"requestId":info.id,"ip":info.ip,"restoredFrom":restored})),
        before_data: Set(before),
        after_data: Set(Some(after)),
        ..Default::default()
    }
    .insert(tx)
    .await?;
    Ok(())
}
pub async fn save(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Path(seat): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    Ok(Json(
        json!({"plan":write(&state,&auth,&info,&seat,&body,None).await?}),
    ))
}
pub async fn history(
    State(state): State<AppState>,
    Path(seat): Path<String>,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    check_seat(&seat)?;
    let mut request = revisions::Entity::find().filter(revisions::Column::SeatId.eq(seat));
    if let Some(before) = query.get("before").and_then(|s| s.parse::<i32>().ok()) {
        request = request.filter(revisions::Column::Version.lt(before));
    }
    let rows = request
        .select_only()
        .columns([
            revisions::Column::Id,
            revisions::Column::Version,
            revisions::Column::CreatedBy,
            revisions::Column::CreatedAt,
            revisions::Column::Action,
            revisions::Column::RestoredFrom,
        ])
        .order_by_desc(revisions::Column::Version)
        .limit(40)
        .into_json()
        .all(&state.db)
        .await?;
    Ok(Json(json!({"revisions":rows})))
}
pub async fn detail(
    State(state): State<AppState>,
    Path((seat, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    check_seat(&seat)?;
    let row = revisions::Entity::find_by_id(id)
        .filter(revisions::Column::SeatId.eq(seat))
        .one(&state.db)
        .await?
        .ok_or_else(AppError::missing)?;
    Ok(Json(json!({"revision":row})))
}
pub async fn restore(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Path((seat, id)): Path<(String, String)>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    admin(&auth)?;
    Ok(Json(
        json!({"plan":write(&state,&auth,&info,&seat,&body,Some(&id)).await?}),
    ))
}
