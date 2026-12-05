use crate::{
    controllers,
    core::*,
    entities::{controller_plans as plans, controller_revisions as revisions},
};
use chrono::Utc;
use sea_orm::{DatabaseTransaction, Set, entity::*, query::*};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

pub struct Contents {
    pub plans: Vec<plans::Model>,
    pub revisions: Vec<revisions::Model>,
}

pub fn validate(file: &Value) -> ApiResult<Contents> {
    if file["controllerTemplate"] != controllers::template() {
        return Err(AppError::bad("ต้นแบบ Controller ในไฟล์ไม่ตรงกับระบบ"));
    }
    let mut plans: Vec<plans::Model> = serde_json::from_value(file["controllerPlans"].clone())
        .map_err(|_| AppError::bad("ข้อมูลแผน Controller ไม่ถูกต้อง"))?;
    let mut revisions: Vec<revisions::Model> =
        serde_json::from_value(file["controllerRevisions"].clone())
            .map_err(|_| AppError::bad("ประวัติ Controller ไม่ถูกต้อง"))?;
    if plans.len() > 1000 || revisions.len() > 100000 {
        return Err(AppError::bad("ข้อมูล Controller มากเกินไป"));
    }
    let mut seats = HashSet::new();
    for plan in &mut plans {
        controllers::check_seat(&plan.seat_id)?;
        plan.data = controllers::validate(&plan.data)?;
        if !seats.insert(&plan.seat_id)
            || plan.version <= 0
            || plan.version >= i32::MAX - 2
            || plan.updated_by.is_empty()
            || plan.updated_by.len() > 400
        {
            return Err(AppError::bad("แผน Controller ซ้ำหรือไม่ถูกต้อง"));
        }
    }
    let mut ids = HashMap::new();
    let mut versions = HashSet::new();
    for revision in &mut revisions {
        revision.data = controllers::validate(&revision.data)?;
    }
    for revision in &revisions {
        if uuid::Uuid::parse_str(&revision.id).is_err()
            || revision.id.len() != 36
            || ids.insert(&revision.id, revision).is_some()
            || !versions.insert((&revision.seat_id, revision.version))
            || !seats.contains(&revision.seat_id)
            || revision.version <= 0
            || revision.version >= i32::MAX - 2
            || revision.created_by.is_empty()
            || revision.created_by.len() > 400
            || !matches!(
                revision.action.as_str(),
                "controller_plan.save" | "controller_plan.restore"
            )
        {
            return Err(AppError::bad("ประวัติ Controller ซ้ำหรือไม่ถูกต้อง"));
        }
    }
    for revision in &revisions {
        if let Some(id) = &revision.restored_from {
            let source = ids
                .get(id)
                .ok_or_else(|| AppError::bad("ประวัติ Controller อ้างอิงเวอร์ชันที่ไม่มีในไฟล์"))?;
            if source.seat_id != revision.seat_id || source.version >= revision.version {
                return Err(AppError::bad("ลำดับประวัติ Controller ไม่ถูกต้อง"));
            }
        }
    }
    for plan in &plans {
        let latest = revisions
            .iter()
            .filter(|r| r.seat_id == plan.seat_id)
            .max_by_key(|r| r.version)
            .ok_or_else(|| AppError::bad("ไฟล์ขาดประวัติแผน Controller"))?;
        if latest.version != plan.version
            || latest.data != plan.data
            || latest.created_by != plan.updated_by
            || latest.created_at != plan.updated_at
        {
            return Err(AppError::bad("แผน Controller ไม่ตรงกับประวัติล่าสุด"));
        }
    }
    Ok(Contents { plans, revisions })
}

