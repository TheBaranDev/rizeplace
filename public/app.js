'use strict';
/* ══════════════════════════════════════════════════════════════
   RizePlace v2 — Frontend Application
   Yeni özellikler:
   • 5 saniyelik cooldown (sunucu destekli, görsel geri sayım)
   • Araçlar: Fırça | Damlalık | Silgi
   • Tıkla-boya (drag = her zaman pan)
   • Minimap (navigate + viewport göstergesi)
   • PNG indirme
   • Izgara toggle
   • Klavye kısayolları
   • Piksel hover bilgisi
   ══════════════════════════════════════════════════════════════ */

/* ── Palet (32 renk) ─────────────────────────────────────── */
const PALETTE = [
  '#6D001A','#BE0039','#FF4500','#FFA800',
  '#FFD635','#FFF8B8','#00A368','#00CC78',
  '#7EED56','#00756F','#009EAA','#00CCC0',
  '#2450A4','#3690EA','#51E9F4','#493AC1',
  '#6A5CFF','#94B3FF','#811E9F','#B44AC0',
  '#E4ABFF','#DE107F','#FF3881','#FF99AA',
  '#6D482F','#9C6926','#FFB470','#000000',
  '#515252','#898D90','#D4D7D9','#FFFFFF',
];

/* ── Canvas Sabitleri ────────────────────────────────────── */
let CANVAS_W     = 1000;
let CANVAS_H     = 1000;
let DEFAULT_CLR  = '#FFFFFF';
let COOLDOWN_MS  = 5000;
let TROLL_COOLDOWN_MS = 60000;

/* ── Viewport ────────────────────────────────────────────── */
let scale  = 1;
let panX   = 0;
let panY   = 0;
const MIN_SCALE = 1;
const MAX_SCALE = 64;

/* ── Araç Durumu ─────────────────────────────────────────── */
let currentTool   = 'paint';   // 'paint' | 'eyedropper' | 'eraser'
let selectedColor = '#000000';
let brushSize     = 1;
let showGrid      = false;

/* ── Cooldown ────────────────────────────────────────────── */
let cooldownEnd      = 0;        // Date.now() bazlı bitiş zamanı
let cooldownInterval = null;
let trollCooldownEnd = 0;
let trollCooldownInterval = null;
const CD_CIRC        = 56.55;   // 2π × 9

/* ── Etkileşim ───────────────────────────────────────────── */
let isPanning      = false;
let spaceHeld      = false;
let panStart       = { x:0, y:0, panX:0, panY:0 };
let prevMouse      = { x:0, y:0 };

/* ── Dokunmatik ──────────────────────────────────────────── */
let lastTouchDist  = null;
let lastTouchMid   = null;
let touchMode      = null;

/* ── Viewport/Render Bayrakları ──────────────────────────── */
let viewportInitialized = false;
let renderStarted       = false;

/* ── Minimap ─────────────────────────────────────────────── */
let minimapVisible     = true;
let minimapFrameCount  = 0;      // Minimap her 3 frame'de güncellenir

/* ── DOM Referansları ────────────────────────────────────── */
const canvas         = document.getElementById('canvas');
const ctx            = canvas.getContext('2d');
const overlay        = document.getElementById('overlay');
const paletteEl      = document.getElementById('palette');
const selectedSwatch = document.getElementById('selected-swatch');
const selectedHexEl  = document.getElementById('selected-hex');
const userCountEl    = document.getElementById('user-count');
const coordsEl       = document.getElementById('coords');
const zoomLevelEl    = document.getElementById('zoom-level');
const toastContainer = document.getElementById('toast-container');
const customColorEl  = document.getElementById('custom-color');
const pxTooltipEl    = document.getElementById('px-tooltip');

/* Cooldown pill */
const pillCd   = document.getElementById('pill-cd');
const cdBar    = document.getElementById('cd-bar');
const cdText   = document.getElementById('cd-text');

const pillTrollCd = document.getElementById('pill-troll-cd');
const cdTrollBar  = document.getElementById('cd-troll-bar');
const cdTrollText = document.getElementById('cd-troll-text');

/* Minimap */
const minimapWrap   = document.getElementById('minimap-wrap');
const minimapCanvas = document.getElementById('minimap');
const minimapCtx    = minimapCanvas.getContext('2d');

