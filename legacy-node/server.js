// ============================================================
// Seat Collab — Server bootstrap
// โครงสร้าง:
//   config.js            ค่าจาก .env
//   db.js                ชั้นข้อมูล (PostgreSQL)
//   numbering.js         เครื่องคำนวณชื่อ/เลขที่นั่ง/ช่อง channel
//   lib/sse.js           ช่องทาง realtime (SSE hub)
//   routes/*.js          API แยกตามหน้าที่
// ============================================================
const express = require('express');
const path = require('path');
const { PORT, PG } = require('./config');   // โหลด .env ก่อนทุกอย่าง
const db = require('./db');
const sse = require('./lib/sse');
const crypto = require('node:crypto');
const { router: authRoutes, requireAuth, csrf, audit } = require('./lib/auth');
const { initSecurity } = require('./lib/security-schema');

const app = express();

app.disable('x-powered-by');
app.use((req, res, next) => {
    req.requestId = crypto.randomUUID();
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
});
app.use('/api', csrf);
app.use(express.json({ limit: '100mb' }));
app.get('/login', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(__dirname, 'public/login.html'));
});
app.get('/css/auth.css', (req, res) => res.sendFile(path.join(__dirname, 'public/css/auth.css')));
app.get('/js/login.js', (req, res) => res.sendFile(path.join(__dirname, 'public/js/login.js')));
app.use('/api/auth', authRoutes);
app.use(requireAuth);
app.use('/api', (req, res, next) => {
    if (!['GET','HEAD','OPTIONS'].includes(req.method)) {
        res.on('finish', () => {
            const details = { method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode,
                seatId: req.body?.seat_id || req.body?.seatId,
                area: req.body?.area, updates: Array.isArray(req.body?.updates) ? req.body.updates.length : undefined };
            audit(req, 'request.completed', details).catch(error => console.error('[AUDIT]', error.message));
            if (res.statusCode < 400 && /^\/api\/zones(?:\/(?:copy|reorder|\d+(?:\/status)?))?$/.test(details.path)) {
                sse.broadcast('workspace_reset', { changedBy: req.user.username });
            }
        });
    }
    next();
});
app.use('/api/admin', require('./routes/admin'));
app.use('/api', require('./routes/history'));
app.use(express.static(path.join(__dirname, 'public')));

// numbering.js ใช้ร่วมกันระหว่าง server กับหน้าเว็บ (client โหลดเป็น classic script)
app.get('/shared/numbering.js', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.sendFile(path.join(__dirname, 'numbering.js'));
});

// ---- API ----
app.use('/api', require('./routes/zones'));
app.use('/api', require('./routes/collaboration'));
app.use('/api', require('./routes/numbering'));
app.use('/api', require('./routes/publish'));
app.use('/api', require('./routes/proxy'));

// ---- error handler ----
app.use((err, req, res, next) => {
    console.error('[ERROR]', err.message);
    const status = err.status || (err.type === 'entity.too.large' ? 413 : 500);
    res.status(status).json({ error: status === 500 ? 'เกิดข้อผิดพลาดภายในระบบ กรุณาลองใหม่' : err.message });
});

// ---- เก็บกวาด lock ที่หมดอายุ แล้วแจ้ง client (ทุก 10 วิ) ----
setInterval(() => sse.sweepExpiredLocks(), 10000).unref();

// ---- start ----
async function start() {
    try {
        await db.initDB();
        await initSecurity();
        return app.listen(PORT, '0.0.0.0', () => {
            console.log(`\n  Seat Collab Server running at:`);
            console.log(`  → http://localhost:${PORT}`);
            console.log(`  → DB: ${PG.host}:${PG.port}/${PG.database}\n`);
        });
    } catch (err) {
        console.error('Failed to start:', err.message);
        process.exit(1);
    }
}

if (require.main === module) start();
module.exports = { app, start };
