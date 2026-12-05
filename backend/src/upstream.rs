use crate::{
    core::*,
    entities::{controller_plans, zones},
    history, pixel_stage, seats as seat_db,
};
use axum::{
    Extension, Json,
    extract::{Query, State},
};
use chrono::Utc;
use sea_orm::{ConnectionTrait, DbBackend, Set, Statement, entity::*, query::*};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};

const PROJECT_SEAT: &str = "between-my-lips-2026";
const PUBLISH_TARGET: &str = "90";

pub(crate) async fn get(state: &AppState, path: &str, query: &[(&str, &str)]) -> ApiResult<Value> {
    let response = state
        .upstream
        .get(format!("{}{path}", state.api_base))
        .query(query)
        .header("languagecode", "en")
        .send()
        .await?;
    if !response.status().is_success() {
        return Err(AppError(
            axum::http::StatusCode::BAD_GATEWAY,
            format!("API ระบบเดิมตอบ HTTP {}", response.status().as_u16()),
        ));
    }
    Ok(response.json().await?)
}
pub async fn seats(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    Ok(Json(
        get(&state, "/seat/list", &[("isShowAll", "1")]).await?,
    ))
}
pub async fn seat(
    State(state): State<AppState>,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    let id = query
        .get("id")
        .ok_or_else(|| AppError::bad("กรุณาระบุ Seat ID"))?;
    Ok(Json(get(&state, "/seat/getOne", &[("id", id)]).await?))
}
pub async fn pixel(
    State(state): State<AppState>,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    let tag = query
        .get("tag")
        .ok_or_else(|| AppError::bad("กรุณาระบุ Tag"))?;
    Ok(Json(
        get(&state, "/concert/getPixel", &[("tag", tag)]).await?,
    ))
}
pub async fn status(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let data = get(&state, "/seat/list", &[("isShowAll", "1")]).await?;
    let count = data
        .as_array()
        .map(Vec::len)
        .or_else(|| data["result"].as_array().map(Vec::len))
        .unwrap_or(0);
    Ok(Json(json!({"accessible":true,"seatCount":count,
        "credentialsConfigured":std::env::var("UPSTREAM_USERNAME").is_ok_and(|v|!v.is_empty())&&std::env::var("UPSTREAM_PASSWORD").is_ok_and(|v|!v.is_empty())})))
}
async fn login_upstream(state: &AppState) -> ApiResult<()> {
    let username = std::env::var("UPSTREAM_USERNAME").unwrap_or_default();
    let password = std::env::var("UPSTREAM_PASSWORD").unwrap_or_default();
    if username.is_empty() || password.is_empty() {
        return Err(AppError::bad("ยังไม่มีบัญชีเว็บเดิมใน env"));
    }
    let login = state
        .upstream
        .post(format!("{}/user/login", state.api_base))
        .json(&json!({"name":username,"password":password}))
        .send()
        .await?;
    if !login.status().is_success() {
        return Err(AppError::bad("เข้าสู่ระบบเว็บเดิมไม่สำเร็จ"));
    }
    Ok(())
}

pub async fn publish(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    publish_internal(state, auth, info, body, false, false).await
}
pub async fn preview_target(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    if body["mode"] == "copy" {
        return copy_preview(&state, &body).await;
    }
    if !matches!(body["mode"].as_str(), Some("new" | "existing")) {
        return Err(AppError::bad("เลือกรูปแบบสร้างใหม่ คัดลอก หรือแก้ไข"));
    }
    publish_internal(state, auth, info, body, true, false).await
}
pub async fn publish_target(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    if body["mode"] != "existing"
        || body["sourceSeatId"] != PROJECT_SEAT
        || text(&body["targetSeatId"]) != PUBLISH_TARGET
        || body["confirm"] != "PUBLISH"
        || body["previewToken"]
            .as_str()
            .is_none_or(|token| token.len() != 64)
    {
        return Err(AppError::bad(
            "เปิด Preview สำหรับ Seat 90 แล้วพิมพ์ PUBLISH เพื่อยืนยัน",
        ));
    }
    publish_internal(state, auth, info, body, true, true).await
}