/* ── Offscreen Canvas (piksel deposu) ────────────────────── */
const offscreen  = document.createElement('canvas');
offscreen.width  = CANVAS_W;
offscreen.height = CANVAS_H;
const offCtx     = offscreen.getContext('2d');
offCtx.fillStyle = '#FFFFFF';
offCtx.fillRect(0, 0, CANVAS_W, CANVAS_H);

/* ══════════════════════════════════════════════════════════════
   SOCKET.IO
══════════════════════════════════════════════════════════════ */
let userId = localStorage.getItem('rize_uid');
if (!userId) {
  userId = 'usr_' + Math.random().toString(36).substring(2, 12);
  localStorage.setItem('rize_uid', userId);
}
const socket = io({ transports: ['websocket', 'polling'], auth: { userId } });

socket.on('connect', () => console.log('🔌 Bağlandı:', socket.id));

socket.on('disconnect', () => {
  showToast('Bağlantı kesildi — yeniden bağlanılıyor…', 'error');
});

socket.on('connect_error', () => showToast('Bağlantı hatası', 'error'));

/* Canvas başlangıç — ilk veya yeniden bağlantıda */
socket.on('canvas:init', ({ width, height, defaultColor, pixels, cooldownMs, trollCooldownMs }) => {
  CANVAS_W    = width;
  CANVAS_H    = height;
  DEFAULT_CLR = defaultColor;
  if (cooldownMs) COOLDOWN_MS = cooldownMs;
  if (trollCooldownMs) TROLL_COOLDOWN_MS = trollCooldownMs;

  offscreen.width  = CANVAS_W;
  offscreen.height = CANVAS_H;

  /* Arkaplanı doldur */
  offCtx.fillStyle = defaultColor;
  offCtx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  /* Kayıtlı pikselleri toplu ImageData ile yaz */
  const entries = Object.entries(pixels);
  if (entries.length > 0) {
    const img = offCtx.getImageData(0, 0, CANVAS_W, CANVAS_H);
    const d   = img.data;
    for (const [key, color] of entries) {
      const ci = key.indexOf(',');
      const x  = parseInt(key, 10);
      const y  = parseInt(key.slice(ci + 1), 10);
      if (x < 0 || x >= CANVAS_W || y < 0 || y >= CANVAS_H) continue;
      const i   = (y * CANVAS_W + x) * 4;
      d[i]   = parseInt(color.slice(1,3), 16);
      d[i+1] = parseInt(color.slice(3,5), 16);
      d[i+2] = parseInt(color.slice(5,7), 16);
      d[i+3] = 255;
    }
    offCtx.putImageData(img, 0, 0);
  }

  overlay.classList.add('hidden');

  /* Viewport ve render döngüsü — yalnızca bir kez */
  if (!viewportInitialized) {
    viewportInitialized = true;
    initViewport();
  }
  if (!renderStarted) {
    renderStarted = true;
    requestAnimationFrame(renderLoop);
  }

  showToast(`Tuval hazır — ${entries.length.toLocaleString('tr-TR')} piksel boyandı`, 'success');
});

/* Batch piksel güncellemesi */
socket.on('pixel:batch', (updates) => {
  for (const { x, y, color } of updates) {
    offCtx.fillStyle = color;
    offCtx.fillRect(x, y, 1, 1);
  }
});

/* (geriye dönük uyumluluk) */
socket.on('pixel:update', ({ x, y, color }) => {
  offCtx.fillStyle = color;
  offCtx.fillRect(x, y, 1, 1);
});

/* Sunucu cooldown reddi */
socket.on('cooldown:wait', ({ remaining }) => {
  /* Sunucu bizden daha gerçekçi bir süre bildiriyor, sync et */
  cooldownEnd = Date.now() + remaining;
  triggerCooldownFeedback();
});

socket.on('troll:wait', ({ remaining }) => {
  trollCooldownEnd = Date.now() + remaining;
  triggerTrollCooldownFeedback();
});

socket.on('troll:success', ({ type }) => {
  startTrollCooldown(TROLL_COOLDOWN_MS);
  showToast(`Troll yeteneği kullanıldı: ${type}`, 'success', 2000);
});

socket.on('users:count', (n) => { userCountEl.textContent = n; });

