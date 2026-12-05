use crate::{
    controllers,
    core::*,
    history::{digest, normalize_numbers},
};
use sea_orm::{ConnectionTrait, DbBackend, Statement};
use serde_json::{Value, json};

pub async fn current<C: ConnectionTrait>(db: &C) -> ApiResult<Value> {
    let row = db.query_one(Statement::from_string(DbBackend::Postgres,
        "SELECT jsonb_build_object('plans',COALESCE((SELECT jsonb_agg(p ORDER BY seat_id) FROM controller_plans p),'[]'::jsonb),'zones',COALESCE((SELECT jsonb_agg(jsonb_build_array(id,version) ORDER BY id) FROM seat_zones),'[]'::jsonb)) AS payload".to_owned())).await?.ok_or_else(AppError::missing)?;
    Ok(row.try_get("", "payload")?)
}
pub fn token(file: &Value, current: &Value) -> String {
    digest(&normalize_numbers(
        json!({"checksum":file["checksum"],"version":file["version"],"scope":file["scope"],"current":current}),
    ))
}
pub fn build(file: &Value, current: &Value) -> Value {
    let has_controllers = file["version"] == 2;
    let mut rows = Vec::new();
    let mut settings = Vec::new();
    let mut channel_count = 0;
    let mut position_count = 0;
    let mut added_count = 0;
    let template = controllers::template();
    let current_plans = current["plans"].as_array().unwrap();
    let source_plans = file["controllerPlans"]
        .as_array()
        .filter(|_| has_controllers);
    if let Some(plans) = source_plans {
        for plan in plans {
            let old = current_plans
                .iter()
                .find(|p| p["seat_id"] == plan["seat_id"]);
            settings.push(json!({"seatId":plan["seat_id"],"beforeRadius":old.map(|p|p["data"]["nearRadius"].clone()),"afterRadius":plan["data"]["nearRadius"],"changed":old.is_none_or(|p|p["data"]["nearRadius"].as_f64()!=plan["data"]["nearRadius"].as_f64())}));
            for c in template["controllers"].as_array().unwrap() {
                let id = c["id"].as_str().unwrap();
                let before = old.and_then(|p| p["data"]["overrides"].get(id));
                let after = &plan["data"]["overrides"][id];
                let channel_changed =
                    before.is_none_or(|v| v["channel"].as_i64() != after["channel"].as_i64());
                let position_changed = before.is_none_or(|v| {
                    v["position"]["x"].as_f64() != after["position"]["x"].as_f64()
                        || v["position"]["y"].as_f64() != after["position"]["y"].as_f64()
                });
                if before.is_none() {
                    added_count += 1;
                } else {
                    if channel_changed {
                        channel_count += 1;
                    }
                    if position_changed {
                        position_count += 1;
                    }
                }
                rows.push(json!({"id":id,"seatId":plan["seat_id"],"areas":c["areas"],"before":before,"after":after,"added":before.is_none(),"channelChanged":channel_changed,"positionChanged":position_changed,"changed":channel_changed||position_changed}));
            }
        }
    }
    let changed_count = rows.iter().filter(|r| r["changed"] == true).count();
    let kept_plans = current_plans
        .iter()
        .filter(|p| {
            source_plans.is_none_or(|plans| !plans.iter().any(|s| s["seat_id"] == p["seat_id"]))
        })
        .count();
    json!({"previewToken":token(file,current),"hasControllers":has_controllers,"controllers":rows,"settings":settings,"changedCount":changed_count,"unchangedCount":rows.len()-changed_count,"channelChangedCount":channel_count,"positionChangedCount":position_count,"addedCount":added_count,"keptPlanCount":kept_plans,"controllerPlanCount":source_plans.map_or(0,Vec::len),"controllerRevisionCount":file["controllerRevisions"].as_array().filter(|_|has_controllers).map_or(0,Vec::len)})
}