fn preview_token(
    auth: &Auth,
    current: &Value,
    payload: &Value,
    versions: &Value,
    plan_version: &Value,
) -> String {
    let snapshot = json!([
        PROJECT_SEAT,
        PUBLISH_TARGET,
        current,
        payload,
        versions,
        plan_version
    ]);
    let hash = Sha256::digest(snapshot.to_string().as_bytes());
    hex::encode(
        Sha256::new()
            .chain_update(hash)
            .chain_update(auth.session_hash.as_bytes())
            .finalize(),
    )
}

type SeatAddress = (i64, String, i64, i64);
type ZoneContents = (i64, i64, Vec<SeatAddress>);

fn active_contents(seat: &Value) -> Option<BTreeMap<String, ZoneContents>> {
    let mut result = BTreeMap::new();
    for zone in seat["zoning"].as_array()? {
        let mut items = Vec::new();
        for item in zone["items"].as_array()? {
            if item["ignore"] == true {
                continue;
            }
            items.push((
                number(&item["idIndex"]),
                text(&item["name"]),
                number(&item["channel"]),
                number(&item["pixelId"]),
            ));
        }
        items.sort_unstable();
        let area = text(&zone["area"]).to_uppercase();
        if area.is_empty()
            || result
                .insert(area, (number(&zone["row"]), number(&zone["column"]), items))
                .is_some()
        {
            return None;
        }
    }
    Some(result)
}

