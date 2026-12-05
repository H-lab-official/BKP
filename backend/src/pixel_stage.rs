use crate::{
    controllers,
    core::*,
    entities::{controller_plans, zones},
    history, seats,
};
use axum::{Extension, Json, extract::State};
use sea_orm::{entity::*, query::*};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

pub fn allocate(
    mut rows: Vec<zones::Model>,
    plan: &controller_plans::Model,
) -> ApiResult<(Vec<zones::Model>, Value)> {
    controllers::check_seat(&plan.seat_id)?;
    let checked = controllers::validate(&plan.data)?;
    let template = controllers::template();
    let mut areas = HashMap::new();
    for (i, row) in rows.iter().enumerate() {
        let items = row.zone_data["items"]
            .as_array()
            .ok_or_else(|| AppError::bad("ไม่พบข้อมูลที่นั่ง"))?;
        let mut slots: Vec<_> = items
            .iter()
            .enumerate()
            .filter(|(_, v)| v["ignore"] != true && v["status"] != "removed")
            .map(|(index, v)| (number(v.get("pos").unwrap_or(&v["idIndex"])), index))
            .collect();
        slots.sort();
        if areas.insert(row.area.clone(), (i, slots, 0usize)).is_some() {
            return Err(AppError::bad("โซนซ้ำ"));
        }
    }
    let mut used = HashSet::new();
    let mut counts: HashMap<String, Vec<Value>> = HashMap::new();
    let mut assignments = Vec::new();
    let mut summaries = Vec::new();
    for c in template["controllers"].as_array().unwrap() {
        let id = c["id"].as_str().unwrap();
        let channel = number(&checked["overrides"][id]["channel"]);
        let mut pixel = 1;
        let mut ranges = Vec::new();
        for area in c["areas"].as_array().unwrap() {
            let area = area.as_str().unwrap();
            let load = number(&c["zoneLoads"][area]) as usize;
            let (zone_index, slots, offset) = areas
                .get_mut(area)
                .ok_or_else(|| AppError::bad("โซนไม่ครบตามแผน Controller"))?;
            if *offset + load > slots.len() {
                return Err(AppError::conflict(
                    "จำนวนที่นั่งเปลี่ยนจากแผน Controller กรุณาจัดสรรแผนใหม่ก่อน",
                ));
            }
            let min = pixel;
            for (_, index) in &slots[*offset..*offset + load] {
                if pixel > 170 {
                    return Err(AppError::bad("Controller เกิน 170 ตัว"));
                }
                if !used.insert((channel, pixel)) {
                    return Err(AppError::conflict(
                        "แผนใช้ Channel ซ้ำและทำให้คู่ Channel/Pixel ซ้ำ กรุณาจัด Channel ไม่ซ้ำก่อนสร้าง Pixel สำหรับเว็บเดิม",
                    ));
                }
                let item = &mut rows[*zone_index].zone_data["items"][*index];
                assignments.push(json!({"controllerId":id,"area":area,"name":item["name"],"itemKey":item["idIndex"],"channel":channel,"pixelId":pixel,"beforeChannel":item["channel"],"beforePixelId":item["pixelId"]}));
                item["channel"] = json!(channel);
                item["pixelId"] = json!(pixel);
                item["controllerId"] = json!(id);
                pixel += 1;
            }
            *offset += load;
            let range = json!({"name":channel,"min":min,"max":pixel-1});
            counts.entry(area.into()).or_default().push(range.clone());
            ranges.push(json!({"area":area,"min":min,"max":pixel-1}));
        }
        if pixel - 1 != number(&c["devices"]) {
            return Err(AppError::bad("จำนวนอุปกรณ์ Controller ไม่ตรงกับต้นแบบ"));
        }
        summaries.push(json!({"id":id,"channel":channel,"position":checked["overrides"][id]["position"],"devices":pixel-1,"ranges":ranges}));
    }
    if areas
        .values()
        .any(|(_, slots, offset)| slots.len() != *offset)
    {
        return Err(AppError::conflict(
            "มีที่นั่งนอกแผน Controller กรุณาจัดสรรแผนใหม่ก่อน",
        ));
    }
    for row in &mut rows {
        let ranges = counts.remove(&row.area).unwrap_or_default();
        row.zone_data["channels"] = json!(ranges);
        row.zone_data["channelsString"] = json!(serde_json::to_string(&ranges).unwrap());
        row.zone_data["channelCount"] = json!(ranges.len());
        row.zone_data["controllerPlanVersion"] = json!(plan.version);
        for item in row.zone_data["items"].as_array_mut().unwrap() {
            if item["ignore"] == true || item["status"] == "removed" {
                item["channel"] = json!(0);
                item["pixelId"] = json!(0);
                if let Some(o) = item.as_object_mut() {
                    o.remove("controllerId");
                }
            }
        }
    }
    Ok((
        rows,
        json!({"controllerVersion":plan.version,"controllers":summaries,"assignments":assignments,"seatCount":used.len(),"uniqueAddresses":used.len(),"capacity":170}),
    ))
}

