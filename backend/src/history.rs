use crate::{
    controller_backup, controllers,
    core::*,
    entities::{backups as backup_entity, locks, logs as log_entity, zones},
    restore_preview,
};
use axum::{
    Extension, Json,
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use chrono::Utc;
use sea_orm::{
    ConnectionTrait, DatabaseTransaction, DbBackend, Set, Statement, entity::*, query::*,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};

pub(crate) fn digest(zones: &Value) -> String {
    hex::encode(Sha256::digest(
        serde_json::to_vec(zones).unwrap_or_default(),
    ))
}
#[cfg(test)]
pub fn make_backup(rows: &[zones::Model]) -> Value {
    let rows = json!(rows);
    let checksum = digest(&rows);
    json!({"format":"seat-collab-backup","version":1,"scope":"all-seat-zones","createdAt":Utc::now().to_rfc3339(),"zones":rows,"checksum":checksum})
}
fn checksum_payload(data: &Value) -> Value {
    if data["version"] == 2 {
        normalize_numbers(
            json!({"zones":data["zones"],"controllerPlans":data["controllerPlans"],"controllerRevisions":data["controllerRevisions"],"controllerTemplate":data["controllerTemplate"]}),
        )
    } else {
        data["zones"].clone()
    }
}
// JSON parsed and uploaded by browsers converts 200.0 to 200. Hash them identically.
pub(crate) fn normalize_numbers(value: Value) -> Value {
    match value {
        Value::Number(ref n) if n.is_f64() => {
            let f = n.as_f64().unwrap();
            if f.fract() == 0.0 && f.abs() <= 9_007_199_254_740_991.0 {
                json!(f as i64)
            } else {
                value
            }
        }
        Value::Array(a) => Value::Array(a.into_iter().map(normalize_numbers).collect()),
        Value::Object(o) => Value::Object(
            o.into_iter()
                .map(|(k, v)| (k, normalize_numbers(v)))
                .collect(),
        ),
        _ => value,
    }
}
fn parse_zone(mut value: Value) -> ApiResult<zones::Model> {
    for key in ["created_at", "updated_at"] {
        if let Some(date) = value[key].as_str()
            && let Ok(parsed) = chrono::DateTime::parse_from_rfc3339(date)
        {
            value[key] = json!(parsed.naive_utc());
        }
    }
    let zone: zones::Model =
        serde_json::from_value(value).map_err(|_| AppError::bad("ข้อมูลโซนในไฟล์ไม่ถูกต้อง"))?;
    if zone.id <= 0
        || zone.id > i32::MAX - 2
        || zone.seat_id.is_empty()
        || zone.seat_id.chars().count() > 50
        || zone.area.is_empty()
        || zone.area.chars().count() > 50
        || !zone.zone_data.is_object()
        || zone.zone_data.get("items").is_some_and(|v| !v.is_array())
        || !matches!(zone.status.as_deref(), Some("draft" | "ready" | "posted"))
        || zone
            .version
            .is_none_or(|v| !(1..=i32::MAX - 2).contains(&v))
        || zone
            .created_by
            .as_ref()
            .is_none_or(|v| v.chars().count() > 100)
        || zone.created_at.is_none()
        || zone.updated_at.is_none()
    {
        return Err(AppError::bad("ข้อมูลโซนในไฟล์ไม่ถูกต้อง"));
    }
    Ok(zone)
}
fn validate_backup(data: &Value) -> ApiResult<Vec<zones::Model>> {
    if data["format"] != "seat-collab-backup"
        || !((data["version"] == 1 && data["scope"] == "all-seat-zones")
            || (data["version"] == 2 && data["scope"] == "all-seat-zones-and-controllers"))
    {
        return Err(AppError::bad("รูปแบบไฟล์สำรองไม่ถูกต้อง"));
    }
    let rows = data["zones"]
        .as_array()
        .ok_or_else(|| AppError::bad("รูปแบบโซนไม่ถูกต้อง"))?;
    if rows.len() > 100000 {
        return Err(AppError::bad("จำนวนโซนมากเกินไป"));
    }
    if data["checksum"].as_str() != Some(digest(&checksum_payload(data)).as_str()) {
        return Err(AppError::bad("Checksum ไม่ตรง ไฟล์อาจไม่ครบหรือถูกแก้ไข"));
    }
    if data["version"] == 2 {
        controller_backup::validate(data)?;
    }
    let mut ids = HashSet::new();
    let mut keys = HashSet::new();
    let mut zones = Vec::new();
    for row in rows {
        let zone = parse_zone(row.clone())?;
        if !ids.insert(zone.id) || !keys.insert((zone.seat_id.clone(), zone.area.to_uppercase())) {
            return Err(AppError::bad("ไฟล์มี ID หรือชื่อโซนซ้ำ"));
        }
        zones.push(zone);
    }
    Ok(zones)
}
pub async fn snapshot<C: ConnectionTrait>(
    db: &C,
    label: &str,
    username: &str,
) -> ApiResult<backup_entity::Model> {
    // One SQL statement gives zones, current plans and all history the same MVCC snapshot,
    // including when called from the CLI without an enclosing transaction.
    let row = db.query_one(Statement::from_string(DbBackend::Postgres,
        "SELECT jsonb_build_object('zones',COALESCE((SELECT jsonb_agg(z ORDER BY id) FROM seat_zones z),'[]'::jsonb),'controllerPlans',COALESCE((SELECT jsonb_agg(p ORDER BY seat_id) FROM controller_plans p),'[]'::jsonb),'controllerRevisions',COALESCE((SELECT jsonb_agg(r ORDER BY seat_id,version) FROM controller_plan_revisions r),'[]'::jsonb)) AS payload".to_owned())).await?.ok_or_else(AppError::missing)?;
    let mut data: Value = row.try_get("", "payload")?;
    data["format"] = json!("seat-collab-backup");
    data["version"] = json!(2);
    data["scope"] = json!("all-seat-zones-and-controllers");
    data["createdAt"] = json!(Utc::now().to_rfc3339());
    data["controllerTemplate"] = controllers::template();
    data["checksum"] = json!(digest(&checksum_payload(&data)));
    Ok(backup_entity::ActiveModel {
        label: Set(label.chars().take(160).collect()),
        created_by: Set(username.into()),
        data: Set(data),
        ..Default::default()
    }
    .insert(db)
    .await?)
}
pub async fn logs(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    admin(&auth)?;
    let mut find = log_entity::Entity::find();
    if let Some(value) = query.get("before") {
        find = find.filter(
            log_entity::Column::Id.lt(value
                .parse::<i64>()
                .map_err(|_| AppError::bad("Cursor ไม่ถูกต้อง"))?),
        );
    }
    if let Some(value) = query.get("username").filter(|v| !v.is_empty()) {
        find = find.filter(log_entity::Column::Username.eq(value));
    }
    if let Some(value) = query.get("seat_id").filter(|v| !v.is_empty()) {
        find = find.filter(log_entity::Column::SeatId.eq(value));
    }
    if query.get("kind").is_some_and(|v| v == "zones") {
        find = find.filter(log_entity::Column::Action.starts_with("zone."));
    }
    let mut rows = find
        .select_only()
        .columns([
            log_entity::Column::Id,
            log_entity::Column::CreatedAt,
            log_entity::Column::Username,
            log_entity::Column::Action,
            log_entity::Column::Details,
            log_entity::Column::ZoneId,
            log_entity::Column::SeatId,
            log_entity::Column::Area,
        ])
        .order_by_desc(log_entity::Column::Id)
        .limit(51)
        .into_json()
        .all(&state.db)
        .await?;
    for row in &mut rows {
        row["id"] = json!(number(&row["id"]).to_string());
    }
    let cursor = if rows.len() > 50 {
        rows.truncate(50);
        rows.last().unwrap()["id"].clone()
    } else {
        Value::Null
    };
    Ok(Json(json!({"logs":rows,"nextCursor":cursor})))
}
pub async fn detail(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Path(id): Path<i64>,
) -> ApiResult<Json<Value>> {
    admin(&auth)?;
    let row = log_entity::Entity::find_by_id(id)
        .one(&state.db)
        .await?
        .ok_or_else(AppError::missing)?;
    Ok(Json(json!({"log":row})))
}
pub async fn backups(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
) -> ApiResult<Json<Value>> {
    admin(&auth)?;
    let rows = backup_entity::Entity::find()
        .select_only()
        .columns([
            backup_entity::Column::Id,
            backup_entity::Column::CreatedAt,
            backup_entity::Column::CreatedBy,
            backup_entity::Column::Label,
        ])
        .expr_as(
            sea_orm::sea_query::Expr::cust("jsonb_array_length(data->'zones')"),
            "zone_count",
        )
        .expr_as(
            sea_orm::sea_query::Expr::cust(
                "COALESCE(jsonb_array_length(data->'controllerPlans'),0)",
            ),
            "controller_plan_count",
        )
        .expr_as(
            sea_orm::sea_query::Expr::cust(
                "COALESCE(jsonb_array_length(data->'controllerRevisions'),0)",
            ),
            "controller_revision_count",
        )
        .expr_as(
            sea_orm::sea_query::Expr::cust("(data->>'version')::int"),
            "format_version",
        )
        .order_by_desc(backup_entity::Column::Id)
        .limit(100)
        .into_json()
        .all(&state.db)
        .await?;
    let rows: Vec<_> = rows
        .into_iter()
        .map(|mut r| {
            r["id"] = json!(number(&r["id"]).to_string());
            r
        })
        .collect();
    Ok(Json(json!({"backups":rows})))
}
pub async fn create(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Response> {
    admin(&auth)?;
    let tx = begin(&state, &auth, &info).await?;
    let label = text(&body["label"]);
    let saved = snapshot(
        &tx,
        if label.is_empty() {
            "สำรองด้วยตนเอง"
        } else {
            &label
        },
        &auth.user.username,
    )
    .await?;
    audit(&tx,Some(&auth),&info,"backup.created",json!({"backupId":saved.id.to_string(),"zones":saved.data["zones"].as_array().map(Vec::len)})).await?;
    tx.commit().await?;
    Ok((
        StatusCode::CREATED,
        Json(json!({"id":saved.id.to_string(),"created_at":saved.created_at,"label":saved.label})),
    )
        .into_response())
}
pub async fn download(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Path(id): Path<i64>,
) -> ApiResult<Response> {
    admin(&auth)?;
    let row = backup_entity::Entity::find_by_id(id)
        .one(&state.db)
        .await?
        .ok_or_else(AppError::missing)?;
    audit(
        &state.db,
        Some(&auth),
        &info,
        "backup.downloaded",
        json!({"backupId":id.to_string()}),
    )
    .await?;
    Ok((
        [(
            "content-disposition",
            format!("attachment; filename=\"seat-collab-backup-{id}.json\""),
        )],
        Json(row.data),
    )
        .into_response())
}
pub async fn validate(
    Extension(auth): Extension<Auth>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    admin(&auth)?;
    let rows = validate_backup(&body["backup"])?;
    let seats: std::collections::BTreeSet<_> = rows.iter().map(|r| &r.seat_id).collect();
    Ok(Json(
        json!({"zoneCount":rows.len(),"seatIds":seats,"createdAt":body["backup"]["createdAt"],"hasControllers":body["backup"]["version"]==2,"controllerPlanCount":body["backup"]["controllerPlans"].as_array().map_or(0,Vec::len),"controllerRevisionCount":body["backup"]["controllerRevisions"].as_array().map_or(0,Vec::len),"controllerCount":body["backup"]["controllerPlans"].as_array().map_or(0,|p|p.iter().map(|v|v["data"]["overrides"].as_object().map_or(0,|v|v.len())).sum::<usize>())}),
    ))
}
async fn preview(state: &AppState, data: &Value) -> ApiResult<Json<Value>> {
    let rows = validate_backup(data)?;
    let current = restore_preview::current(&state.db).await?;
    let mut result = restore_preview::build(data, &current);
    result["zoneCount"] = json!(rows.len());
    Ok(Json(result))
}
pub async fn preview_file(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    admin(&auth)?;
    preview(&state, &body["backup"]).await
}
pub async fn preview_saved(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Path(id): Path<i64>,
) -> ApiResult<Json<Value>> {
    admin(&auth)?;
    let saved = backup_entity::Entity::find_by_id(id)
        .one(&state.db)
        .await?
        .ok_or_else(AppError::missing)?;
    preview(&state, &saved.data).await
}
async fn write_zone(tx: &DatabaseTransaction, zone: zones::Model, version: i32) -> ApiResult<()> {
    let existing = zones::Entity::find_by_id(zone.id).one(tx).await?;
    let mut model: zones::ActiveModel = zone.into();
    model.version = Set(Some(version));
    model.updated_at = Set(Some(Utc::now().naive_utc()));
    if existing.is_some() {
        model.reset_all().update(tx).await?;
    } else {
        model.reset_all().insert(tx).await?;
    }
    Ok(())
}
async fn restore(
    state: &AppState,
    auth: &Auth,
    info: &RequestInfo,
    body: &Value,
    data: Option<Value>,
    history: Option<i64>,
) -> ApiResult<Json<Value>> {
    admin(auth)?;
    if body["confirm"] != "RESTORE" {
        return Err(AppError::bad("ต้องยืนยัน RESTORE"));
    }
    let rows = if let Some(ref data) = data {
        Some(validate_backup(data)?)
    } else {
        None
    };
    let controller_contents = data
        .as_ref()
        .filter(|d| d["version"] == 2)
        .map(controller_backup::validate)
        .transpose()?;
    if rows.is_none() && history.is_none() {
        return Err(AppError::bad("กรุณาเลือกไฟล์สำรอง"));
    }
    let tx = begin(state, auth, info).await?;
    tx.execute_unprepared("LOCK TABLE seat_zones IN EXCLUSIVE MODE")
        .await?;
    tx.execute_unprepared(
        "LOCK TABLE controller_plans, controller_plan_revisions IN SHARE ROW EXCLUSIVE MODE",
    )
    .await?;
    // Older API clients may restore without a preview. The UI supplies this guard;
    // check it under the write locks so edits after preview cannot be overwritten.
    if let (Some(data), Some(token)) = (data.as_ref(), body.get("previewToken")) {
        let current = restore_preview::current(&tx).await?;
        if token.as_str() != Some(restore_preview::token(data, &current).as_str()) {
            return Err(AppError::conflict(
                "ข้อมูลทีมเปลี่ยนหลัง Preview กรุณาดู Preview ใหม่ก่อน Restore",
            ));
        }
    }
    let safety = snapshot(
        &tx,
        if history.is_some() {
            "ก่อน restore จากประวัติ"
        } else {
            "ก่อน restore ทั้งไฟล์"
        },
        &auth.user.username,
    )
    .await?;
    let current = zones::Entity::find().all(&tx).await?;
    let version = current
        .iter()
        .map(|r| r.version.unwrap_or(1))
        .max()
        .unwrap_or(0)
        .saturating_add(1);
    if let Some(ref rows) = rows {
        let ids: Vec<_> = rows.iter().map(|r| r.id).collect();
        let mut delete = zones::Entity::delete_many();
        if !ids.is_empty() {
            delete = delete.filter(zones::Column::Id.is_not_in(ids));
        }
        delete.exec(&tx).await?;
        for zone in rows {
            write_zone(
                &tx,
                zone.clone(),
                version.max(zone.version.unwrap_or(1) + 1),
            )
            .await?;
        }
    } else if let Some(id) = history {
        let row = log_entity::Entity::find_by_id(id)
            .one(&tx)
            .await?
            .filter(|r| r.action.starts_with("zone."))
            .ok_or_else(AppError::missing)?;
        let side = text(&body["side"]);
        let target = match side.as_str() {
            "before" => row.before_data,
            "after" => row.after_data,
            _ => return Err(AppError::bad("เลือกก่อนหรือหลังแก้ไข")),
        };
        if let Some(value) = target {
            let zone = parse_zone(value)?;
            let collision = current.iter().any(|r| {
                (r.id == zone.id && (r.seat_id != zone.seat_id || r.area != zone.area))
                    || (r.id != zone.id
                        && r.seat_id == zone.seat_id
                        && r.area.eq_ignore_ascii_case(&zone.area))
            });
            if collision {
                return Err(AppError::conflict("ID หรือชื่อโซนซ้ำกับข้อมูลปัจจุบัน กรุณากู้คืนทั้งไฟล์"));
            }
            let new_version = version.max(zone.version.unwrap_or(1) + 1);
            write_zone(&tx, zone, new_version).await?;
        } else if let Some(id) = row.zone_id {
            zones::Entity::delete_many()
                .filter(zones::Column::Id.eq(id))
                .filter(zones::Column::SeatId.eq(row.seat_id))
                .filter(zones::Column::Area.eq(row.area))
                .exec(&tx)
                .await?;
        }
    }
    let controller_updates = if let Some(contents) = &controller_contents {
        controller_backup::restore(&tx, auth, info, contents).await?
    } else {
        Vec::new()
    };
    locks::Entity::delete_many().exec(&tx).await?;
    tx.query_one(Statement::from_string(DbBackend::Postgres,"SELECT setval(pg_get_serial_sequence('seat_zones','id'),GREATEST((SELECT last_value FROM seat_zones_id_seq),COALESCE((SELECT MAX(id) FROM seat_zones),1)),true)".to_owned())).await?;
    audit(&tx,Some(auth),info,if history.is_some(){"restore.zone"}else{"restore.full"},json!({"safetyBackupId":safety.id.to_string(),"historyId":history.map(|v|v.to_string()),"side":body["side"],"zones":rows.as_ref().map(Vec::len)})).await?;
    tx.commit().await?;
    for (seat, version) in &controller_updates {
        broadcast(
            state,
            "controller_plan_update",
            json!({"seatId":seat,"version":version}),
        );
    }
    broadcast(
        state,
        "workspace_reset",
        json!({"restoredBy":auth.user.username}),
    );
    Ok(Json(
        json!({"ok":true,"safetyBackupId":safety.id.to_string(),"controllerPlansRestored":controller_updates.len()}),
    ))
}
pub async fn restore_file(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let backup = body.get("backup").cloned();
    restore(&state, &auth, &info, &body, backup, None).await
}
pub async fn restore_saved(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Path(id): Path<i64>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    admin(&auth)?;
    let saved = backup_entity::Entity::find_by_id(id)
        .one(&state.db)
        .await?
        .ok_or_else(AppError::missing)?;
    restore(&state, &auth, &info, &body, Some(saved.data), None).await
}
pub async fn restore_history(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Path(id): Path<i64>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    restore(&state, &auth, &info, &body, None, Some(id)).await
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn corrupted_backup_rejected() {
        let data = json!({"format":"seat-collab-backup","version":1,"scope":"all-seat-zones","zones":[],"checksum":"bad"});
        assert!(validate_backup(&data).is_err());
    }
    #[test]
    fn empty_backup_valid() {
        let file = make_backup(&[]);
        assert!(validate_backup(&file).unwrap().is_empty());
    }
}