/* ══════════════════════════════════════════════════════════
   VIEWPORT
══════════════════════════════════════════════════════════ */
function resizeCanvas() {
  const tbH    = document.getElementById('toolbar').offsetHeight;
  canvas.width  = window.innerWidth;
  canvas.height = window.innerHeight - tbH;
}

function initViewport() {
  resizeCanvas();
  const sX = (canvas.width  * 0.9) / CANVAS_W;
  const sY = (canvas.height * 0.9) / CANVAS_H;
  scale = clampScale(Math.max(1, Math.floor(Math.min(sX, sY))));
  panX  = Math.round((canvas.width  - CANVAS_W * scale) / 2);
  panY  = Math.round((canvas.height - CANVAS_H * scale) / 2);
  updateHUD();
}

function clampScale(s) { return Math.max(MIN_SCALE, Math.min(MAX_SCALE, s)); }

function clampPan() {
  const m = 0.15;
  panX = Math.max(-(CANVAS_W * scale * (1-m)), Math.min(canvas.width  - CANVAS_W * scale * m, panX));
  panY = Math.max(-(CANVAS_H * scale * (1-m)), Math.min(canvas.height - CANVAS_H * scale * m, panY));
}

function updateHUD() {
  zoomLevelEl.textContent = `${scale}x`;
}

/* ══════════════════════════════════════════════════════════
   RENDER DÖNGÜSÜ
══════════════════════════════════════════════════════════ */
function renderLoop() {
  render();
  requestAnimationFrame(renderLoop);
}

function render() {
  const W = canvas.width;
  const H = canvas.height;

  /* Arkaplan */
  ctx.fillStyle = '#0d1117';
  ctx.fillRect(0, 0, W, H);

  /* Hafif radyal degrade */
  const grd = ctx.createRadialGradient(W*.5, H*.5, 0, W*.5, H*.5, Math.max(W,H)*.55);
  grd.addColorStop(0, 'rgba(99,102,241,0.04)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, W, H);

  /* Piksel tuvali */
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(offscreen, panX, panY, CANVAS_W * scale, CANVAS_H * scale);
  ctx.restore();

  /* Izgara */
  if (showGrid || scale >= 12) drawGrid();

  /* Tuval kenarlığı */
  ctx.save();
  ctx.shadowColor = 'rgba(99,102,241,0.3)';
  ctx.shadowBlur  = 16;
  ctx.strokeStyle = 'rgba(99,102,241,0.6)';
  ctx.lineWidth   = 1.5;
  ctx.strokeRect(panX, panY, CANVAS_W * scale, CANVAS_H * scale);
  ctx.restore();

  /* Minimap (her 3 frame'de bir güncelle) */
  minimapFrameCount++;
  if (minimapFrameCount % 3 === 0 && minimapVisible) drawMinimap();
}

function drawGrid() {
  const x0 = Math.max(0, Math.floor((0           - panX) / scale));
  const y0 = Math.max(0, Math.floor((0           - panY) / scale));
  const x1 = Math.min(CANVAS_W, Math.ceil((canvas.width  - panX) / scale));
  const y1 = Math.min(CANVAS_H, Math.ceil((canvas.height - panY) / scale));

  ctx.save();
  ctx.strokeStyle = scale >= 16 ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.07)';
  ctx.lineWidth   = 0.5;
  ctx.beginPath();
  for (let x = x0; x <= x1; x++) {
    const sx = Math.round(panX + x * scale) + 0.5;
    ctx.moveTo(sx, Math.max(panY, panY + y0 * scale));
    ctx.lineTo(sx, Math.min(panY + CANVAS_H * scale, panY + y1 * scale));
  }
  for (let y = y0; y <= y1; y++) {
    const sy = Math.round(panY + y * scale) + 0.5;
    ctx.moveTo(Math.max(panX, panX + x0 * scale), sy);
    ctx.lineTo(Math.min(panX + CANVAS_W * scale, panX + x1 * scale), sy);
  }
  ctx.stroke();
  ctx.restore();
}

