'use strict';
/**
 * RizePlace — Ana Sunucu (Express + Socket.io)
 * v2.0 — Cooldown sistemi, brush stroke protokolü
 */

const express    = require('express');
const http       = require('http');
const { Server } = require('socket.io');
const cors       = require('cors');
const path       = require('path');
const db         = require('./database');

// ── Config ────────────────────────────────────────────────────
const PORT        = Number(process.env.PORT) || 3000;
const PUBLIC_DIR  = path.join(__dirname, '..', 'public');
const HEX_RE      = /^#[0-9A-Fa-f]{6}$/;
const COOLDOWN_MS = 5000;   // ms — her boyama arasındaki bekleme süresi
const TROLL_COOLDOWN_MS = 60000; // ms — troll yetenekleri bekleme süresi

// ── Bootstrap DB ──────────────────────────────────────────────
db.load();

// ── Express ───────────────────────────────────────────────────
const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(PUBLIC_DIR));

// ── HTTP + Socket.io ─────────────────────────────────────────
const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors:         { origin: '*', methods: ['GET', 'POST'] },
  pingTimeout:  60_000,
  pingInterval: 25_000,
});

// ── State ─────────────────────────────────────────────────────
let connectedUsers = 0;
/** userId → son boyama timestamp'i */
const cooldownMap = new Map();
/** userId → son troll timestamp'i */
const trollCooldownMap = new Map();