async fn publish_internal(
    state: AppState,
    auth: Auth,
    info: RequestInfo,
    body: Value,
    target_preview: bool,
    target_publish: bool,
) -> ApiResult<Json<Value>> {
    let new_target = target_preview && body["mode"] == "new";
    let seat = if new_target {
        "0".into()
    } else {
        text(
            &body[if target_preview {
                "targetSeatId"
            } else {
                "seat_id"
            }],
        )
    };
    let source = if target_preview {
        text(&body["sourceSeatId"])
    } else {
        seat.clone()
    };
    if seat.is_empty() {
        return Err(AppError::bad("กรุณาระบุ Seat ID"));
    }
    if !new_target && seat.parse::<i64>().ok().is_none_or(|id| id <= 0) {
        return Err(AppError::bad(
            "งานภายในยังไม่ได้เชื่อม Seat ของระบบเดิม กรุณาจัดผังในแอปก่อน",
        ));
    }
    let dry = !target_publish && (target_preview || body["dry_run"] == true);
    let tx = begin(&state, &auth, &info).await?;
    // The entire publish is based on one locked workspace revision.
    let locked = zones::Entity::find()
        .filter(zones::Column::SeatId.eq(&source))
        .order_by_asc(zones::Column::Id)
        .lock_exclusive()
        .all(&tx)
        .await?;
    if locked.is_empty() {
        return Err(AppError::bad("ไม่พบโซนของ Seat นี้"));
    }
    let can_publish_target = target_preview
        && !new_target
        && source == PROJECT_SEAT
        && seat == PUBLISH_TARGET
        && locked.iter().all(|row| {
            let project = &row.zone_data["project"];
            project["id"] == PROJECT_SEAT
                && text(&project["upstreamTargetSeatId"]) == PUBLISH_TARGET
        });
    if target_publish && !can_publish_target {
        return Err(AppError::conflict(
            "ผูกงานทั้งหมดกับ Seat 90 แล้วสร้าง Preview ใหม่",
        ));
    }
    if !dry {
        if body["confirm"] != "PUBLISH" {
            return Err(AppError::bad("กรุณา Preview และยืนยัน PUBLISH ก่อนส่ง"));
        }
        for row in &locked {
            if body["baseVersions"]
                .get(row.id.to_string())
                .is_none_or(|v| number(v) != i64::from(row.version.unwrap_or(1)))
            {
                return Err(AppError::conflict(
                    "ข้อมูลเปลี่ยนหลัง Preview กรุณา Preview ใหม่ก่อน Publish",
                ));
            }
            seat_db::unlocked(&tx, &state, &auth, row, None).await?;
        }
    }
    // Fail closed if current upstream metadata cannot be read; never create a new seat accidentally.
    let current = if new_target {
        let name = text(&body["name"]);
        if name.trim().is_empty() || name.chars().count() > 160 {
            return Err(AppError::bad("ระบุชื่อ Seat ใหม่"));
        }
        json!({"name":name.trim(),"model":null,"zoning":[],"image":"","brunCount":1,"brunItems":"[{\"value\":1,\"title\":\"A1\"}]"})
    } else {
        get(&state, "/seat/getOne", &[("id", &seat)]).await?
    };
    let current = if current.get("data").is_some() {
        &current["data"]
    } else {
        &current
    };
    if target_preview
        && !new_target
        && (number(&current["model"]["ID"]) != seat.parse::<i64>().unwrap()
            || !current["zoning"].is_array())
    {
        return Err(AppError::bad(
            "ข้อมูล Seat ปลายทางไม่ครบหรือ ID ไม่ตรง กรุณาเลือกใหม่",
        ));
    }
    let mut rows = locked;
    let mut pixel_summary = Value::Null;
    if target_preview {
        let plan = controller_plans::Entity::find_by_id(source.clone())
            .lock_shared()
            .one(&tx)
            .await?
            .ok_or_else(|| AppError::bad("บันทึกแผน Controller ให้ทีมก่อนสร้าง Pixel Preview"))?;
        let (allocated, summary) = pixel_stage::allocate(rows, &plan)?;
        rows = allocated;
        pixel_summary = summary;
    }
    rows.sort_by_key(|r| (number(&r.zone_data["tabOrder"]), r.id));
    let mut zoning = Vec::new();
    let mut total = 0usize;
    let mut all_pixels = Vec::new();
    for (row_order, row) in rows.iter().enumerate() {
        let zd = &row.zone_data;
        let existing = current["zoning"].as_array().and_then(|zs| {
            zs.iter()
                .find(|z| text(&z["area"]).eq_ignore_ascii_case(&row.area))
        });
        let own = !target_preview
            && zd
                .get("seatId")
                .is_none_or(|id| number(id) == seat.parse::<i64>().unwrap_or(0));
        let model = if target_preview {
            existing
                .filter(|z| z["model"].is_object())
                .map(|z| z["model"].clone())
                .unwrap_or(Value::Null)
        } else if own {
            zd["model"].clone()
        } else {
            Value::Null
        };
        let zone_id = number(&model["ID"]);
        let raw = zd["items"].as_array().cloned().unwrap_or_default();
        let mut seen = HashSet::new();
        let mut items = Vec::new();
        for item in raw {
            let idx = number(if target_preview {
                item.get("pos").unwrap_or(&item["idIndex"])
            } else {
                &item["idIndex"]
            });
            if !seen.insert(idx) {
                if target_preview {
                    return Err(AppError::bad("ตำแหน่งที่นั่งซ้ำ ไม่สามารถสร้าง Payload ได้"));
                }
                continue;
            }
            let ignored = item["ignore"] == true || item["status"] == "removed";
            let mut converted = json!({"zoningId":if target_preview{zone_id}else if own{item.get("zoningId").map(number).unwrap_or(zone_id)}else{0},"channel":if ignored{0}else{number(&item["channel"])},"name":text(&item["name"]),"pixelId":if ignored{0}else{number(&item["pixelId"])},"ignore":ignored,"idIndex":idx});
            if own && item["model"].is_object() {
                converted["model"] = item["model"].clone();
            }
            items.push(converted);
        }
        items.sort_by_key(|v| number(&v["idIndex"]));
        total += items.iter().filter(|v| v["ignore"] != true).count();
        all_pixels.extend(items.iter().cloned());
        let existing = current["zoning"].as_array().and_then(|zs| {
            zs.iter()
                .find(|z| text(&z["area"]).eq_ignore_ascii_case(&row.area))
        });
        let channels = zd["channelsString"]
            .as_str()
            .filter(|s| !s.is_empty() && *s != "[]")
            .map(str::to_owned)
            .or_else(|| {
                zd["channels"]
                    .as_array()
                    .filter(|a| !a.is_empty())
                    .map(|a| json!(a).to_string())
            })
            .or_else(|| {
                existing
                    .and_then(|z| z["channelsString"].as_str())
                    .map(str::to_owned)
            })
            .unwrap_or("[]".into());
        let ignored: HashSet<_> = items
            .iter()
            .filter(|i| i["ignore"] == true)
            .map(|i| number(&i["pixelId"]))
            .collect();
        let mut zone = json!({"area":row.area.to_uppercase(),"isHorizontal":zd["isHorizontal"]!=false,
            "row":number(&zd["row"]),"column":number(&zd["column"]),"burnId":number(&zd["burnId"]),"seatId":seat.parse::<i64>().unwrap_or(0),"order":row_order,
            "columnType":number(&zd["columnType"]),"rowType":number(&zd["rowType"]),"rowFixedValue":text(&zd["rowFixedValue"]),"columnFixedValue":text(&zd["columnFixedValue"]),
            "channelsString":channels,"seatCount":items.iter().filter(|i|i["ignore"]!=true).count(),"idCount":items.len().saturating_sub(ignored.len()),"channelCount":number(&zd["channelCount"]),"items":items});
        if model.is_object() {
            zone["model"] = model;
        }
        zoning.push(zone);
    }
    let ignored: HashSet<_> = all_pixels
        .iter()
        .filter(|i| i["ignore"] == true)
        .map(|i| number(&i["pixelId"]))
        .collect();
    let model = if target_preview {
        &current["model"]
    } else {
        body.get("model")
            .filter(|m| m.is_object())
            .unwrap_or(&current["model"])
    };
    if !dry && !model.is_object() {
        return Err(AppError::bad(
            "ไม่พบ model ของ Seat เดิม จึงหยุด Publish เพื่อป้องกันการสร้าง Seat ซ้ำ",
        ));
    }
    let mut payload = json!({"ID":seat.parse::<i64>().map_err(|_|AppError::bad("Seat ID ต้องเป็นตัวเลข"))?,"seatCount":total,"idCount":current.get("idCount").filter(|v|v.is_number()).cloned().unwrap_or(json!(all_pixels.len().saturating_sub(ignored.len()))),
        "zoning":zoning,"brunCount":body.get("brunCount").filter(|v|number(v)>0).or_else(||current.get("brunCount")).cloned().unwrap_or(json!(1)),"image":current.get("image").cloned().unwrap_or(json!("")),
        "name":body.get("name").filter(|v|!text(v).is_empty()).or_else(||current.get("name")).cloned().unwrap_or(json!("")),"model":model,
        "brunItems":current.get("brunItems").cloned().unwrap_or(json!("[{\"value\":1,\"title\":\"A1\"}]")),"maxChannel":body.get("maxChannel").filter(|v|number(v)>0).or_else(||current.get("maxChannel")).cloned().unwrap_or(json!(2))});
    let mut comparison = json!({});
    if target_preview {
        if total as i64 != number(&pixel_summary["seatCount"]) {
            return Err(AppError::bad("จำนวนที่นั่งใน Payload ไม่ตรงกับแผน Pixel"));
        }
        payload["brunCount"] = current.get("brunCount").cloned().unwrap_or(json!(1));
        payload["name"] = current["name"].clone();
        payload["idCount"] = json!(total);
        let range_count: i64 = rows
            .iter()
            .map(|r| number(&r.zone_data["channelCount"]))
            .sum();
        let max_channel = all_pixels
            .iter()
            .map(|i| number(&i["channel"]))
            .max()
            .unwrap_or(1);
        payload["maxChannel"] = json!(range_count.max(max_channel));
        let old = current["zoning"].as_array().unwrap();
        let incoming: HashSet<_> = rows.iter().map(|r| r.area.to_uppercase()).collect();
        let previous: HashSet<_> = old
            .iter()
            .map(|z| text(&z["area"]).to_uppercase())
            .collect();
        comparison = json!({"added":incoming.difference(&previous).collect::<Vec<_>>(),"replaced":incoming.intersection(&previous).collect::<Vec<_>>(),"removed":previous.difference(&incoming).collect::<Vec<_>>(),"targetZoneCount":old.len(),"targetName":current["name"]});
    }
    let versions: Value = rows
        .iter()
        .map(|r| (r.id.to_string(), json!(r.version.unwrap_or(1))))
        .collect::<serde_json::Map<_, _>>()
        .into();
    let modified: Vec<_> = rows
        .iter()
        .filter(|r| r.status.as_deref() != Some("posted"))
        .map(|r| &r.area)
        .collect();
    let unchanged: Vec<_> = rows
        .iter()
        .filter(|r| r.status.as_deref() == Some("posted"))
        .map(|r| &r.area)
        .collect();
    let token = can_publish_target.then(|| {
        preview_token(
            &auth,
            current,
            &payload,
            &versions,
            &pixel_summary["controllerVersion"],
        )
    });
    if target_publish && token.as_deref() != body["previewToken"].as_str() {
        return Err(AppError::conflict(
            "ข้อมูลที่นั่ง แผน Controller หรือ Seat 90 เปลี่ยนหลัง Preview กรุณาตรวจใหม่",
        ));
    }
    if dry {
        tx.commit().await?;
        return Ok(Json(
            json!({"success":false,"dryRun":true,"publishAllowed":!target_preview || can_publish_target,"previewToken":token,"mode":if new_target{"new"}else{"existing"},"sourceSeatId":source,"targetSeatId":seat,"sentBody":payload,"modifiedAreas":modified,"unchangedAreas":unchanged,"baseVersions":versions,"pixelPlan":pixel_summary,"comparison":comparison,"controllerPositionsSent":false}),
        ));
    }
    if target_publish {
        login_upstream(&state).await?;
    }
    // The target backup stays available even if the remote request times out or local commit fails.
    let safety = if target_publish {
        history::snapshot(&state.db, "ก่อน Publish Seat 90", &auth.user.username).await?
    } else {
        history::snapshot(&tx, "ก่อน Publish ระบบเดิม", &auth.user.username).await?
    };
    audit(
        &state.db,
        Some(&auth),
        &info,
        "publish.attempt",
        json!({"seatId":seat,"sourceSeatId":source,"zones":rows.len(),"backupId":safety.id.to_string()}),
    )
    .await?;
    let response = state
        .upstream
        .post(format!("{}/seat/save", state.api_base))
        .header("languagecode", "en")
        .json(&payload)
        .send()
        .await;
    let (status, accepted, result) = if target_publish {
        match response {
            Ok(response) => (
                response.status().as_u16(),
                response.status().is_success(),
                Value::Null,
            ),
            Err(_) => (0, false, Value::Null),
        }
    } else {
        let response = response?;
        (
            response.status().as_u16(),
            response.status().is_success(),
            response.json().await?,
        )
    };
    let success = if target_publish {
        let readback = get(&state, "/seat/getOne", &[("id", &seat)]).await;
        let expected = active_contents(&payload);
        readback.as_ref().is_ok_and(|document| {
            let remote = document.get("data").unwrap_or(document);
            number(&remote["model"]["ID"]) == 90
                && expected.is_some()
                && active_contents(remote) == expected
        })
    } else {
        accepted
    };
    // No automatic POST retry: external writes cannot be rolled back by PostgreSQL.
    if success {
        for row in &rows {
            let mut model: zones::ActiveModel = row.clone().into();
            if target_publish {
                model.zone_data = Set(row.zone_data.clone());
                model.version = Set(Some(row.version.unwrap_or(1) + 1));
            }
            model.status = Set(Some("posted".into()));
            model.updated_at = Set(Some(Utc::now().naive_utc()));
            model.update(&tx).await?;
        }
    }
    audit(
        &tx,
        Some(&auth),
        &info,
        "publish.result",
        json!({"seatId":seat,"sourceSeatId":source,"status":status,"success":success,"upstreamAccepted":accepted,"backupId":safety.id.to_string()}),
    )
    .await?;
    tx.commit().await?;
    if success || !target_publish {
        broadcast(&state, "workspace_reset", json!({}));
    }
    Ok(Json(
        json!({"success":success,"targetSeatId":seat,"zoneCount":rows.len(),"seatCount":total,"apiStatus":status,"apiResponse":result,"sentBody":payload,"modifiedAreas":modified,"unchangedAreas":unchanged,"safetyBackupId":safety.id.to_string()}),
    ))
}

