// ============================================================
// ค่าคงที่ทั้งระบบ (อ่านจาก .env)
// ============================================================
require('dotenv').config();

module.exports = {
    PORT: process.env.PORT || 5173,
    API_BASE: process.env.API_BASE_URL || 'https://pplightstick.bkppentertainment.com/api',
    API_HEADERS: { 'languagecode': 'en' },
    LOCK_TTL_SECONDS: 45,

    // PostgreSQL
    PG: {
        host: process.env.PG_HOST || 'localhost',
        port: parseInt(process.env.PG_PORT || '5432', 10),
        user: process.env.PG_USER || 'postgres',
        password: process.env.PG_PASSWORD || '',
        database: process.env.PG_DATABASE || 'seat_collab'
    }
};