function drawMinimap() {
  const mw = minimapCanvas.width;
  const mh = minimapCanvas.height;

  /* Piksel tuvali */
  minimapCtx.imageSmoothingEnabled = false;
  minimapCtx.drawImage(offscreen, 0, 0, mw, mh);

  /* Viewport dikdörtgeni */
  const vx = (-panX / scale) * (mw / CANVAS_W);
  const vy = (-panY / scale) * (mh / CANVAS_H);
  const vw = (canvas.width  / scale) * (mw / CANVAS_W);
  const vh = (canvas.height / scale) * (mh / CANVAS_H);

  minimapCtx.save();
  minimapCtx.fillStyle   = 'rgba(99,102,241,0.15)';
  minimapCtx.strokeStyle = 'rgba(99,102,241,0.9)';
  minimapCtx.lineWidth   = 1.5;
  minimapCtx.fillRect(vx, vy, vw, vh);
  minimapCtx.strokeRect(vx, vy, vw, vh);
  minimapCtx.restore();
}

/* ══════════════════════════════════════════════════════════
   BOYAMA
══════════════════════════════════════════════════════════ */
function screenToPixel(sx, sy) {
  const rect  = canvas.getBoundingClientRect();
  const scX   = canvas.width  / rect.width;
  const scY   = canvas.height / rect.height;
  const cx    = (sx - rect.left) * scX;
  const cy    = (sy - rect.top)  * scY;
  return {
    x: Math.floor((cx - panX) / scale),
    y: Math.floor((cy - panY) / scale),
  };
}

function inCanvas(x, y) {
  return x >= 0 && x < CANVAS_W && y >= 0 && y < CANVAS_H;
}

function isOnCooldown() { return Date.now() < cooldownEnd; }

/** Tıklama konumunda boyama yapar */
function doAction(screenX, screenY) {
  const { x, y } = screenToPixel(screenX, screenY);
  if (!inCanvas(x, y)) return;

  if (currentTool === 'eyedropper') {
    /* Renk al */
    const px = offCtx.getImageData(x, y, 1, 1).data;
    const hex = '#' + [px[0], px[1], px[2]].map(v => v.toString(16).padStart(2,'0')).join('');
    selectColor(hex, null);
    setTool('paint');
    showToast(`Renk alındı: ${hex.toUpperCase()}`, 'info', 1500);
    return;
  }

  // Hile - Resim basma
  if (currentTool === 'cheat_stamp') {
    if (!cheatImageData) return;
    const strokes = [];
    for (let cy = 0; cy < cheatImageData.height; cy++) {
      for (let cx = 0; cx < cheatImageData.width; cx++) {
        const i = (cy * cheatImageData.width + cx) * 4;
        const r = cheatImageData.data[i], g = cheatImageData.data[i+1], b = cheatImageData.data[i+2], a = cheatImageData.data[i+3];
        if (a > 128) {
          const hex = '#' + [r,g,b].map(v => v.toString(16).padStart(2,'0')).join('');
          const targetX = x + cx, targetY = y + cy;
          if (inCanvas(targetX, targetY)) {
             strokes.push({ x: targetX, y: targetY, color: hex });
             // Anında çizim
             offCtx.fillStyle = hex;
             offCtx.fillRect(targetX, targetY, 1, 1);
          }
        }
      }
    }
    socket.emit('cheat:image', { strokes });
    setTool('paint');
    cheatImageData = null;
    showToast('Hile aktarıldı!', 'success');
    return;
  }

  // Troll araçları
  if (['bomb', 'invert', 'chaos'].includes(currentTool)) {
    if (Date.now() < trollCooldownEnd) {
      triggerTrollCooldownFeedback();
      return;
    }
    socket.emit('troll:action', { type: currentTool, x, y });
    return;
  }

  /* Cooldown kontrolü */
  if (isOnCooldown()) {
    triggerCooldownFeedback();
    return;
  }

  /* Fırça pikselleri topla */
  const paintColor = currentTool === 'eraser' ? DEFAULT_CLR : selectedColor;
  const strokes    = [];
  const half       = Math.floor(brushSize / 2);

  for (let dx = -half; dx <= half; dx++) {
    for (let dy = -half; dy <= half; dy++) {
      const px = x + dx, py = y + dy;
      if (!inCanvas(px, py)) continue;
      /* Anında lokal çizim */
      offCtx.fillStyle = paintColor;
      offCtx.fillRect(px, py, 1, 1);
      strokes.push({ x: px, y: py, color: paintColor });
    }
  }

  if (strokes.length > 0) {
    socket.emit('pixel:paint', { strokes });
    startCooldown(COOLDOWN_MS);
  }
}

