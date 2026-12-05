use crate::{core::*, entities::zones, seats};
use axum::{
    Extension, Json,
    extract::{Path, State},
};
use sea_orm::{entity::*, query::*};
use serde_json::{Value, json};
use std::collections::HashMap;
fn get_str<'a>(data: &'a Value, key: &str, fallback: &'a str) -> &'a str {
    data[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback)
}
fn letter(mut n: i64, mode: &str) -> String {
    if mode == "aa" {
        if n <= 1 {
            return "AA".into();
        }
        n -= 1;
    }
    let mut chars = Vec::new();
    while n > 0 {
        n -= 1;
        chars.push((65 + (n % 26) as u8) as char);
        n /= 26;
    }
    if chars.is_empty() {
        "A".into()
    } else {
        chars.iter().rev().collect()
    }
}
fn letter_num(s: &str) -> i64 {
    s.to_uppercase()
        .bytes()
        .filter(|b| b.is_ascii_uppercase())
        .fold(0, |a, b| {
            a.saturating_mul(26).saturating_add(i64::from(b - 64))
        })
}
pub fn label(area: &str, r: i64, c: i64, rows: i64, cols: i64, cfg: &Value, no: &Value) -> String {
    let mode = get_str(cfg, "rowLetterMode", "a");
    let start = get_str(cfg, "rowStart", "A");
    let offset = if mode == "aa" && start.eq_ignore_ascii_case("AA") {
        1
    } else {
        letter_num(start).max(1)
    };
    let row = match get_str(cfg, "rowFormat", "tb_asc") {
        "tb_desc" => rows - 1 - r,
        "lr_asc" => c,
        "lr_desc" => cols - 1 - c,
        _ => r,
    };
    let col = match get_str(cfg, "colFormat", "lr_asc") {
        "lr_desc" => cols - 1 - c,
        "tb_asc" => r,
        "tb_desc" => rows - 1 - r,
        _ => c,
    };
    get_str(cfg, "labelPattern", "{area},{row},{col}")
        .replace("{area}", area)
        .replace("{row}", &letter(row + offset, mode))
        .replace(
            "{col}",
            &(col + number(&cfg["colStart"]).max(1)).to_string(),
        )
        .replace("{no}", &text(no))
}
fn positions(items: &[Value]) -> Vec<i64> {
    let ids: Vec<_> = items
        .iter()
        .enumerate()
        .map(|(i, v)| v.get("idIndex").map(number).unwrap_or(i as i64))
        .collect();
    let min = ids.iter().min().copied().unwrap_or(0);
    let max = ids.iter().max().copied().unwrap_or(0);
    let contiguous = max - min + 1 == items.len() as i64;
    items
        .iter()
        .enumerate()
        .map(|(i, v)| {
            v.get("pos")
                .map(number)
                .unwrap_or(if contiguous { ids[i] - min } else { i as i64 })
        })
        .collect()
}
fn order(rows: i64, cols: i64, align: &str) -> Vec<i64> {
    let mut values = Vec::new();
    let rs: Vec<_> = if ["ltr_bt", "rtl_bt", "btt", "btt_rl"].contains(&align) {
        (0..rows).rev().collect()
    } else {
        (0..rows).collect()
    };
    let cs: Vec<_> = if ["rtl", "rtl_bt", "ttb_rl", "btt_rl"].contains(&align) {
        (0..cols).rev().collect()
    } else {
        (0..cols).collect()
    };
    if ["ttb", "btt", "ttb_rl", "btt_rl"].contains(&align) {
        for c in &cs {
            for r in &rs {
                values.push(r * cols + c);
            }
        }
    } else {
        for r in &rs {
            for c in &cs {
                values.push(r * cols + c);
            }
        }
    }
    values
}
pub async fn regenerate(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Path(id): Path<i32>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let rows = number(&body["row"]);
    let cols = number(&body["column"]);
    if rows <= 0 || cols <= 0 || rows > 5000 || cols > 5000 || rows * cols > 500000 {
        return Err(AppError::bad("ขนาดกริดต้องมี 1–500,000 ช่อง"));
    }
    let tx = begin(&state, &auth, &info).await?;
    let zone = seats::locked_zone(&tx, id, body.get("baseVersion").map(number)).await?;
    seats::unlocked(&tx, &state, &auth, &zone, None).await?;
    let mut data = zone.zone_data.clone();
    let mut cfg = data.clone();
    if let Some(config) = body["config"].as_object() {
        for (k, v) in config {
            cfg[k] = v.clone();
        }
    }
    let old = data["items"].as_array().cloned().unwrap_or_default();
    let old_cols = number(&data["column"]).max(1);
    let old_positions = positions(&old);
    let old_map: HashMap<_, _> = old_positions
        .iter()
        .enumerate()
        .map(|(i, p)| ((p / old_cols, p % old_cols), &old[i]))
        .collect();
    let mut items = Vec::new();
    for r in 0..rows {
        for c in 0..cols {
            let mut item = old_map.get(&(r, c)).map(|v| (*v).clone()).unwrap_or(
                json!({"seatNo":null,"status":"free","channel":0,"pixelId":0,"ignore":false}),
            );
            item["idIndex"] = json!(r * cols + c);
            item.as_object_mut().unwrap().remove("pos");
            item["name"] = json!(label(&zone.area, r, c, rows, cols, &cfg, &item["seatNo"]));
            items.push(item);
        }
    }
    for key in [
        "rowFormat",
        "colFormat",
        "rowStart",
        "colStart",
        "rowLetterMode",
        "labelPattern",
        "alignment",
        "assignAlignment",
    ] {
        if let Some(value) = cfg.get(key) {
            data[key] = value.clone();
        }
    }
    data["row"] = json!(rows);
    data["column"] = json!(cols);
    data["seatCount"] = json!(items.iter().filter(|it| it["ignore"] != true).count());
    data["items"] = json!(items);
    let row = seats::update_data(&tx, zone, data).await?;
    tx.commit().await?;
    broadcast(&state, "zone_update", json!({"zone":row}));
    Ok(Json(json!({"ok":true,"zone":row,"version":row.version})))
}
pub async fn labels(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let id = number(&body["zoneId"]) as i32;
    let tx = begin(&state, &auth, &info).await?;
    let zone = seats::locked_zone(&tx, id, body.get("baseVersion").map(number)).await?;
    let mut cfg = zone.zone_data.clone();
    if let Some(config) = body["config"].as_object() {
        for (k, v) in config {
            cfg[k] = v.clone();
        }
    }
    let items = zone.zone_data["items"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let pos = positions(&items);
    let cols = number(&zone.zone_data["column"]).max(1);
    let rows = number(&zone.zone_data["row"]).max(1);
    let selected = body["itemKeys"].as_array();
    let updates:Vec<_>=items.iter().enumerate().filter(|(i,it)|selected.is_none_or(|keys|keys.iter().any(|k|text(k)==it.get("idIndex").map(text).unwrap_or(i.to_string())))).map(|(i,it)|json!({"itemKey":it.get("idIndex").cloned().unwrap_or(json!(i)),"patch":{"label":label(&zone.area,pos[i]/cols,pos[i]%cols,rows,cols,&cfg,&it["seatNo"])}})).collect();
    let (row, _) = seats::apply_items(&tx, &state, &auth, zone, &updates).await?;
    tx.commit().await?;
    broadcast(&state, "zone_update", json!({"zone":row}));
    Ok(Json(json!({"ok":true,"zone":row,"version":row.version})))
}
pub async fn running(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let seat = text(&body["seatId"]);
    let tx = begin(&state, &auth, &info).await?;
    // Lock all zones in a stable order, then compute and commit the whole seat atomically.
    let locked = zones::Entity::find()
        .filter(zones::Column::SeatId.eq(&seat))
        .order_by_asc(zones::Column::Id)
        .lock_exclusive()
        .all(&tx)
        .await?;
    if locked.is_empty() {
        return Err(AppError::bad("ไม่พบโซน"));
    }
    let rows = seats::ordered(&tx, Some(&seat)).await?;
    let start = number(&body["start"]).max(1);
    let mut counter = start;
    let mut changed = Vec::new();
    for zone in rows {
        if let Some(version) = body["baseVersions"].get(zone.id.to_string()).map(number)
            && version != i64::from(zone.version.unwrap_or(1))
        {
            return Err(AppError::conflict("มีคนแก้โซนแล้ว กรุณาโหลดใหม่"));
        }
        if body["scope"] == "per_zone" {
            counter = start;
        }
        let mut items = zone.zone_data["items"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        items.sort_by_key(|v| number(&v["idIndex"]));
        let updates:Vec<_>=items.iter().enumerate().map(|(i,it)|{
            let removed=(it["ignore"]==true||it["status"]=="removed")&&body["skipRemoved"]!=false;
            let value=if removed{Value::Null}else{let n=counter;counter+=1;json!(n)};
            json!({"itemKey":it.get("idIndex").cloned().unwrap_or(json!(i)),"patch":{"seatNo":value}})
        }).collect();
        if !updates.is_empty() {
            changed.push(
                seats::apply_items(&tx, &state, &auth, zone, &updates)
                    .await?
                    .0,
            );
        }
    }
    tx.commit().await?;
    broadcast(&state, "workspace_reset", json!({}));
    Ok(Json(
        json!({"ok":true,"updated":changed.len(),"zones":changed}),
    ))
}
pub async fn channels(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Path(id): Path<i32>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let tx = begin(&state, &auth, &info).await?;
    let zone = seats::locked_zone(&tx, id, body.get("baseVersion").map(number)).await?;
    let data = &zone.zone_data;
    let items = data["items"].as_array().cloned().unwrap_or_default();
    let pos = positions(&items);
    let by_pos: HashMap<_, _> = pos.iter().enumerate().map(|(i, p)| (*p, i)).collect();
    let channels = body
        .get("channels")
        .cloned()
        .or_else(|| {
            data.get("channelsString")
                .and_then(|v| serde_json::from_str::<Value>(v.as_str().unwrap_or("")).ok())
        })
        .unwrap_or(json!([]));
    let channels = channels
        .as_array()
        .ok_or_else(|| AppError::bad("ช่วง Channel ไม่ถูกต้อง"))?;
    if channels.is_empty()
        || channels
            .iter()
            .any(|c| number(&c["max"]) < number(&c["min"]) || number(&c["name"]) < 1)
    {
        return Err(AppError::bad("กรุณาระบุช่วง Channel ให้ถูกต้อง"));
    }
    let selected = body["itemKeys"].as_array();
    let mut count = 0;
    let mut updates = Vec::new();
    for p in order(
        number(&data["row"]),
        number(&data["column"]),
        body["align"]
            .as_str()
            .unwrap_or(get_str(data, "alignment", "ltr")),
    ) {
        if let Some(&index) = by_pos.get(&p) {
            let it = &items[index];
            let key = it.get("idIndex").cloned().unwrap_or(json!(index));
            if selected.is_some_and(|keys| !keys.iter().any(|v| text(v) == text(&key))) {
                continue;
            }
            let removed = it["ignore"] == true || it["status"] == "removed";
            let mut ch = 0;
            let mut pixel = 0;
            if !removed {
                let mut offset = count;
                for range in channels {
                    let size = number(&range["max"]) - number(&range["min"]) + 1;
                    if offset < size {
                        ch = number(&range["name"]);
                        pixel = number(&range["min"]) + offset;
                        break;
                    }
                    offset -= size;
                }
                count += 1;
            } else if body["ignoreMode"] == "reserve" {
                count += 1;
            }
            updates.push(json!({"itemKey":key,"patch":{"channel":ch,"pixelId":pixel}}));
        }
    }
    let (row, _) = seats::apply_items(&tx, &state, &auth, zone, &updates).await?;
    tx.commit().await?;
    broadcast(&state, "zone_update", json!({"zone":row}));
    Ok(Json(json!({"ok":true,"zone":row,"version":row.version})))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn labels_match() {
        assert_eq!(letter(27, "a"), "AA");
        assert_eq!(letter(2, "aa"), "A");
        assert_eq!(label("VIP", 1, 2, 4, 8, &json!({}), &json!(9)), "VIP,B,3");
        assert_eq!(order(2, 3, "rtl"), vec![2, 1, 0, 5, 4, 3]);
    }
    #[test]
    fn global_indices_are_local() {
        assert_eq!(
            positions(&[json!({"idIndex":52}), json!({"idIndex":53})]),
            vec![0, 1]
        );
        assert_eq!(positions(&[json!({"idIndex":52,"pos":3})]), vec![3]);
    }
}