pub async fn apply(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let source = text(&body["sourceSeatId"]);
    controllers::check_seat(&source)?;
    let target = body.get("targetSeatId").map(text);
    if let Some(ref target) = target {
        if target.parse::<i64>().ok().is_none_or(|v| v <= 0) {
            return Err(AppError::bad("Seat ปลายทางไม่ถูกต้อง"));
        }
        let remote = crate::upstream::get(&state, "/seat/getOne", &[("id", target)]).await?;
        let remote = remote.get("data").unwrap_or(&remote);
        if number(&remote["model"]["ID"]) != target.parse::<i64>().unwrap() {
            return Err(AppError::bad("Seat ปลายทางไม่ตรง"));
        }
    }
    let tx = begin(&state, &auth, &info).await?;
    let rows = zones::Entity::find()
        .filter(zones::Column::SeatId.eq(&source))
        .order_by_asc(zones::Column::Id)
        .lock_exclusive()
        .all(&tx)
        .await?;
    let plan = controller_plans::Entity::find_by_id(source.clone())
        .lock_shared()
        .one(&tx)
        .await?
        .ok_or_else(|| AppError::bad("บันทึกแผน Controller ให้ทีมก่อน"))?;
    if body["controllerVersion"].as_i64() != Some(i64::from(plan.version)) {
        return Err(AppError::conflict("แผน Controller เปลี่ยน กรุณา Preview ใหม่"));
    }
    for row in &rows {
        if body["baseVersions"][row.id.to_string()].as_i64() != row.version.map(i64::from) {
            return Err(AppError::conflict("ข้อมูลที่นั่งเปลี่ยน กรุณา Preview ใหม่"));
        }
        seats::unlocked(&tx, &state, &auth, row, None).await?;
    }
    let (allocated, summary) = allocate(rows.clone(), &plan)?;
    let backup = history::snapshot(&tx, "ก่อนจัด Pixel ตาม Controller", &auth.user.username).await?;
    for (old, mut new) in rows.into_iter().zip(allocated) {
        if let Some(ref target) = target {
            new.zone_data["project"]["upstreamTargetSeatId"] = json!(target);
        }
        seats::update_data(&tx, old, new.zone_data).await?;
    }
    audit(&tx,Some(&auth),&info,"pixel_plan.applied",json!({"seatId":source,"controllerVersion":plan.version,"seatCount":summary["seatCount"],"safetyBackupId":backup.id.to_string()})).await?;
    tx.commit().await?;
    broadcast(&state, "workspace_reset", json!({"seatId":source}));
    Ok(Json(
        json!({"ok":true,"seatCount":summary["seatCount"],"safetyBackupId":backup.id.to_string()}),
    ))
}
