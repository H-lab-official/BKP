// ============================================================
// Routes: /api/proxy — ดึงข้อมูลจาก API จริง (ข้าม CORS)
// ============================================================
const express = require('express');
const { API_BASE, API_HEADERS } = require('../config');

const router = express.Router();

// GET /api/proxy/seat?id=6
router.get('/proxy/seat', async (req, res) => {
    try {
        const id = req.query.id;
        if (!id) return res.status(400).json({ error: 'id required' });
        const apiRes = await fetch(API_BASE + '/seat/getOne?id=' + encodeURIComponent(id), { headers: API_HEADERS });
        const data = await apiRes.json();
        res.json(data);
    } catch (err) {
        console.error('[GET /api/proxy/seat]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/proxy/seats — รายชื่อ seat ทั้งหมด
router.get('/proxy/seats', async (req, res) => {
    try {
        const apiRes = await fetch(API_BASE + '/seat/list?isShowAll=1', { headers: API_HEADERS });
        const data = await apiRes.json();
        res.json(data);
    } catch (err) {
        console.error('[GET /api/proxy/seats]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/proxy/pixel?tag=BK+Day+1
router.get('/proxy/pixel', async (req, res) => {
    try {
        const tag = req.query.tag;
        if (!tag) return res.status(400).json({ error: 'tag required' });
        const apiRes = await fetch(API_BASE + '/concert/getPixel?tag=' + encodeURIComponent(tag), { headers: API_HEADERS });
        const data = await apiRes.json();
        res.json(data);
    } catch (err) {
        console.error('[GET /api/proxy/pixel]', err.message);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