async fn copy_preview(state: &AppState, body: &Value) -> ApiResult<Json<Value>> {
    let id = text(&body["templateSeatId"]);
    let name = text(&body["name"]);
    if id.parse::<i64>().ok().is_none_or(|n| n <= 0)
        || name.trim().is_empty()
        || name.chars().count() > 160
    {
        return Err(AppError::bad("เลือก Seat ต้นแบบและระบุชื่อใหม่"));
    }
    let data = get(state, "/seat/getOne", &[("id", &id)]).await?;
    let data = data.get("data").unwrap_or(&data);
    if number(&data["model"]["ID"]) != id.parse::<i64>().unwrap() || !data["zoning"].is_array() {
        return Err(AppError::bad("Seat ต้นแบบไม่ถูกต้อง"));
    }
    let mut zoning = Vec::new();
    let mut total = 0;
    let mut assignments = Vec::new();
    for source in data["zoning"].as_array().unwrap() {
        let mut zone = serde_json::Map::new();
        for key in [
            "area",
            "isHorizontal",
            "row",
            "column",
            "burnId",
            "order",
            "columnType",
            "rowType",
            "rowFixedValue",
            "columnFixedValue",
            "channelsString",
            "channelCount",
        ] {
            if let Some(v) = source.get(key) {
                zone.insert(key.into(), v.clone());
            }
        }
        zone.insert("seatId".into(), json!(0));
        let mut items = Vec::new();
        for item in source["items"]
            .as_array()
            .ok_or_else(|| AppError::bad("ต้นแบบขาดข้อมูลที่นั่ง"))?
        {
            let ignored = item["ignore"] == true;
            let channel = if ignored { 0 } else { number(&item["channel"]) };
            let pixel = if ignored { 0 } else { number(&item["pixelId"]) };
            if !ignored {
                total += 1;
                assignments.push(json!({"area":source["area"],"name":item["name"],"itemKey":item["idIndex"],"channel":channel,"pixelId":pixel,"controllerId":format!("CH-{channel}")}));
            }
            items.push(json!({"zoningId":0,"channel":channel,"pixelId":pixel,"name":item["name"],"idIndex":item["idIndex"],"ignore":ignored}));
        }
        zone.insert(
            "seatCount".into(),
            json!(items.iter().filter(|i| i["ignore"] != true).count()),
        );
        zone.insert("idCount".into(), json!(items.len()));
        zone.insert("items".into(), json!(items));
        zoning.push(Value::Object(zone));
    }
    let payload = json!({"ID":0,"model":null,"name":name.trim(),"zoning":zoning,"seatCount":total,"idCount":total,"image":data["image"],"brunCount":data["brunCount"],"brunItems":data["brunItems"],"maxChannel":data["maxChannel"]});
    Ok(Json(
        json!({"dryRun":true,"publishAllowed":false,"mode":"copy","sourceSeatId":id,"targetSeatId":"0","sentBody":payload,"baseVersions":{},"pixelPlan":{"controllers":[],"assignments":assignments,"seatCount":total,"copiedPixels":true},"comparison":{"added":[],"replaced":[],"removed":[],"targetZoneCount":0,"targetName":name.trim()},"controllerPositionsSent":false}),
    ))
}

