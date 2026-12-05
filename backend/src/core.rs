use crate::entities::{logs, users};
use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use sea_orm::{
    ConnectionTrait, DatabaseConnection, DatabaseTransaction, DbBackend, DbErr, Statement,
    TransactionTrait,
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc};
use tokio::sync::{Mutex, RwLock, broadcast};

#[derive(Clone)]
pub struct AppState {
    pub db: DatabaseConnection,
    pub events: broadcast::Sender<(String, Value)>,
    pub presence: Arc<RwLock<HashMap<String, Presence>>>,
    pub attempts: Arc<Mutex<HashMap<String, (u32, std::time::Instant)>>>,
    pub upstream: reqwest::Client,
    pub api_base: String,
    pub secure_cookie: bool,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Presence {
    pub client_id: String,
    pub user: String,
    pub zone: String,
    pub seat_id: String,
    #[serde(skip)]
    pub user_id: i32,
    #[serde(skip)]
    pub session_hash: String,
}
#[derive(Clone)]
pub struct Auth {
    pub user: users::Model,
    pub session_hash: String,
}
#[derive(Clone, Default)]
pub struct RequestInfo {
    pub id: String,
    pub ip: String,
    pub action: String,
}
#[derive(Debug)]
pub struct AppError(pub StatusCode, pub String);
impl std::fmt::Display for AppError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}", self.1)
    }
}
impl std::error::Error for AppError {}
impl AppError {
    pub fn bad(message: &str) -> Self {
        Self(StatusCode::BAD_REQUEST, message.into())
    }
    pub fn forbidden() -> Self {
        Self(StatusCode::FORBIDDEN, "เฉพาะผู้ดูแลระบบ".into())
    }
    pub fn missing() -> Self {
        Self(StatusCode::NOT_FOUND, "ไม่พบข้อมูล".into())
    }
    pub fn conflict(message: &str) -> Self {
        Self(StatusCode::CONFLICT, message.into())
    }
}
impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error":self.1}))).into_response()
    }
}
impl From<DbErr> for AppError {
    fn from(error: DbErr) -> Self {
        tracing::error!("database operation failed: {}", error);
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            "เกิดข้อผิดพลาดในการบันทึกข้อมูล".into(),
        )
    }
}
impl From<reqwest::Error> for AppError {
    fn from(_: reqwest::Error) -> Self {
        Self(StatusCode::BAD_GATEWAY, "ติดต่อ API ระบบเดิมไม่สำเร็จ".into())
    }
}
pub type ApiResult<T> = Result<T, AppError>;
pub fn admin(auth: &Auth) -> ApiResult<()> {
    if auth.user.role != "admin" {
        Err(AppError::forbidden())
    } else {
        Ok(())
    }
}
pub fn number(value: &Value) -> i64 {
    value
        .as_i64()
        .or_else(|| value.as_str().and_then(|s| s.parse().ok()))
        .unwrap_or(0)
}
pub fn text(value: &Value) -> String {
    value.as_str().map(str::to_owned).unwrap_or_else(|| {
        if value.is_number() {
            value.to_string()
        } else {
            String::new()
        }
    })
}
pub async fn begin(
    state: &AppState,
    auth: &Auth,
    info: &RequestInfo,
) -> ApiResult<DatabaseTransaction> {
    let tx = state.db.begin().await?;
    let actor = json!({"id":auth.user.id,"username":auth.user.username,"ip":info.ip,"action":info.action,"requestId":info.id});
    tx.query_one(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "SELECT set_config('seat.actor',$1,true)",
        [actor.to_string().into()],
    ))
    .await?;
    Ok(tx)
}
pub async fn audit<C: ConnectionTrait>(
    db: &C,
    auth: Option<&Auth>,
    info: &RequestInfo,
    action: &str,
    mut details: Value,
) -> ApiResult<()> {
    use sea_orm::{ActiveModelTrait, Set};
    details["ip"] = json!(info.ip);
    details["requestId"] = json!(info.id);
    logs::ActiveModel {
        user_id: Set(auth.map(|a| a.user.id)),
        username: Set(auth
            .map(|a| a.user.username.clone())
            .unwrap_or("anonymous".into())),
        action: Set(action.into()),
        details: Set(details),
        ..Default::default()
    }
    .insert(db)
    .await?;
    Ok(())
}
pub fn broadcast(state: &AppState, event: &str, data: Value) {
    let _ = state.events.send((event.into(), data));
}
pub async fn invalidate_sessions(state: &AppState, user_id: i32, hash: Option<&str>) {
    let mut presence = state.presence.write().await;
    presence.retain(|_, p| {
        if let Some(hash) = hash {
            p.session_hash != hash
        } else {
            p.user_id != user_id
        }
    });
    let users: Vec<_> = presence.values().cloned().collect();
    drop(presence);
    broadcast(state, "presence", json!({"users":users}));
}
