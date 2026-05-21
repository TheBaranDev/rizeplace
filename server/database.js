'use strict';
/**
 * RizePlace — Veritabanı Katmanı
 * SQLite yerine saf Node.js fs + JSON dosyası kullanır.
 * Piksel haritası sadece beyaz olmayan pikselleri saklar (sparse map).
 * Debounced kayıt: ardı ardına gelen boyama işlemlerini 500ms bekler,
 * sonra diske tek seferde yazar.
 */

const fs   = require('fs');
const path = require('path');

// ── Config ───────────────────────────────────────────────────
const DATA_DIR    = path.join(__dirname, '..', 'data');
const DB_FILE     = path.join(DATA_DIR, 'canvas.json');
const CANVAS_W    = 1000;
const CANVAS_H    = 1000;
const DEFAULT_CLR = '#FFFFFF';
const SAVE_DELAY  = 500; // ms

// ── In-memory state ──────────────────────────────────────────
// Format: { "x,y": "#RRGGBB" }  — sadece default olmayan pikseller
let pixelMap  = {};
let saveTimer = null;

// ── Helpers ──────────────────────────────────────────────────
function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

const HEX_RE = /^#[0-9A-Fa-f]{6}$/;

// ── Public API ───────────────────────────────────────────────

/**
 * Sunucu başlarken diskten canvas durumunu yükler.
 */
function load() {
  ensureDataDir();

  if (!fs.existsSync(DB_FILE)) {
    console.log('🆕 [DB] İlk çalıştırma — boş canvas oluşturuldu.');
    pixelMap = {};
    _writeSync();
    return;
  }

  try {
    const raw    = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    pixelMap = (parsed && typeof parsed.pixels === 'object') ? parsed.pixels : {};
    console.log(`✅ [DB] Canvas yüklendi — ${Object.keys(pixelMap).length} renkli piksel`);
  } catch (err) {
    console.error('❌ [DB] Okuma hatası, boş canvas ile devam ediliyor:', err.message);
    pixelMap = {};
  }
}

/**
 * Bir pikseli günceller.
 * @param {number} x
 * @param {number} y
 * @param {string} color  "#RRGGBB" formatı
 * @returns {boolean} başarı durumu
 */
function setPixel(x, y, color) {
  x = Math.trunc(x);
  y = Math.trunc(y);

  if (!Number.isFinite(x) || !Number.isFinite(y))            return false;
  if (x < 0 || x >= CANVAS_W || y < 0 || y >= CANVAS_H)     return false;
  if (typeof color !== 'string' || !HEX_RE.test(color))      return false;

  const key = `${x},${y}`;
  if (color.toUpperCase() === DEFAULT_CLR) {
    delete pixelMap[key];        // beyaza dönüştürme = silme
  } else {
    pixelMap[key] = color;
  }

  _scheduleSave();
  return true;
}

/** Tüm piksel haritasını döndürür (salt okunur referans). */
function getPixels() {
  return pixelMap;
}

/** Tek bir pikselin rengini döndürür. Yoksa varsayılan rengi döner. */
function getPixel(x, y) {
  const key = `${Math.trunc(x)},${Math.trunc(y)}`;
  return pixelMap[key] || DEFAULT_CLR;
}

/** Canvas meta bilgisini döndürür. */
function getCanvasInfo() {
  return {
    width:        CANVAS_W,
    height:       CANVAS_H,
    defaultColor: DEFAULT_CLR,
  };
}

/**
 * Anında diske yazar (graceful shutdown için).
 */
function save() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  _writeSync();
}

// ── Internal ─────────────────────────────────────────────────

function _scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(_writeSync, SAVE_DELAY);
}

function _writeSync() {
  ensureDataDir();
  try {
    const payload = {
      version:     1,
      canvasWidth: CANVAS_W,
      canvasHeight:CANVAS_H,
      savedAt:     new Date().toISOString(),
      pixelCount:  Object.keys(pixelMap).length,
      pixels:      pixelMap,
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(payload), 'utf8');
  } catch (err) {
    console.error('❌ [DB] Yazma hatası:', err.message);
  }
}

module.exports = { load, save, setPixel, getPixel, getPixels, getCanvasInfo };