pub async fn create_target(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    admin(&auth)?;
    let name = text(&body["name"]).trim().to_string();
    if name.is_empty() || name.chars().count() > 160 || body["confirm"] != "CREATE_EMPTY_SEAT" {
        return Err(AppError::bad("ระบุชื่อและยืนยันการสร้าง Seat ว่าง"));
    }
    let guard = begin(&state, &auth, &info).await?;
    guard
        .query_one(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
            [format!("create-empty-seat:{name}").into()],
        ))
        .await?;
    let listing = get(&state, "/seat/list", &[("isShowAll", "1")]).await?;
    let list = listing
        .as_array()
        .or_else(|| listing["result"].as_array())
        .ok_or_else(|| AppError::bad("อ่านรายการ Seat ไม่สำเร็จ"))?;
    if list.iter().any(|s| text(&s["name"]).trim() == name) {
        return Err(AppError::conflict(
            "มี Seat ชื่อนี้แล้ว กรุณาเลือกจากรายการก่อนสร้างซ้ำ",
        ));
    }
    login_upstream(&state).await?;
    audit(
        &state.db,
        Some(&auth),
        &info,
        "upstream.empty_seat.attempt",
        json!({"name":name}),
    )
    .await?;
    let payload = json!({"ID":0,"name":name,"model":null,"zoning":[],"seatCount":0,"idCount":0,"maxChannel":80,"brunCount":1,"image":"","brunItems":"[{\"value\":1,\"title\":\"A1\"}]"});
    let response = state
        .upstream
        .post(format!("{}/seat/save", state.api_base))
        .header("languagecode", "en")
        .json(&payload)
        .send()
        .await?;
    if !response.status().is_success() {
        return Err(AppError::bad(
            "สร้าง Seat ว่างไม่สำเร็จ กรุณาตรวจรายการก่อนลองใหม่",
        ));
    }
    let result: Value = response.json().await.unwrap_or(Value::Null);
    let mut id = number(result.get("ID").unwrap_or(&result["data"]["ID"]));
    // Some upstream versions create successfully but return ID 0/no ID. Discover
    // the single newly-listed name instead of retrying the consequential POST.
    if id <= 0 {
        let after = get(&state, "/seat/list", &[("isShowAll", "1")]).await?;
        let after = after
            .as_array()
            .or_else(|| after["result"].as_array())
            .ok_or_else(|| AppError::bad("สร้างแล้ว แต่อ่านรายการเพื่อตรวจสอบไม่ได้ กรุณาตรวจเว็บเดิม"))?;
        let candidates: Vec<_> = after
            .iter()
            .filter(|s| text(&s["name"]).trim() == name)
            .map(|s| {
                s.get("model")
                    .map(|m| number(&m["ID"]))
                    .unwrap_or_else(|| number(&s["ID"]))
            })
            .filter(|v| *v > 0)
            .collect();
        if candidates.len() == 1 {
            id = candidates[0];
        }
    }
    if id <= 0 {
        return Err(AppError::bad(
            "เว็บเดิมไม่คืน Seat ID กรุณารีเฟรชรายการเพื่อตรวจสอบ ห้ามสร้างซ้ำทันที",
        ));
    }
    let created = get(&state, "/seat/getOne", &[("id", &id.to_string())]).await?;
    let created = created.get("data").unwrap_or(&created);
    if number(&created["model"]["ID"]) != id
        || created["name"] != name
        || created["zoning"].as_array().is_none_or(|v| !v.is_empty())
        || number(&created["seatCount"]) != 0
    {
        return Err(AppError::bad("สร้างแล้วแต่ข้อมูลตรวจสอบไม่ตรง กรุณาตรวจบนเว็บเดิม"));
    }
    audit(
        &state.db,
        Some(&auth),
        &info,
        "upstream.empty_seat.created",
        json!({"id":id,"name":name,"zones":0}),
    )
    .await?;
    guard.commit().await?;
    Ok(Json(json!({"id":id,"name":name,"empty":true})))
}
