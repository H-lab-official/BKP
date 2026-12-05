mod auth;
mod controller_backup;
mod controllers;
mod core;
mod entities;
mod history;
mod numbering;
mod pixel_stage;
mod realtime;
mod restore_preview;
mod seats;
mod upstream;

use axum::{
    Router,
    extract::DefaultBodyLimit,
    middleware,
    routing::{get, post, put},
};
use core::AppState;
use sea_orm::{
    ConnectionTrait, Database, DatabaseConnection, DbBackend, Statement, TransactionTrait,
};
use std::{collections::HashMap, env, sync::Arc};
use tokio::sync::{Mutex, RwLock, broadcast};
use tower_http::services::{ServeDir, ServeFile};

async fn migrate(db: &DatabaseConnection) -> Result<(), sea_orm::DbErr> {
    let tx = db.begin().await?;
    tx.query_one(Statement::from_string(
        DbBackend::Postgres,
        "SELECT pg_advisory_xact_lock(71202502)".to_owned(),
    ))
    .await?;
    tx.execute_unprepared("CREATE TABLE IF NOT EXISTS app_migrations (version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT NOW())").await?;
    let existing = tx
        .query_one(Statement::from_string(
            DbBackend::Postgres,
            "SELECT version FROM app_migrations WHERE version=1".to_owned(),
        ))
        .await?;
    if existing.is_none() {
        tx.execute_unprepared(include_str!("../migrations/001.sql"))
            .await?;
        tx.execute_unprepared("INSERT INTO app_migrations(version) VALUES(1)")
            .await?;
    }
    let revision = tx
        .query_one(Statement::from_string(
            DbBackend::Postgres,
            "SELECT version FROM app_migrations WHERE version=2".to_owned(),
        ))
        .await?;
    if revision.is_none() {
        tx.execute_unprepared(include_str!("../migrations/002.sql"))
            .await?;
        tx.execute_unprepared("INSERT INTO app_migrations(version) VALUES(2)")
            .await?;
    }
    let controller_revision = tx
        .query_one(Statement::from_string(
            DbBackend::Postgres,
            "SELECT version FROM app_migrations WHERE version=3".to_owned(),
        ))
        .await?;
    if controller_revision.is_none() {
        tx.execute_unprepared(include_str!("../migrations/003.sql"))
            .await?;
        tx.execute_unprepared("INSERT INTO app_migrations(version) VALUES(3)")
            .await?;
    }
    tx.commit().await
}
fn database_url() -> String {
    if let Ok(value) = env::var("DATABASE_URL")
        && !value.trim().is_empty()
    {
        return value;
    }
    let mut url = url::Url::parse("postgresql://localhost/seat_collab").unwrap();
    url.set_username(&env::var("PG_USER").unwrap_or("postgres".into()))
        .expect("invalid PG_USER");
    url.set_password(Some(&env::var("PG_PASSWORD").unwrap_or_default()))
        .expect("invalid PG_PASSWORD");
    url.set_host(Some(&env::var("PG_HOST").unwrap_or("localhost".into())))
        .expect("invalid PG_HOST");
    url.set_port(Some(
        env::var("PG_PORT")
            .unwrap_or("5432".into())
            .parse()
            .expect("invalid PG_PORT"),
    ))
    .expect("invalid PG_PORT");
    url.set_path(&env::var("PG_DATABASE").unwrap_or("seat_collab".into()));
    url.to_string()
}
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(env::var("RUST_LOG").unwrap_or("seat_collab_api=info,warn".into()))
        .init();
    let mut opts = sea_orm::ConnectOptions::new(database_url());
    opts.max_connections(20).sqlx_logging(false);
    let db = Database::connect(opts).await?;
    migrate(&db).await?;
    if env::args().nth(1).as_deref() == Some("--export-backup") {
        let path = env::args()
            .nth(2)
            .ok_or("usage: seat-collab-api --export-backup <file.json>")?;
        let backup = history::snapshot(&db, "ไฟล์สำรองจากเครื่องผู้ดูแล", "system").await?;
        std::fs::write(path, serde_json::to_vec_pretty(&backup.data)?)?;
        println!(
            "Exported all seat zones and Controller history; backup #{}",
            backup.id
        );
        return Ok(());
    }
    let (events, _) = broadcast::channel(256);
    let state = AppState {
        db,
        events,
        presence: Arc::new(RwLock::new(HashMap::new())),
        attempts: Arc::new(Mutex::new(HashMap::new())),
        upstream: reqwest::Client::builder()
            .cookie_store(true)
            .timeout(std::time::Duration::from_secs(60))
            .build()?,
        api_base: env::var("API_BASE_URL")
            .unwrap_or("https://pplightstick.bkppentertainment.com/api".into())
            .trim_end_matches('/')
            .into(),
        secure_cookie: env::var("COOKIE_SECURE").as_deref() == Ok("true"),
    };
    let api = Router::new()
        .route(
            "/health",
            get(|| async {
                axum::Json(serde_json::json!({"ok":true,"backend":"rust","orm":"sea-orm"}))
            }),
        )
        .route("/auth/status", get(auth::status))
        .route("/auth/setup", post(auth::setup))
        .route("/auth/login", post(auth::login))
        .route("/auth/logout", post(auth::logout))
        .route("/auth/me", get(auth::me))
        .route("/auth/password", post(auth::change_password))
        .route(
            "/admin/users",
            get(auth::list_users).post(auth::create_user),
        )
        .route("/admin/users/{id}", axum::routing::patch(auth::update_user))
        .route("/zones", get(seats::list).post(seats::save))
        .route("/seats", get(seats::summaries))
        .route(
            "/controller-plans/{seat}",
            get(controllers::get).put(controllers::save),
        )
        .route(
            "/controller-plans/{seat}/history",
            get(controllers::history),
        )
        .route(
            "/controller-plans/{seat}/history/{id}",
            get(controllers::detail),
        )
        .route(
            "/controller-plans/{seat}/history/{id}/restore",
            post(controllers::restore),
        )
        .route("/zones/copy", post(seats::copy))
        .route("/zones/reorder", put(seats::reorder))
        .route("/zones/{id}", axum::routing::delete(seats::delete))
        .route("/zones/{id}/status", put(seats::status))
        .route("/zones/{id}/meta", put(seats::meta))
        .route("/zones/{id}/items", post(seats::items))
        .route("/zones/{id}/regenerate", post(numbering::regenerate))
        .route("/zones/{id}/assign-channels", post(numbering::channels))
        .route("/numbering/labels", post(numbering::labels))
        .route("/numbering/running", post(numbering::running))
        .route("/events", get(realtime::events))
        .route("/presence", post(realtime::presence))
        .route(
            "/locks",
            get(realtime::locks)
                .post(realtime::acquire)
                .delete(realtime::release),
        )
        .route("/plan", get(seats::plan))
        .route("/audit", get(history::logs))
        .route("/audit/{id}", get(history::detail))
        .route("/audit/{id}/restore", post(history::restore_history))
        .route("/backups", get(history::backups).post(history::create))
        .route("/backups/validate", post(history::validate))
        .route("/backups/preview", post(history::preview_file))
        .route("/backups/restore", post(history::restore_file))
        .route("/backups/{id}/download", get(history::download))
        .route("/backups/{id}/restore", post(history::restore_saved))
        .route("/backups/{id}/preview", post(history::preview_saved))
        .route("/proxy/seat", get(upstream::seat))
        .route("/proxy/seats", get(upstream::seats))
        .route("/proxy/pixel", get(upstream::pixel))
        .route("/upstream/status", get(upstream::status))
        .route("/upstream/preview", post(upstream::preview_target))
        .route("/upstream/publish", post(upstream::publish_target))
        .route("/upstream/targets", post(upstream::create_target))
        .route("/controller-pixels/apply", post(pixel_stage::apply))
        .route("/publish", post(upstream::publish));
    let dist = env::var("FRONTEND_DIST").unwrap_or("dist".into());
    let app = Router::new()
        .nest("/api", api)
        .fallback_service(
            ServeDir::new(&dist).not_found_service(ServeFile::new(format!("{dist}/index.html"))),
        )
        .layer(DefaultBodyLimit::max(100 * 1024 * 1024))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            auth::middleware,
        ))
        .with_state(state.clone());
    realtime::start_sweeper(state);
    let port = env::var("PORT").unwrap_or("5173".into());
    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{port}")).await?;
    println!("Seat Collab · Rust + SeaORM · http://localhost:{port}");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .await?;
    Ok(())
}