/* ══════════════════════════════════════════════════════════
   COOLDOWN
══════════════════════════════════════════════════════════ */
function startCooldown(ms) {
  cooldownEnd = Date.now() + ms;
  if (cooldownInterval) clearInterval(cooldownInterval);
  cooldownInterval = setInterval(updateCooldownUI, 50);
  updateCooldownUI();
  updateCursor();
}

function updateCooldownUI() {
  const remaining = cooldownEnd - Date.now();
  if (remaining <= 0) {
    clearInterval(cooldownInterval);
    cooldownInterval = null;
    cdBar.style.strokeDashoffset = '0';
    cdText.textContent = 'HAZIR';
    pillCd.classList.remove('waiting');
    pillCd.classList.add('ready');
    updateCursor();
    showToast('Hazır! Yeni piksel koyabilirsin 🎨', 'success', 1800);
  } else {
    const progress = remaining / COOLDOWN_MS;
    const offset   = CD_CIRC * (1 - progress);
    cdBar.style.strokeDashoffset = offset;
    cdText.textContent = (remaining / 1000).toFixed(1) + 's';
    pillCd.classList.add('waiting');
    pillCd.classList.remove('ready');
  }
}

function triggerCooldownFeedback() {
  pillCd.classList.remove('shake');
  /* reflow trick to restart animation */
  void pillCd.offsetWidth;
  pillCd.classList.add('shake');
  const rem = ((cooldownEnd - Date.now()) / 1000).toFixed(1);
  showToast(`⏳ ${rem}s daha bekle!`, 'warning', 1200);
}

function startTrollCooldown(ms) {
  trollCooldownEnd = Date.now() + ms;
  pillTrollCd.style.display = 'flex';
  if (trollCooldownInterval) clearInterval(trollCooldownInterval);
  trollCooldownInterval = setInterval(updateTrollCooldownUI, 50);
  updateTrollCooldownUI();
  updateCursor();
}

function updateTrollCooldownUI() {
  const remaining = trollCooldownEnd - Date.now();
  if (remaining <= 0) {
    clearInterval(trollCooldownInterval);
    trollCooldownInterval = null;
    cdTrollBar.style.strokeDashoffset = '0';
    cdTrollText.textContent = 'TROLL HAZIR';
    pillTrollCd.classList.remove('troll-waiting');
    pillTrollCd.classList.add('ready');
    updateCursor();
    setTimeout(() => {
      if (Date.now() >= trollCooldownEnd) pillTrollCd.style.display = 'none';
    }, 3000);
  } else {
    pillTrollCd.style.display = 'flex';
    const progress = remaining / TROLL_COOLDOWN_MS;
    const offset   = CD_CIRC * (1 - progress);
    cdTrollBar.style.strokeDashoffset = offset;
    cdTrollText.textContent = Math.ceil(remaining / 1000) + 's';
    pillTrollCd.classList.add('troll-waiting');
    pillTrollCd.classList.remove('ready');
  }
}

function triggerTrollCooldownFeedback() {
  pillTrollCd.classList.remove('shake');
  void pillTrollCd.offsetWidth;
  pillTrollCd.classList.add('shake');
  const rem = Math.ceil((trollCooldownEnd - Date.now()) / 1000);
  showToast(`⏳ Troll için ${rem}s daha bekle!`, 'warning', 1200);
}

/* ══════════════════════════════════════════════════════════
   ZOOM
══════════════════════════════════════════════════════════ */
function zoomAt(pivotX, pivotY, factor) {
  const ns = clampScale(scale * factor);
  if (ns === scale) return;
  const lx = (pivotX - panX) / scale;
  const ly = (pivotY - panY) / scale;
  scale = ns;
  panX  = pivotX - lx * scale;
  panY  = pivotY - ly * scale;
  clampPan();
  updateHUD();
}

function zoomCenter(f) { zoomAt(canvas.width/2, canvas.height/2, f); }
function resetView()   { initViewport(); }

