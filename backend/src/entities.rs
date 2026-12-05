pub mod controller_plans {
    use sea_orm::entity::prelude::*;
    use serde::{Deserialize, Serialize};
    #[derive(Clone, Debug, PartialEq, DeriveEntityModel, Serialize, Deserialize)]
    #[sea_orm(table_name = "controller_plans")]
    pub struct Model {
        #[sea_orm(primary_key, auto_increment = false)]
        pub seat_id: String,
        pub data: Json,
        pub version: i32,
        pub updated_by: String,
        pub updated_at: DateTimeUtc,
    }
    #[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
    pub enum Relation {}
    impl ActiveModelBehavior for ActiveModel {}
}
pub mod controller_revisions {
    use sea_orm::entity::prelude::*;
    use serde::{Deserialize, Serialize};
    #[derive(Clone, Debug, PartialEq, DeriveEntityModel, Serialize, Deserialize)]
    #[sea_orm(table_name = "controller_plan_revisions")]
    pub struct Model {
        #[sea_orm(primary_key, auto_increment = false)]
        pub id: String,
        pub seat_id: String,
        pub version: i32,
        pub data: Json,
        pub created_by: String,
        pub created_at: DateTimeUtc,
        pub action: String,
        pub restored_from: Option<String>,
    }
    #[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
    pub enum Relation {}
    impl ActiveModelBehavior for ActiveModel {}
}
pub mod users {
    use sea_orm::entity::prelude::*;
    use serde::Serialize;
    #[derive(Clone, Debug, PartialEq, DeriveEntityModel, Serialize)]
    #[sea_orm(table_name = "app_users")]
    pub struct Model {
        #[sea_orm(primary_key)]
        pub id: i32,
        pub username: String,
        pub display_name: String,
        #[serde(skip_serializing)]
        pub password_hash: String,
        pub role: String,
        pub active: bool,
        pub created_at: DateTimeUtc,
    }
    #[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
    pub enum Relation {}
    impl ActiveModelBehavior for ActiveModel {}
}
pub mod sessions {
    use sea_orm::entity::prelude::*;
    #[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
    #[sea_orm(table_name = "app_sessions")]
    pub struct Model {
        #[sea_orm(primary_key, auto_increment = false)]
        pub token_hash: String,
        pub user_id: i32,
        pub expires_at: DateTimeUtc,
        pub created_at: DateTimeUtc,
    }
    #[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
    pub enum Relation {}
    impl ActiveModelBehavior for ActiveModel {}
}
pub mod zones {
    use sea_orm::entity::prelude::*;
    use serde::{Deserialize, Serialize};
    #[derive(Clone, Debug, PartialEq, DeriveEntityModel, Serialize, Deserialize)]
    #[sea_orm(table_name = "seat_zones")]
    pub struct Model {
        #[sea_orm(primary_key)]
        pub id: i32,
        pub seat_id: String,
        pub area: String,
        pub zone_data: Json,
        pub created_by: Option<String>,
        pub status: Option<String>,
        pub version: Option<i32>,
        pub created_at: Option<DateTime>,
        pub updated_at: Option<DateTime>,
    }
    #[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
    pub enum Relation {}
    impl ActiveModelBehavior for ActiveModel {}
}
pub mod logs {
    use sea_orm::entity::prelude::*;
    use serde::Serialize;
    #[derive(Clone, Debug, PartialEq, DeriveEntityModel, Serialize)]
    #[sea_orm(table_name = "audit_logs")]
    pub struct Model {
        #[sea_orm(primary_key)]
        #[serde(serialize_with = "super::string_id")]
        pub id: i64,
        pub created_at: DateTimeUtc,
        pub user_id: Option<i32>,
        pub username: String,
        pub action: String,
        pub details: Json,
        pub zone_id: Option<i32>,
        pub seat_id: Option<String>,
        pub area: Option<String>,
        pub before_data: Option<Json>,
        pub after_data: Option<Json>,
    }
    #[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
    pub enum Relation {}
    impl ActiveModelBehavior for ActiveModel {}
}
pub mod backups {
    use sea_orm::entity::prelude::*;
    use serde::Serialize;
    #[derive(Clone, Debug, PartialEq, DeriveEntityModel, Serialize)]
    #[sea_orm(table_name = "app_backups")]
    pub struct Model {
        #[sea_orm(primary_key)]
        #[serde(serialize_with = "super::string_id")]
        pub id: i64,
        pub created_at: DateTimeUtc,
        pub created_by: String,
        pub label: String,
        pub data: Json,
    }
    #[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
    pub enum Relation {}
    impl ActiveModelBehavior for ActiveModel {}
}
pub mod locks {
    use sea_orm::entity::prelude::*;
    use serde::Serialize;
    #[derive(Clone, Debug, PartialEq, DeriveEntityModel, Serialize)]
    #[sea_orm(table_name = "seat_locks")]
    pub struct Model {
        #[sea_orm(primary_key)]
        pub id: i32,
        pub seat_id: String,
        pub area: String,
        pub item_key: String,
        pub user_name: String,
        pub client_id: String,
        pub locked_at: Option<DateTimeUtc>,
        pub expires_at: DateTimeUtc,
    }
    #[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
    pub enum Relation {}
    impl ActiveModelBehavior for ActiveModel {}
}
fn string_id<S: serde::Serializer>(id: &i64, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(&id.to_string())
}