// The caller locks both Controller tables and writes zones, plans, history and audit
// in one transaction. Keep existing history; remap IDs/versions only on collisions.
pub async fn restore(
    tx: &DatabaseTransaction,
    auth: &Auth,
    info: &RequestInfo,
    contents: &Contents,
) -> ApiResult<Vec<(String, i32)>> {
    let mut updates = Vec::new();
    for source in &contents.plans {
        let old = plans::Entity::find_by_id(source.seat_id.clone())
            .one(tx)
            .await?;
        let existing = revisions::Entity::find()
            .filter(revisions::Column::SeatId.eq(&source.seat_id))
            .all(tx)
            .await?;
        let mut highest = existing
            .iter()
            .map(|r| r.version)
            .chain(old.iter().map(|p| p.version))
            .max()
            .unwrap_or(0);
        if old.is_none() {
            let model: plans::ActiveModel = source.clone().into();
            model.insert(tx).await?;
        }
        let mut id_map: HashMap<String, String> = HashMap::new();
        let mut used_versions: HashSet<i32> = existing.iter().map(|r| r.version).collect();
        let mut incoming: Vec<_> = contents
            .revisions
            .iter()
            .filter(|r| r.seat_id == source.seat_id)
            .collect();
        incoming.sort_by_key(|r| r.version);
        for revision in &incoming {
            let found = revisions::Entity::find_by_id(revision.id.clone())
                .one(tx)
                .await?;
            // Compare the immutable snapshot and actor, allowing a previously remapped version.
            if let Some(ref found) = found
                && found.seat_id == revision.seat_id
                && found.data == revision.data
                && found.created_by == revision.created_by
                && found.created_at == revision.created_at
                && found.action == revision.action
                && found.restored_from
                    == revision
                        .restored_from
                        .as_ref()
                        .map(|id| id_map.get(id).cloned().unwrap_or(id.clone()))
            {
                id_map.insert(revision.id.clone(), found.id.clone());
                continue;
            }
            let mut imported = (*revision).clone();
            if found.is_some() {
                imported.id = uuid::Uuid::new_v4().to_string();
            }
            if used_versions.contains(&imported.version) {
                imported.version = highest
                    .checked_add(1)
                    .ok_or_else(|| AppError::bad("version เกินขอบเขต"))?;
            }
            // A restored_from reference must remain earlier even after version remapping.
            if let Some(parent) = &imported.restored_from {
                imported.restored_from =
                    Some(id_map.get(parent).cloned().unwrap_or(parent.clone()));
                let parent_row =
                    revisions::Entity::find_by_id(imported.restored_from.clone().unwrap())
                        .one(tx)
                        .await?
                        .ok_or_else(AppError::missing)?;
                if imported.version <= parent_row.version {
                    imported.version = highest
                        .checked_add(1)
                        .ok_or_else(|| AppError::bad("version เกินขอบเขต"))?;
                }
            }
            highest = highest.max(imported.version);
            used_versions.insert(imported.version);
            id_map.insert(revision.id.clone(), imported.id.clone());
            let model: revisions::ActiveModel = imported.into();
            model.insert(tx).await?;
        }
        let version = highest
            .checked_add(1)
            .ok_or_else(|| AppError::bad("version เกินขอบเขต"))?;
        let now = Utc::now();
        let current = plans::Entity::find_by_id(source.seat_id.clone())
            .one(tx)
            .await?
            .ok_or_else(AppError::missing)?;
        let mut model: plans::ActiveModel = current.into();
        model.data = Set(source.data.clone());
        model.version = Set(version);
        model.updated_by = Set(auth.user.username.clone());
        model.updated_at = Set(now);
        let saved = model.update(tx).await?;
        let tip = incoming.last().unwrap();
        let restored_from = id_map.get(&tip.id).unwrap().clone();
        revisions::ActiveModel {
            id: Set(uuid::Uuid::new_v4().to_string()),
            seat_id: Set(source.seat_id.clone()),
            version: Set(version),
            data: Set(source.data.clone()),
            created_by: Set(auth.user.username.clone()),
            created_at: Set(now),
            action: Set("controller_plan.restore".into()),
            restored_from: Set(Some(restored_from.clone())),
        }
        .insert(tx)
        .await?;
        controllers::record(
            tx,
            auth,
            info,
            &source.seat_id,
            "controller_plan.restore",
            old.map(|v| json!(v)),
            json!(saved),
            Some(&restored_from),
        )
        .await?;
        updates.push((source.seat_id.clone(), version));
    }
    Ok(updates)
}