/* ══════════════════════════════════════════════════════════
   İMLEÇ
══════════════════════════════════════════════════════════ */
const TOOL_CURSORS = {
  paint:      'crosshair',
  eyedropper: 'cell',
  eraser:     'cell',
  bomb:       'crosshair',
  invert:     'crosshair',
  chaos:      'crosshair',
  cheat_stamp:'crosshair'
};

function updateCursor() {
  if (isPanning)        { canvas.style.cursor = 'grabbing'; return; }
  if (spaceHeld)        { canvas.style.cursor = 'grab';     return; }
  if (['bomb', 'invert', 'chaos'].includes(currentTool) && Date.now() < trollCooldownEnd) {
    canvas.style.cursor = 'not-allowed'; return;
  }
  if (!['bomb', 'invert', 'chaos'].includes(currentTool) && isOnCooldown()) {
    canvas.style.cursor = 'not-allowed'; return;
  }
  canvas.style.cursor = TOOL_CURSORS[currentTool] || 'crosshair';
}

/* ══════════════════════════════════════════════════════════
   MOUSE OLAYLARI
══════════════════════════════════════════════════════════ */
canvas.addEventListener('mousedown', (e) => {
  e.preventDefault();
  prevMouse = { x: e.clientX, y: e.clientY };

  if (e.button === 1 || e.button === 2 || spaceHeld) {
    isPanning = true;
    panStart  = { x: e.clientX, y: e.clientY, panX, panY };
    updateCursor();
  } else if (e.button === 0) {
    doAction(e.clientX, e.clientY);
  }
});

window.addEventListener('mousemove', (e) => {
  const mx = e.clientX, my = e.clientY;

  /* Koordinat göstergesi */
  const { x, y } = screenToPixel(mx, my);
  if (inCanvas(x, y)) {
    coordsEl.textContent = `${x}, ${y}`;
    updateTooltip(mx, my, x, y);
  } else {
    coordsEl.textContent = '–, –';
    hideTooltip();
  }

  if (isPanning) {
    panX = panStart.panX + (mx - panStart.x);
    panY = panStart.panY + (my - panStart.y);
    clampPan();
  }
});

window.addEventListener('mouseup', () => {
  isPanning = false;
  updateCursor();
});

canvas.addEventListener('contextmenu', e => e.preventDefault());

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.25 : 0.8);
}, { passive: false });

/* ── Klavye ──────────────────────────────────────────────── */
let cheatSeq = '';
window.addEventListener('keydown', (e) => {
  cheatSeq += e.key.toLowerCase();
  if (cheatSeq.length > 20) cheatSeq = cheatSeq.slice(-20);
  if (cheatSeq.endsWith('noname')) {
    document.getElementById('cheat-modal').classList.remove('hidden');
    cheatSeq = '';
  }

  if (e.code === 'Space' && !e.repeat) {
    spaceHeld = true;
    e.preventDefault();
    updateCursor();
  }
  if (e.key === '+' || e.key === '=')                      zoomCenter(1.25);
  if (e.key === '-')                                        zoomCenter(0.8);
  if (e.key === '0')                                        resetView();
  if (e.key.toLowerCase() === 'b')                          setTool('paint');
  if (e.key.toLowerCase() === 'e')                          setTool('eyedropper');
  if (e.key.toLowerCase() === 'r')                          setTool('eraser');
  if (e.key.toLowerCase() === 'g')                          toggleGrid();
  if (e.key.toLowerCase() === 'm')                          toggleMinimap();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    downloadPNG();
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') { spaceHeld = false; updateCursor(); }
});

/* ── Tooltip ──────────────────────────────────────────────── */
function updateTooltip(mx, my, cx, cy) {
  const px    = offCtx.getImageData(cx, cy, 1, 1).data;
  const hex   = '#' + [px[0],px[1],px[2]].map(v=>v.toString(16).padStart(2,'0')).join('');
  const tbH   = document.getElementById('toolbar').offsetHeight;
  
  let text = `${cx}, ${cy}  ${hex.toUpperCase()}`;
  if (currentTool === 'bomb') text = `Bomba (11x11) @ ${cx}, ${cy}`;
  else if (currentTool === 'invert') text = `Tersyüz (9x9) @ ${cx}, ${cy}`;
  else if (currentTool === 'chaos') text = `Kaos (15x15) @ ${cx}, ${cy}`;
  else if (currentTool === 'cheat_stamp') text = `Resmi Yapıştır @ ${cx}, ${cy}`;

  pxTooltipEl.textContent = text;
  pxTooltipEl.style.left  = (mx + 14) + 'px';
  pxTooltipEl.style.top   = Math.min(my - 28, window.innerHeight - tbH - 36) + 'px';
  pxTooltipEl.classList.add('visible');
}