// ── Socket Events ─────────────────────────────────────────────
io.on('connection', (socket) => {
  const userId = socket.handshake.auth.userId || socket.id;
  
  connectedUsers++;
  console.log(`🟢 [${socket.id}] (User: ${userId.slice(0,6)}) bağlandı  · Toplam: ${connectedUsers}`);

  // 1. Yeni kullanıcıya tam canvas durumunu gönder
  const info = db.getCanvasInfo();
  socket.emit('canvas:init', {
    width:          info.width,
    height:         info.height,
    defaultColor:   info.defaultColor,
    pixels:         db.getPixels(),
    cooldownMs:     COOLDOWN_MS,
    trollCooldownMs:TROLL_COOLDOWN_MS,
  });

  // 2. Bağlı kullanıcı sayısını herkese bildir
  io.emit('users:count', connectedUsers);

  // 3. Fırça darbesi boyama — tek event'te birden fazla piksel
  //    strokes: [{x, y, color}, ...]
  socket.on('pixel:paint', ({ strokes } = {}) => {
    if (!Array.isArray(strokes) || strokes.length === 0) return;

    // Cooldown kontrolü
    const now  = Date.now();
    const last = cooldownMap.get(userId);
    if (last !== undefined && now - last < COOLDOWN_MS) {
      const remaining = COOLDOWN_MS - (now - last);
      socket.emit('cooldown:wait', { remaining });
      return;
    }

    // Pikselleri doğrula ve uygula
    const updates = [];
    for (const stroke of strokes) {
      const { x, y, color } = stroke;
      if (
        typeof x !== 'number' || !Number.isInteger(x) ||
        typeof y !== 'number' || !Number.isInteger(y) ||
        typeof color !== 'string' || !HEX_RE.test(color)
      ) continue;

      if (db.setPixel(x, y, color)) {
        updates.push({ x, y, color });
      }
    }

    if (updates.length > 0) {
      // Cooldown'u kayıt et
      cooldownMap.set(userId, now);
      // Tüm istemcilere yayınla
      io.emit('pixel:batch', updates);
    }
  });

  // 3.5 Troll Yetenekleri
  socket.on('troll:action', ({ type, x, y } = {}) => {
    if (typeof x !== 'number' || typeof y !== 'number') return;
    
    // Cooldown kontrolü
    const now = Date.now();
    const last = trollCooldownMap.get(userId);
    if (last !== undefined && now - last < TROLL_COOLDOWN_MS) {
      const remaining = TROLL_COOLDOWN_MS - (now - last);
      socket.emit('troll:wait', { remaining });
      return;
    }

    const updates = [];
    const info = db.getCanvasInfo();

    if (type === 'bomb') {
      // 11x11 alan temizle
      for (let dx = -5; dx <= 5; dx++) {
        for (let dy = -5; dy <= 5; dy++) {
          const px = x + dx, py = y + dy;
          if (px >= 0 && px < info.width && py >= 0 && py < info.height) {
            if (db.setPixel(px, py, info.defaultColor)) {
              updates.push({ x: px, y: py, color: info.defaultColor });
            }
          }
        }
      }
    } else if (type === 'invert') {
      // 9x9 alan renk tersine çevir
      for (let dx = -4; dx <= 4; dx++) {
        for (let dy = -4; dy <= 4; dy++) {
          const px = x + dx, py = y + dy;
          if (px >= 0 && px < info.width && py >= 0 && py < info.height) {
            const hex = db.getPixel(px, py);
            // Hex tersine çevir
            const r = 255 - parseInt(hex.slice(1,3), 16);
            const g = 255 - parseInt(hex.slice(3,5), 16);
            const b = 255 - parseInt(hex.slice(5,7), 16);
            const invColor = '#' + [r,g,b].map(v => v.toString(16).padStart(2,'0')).join('');
            if (db.setPixel(px, py, invColor)) {
              updates.push({ x: px, y: py, color: invColor });
            }
          }
        }
      }
    } else if (type === 'chaos') {
      // 15x15 alana 30 rastgele piksel (rastgele HEX renkler)
      const getRandomHex = () => '#' + Math.floor(Math.random() * 16777215).toString(16).padStart(6, '0');
      for (let i = 0; i < 30; i++) {
        const px = x + Math.floor(Math.random() * 15) - 7;
        const py = y + Math.floor(Math.random() * 15) - 7;
        if (px >= 0 && px < info.width && py >= 0 && py < info.height) {
          const c = getRandomHex();
          if (db.setPixel(px, py, c)) {
            updates.push({ x: px, y: py, color: c });
          }
        }
      }
    } else {
      return; // bilinmeyen troll tipi
    }

    if (updates.length > 0) {
      trollCooldownMap.set(userId, now);
      io.emit('pixel:batch', updates);
      socket.emit('troll:success', { type });
    }
  });

  // 3.8 Hile - Resim Yapıştırma (Cooldown yok!)
  socket.on('cheat:image', ({ strokes } = {}) => {
    if (!Array.isArray(strokes) || strokes.length === 0) return;
    
    const updates = [];
    for (const stroke of strokes) {
      const { x, y, color } = stroke;
      if (
        typeof x !== 'number' || !Number.isInteger(x) ||
        typeof y !== 'number' || !Number.isInteger(y) ||
        typeof color !== 'string' || !HEX_RE.test(color)
      ) continue;

      if (db.setPixel(x, y, color)) {
        updates.push({ x, y, color });
      }
    }

    if (updates.length > 0) {
      // 60k limit to avoid socket overload blowing up, just broadcast what worked
      io.emit('pixel:batch', updates);
    }
  });

  // 4. Bağlantı kopması
  socket.on('disconnect', (reason) => {
    connectedUsers = Math.max(0, connectedUsers - 1);
    console.log(`🔴 [${socket.id}] (User: ${userId.slice(0,6)}) ayrıldı (${reason}) · Toplam: ${connectedUsers}`);
    io.emit('users:count', connectedUsers);
  });
});

// ── REST Endpoints ────────────────────────────────────────────
app.get('/api/status', (_req, res) => {
  const info   = db.getCanvasInfo();
  const pixels = db.getPixels();
  res.json({
    status:        'ok',
    version:       '2.0.0',
    connectedUsers,
    paintedPixels: Object.keys(pixels).length,
    totalPixels:   info.width * info.height,
    canvas:        `${info.width}×${info.height}`,
    cooldownMs:    COOLDOWN_MS,
    uptimeSeconds: Math.floor(process.uptime()),
  });
});

// ── Start ─────────────────────────────────────────────────────
httpServer.listen(PORT, () => {
  console.log('\n🎨 ═══════════════════════════════════');
  console.log(`   RizePlace v2.0 hazır!`);
  console.log(`   ▸ http://localhost:${PORT}`);
  console.log(`   ▸ Cooldown: ${COOLDOWN_MS / 1000}s`);
  console.log(`   ▸ Canvas: 1000×1000`);
  console.log('🎨 ═══════════════════════════════════\n');
});

// ── Graceful Shutdown ─────────────────────────────────────────
function shutdown(signal) {
  console.log(`\n[${signal}] Kaydediliyor...`);
  db.save();
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000);
}
process.on('SIGINT',  () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
