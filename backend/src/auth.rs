use crate::{
    core::*,
    entities::{sessions, users},
};
use argon2::{
    Argon2, PasswordHasher, PasswordVerifier,
    password_hash::{PasswordHash, SaltString},
};
use axum::{
    Extension, Json,
    extract::{ConnectInfo, Path, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
};
use chrono::{Duration, Utc};
use rand::{RngCore, rngs::OsRng};
use sea_orm::{ConnectionTrait, DbBackend, Set, Statement, entity::*, query::*};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

pub fn hash_token(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}
fn cookie_hash(headers: &HeaderMap) -> Option<String> {
    let value = headers.get("cookie")?.to_str().ok()?;
    let token = value
        .split(';')
        .find_map(|s| s.trim().strip_prefix("seat_session="))?;
    if token.len() != 64 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some(hash_token(token))
}
pub async fn authenticate(state: &AppState, hash: &str) -> ApiResult<Option<Auth>> {
    let session = sessions::Entity::find_by_id(hash)
        .filter(sessions::Column::ExpiresAt.gt(Utc::now()))
        .one(&state.db)
        .await?;
    if let Some(session) = session
        && let Some(user) = users::Entity::find_by_id(session.user_id)
            .filter(users::Column::Active.eq(true))
            .one(&state.db)
            .await?
    {
        return Ok(Some(Auth {
            user,
            session_hash: hash.into(),
        }));
    }
    Ok(None)
}
pub async fn middleware(State(state): State<AppState>, mut req: Request, next: Next) -> Response {
    let path = req.uri().path().to_owned();
    let method = req.method().clone();
    let info = RequestInfo {
        id: uuid::Uuid::new_v4().to_string(),
        ip: req
            .extensions()
            .get::<ConnectInfo<std::net::SocketAddr>>()
            .map(|v| v.0.ip().to_string())
            .unwrap_or("local".into()),
        action: format!("{method} {path}"),
    };
    let mut actor = None;
    if path.starts_with("/api/") {
        if !matches!(method.as_str(), "GET" | "HEAD" | "OPTIONS") {
            let content = req
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            let host = req
                .headers()
                .get("host")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            let origin_ok = req
                .headers()
                .get("origin")
                .map(|v| {
                    v.to_str()
                        .ok()
                        .and_then(|s| url::Url::parse(s).ok())
                        .map(|url| {
                            url[url::Position::BeforeHost..url::Position::AfterPort] == *host
                        })
                        .unwrap_or(false)
                })
                .unwrap_or(true);
            if !content
                .split(';')
                .next()
                .unwrap_or("")
                .eq_ignore_ascii_case("application/json")
                || !origin_ok
                || req
                    .headers()
                    .get("sec-fetch-site")
                    .is_some_and(|v| v == "cross-site")
            {
                return AppError(StatusCode::FORBIDDEN, "คำขอไม่ถูกต้อง กรุณาเปิดจากหน้าแอป".into())
                    .into_response();
            }
        }
        let public = matches!(
            path.as_str(),
            "/api/auth/status" | "/api/auth/setup" | "/api/auth/login" | "/api/health"
        );
        if !public {
            let result = if let Some(hash) = cookie_hash(req.headers()) {
                authenticate(&state, &hash).await
            } else {
                Ok(None)
            };
            match result {
                Ok(Some(auth)) => {
                    actor = Some(auth.clone());
                    req.extensions_mut().insert(auth);
                }
                Ok(None) => {
                    return AppError(StatusCode::UNAUTHORIZED, "กรุณาเข้าสู่ระบบ".into())
                        .into_response();
                }
                Err(error) => return error.into_response(),
            }
        }
    }
    req.extensions_mut().insert(info.clone());
    let mut response = next.run(req).await;
    if path.starts_with("/api/") {
        response
            .headers_mut()
            .insert("cache-control", HeaderValue::from_static("no-store"));
        if !matches!(method.as_str(), "GET" | "HEAD" | "OPTIONS")
            && !path.starts_with("/api/auth/")
            && let Err(error) = audit(
                &state.db,
                actor.as_ref(),
                &info,
                "request.completed",
                json!({"method":method.as_str(),"path":path,"status":response.status().as_u16()}),
            )
            .await
        {
            tracing::error!("request audit failed: {:?}", error);
        }
    }
    response.headers_mut().insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    response
        .headers_mut()
        .insert("x-frame-options", HeaderValue::from_static("DENY"));
    response
        .headers_mut()
        .insert("referrer-policy", HeaderValue::from_static("same-origin"));
    response
}
pub async fn hash_password(password: String) -> ApiResult<String> {
    tokio::task::spawn_blocking(move || {
        let salt = SaltString::generate(&mut OsRng);
        Argon2::default()
            .hash_password(password.as_bytes(), &salt)
            .map(|h| h.to_string())
            .map_err(|_| AppError::bad("ไม่สามารถสร้างรหัสผ่านได้"))
    })
    .await
    .map_err(|_| AppError::bad("ไม่สามารถสร้างรหัสผ่านได้"))?
}
async fn verify(password: String, hash: Option<String>) -> ApiResult<bool> {
    tokio::task::spawn_blocking(move || {
        if let Some(hash) = hash {
            PasswordHash::new(&hash).ok().is_some_and(|h| {
                Argon2::default()
                    .verify_password(password.as_bytes(), &h)
                    .is_ok()
            })
        } else {
            let _ = Argon2::default()
                .hash_password(password.as_bytes(), &SaltString::generate(&mut OsRng));
            false
        }
    })
    .await
    .map_err(|_| AppError::bad("ตรวจสอบรหัสผ่านไม่สำเร็จ"))
}
pub fn credentials(body: &Value, creating: bool) -> ApiResult<(String, String)> {
    let username = text(&body["username"]).trim().to_ascii_lowercase();
    let password = body["password"].as_str().unwrap_or("").to_owned();
    if !(3..=64).contains(&username.len())
        || !username
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_.-".contains(&b))
        || password.len() > 512
        || password.chars().count() > 128
        || (creating && password.chars().count() < 10)
    {
        return Err(AppError::bad(
            "ชื่อบัญชีใช้ a-z, 0-9, _ . - จำนวน 3–64 ตัว และรหัสผ่าน 10–128 ตัว",
        ));
    }
    Ok((username, password))
}
async fn limit(state: &AppState, info: &RequestInfo) -> ApiResult<()> {
    let mut attempts = state.attempts.lock().await;
    let now = std::time::Instant::now();
    attempts.retain(|_, (_, until)| *until > now);
    let entry = attempts
        .entry(info.ip.clone())
        .or_insert((0, now + std::time::Duration::from_secs(900)));
    entry.0 += 1;
    if entry.0 > 20 {
        return Err(AppError(
            StatusCode::TOO_MANY_REQUESTS,
            "ลองเข้าสู่ระบบบ่อยเกินไป กรุณารอ 15 นาที".into(),
        ));
    }
    Ok(())
}
fn cookie(state: &AppState, token: &str, age: i64) -> HeaderValue {
    HeaderValue::from_str(&format!(
        "seat_session={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={age}{}",
        if state.secure_cookie { "; Secure" } else { "" }
    ))
    .unwrap()
}
async fn session(state: &AppState, user: &users::Model) -> ApiResult<HeaderValue> {
    let mut random = [0u8; 32];
    OsRng.fill_bytes(&mut random);
    let token = hex::encode(random);
    sessions::Entity::delete_many()
        .filter(sessions::Column::ExpiresAt.lt(Utc::now()))
        .exec(&state.db)
        .await?;
    sessions::ActiveModel {
        token_hash: Set(hash_token(&token)),
        user_id: Set(user.id),
        expires_at: Set(Utc::now() + Duration::hours(12)),
        ..Default::default()
    }
    .insert(&state.db)
    .await?;
    Ok(cookie(state, &token, 43200))
}
pub async fn status(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    Ok(Json(
        json!({"setupRequired":users::Entity::find().one(&state.db).await?.is_none()}),
    ))
}
pub async fn setup(
    State(state): State<AppState>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Response> {
    limit(&state, &info).await?;
    let (username, password) = credentials(&body, true)?;
    let hash = hash_password(password).await?;
    use sea_orm::TransactionTrait;
    let tx = state.db.begin().await?;
    tx.query_one(Statement::from_string(
        DbBackend::Postgres,
        "SELECT pg_advisory_xact_lock(71202501)".to_owned(),
    ))
    .await?;
    if users::Entity::find().one(&tx).await?.is_some() {
        return Err(AppError::conflict("ตั้งค่าผู้ดูแลแล้ว กรุณาเข้าสู่ระบบ"));
    }
    let display = text(&body["display_name"])
        .trim()
        .chars()
        .take(100)
        .collect::<String>();
    let user = users::ActiveModel {
        username: Set(username.clone()),
        display_name: Set(if display.is_empty() {
            username
        } else {
            display
        }),
        password_hash: Set(hash),
        role: Set("admin".into()),
        active: Set(true),
        ..Default::default()
    }
    .insert(&tx)
    .await?;
    let auth = Auth {
        user: user.clone(),
        session_hash: String::new(),
    };
    audit(&tx, Some(&auth), &info, "auth.setup", json!({})).await?;
    tx.commit().await?;
    let set_cookie = session(&state, &user).await?;
    state.attempts.lock().await.remove(&info.ip);
    Ok((
        StatusCode::CREATED,
        [("set-cookie", set_cookie)],
        Json(json!({"user":user})),
    )
        .into_response())
}
pub async fn login(
    State(state): State<AppState>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Response> {
    limit(&state, &info).await?;
    let (username, password) = credentials(&body, false)?;
    let user = users::Entity::find()
        .filter(users::Column::Username.eq(&username))
        .one(&state.db)
        .await?;
    let valid = verify(password, user.as_ref().map(|u| u.password_hash.clone())).await?;
    if !valid || !user.as_ref().is_some_and(|u| u.active) {
        audit(
            &state.db,
            None,
            &info,
            "auth.login_failed",
            json!({"username":username}),
        )
        .await?;
        return Err(AppError(
            StatusCode::UNAUTHORIZED,
            "ชื่อบัญชีหรือรหัสผ่านไม่ถูกต้อง".into(),
        ));
    }
    let user = user.unwrap();
    let set_cookie = session(&state, &user).await?;
    audit(
        &state.db,
        Some(&Auth {
            user: user.clone(),
            session_hash: String::new(),
        }),
        &info,
        "auth.login",
        json!({}),
    )
    .await?;
    state.attempts.lock().await.remove(&info.ip);
    Ok(([("set-cookie", set_cookie)], Json(json!({"user":user}))).into_response())
}
pub async fn me(Extension(auth): Extension<Auth>) -> Json<Value> {
    Json(json!({"user":auth.user}))
}
pub async fn logout(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
) -> ApiResult<Response> {
    sessions::Entity::delete_by_id(auth.session_hash.clone())
        .exec(&state.db)
        .await?;
    invalidate_sessions(&state, auth.user.id, Some(&auth.session_hash)).await;
    audit(&state.db, Some(&auth), &info, "auth.logout", json!({})).await?;
    Ok((
        [("set-cookie", cookie(&state, "", 0))],
        Json(json!({"ok":true})),
    )
        .into_response())
}
pub async fn change_password(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Response> {
    let current = text(&body["currentPassword"]);
    if current.len() > 512 || !verify(current, Some(auth.user.password_hash.clone())).await? {
        return Err(AppError::bad("รหัสผ่านเดิมไม่ถูกต้อง"));
    }
    let (_, password) = credentials(
        &json!({"username":auth.user.username,"password":body["password"]}),
        true,
    )?;
    let hash = hash_password(password).await?;
    let tx = begin(&state, &auth, &info).await?;
    let mut model: users::ActiveModel = auth.user.clone().into();
    model.password_hash = Set(hash);
    model.update(&tx).await?;
    sessions::Entity::delete_many()
        .filter(sessions::Column::UserId.eq(auth.user.id))
        .exec(&tx)
        .await?;
    audit(&tx, Some(&auth), &info, "auth.password_changed", json!({})).await?;
    tx.commit().await?;
    invalidate_sessions(&state, auth.user.id, None).await;
    Ok((
        [("set-cookie", cookie(&state, "", 0))],
        Json(json!({"ok":true})),
    )
        .into_response())
}
pub async fn list_users(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
) -> ApiResult<Json<Value>> {
    admin(&auth)?;
    Ok(Json(
        json!({"users":users::Entity::find().order_by_asc(users::Column::Id).all(&state.db).await?}),
    ))
}
pub async fn create_user(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Json(body): Json<Value>,
) -> ApiResult<Response> {
    admin(&auth)?;
    let (username, password) = credentials(&body, true)?;
    let role = text(&body["role"]);
    if !["admin", "editor"].contains(&role.as_str()) {
        return Err(AppError::bad("สิทธิ์ไม่ถูกต้อง"));
    }
    let hash = hash_password(password).await?;
    let tx = begin(&state, &auth, &info).await?;
    if users::Entity::find()
        .filter(users::Column::Username.eq(&username))
        .one(&tx)
        .await?
        .is_some()
    {
        return Err(AppError::conflict("ชื่อบัญชีนี้มีอยู่แล้ว"));
    }
    let display = text(&body["display_name"]);
    let display = if display.is_empty() {
        username.clone()
    } else {
        display.chars().take(100).collect()
    };
    let user = users::ActiveModel {
        username: Set(username),
        display_name: Set(display),
        password_hash: Set(hash),
        role: Set(role),
        active: Set(true),
        ..Default::default()
    }
    .insert(&tx)
    .await?;
    audit(
        &tx,
        Some(&auth),
        &info,
        "user.created",
        json!({"user":user}),
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(json!({"user":user}))).into_response())
}
pub async fn update_user(
    State(state): State<AppState>,
    Extension(auth): Extension<Auth>,
    Extension(info): Extension<RequestInfo>,
    Path(id): Path<i32>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    admin(&auth)?;
    if id == auth.user.id {
        return Err(AppError::bad("ใช้เมนูเปลี่ยนรหัสผ่านสำหรับบัญชีตัวเอง"));
    }
    let role = body.get("role").map(text);
    if role
        .as_ref()
        .is_some_and(|r| !["admin", "editor"].contains(&r.as_str()))
    {
        return Err(AppError::bad("สิทธิ์ไม่ถูกต้อง"));
    }
    if body.get("active").is_some_and(|v| !v.is_boolean()) {
        return Err(AppError::bad("สถานะไม่ถูกต้อง"));
    }
    let hash = if body.get("password").is_some() {
        let (_, p) = credentials(
            &json!({"username":"valid-user","password":body["password"]}),
            true,
        )?;
        Some(hash_password(p).await?)
    } else {
        None
    };
    let tx = begin(&state, &auth, &info).await?;
    tx.query_one(Statement::from_string(
        DbBackend::Postgres,
        "SELECT pg_advisory_xact_lock(71202501)".to_owned(),
    ))
    .await?;
    let user = users::Entity::find_by_id(id)
        .lock_exclusive()
        .one(&tx)
        .await?
        .ok_or_else(AppError::missing)?;
    let mut model: users::ActiveModel = user.into();
    if let Some(role) = role {
        model.role = Set(role);
    }
    if let Some(active) = body["active"].as_bool() {
        model.active = Set(active);
    }
    if let Some(hash) = hash.clone() {
        model.password_hash = Set(hash);
    }
    let user = model.update(&tx).await?;
    if users::Entity::find()
        .filter(users::Column::Role.eq("admin"))
        .filter(users::Column::Active.eq(true))
        .one(&tx)
        .await?
        .is_none()
    {
        return Err(AppError::bad("ต้องมีผู้ดูแลที่ใช้งานได้อย่างน้อย 1 คน"));
    }
    sessions::Entity::delete_many()
        .filter(sessions::Column::UserId.eq(id))
        .exec(&tx)
        .await?;
    audit(
        &tx,
        Some(&auth),
        &info,
        "user.updated",
        json!({"user":user,"passwordReset":hash.is_some()}),
    )
    .await?;
    tx.commit().await?;
    invalidate_sessions(&state, id, None).await;
    Ok(Json(json!({"user":user})))
}