function hideTooltip() {
  pxTooltipEl.classList.remove('visible');
}

/* ══════════════════════════════════════════════════════════
   DOKUNMATIK EKRAN
══════════════════════════════════════════════════════════ */
canvas.addEventListener('touchstart', (e) => {
  e.preventDefault();
  if (e.touches.length === 1) {
    touchMode = 'paint';
    const t   = e.touches[0];
    prevMouse = { x: t.clientX, y: t.clientY };
    doAction(t.clientX, t.clientY);
    lastTouchDist = null; lastTouchMid = null;
  } else if (e.touches.length === 2) {
    touchMode = 'pan';
    const t0 = e.touches[0], t1 = e.touches[1];
    lastTouchDist = tDist(t0, t1);
    lastTouchMid  = tMid(t0, t1);
  }
}, { passive: false });

canvas.addEventListener('touchmove', (e) => {
  e.preventDefault();
  if (e.touches.length === 2) {
    touchMode = 'pan';
    const t0 = e.touches[0], t1 = e.touches[1];
    const nd = tDist(t0, t1);
    const nm = tMid(t0, t1);
    if (lastTouchDist && nd > 0) zoomAt(nm.x, nm.y, nd / lastTouchDist);
    if (lastTouchMid) { panX += nm.x - lastTouchMid.x; panY += nm.y - lastTouchMid.y; clampPan(); }
    lastTouchDist = nd;
    lastTouchMid  = nm;
  }
}, { passive: false });

canvas.addEventListener('touchend', (e) => {
  e.preventDefault();
  if (e.touches.length === 0) { touchMode = null; lastTouchDist = null; lastTouchMid = null; }
}, { passive: false });

function tDist(a, b) { const dx=b.clientX-a.clientX,dy=b.clientY-a.clientY; return Math.sqrt(dx*dx+dy*dy); }
function tMid(a, b)  { return { x:(a.clientX+b.clientX)/2, y:(a.clientY+b.clientY)/2 }; }

/* ══════════════════════════════════════════════════════════
   ARAÇ TOOLBAR — Palet
══════════════════════════════════════════════════════════ */
PALETTE.forEach((color, i) => {
  const btn = document.createElement('button');
  btn.className = 'swatch';
  btn.style.background = color;
  btn.title = color;
  btn.id    = `swatch-${i}`;
  btn.dataset.color = color;
  btn.setAttribute('role', 'option');
  btn.setAttribute('aria-label', `Renk: ${color}`);
  btn.addEventListener('click', () => selectColor(color, btn));
  paletteEl.appendChild(btn);
});

function selectColor(color, srcBtn) {
  selectedColor = color;
  selectedSwatch.style.background = color;
  selectedHexEl.textContent  = color.toUpperCase();
  customColorEl.value        = color;
  document.querySelectorAll('.swatch').forEach(s => s.classList.toggle('selected', s === srcBtn));
}

/* İlk renk — siyah */
const blackIdx = PALETTE.indexOf('#000000');
selectColor('#000000', paletteEl.children[blackIdx !== -1 ? blackIdx : 27]);

/* Özel renk seçici */
customColorEl.addEventListener('input', (e) => {
  selectedColor = e.target.value;
  selectedSwatch.style.background = selectedColor;
  selectedHexEl.textContent = selectedColor.toUpperCase();
  document.querySelectorAll('.swatch').forEach(s => s.classList.remove('selected'));
});

/* ── Araç Seçimi ─────────────────────────────────────────── */
function setTool(tool) {
  currentTool = tool;
  document.querySelectorAll('.tool-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tool === tool);
  });
  updateCursor();
}

document.querySelectorAll('.tool-btn').forEach(btn => {
  btn.addEventListener('click', () => setTool(btn.dataset.tool));
});

/* ── Fırça Boyutu ────────────────────────────────────────── */
document.querySelectorAll('.brush-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    brushSize = parseInt(btn.dataset.size, 10);
    document.querySelectorAll('.brush-btn').forEach(b => {
      const on = b === btn;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  });
});

/* ── Zoom Butonları ──────────────────────────────────────── */
document.getElementById('btn-zoom-in').addEventListener('click',    () => zoomCenter(1.25));
document.getElementById('btn-zoom-out').addEventListener('click',   () => zoomCenter(0.8));
document.getElementById('btn-zoom-reset').addEventListener('click', resetView);

/* ── İzgara Toggle ───────────────────────────────────────── */
function toggleGrid() {
  showGrid = !showGrid;
  const btn = document.getElementById('btn-grid');
  btn.classList.toggle('on', showGrid);
  showToast(`Izgara ${showGrid ? 'açıldı' : 'kapatıldı'}`, 'info', 1000);
}
document.getElementById('btn-grid').addEventListener('click', toggleGrid);

/* ── Minimap Toggle ──────────────────────────────────────── */
function toggleMinimap() {
  minimapVisible = !minimapVisible;
  minimapWrap.classList.toggle('hidden', !minimapVisible);
  const btn = document.getElementById('btn-minimap');
  btn.classList.toggle('on', minimapVisible);
}
document.getElementById('btn-minimap').addEventListener('click', toggleMinimap);
document.getElementById('minimap-close').addEventListener('click', toggleMinimap);

/* Minimap'a tıklayarak o bölgeye gitme */
minimapCanvas.addEventListener('click', (e) => {
  const rect = minimapCanvas.getBoundingClientRect();
  const mx   = (e.clientX - rect.left) / minimapCanvas.width;
  const my   = (e.clientY - rect.top)  / minimapCanvas.height;
  const cx   = mx * CANVAS_W;
  const cy   = my * CANVAS_H;
  panX = canvas.width  / 2 - cx * scale;
  panY = canvas.height / 2 - cy * scale;
  clampPan();
});

/* ── PNG İndirme ─────────────────────────────────────────── */
function downloadPNG() {
  const link      = document.createElement('a');
  link.download   = `rizeplace-${Date.now()}.png`;
  link.href       = offscreen.toDataURL('image/png');
  link.click();
  showToast('Canvas PNG olarak indirildi 📥', 'success', 2000);
}
document.getElementById('btn-download').addEventListener('click', downloadPNG);

/* ── Minimap başlangıçta açık ────────────────────────────── */
document.getElementById('btn-minimap').classList.add('on');

/* ══════════════════════════════════════════════════════════════
   HİLE MENÜSÜ
══════════════════════════════════════════════════════════════ */
let cheatImageData = null;
document.getElementById('cheat-close').addEventListener('click', () => {
  document.getElementById('cheat-modal').classList.add('hidden');
});

document.getElementById('cheat-apply').addEventListener('click', () => {
  const file = document.getElementById('cheat-file').files[0];
  const w = parseInt(document.getElementById('cheat-width').value) || 50;
  const h = parseInt(document.getElementById('cheat-height').value) || 50;
  
  if (!file) return showToast('Lütfen resim seçin!', 'error');

  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      const tc = document.createElement('canvas');
      tc.width = w; tc.height = h;
      const tctx = tc.getContext('2d');
      tctx.drawImage(img, 0, 0, w, h);
      cheatImageData = tctx.getImageData(0, 0, w, h);
      currentTool = 'cheat_stamp';
      updateCursor();
      document.getElementById('cheat-modal').classList.add('hidden');
      showToast('Resim hazır! Yapıştırmak için tuvale tıklayın.', 'success', 3500);
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
});

/* ══════════════════════════════════════════════════════════════
   PENCERE YENİDEN BOYUTLANDIRMA
══════════════════════════════════════════════════════════════ */
window.addEventListener('resize', () => { resizeCanvas(); clampPan(); });

/* ══════════════════════════════════════════════════════════
   TOAST BİLDİRİMLERİ
══════════════════════════════════════════════════════════ */
function showToast(msg, type = 'info', ms = 3500) {
  const t = document.createElement('div');
  t.className   = `toast ${type}`;
  t.textContent = msg;
  toastContainer.appendChild(t);
  setTimeout(() => {
    t.classList.add('fade-out');
    t.addEventListener('animationend', () => t.remove(), { once: true });
  }, ms);
}
