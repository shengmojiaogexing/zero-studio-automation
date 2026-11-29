const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, safeStorage, net, desktopCapturer, clipboard, shell, Notification, dialog, globalShortcut, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { exec, execFile, spawn } = require('child_process');
const { WebSocketServer } = require('ws');

let widgetWin = null;
let panelWin = null;
let imgWin = null;
let panelSide = null;
const panelStates = { chat: { snapped: false, dx: 0, dy: 0 }, img: { snapped: false, dx: 0, dy: 0 } };
let deckOn = false;
let deckFront = 'chat';
let deckDrag = null;
let deckDragTimer = null;
let deckSyncing = false;
let panelPositioning = false;
let panelSnapTimer = null;

let settingsWin = null;
let consoleWin = null;
let tray = null;
let pollTimer = null;
let psTimer = null;
let todoTimer = null;
let pushTimer = null;
let computerPaused = false;
let panelOpen = false;
let panelBaseBounds = null;
let lastSnapshot = null;
let photoshopRunning = false;

const DEFAULTS = {
  serverUrl: 'https://your-domain.example',
  username: 'admin',
  passwordEnc: '',
  refreshSec: 10,
  monitorUrl: '',
  opacity: 0.94,
  alwaysOnTop: true,
  autostart: false,
  locked: false,
  modules: { server: true, orders: true, tasks: true, nas: true },
  width: 500,
  height: 470,
  lastPushId: 0,
  lanUrl: '',
  preferLan: true,
  overlapPanels: true,
  x: null,
  y: null,
  ai: {
    provider: 'deepseek',
    deepseekBase: 'https://api.deepseek.com',
    deepseekModel: 'deepseek-chat',
    deepseekKeyEnc: '',
    grsBase: 'https://grsai.dakka.com.cn',
    grsModel: 'grs/gemini-3.1-pro',
    grsKeyEnc: '',
    imageModel: 'nano-banana-2.1',
    aspectRatio: 'auto',
    imageSize: '1K',
  },
  control: { allowScreen: true, allowOpen: true, allowClipboard: true, allowInput: false, allowShell: false },
};

function settingsPath() { return path.join(app.getPath('userData'), 'settings.json'); }
function todosPath() { return path.join(app.getPath('userData'), 'todos.json'); }
function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    return {
      ...DEFAULTS, ...raw,
      modules: { ...DEFAULTS.modules, ...(raw.modules || {}) },
      ai: { ...DEFAULTS.ai, ...(raw.ai || {}) },
      control: { ...DEFAULTS.control, ...(raw.control || {}) },
    };
  } catch (_) {
    return { ...DEFAULTS, modules: { ...DEFAULTS.modules }, ai: { ...DEFAULTS.ai }, control: { ...DEFAULTS.control } };
  }
}
function saveSettings(next) {
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2), 'utf8');
}
function encrypt(text) {
  if (!text) return '';
  try { return safeStorage.encryptString(String(text)).toString('base64'); } catch (_) { return ''; }
}
function decrypt(enc) {
  if (!enc) return '';
  try { return safeStorage.decryptString(Buffer.from(enc, 'base64')); } catch (_) { return ''; }
}
function loadTodos() {
  try { return JSON.parse(fs.readFileSync(todosPath(), 'utf8')); } catch (_) { return []; }
}
function saveTodos(list) {
  fs.mkdirSync(path.dirname(todosPath()), { recursive: true });
  fs.writeFileSync(todosPath(), JSON.stringify(list, null, 2), 'utf8');
  broadcast('todos:changed', list);
  return list;
}

function conversationsPath() { return path.join(app.getPath('userData'), 'conversations.json'); }
function loadConvStore() {
  try {
    const raw = JSON.parse(fs.readFileSync(conversationsPath(), 'utf8'));
    if (!raw || !Array.isArray(raw.items)) throw new Error('bad');
    return { currentId: raw.currentId || null, items: raw.items };
  } catch (_) {
    return { currentId: null, items: [] };
  }
}
function saveConvStore(store) {
  fs.writeFileSync(conversationsPath(), JSON.stringify(store, null, 2), 'utf8');
  return store;
}
function currentConversation(store) {
  const s = store || loadConvStore();
  let conv = s.items.find((c) => c.id === s.currentId);
  if (!conv) {
    conv = { id: 'c' + Date.now(), title: '新对话', created: Date.now(), updated: Date.now(), messages: [] };
    s.items.unshift(conv);
    s.currentId = conv.id;
    saveConvStore(s);
  }
  return conv;
}
function newConversation() {
  const s = loadConvStore();
  const conv = { id: 'c' + Date.now(), title: '新对话', created: Date.now(), updated: Date.now(), messages: [] };
  s.items.unshift(conv);
  s.currentId = conv.id;
  s.items = s.items.slice(0, 30);
  saveConvStore(s);
  return { id: conv.id, title: conv.title, messages: [] };
}
function conversationList() {
  const s = loadConvStore();
  return s.items.map((c) => ({ id: c.id, title: c.title, updated: c.updated, count: c.messages.length, active: c.id === s.currentId }));
}
function loadConversation(id) {
  const s = loadConvStore();
  const conv = s.items.find((c) => c.id === id);
  if (!conv) throw new Error('对话不存在');
  s.currentId = conv.id;
  saveConvStore(s);
  return { id: conv.id, title: conv.title, messages: conv.messages };
}
function appendConversation(userText, replyText) {
  const s = loadConvStore();
  const conv = currentConversation(s);
  conv.messages.push({ role: 'user', content: String(userText || ''), ts: Date.now() });
  if (replyText) conv.messages.push({ role: 'assistant', content: String(replyText || ''), ts: Date.now() });
  conv.updated = Date.now();
  if (!conv.title || conv.title === '新对话') conv.title = String(userText || '').slice(0, 24) || '新对话';
  if (conv.messages.length > 60) conv.messages = conv.messages.slice(-60);
  saveConvStore(s);
  broadcast('conversations:changed', conversationList());
  return conv;
}
function broadcast(channel, data) {
  if (widgetWin && !widgetWin.isDestroyed()) widgetWin.webContents.send(channel, data);
}
function playBell() {
  const cmd = "$p='C:\\Windows\\Media\\Windows Notify System Generic.wav'; if (Test-Path $p) { (New-Object Media.SoundPlayer $p).PlaySync() } else { [console]::beep(880,260); [console]::beep(1175,320) }";
  try { execFile('powershell.exe', ['-NoProfile', '-Command', cmd], { windowsHide: true, timeout: 8000 }, () => {}); } catch (_) {}
}
function showSystemNotify(title, body) {
  try { new Notification({ title: String(title || 'ZERO STUDIO'), body: String(body || ''), timeoutType: 'never' }).show(); } catch (_) {}
  playBell();
}
ipcMain.handle('notify:show', (_e, title, body) => { showSystemNotify(title, body); return { ok: true }; });
function baseUrl(s) { return String(s.serverUrl || '').replace(/\/+$/, ''); }

let resolvedBase = '';
let resolvedLan = false;
let resolvedAt = 0;

async function probeUrl(url) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1200);
    const res = await net.fetch(String(url).replace(/\/+$/, '') + '/', { method: 'GET', signal: ctrl.signal });
    clearTimeout(timer);
    return res.status < 500;
  } catch (_) { return false; }
}

async function resolveBase(force = false) {
  const s = loadSettings();
  const pub = baseUrl(s);
  const lan = String(s.lanUrl || '').replace(/\/+$/, '');
  if (!s.preferLan || !lan) { resolvedBase = pub; resolvedLan = false; resolvedAt = Date.now(); return pub; }
  if (!force && resolvedBase && Date.now() - resolvedAt < 30000) return resolvedBase;
  if (await probeUrl(lan)) {
    resolvedBase = lan; resolvedLan = true; resolvedAt = Date.now();
    return lan;
  }
  resolvedBase = pub; resolvedLan = false; resolvedAt = Date.now();
  return pub;
}

async function api(pathname, options = {}) {
  const base = await resolveBase();
  return net.fetch(base + pathname, { credentials: 'include', ...options });
}
async function login() {
  const s = loadSettings();
  const password = decrypt(s.passwordEnc);
  if (!s.serverUrl || !s.username || !password) throw new Error('请先在设置里填写服务器、账号和密码');
  const base = await resolveBase();
  const res = await net.fetch(base + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: s.username, password }),
  });
  if (!res.ok) throw new Error('登录失败：' + res.status);
}
async function fetchJson(pathname) {
  let res = await api(pathname);
  if (res.status === 401 || res.status === 403) { await login(); res = await api(pathname); }
  if (!res.ok) throw new Error(pathname + ' HTTP ' + res.status);
  return res.json();
}
function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function refresh() {
  const s = loadSettings();
  try {
    const [metrics, bookings, ticket, nas] = await Promise.all([
      fetchJson('/api/monitor/metrics'),
      fetchJson('/api/bookings'),
      fetchJson('/api/ticket/overview').catch(() => ({})),
      fetchJson('/api/nas/share/list').catch(() => ({ shares: [], total_downloads: 0 })),
    ]);
    const m = metrics.metrics || {};
    const um = metrics.us || null;
    const list = bookings.bookings || [];
    const tk = ticket.stats || {};
    const today = todayKey();
    const down = (m.services || []).filter((x) => x.state !== 'active');
    lastSnapshot = {
      ok: true, ts: Date.now(),
      cpu: Math.round(m.cpu?.pct ?? 0), mem: Math.round(m.mem?.pct ?? 0), disk: Math.round(m.disk?.[0]?.pct ?? 0),
      servicesDown: down.map((x) => x.label || x.unit), serviceTotal: (m.services || []).length,
      us: um ? {
        cpu: Math.round(um.cpu?.pct ?? 0), mem: Math.round(um.mem?.pct ?? 0), disk: Math.round(um.disk?.[0]?.pct ?? 0),
        down: (um.services || []).filter((x) => x.state !== 'active').length,
        total: (um.services || []).length,
      } : null,
      bookings: { total: list.length, today: list.filter((b) => String(b.created_at || '').startsWith(today)).length, latest: list.slice(0, 3).map((b) => ({ cn: b.cn || b.wechat, event: b.event_name, date: b.date })) },
      ticket: { rate: tk.rate ?? 0, completed: tk.completed ?? 0, running: tk.counts?.running ?? 0 },
      nas: {
        total: Number(nas.total_downloads || 0),
        today: (nas.shares || []).reduce((a, x) => a + Number(x.today_downloads || 0), 0),
        shares: (nas.shares || []).slice(0, 20).map((x) => ({ name: x.name, downloads: Number(x.downloads || 0), today: Number(x.today_downloads || 0), url: x.url })),
      },
      modules: s.modules, error: '',
    };
  } catch (err) {
    lastSnapshot = { ok: false, ts: Date.now(), error: err.message, modules: s.modules };
  }
  broadcast('snapshot', lastSnapshot);
  return lastSnapshot;
}
function checkDomainHealth() {
  const s = loadSettings();
  const target = String(s.monitorUrl || s.serverUrl || '').replace(/\/+$/, '');
  if (!target) { broadcast('domain:status', { configured: false }); return; }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  const started = Date.now();
  net.fetch(target + '/', { method: 'GET', signal: ctrl.signal, cache: 'no-store' })
    .then((res) => broadcast('domain:status', { configured: true, ok: res.status < 500, status: res.status, ms: Date.now() - started, url: target }))
    .catch(() => broadcast('domain:status', { configured: true, ok: false, ms: Date.now() - started, url: target }))
    .finally(() => clearTimeout(timer));
}
function startDomainMonitor() {
  checkDomainHealth();
  setInterval(checkDomainHealth, 30000);
}
function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  const s = loadSettings();
  const ms = Math.max(3, Math.min(300, Number(s.refreshSec) || 10)) * 1000;
  refresh();
  pollTimer = setInterval(refresh, ms);
}
function startPSDetect() {
  if (psTimer) clearInterval(psTimer);
  const check = () => {
    exec('tasklist /FI "IMAGENAME eq Photoshop.exe" /NH', { windowsHide: true }, (err, stdout) => {
      const running = !err && /Photoshop\.exe/i.test(String(stdout || ''));
      if (running !== photoshopRunning) {
        photoshopRunning = running;
        broadcast('ps:status', running);
      }
    });
  };
  check();
  psTimer = setInterval(check, 8000);
}
function startTodoReminders() {
  if (todoTimer) clearInterval(todoTimer);
  todoTimer = setInterval(() => {
    const list = loadTodos();
    const now = Date.now();
    let changed = false;
    list.forEach((t) => {
      if (!t.done && !t.notified && t.due && new Date(t.due).getTime() <= now) {
        t.notified = true; changed = true;
        showSystemNotify('ZERO 待办提醒', t.text);
        broadcast('todo:remind', t);
        broadcast('widget:glow');
      }
    });
    if (changed) saveTodos(list);
  }, 30000);
}

async function pollPushEvents(silentBaseline) {
  const s = loadSettings();
  const pwd = decrypt(s.passwordEnc);
  if (!s.username || !pwd) return;
  try {
    const base = await resolveBase();
    const auth = 'Basic ' + Buffer.from(s.username + ':' + pwd).toString('base64');
    const after = silentBaseline ? 0 : Number(s.lastPushId || 0);
    const res = await net.fetch(base + '/api/admin/push_events?after_id=' + after, { headers: { Authorization: auth } });
    if (!res.ok) return;
    const data = await res.json();
    const events = Array.isArray(data.events) ? data.events : [];
    if (silentBaseline) {
      if (data.last_id) saveSettings({ ...loadSettings(), lastPushId: Number(data.last_id) });
      return;
    }
    for (const ev of events) {
      showSystemNotify(String(ev.title || 'ZERO 通知'), String(ev.content || '').slice(0, 400));
      broadcast('push:event', ev);
      broadcast('widget:glow');
    }
    if (events.length) saveSettings({ ...loadSettings(), lastPushId: Number(data.last_id || events[events.length - 1].id) });
  } catch (_) {}
}

function startPushPolling() {
  if (pushTimer) clearInterval(pushTimer);
  pollPushEvents(true);
  pushTimer = setInterval(() => pollPushEvents(false), 15000);
}

function applyWindowSettings() {
  const s = loadSettings();
  if (widgetWin && !widgetWin.isDestroyed()) {
    widgetWin.setOpacity(Math.max(0.35, Math.min(1, Number(s.opacity) || 0.94)));
    widgetWin.setAlwaysOnTop(Boolean(s.alwaysOnTop), 'floating');
    widgetWin.setResizable(!s.locked);
  }
  try { app.setLoginItemSettings({ openAtLogin: Boolean(s.autostart), path: process.execPath, args: ['--hidden'] }); } catch (_) {}
}

function createConsole() {
  if (consoleWin && !consoleWin.isDestroyed()) { consoleWin.show(); consoleWin.focus(); return; }
  consoleWin = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 700,
    title: 'ZERO STUDIO 中控台', backgroundColor: '#0b0d12', autoHideMenuBar: true,
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  resolveBase().then((base) => { if (consoleWin && !consoleWin.isDestroyed()) consoleWin.loadURL(base + '/'); });
  consoleWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  consoleWin.on('closed', () => { consoleWin = null; });
}

function fitWidgetBounds(input) {
  const b = { x: input.x, y: input.y, width: input.width || 420, height: input.height || 470 };
  let wa;
  try { wa = screen.getDisplayMatching(b).workArea; } catch (_) { wa = screen.getPrimaryDisplay().workArea; }
  b.width = Math.max(400, Math.min(b.width, wa.width));
  b.height = Math.max(360, Math.min(b.height, wa.height));
  const displays = screen.getAllDisplays();
  const visible = Number.isFinite(b.x) && Number.isFinite(b.y) && displays.some((d) => {
    const a = d.workArea;
    const ix = Math.max(0, Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x));
    const iy = Math.max(0, Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y));
    return ix * iy > 8000;
  });
  if (!visible) {
    b.x = wa.x + wa.width - b.width - 24;
    b.y = wa.y + Math.round(wa.height * 0.12);
  }
  b.x = Math.min(Math.max(b.x, wa.x), wa.x + wa.width - b.width);
  b.y = Math.min(Math.max(b.y, wa.y), wa.y + wa.height - b.height);
  return b;
}
function createWidget() {
  const s = loadSettings();
  const wb = fitWidgetBounds({ x: s.x, y: s.y, width: s.width, height: s.height });
  widgetWin = new BrowserWindow({
    width: wb.width, height: wb.height, x: wb.x, y: wb.y,
    frame: false, transparent: true, resizable: !s.locked, skipTaskbar: true,
    alwaysOnTop: Boolean(s.alwaysOnTop), hasShadow: false, minWidth: 400, minHeight: 300,
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  widgetWin.loadFile('widget.html');
  widgetWin.on('closed', () => { widgetWin = null; });
  const persist = () => {
    if (!widgetWin || panelOpen) return;
    const b = widgetWin.getBounds();
    saveSettings({ ...loadSettings(), x: b.x, y: b.y, width: b.width, height: b.height });
  };
  widgetWin.on('move', persist);
  widgetWin.on('move', () => {
    const wb = widgetWin.getBounds();
    [[panelWin, 'chat'], [imgWin, 'img']].forEach(([win, key]) => {
      if (!win || win.isDestroyed() || !win.isVisible()) return;
      const st = panelStates[key];
      if (!st.snapped) return;
      const pb = win.getBounds();
      const wa = screen.getDisplayMatching(wb).workArea;
      const x = Math.min(Math.max(wb.x + st.dx, wa.x + 4), wa.x + wa.width - pb.width - 4);
      const y = Math.min(Math.max(wb.y + st.dy, wa.y + 4), wa.y + wa.height - pb.height - 4);
      panelPositioning = true;
      win.setBounds({ x, y, width: pb.width, height: pb.height }, false);
      setTimeout(() => { panelPositioning = false; }, 200);
    });
  });
  widgetWin.on('resize', persist);
  widgetWin.webContents.on('did-finish-load', () => {
    if (lastSnapshot) widgetWin.webContents.send('snapshot', lastSnapshot);
    widgetWin.webContents.send('todos:changed', loadTodos());
    widgetWin.webContents.send('ps:status', photoshopRunning);
  });
  applyWindowSettings();
}

function panelTargetBounds() {
  const b = widgetWin ? widgetWin.getBounds() : { x: 100, y: 100, width: 420, height: 470 };
  const wa = screen.getDisplayMatching(b).workArea;
  const gap = 10;
  let W = Math.min(390, wa.width - 8);
  let H = Math.min(640, wa.height - 8);
  const clampY = (y, h) => Math.min(Math.max(y, wa.y + 4), wa.y + wa.height - h - 4);
  const clampX = (x, w) => Math.min(Math.max(x, wa.x + 4), wa.x + wa.width - w - 4);
  const rightSpace = wa.x + wa.width - (b.x + b.width) - gap;
  const leftSpace = b.x - wa.x - gap;
  const belowSpace = wa.y + wa.height - (b.y + b.height) - gap;
  const aboveSpace = b.y - wa.y - gap;

  if (panelSide === 'right' && rightSpace >= 280) { const w = Math.min(W, rightSpace); return { x: b.x + b.width + gap, y: clampY(b.y, H), width: w, height: H }; }
  if (panelSide === 'left' && leftSpace >= 280) { const w = Math.min(W, leftSpace); return { x: b.x - w - gap, y: clampY(b.y, H), width: w, height: H }; }
  if (panelSide === 'below' && belowSpace >= 220) return { x: clampX(b.x, W), y: b.y + b.height + gap, width: W, height: Math.min(H, belowSpace) };
  if (panelSide === 'above' && aboveSpace >= 220) return { x: clampX(b.x, W), y: b.y - Math.min(H, aboveSpace) - gap, width: W, height: Math.min(H, aboveSpace) };

  if (rightSpace >= W) return { x: b.x + b.width + gap, y: clampY(b.y, H), width: W, height: H };
  if (leftSpace >= W) return { x: b.x - W - gap, y: clampY(b.y, H), width: W, height: H };
  if (belowSpace >= 220) return { x: clampX(b.x, W), y: b.y + b.height + gap, width: W, height: Math.min(H, belowSpace) };
  if (aboveSpace >= 220) return { x: clampX(b.x, W), y: b.y - Math.min(H, aboveSpace) - gap, width: W, height: Math.min(H, aboveSpace) };

  const hSpace = Math.max(rightSpace, leftSpace);
  const vSpace = Math.max(belowSpace, aboveSpace);
  if (hSpace >= 240 && hSpace >= vSpace) {
    W = Math.min(W, hSpace);
    const x = rightSpace >= leftSpace ? b.x + b.width + gap : b.x - W - gap;
    return { x, y: clampY(b.y, H), width: W, height: H };
  }
  if (vSpace >= 180) {
    H = Math.min(H, vSpace);
    const y = belowSpace >= aboveSpace ? b.y + b.height + gap : b.y - H - gap;
    return { x: clampX(b.x, W), y, width: W, height: H };
  }
  return { x: wa.x + 4, y: wa.y + 4, width: Math.min(W, wa.width - 8), height: Math.min(H, wa.height - 8) };
}
function positionPanel() {
  if (!panelWin || panelWin.isDestroyed()) return;
  const pb = panelTargetBounds();
  panelPositioning = true;
  panelWin.setBounds(pb, false);
  if (widgetWin && !widgetWin.isDestroyed()) {
    const wb = widgetWin.getBounds();
    if (pb.x + pb.width <= wb.x) panelSide = 'left';
    else if (pb.x >= wb.x + wb.width) panelSide = 'right';
    else if (pb.y >= wb.y + wb.height) panelSide = 'below';
    else panelSide = 'above';
    panelStates.chat = { snapped: true, dx: pb.x - wb.x, dy: pb.y - wb.y };
  }
  setTimeout(() => { panelPositioning = false; }, 600);
}
function attachSnap(win) {
  win.on('move', () => {
    if (panelPositioning || deckSyncing) return;
    if (deckOn) {
      const b = win.getBounds();
      if (!deckDrag || deckDrag.win !== win) deckDrag = { win, x: b.x, y: b.y };
      const dx = b.x - deckDrag.x;
      const dy = b.y - deckDrag.y;
      if (dx || dy) {
        const other = win === panelWin ? imgWin : panelWin;
        if (other && !other.isDestroyed()) {
          const ob = other.getBounds();
          deckSyncing = true;
          other.setBounds({ x: ob.x + dx, y: ob.y + dy, width: ob.width, height: ob.height }, false);
          setTimeout(() => { deckSyncing = false; }, 30);
        }
        deckDrag.x = b.x;
        deckDrag.y = b.y;
      }
      clearTimeout(deckDragTimer);
      deckDragTimer = setTimeout(() => { deckDrag = null; deckSyncing = false; }, 260);
      return;
    }
    clearTimeout(panelSnapTimer);
    panelSnapTimer = setTimeout(() => {
      if (!win || win.isDestroyed() || !widgetWin || widgetWin.isDestroyed()) return;
      const p = win.getBounds();
      const w = widgetWin.getBounds();
      const wa = screen.getDisplayMatching(w).workArea;
      setTimeout(arrangeDeck, 420);
      const key = win === panelWin ? 'chat' : 'img';
      const ix = Math.max(0, Math.min(p.x + p.width, w.x + w.width) - Math.max(p.x, w.x));
      const iy = Math.max(0, Math.min(p.y + p.height, w.y + w.height) - Math.max(p.y, w.y));
      const overlap = ix * iy > p.width * p.height * 0.35;
      if (overlap && loadSettings().overlapPanels !== false) {
        const nx = w.x + 8, ny = w.y + 8;
        panelStates[key] = { snapped: true, dx: nx - w.x, dy: ny - w.y };
        panelPositioning = true;
        win.setAlwaysOnTop(true, 'floating');
        win.setBounds({ x: nx, y: ny, width: p.width, height: p.height }, true);
        setTimeout(() => { panelPositioning = false; }, 300);
        setTimeout(arrangeDeck, 360);
        return;
      }
      const gap = 8, th = 80;
      const options = [
        { d: Math.abs(p.x - (w.x - p.width - gap)), x: w.x - p.width - gap, y: p.y },
        { d: Math.abs(p.x - (w.x + w.width + gap)), x: w.x + w.width + gap, y: p.y },
        { d: Math.abs(p.y - (w.y - p.height - gap)), x: p.x, y: w.y - p.height - gap },
        { d: Math.abs(p.y - (w.y + w.height + gap)), x: p.x, y: w.y + w.height + gap },
      ];
      const best = options.sort((a, b) => a.d - b.d)[0];
      if (!best || best.d > th) { panelStates[key].snapped = false; return; }
      const nx = Math.min(Math.max(best.x, wa.x + 4), wa.x + wa.width - p.width - 4);
      const ny = Math.min(Math.max(best.y, wa.y + 4), wa.y + wa.height - p.height - 4);
      panelStates[key] = { snapped: true, dx: nx - w.x, dy: ny - w.y };
      if (Math.abs(nx - p.x) < 2 && Math.abs(ny - p.y) < 2) return;
      panelPositioning = true;
      win.setBounds({ x: nx, y: ny, width: p.width, height: p.height }, true);
      setTimeout(() => { panelPositioning = false; }, 300);
      setTimeout(arrangeDeck, 360);
    }, 160);
  });
  win.on('closed', () => { if (win === panelWin) panelWin = null; if (win === imgWin) imgWin = null; });
}
function deckWindows() {
  const chat = panelWin && !panelWin.isDestroyed() && panelWin.isVisible() ? panelWin : null;
  const img = imgWin && !imgWin.isDestroyed() && imgWin.isVisible() ? imgWin : null;
  return { chat, img };
}
function sendDeck(payload) {
  [panelWin, imgWin, widgetWin].forEach((w) => { if (w && !w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('deck:mode', payload); });
}
function arrangeDeck(force = false) {
  const { chat, img } = deckWindows();
  if (!chat || !img) {
    if (deckOn) { deckOn = false; sendDeck({ on: false }); }
    return;
  }
  const a = chat.getBounds(), b = img.getBounds();
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const area = ix * iy;
  const minArea = Math.min(a.width * a.height, b.width * b.height);
  if (!force && area < minArea * 0.3) {
    if (deckOn) { deckOn = false; sendDeck({ on: false }); }
    return;
  }
  deckOn = true;
  const dw = Math.min(a.width, b.width);
  const dh = Math.min(a.height, b.height);
  const ax = Math.min(a.x, b.x), ay = Math.min(a.y, b.y);
  panelPositioning = true;
  chat.setBounds({ x: ax, y: deckFront === 'img' ? ay + 14 : ay, width: dw, height: dh }, true);
  img.setBounds({ x: ax, y: deckFront === 'img' ? ay : ay + 14, width: dw, height: dh }, true);
  if (deckFront === 'widget' && widgetWin && !widgetWin.isDestroyed()) widgetWin.moveTop();
  else (deckFront === 'img' ? img : chat).moveTop();
  sendDeck({ on: true, front: deckFront });
  setTimeout(() => { panelPositioning = false; }, 300);
}
function flipDeck() {
  if (!deckOn) return;
  const order = ['chat', 'img', 'widget'];
  const i = order.indexOf(deckFront);
  deckFront = order[(i + 1) % order.length];
  if (deckFront === 'widget') {
    if (widgetWin && !widgetWin.isDestroyed()) widgetWin.moveTop();
    sendDeck({ on: true, front: 'widget' });
    return;
  }
  arrangeDeck(true);
}
function createPanel() {
  if (panelWin && !panelWin.isDestroyed()) return panelWin;
  const b = panelTargetBounds();
  panelPositioning = true;
  panelWin = new BrowserWindow({
    width: b.width, height: b.height, x: b.x, y: b.y,
    frame: false, transparent: true, resizable: true, skipTaskbar: true,
    alwaysOnTop: Boolean(loadSettings().alwaysOnTop), hasShadow: false, minWidth: 260, minHeight: 420,
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  panelWin.loadFile('panel.html', { query: { only: 'chat' } });
  setTimeout(() => { panelPositioning = false; }, 600);
  attachSnap(panelWin);
  return panelWin;
}
function positionImagePanel() {
  if (!imgWin || imgWin.isDestroyed() || !widgetWin || widgetWin.isDestroyed()) return;
  const b = panelTargetBounds();
  const w = widgetWin.getBounds();
  const wa = screen.getDisplayMatching(w).workArea;
  const c = panelWin && !panelWin.isDestroyed() && panelWin.isVisible() ? panelWin.getBounds() : null;
  const hit = (r) => (r.x < w.x + w.width && r.x + r.width > w.x && r.y < w.y + w.height && r.y + r.height > w.y)
    || (c && r.x < c.x + c.width && r.x + r.width > c.x && r.y < c.y + c.height && r.y + r.height > c.y);
  const candidates = [
    { x: b.x, y: b.y },
    c ? { x: c.x - b.width - 8, y: c.y } : null,
    c ? { x: c.x + c.width + 8, y: c.y } : null,
    { x: w.x, y: w.y + w.height + 8 },
    { x: w.x, y: w.y - b.height - 8 },
    { x: w.x + w.width + 8, y: w.y },
    { x: w.x - b.width - 8, y: w.y },
  ].filter(Boolean).map((r) => ({
    x: Math.min(Math.max(r.x, wa.x + 4), wa.x + wa.width - b.width - 4),
    y: Math.min(Math.max(r.y, wa.y + 4), wa.y + wa.height - b.height - 4),
  }));
  const pick = candidates.find((r) => !hit({ x: r.x, y: r.y, width: b.width, height: b.height })) || candidates[0];
  imgWin.setBounds({ x: pick.x, y: pick.y, width: b.width, height: b.height }, false);
  panelStates.img = { snapped: true, dx: pick.x - w.x, dy: pick.y - w.y };
}
function createImagePanel() {
  if (imgWin && !imgWin.isDestroyed()) return imgWin;
  const b = panelTargetBounds();
  panelPositioning = true;
  imgWin = new BrowserWindow({
    width: b.width, height: b.height, x: b.x, y: b.y,
    frame: false, transparent: true, resizable: true, skipTaskbar: true,
    alwaysOnTop: Boolean(loadSettings().alwaysOnTop), hasShadow: false, minWidth: 260, minHeight: 420,
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  imgWin.loadFile('panel.html', { query: { only: 'img' } });
  setTimeout(() => { panelPositioning = false; }, 600);
  attachSnap(imgWin);
  return imgWin;
}
function openPanel(tab) {
  if (tab === 'img') {
    const fresh = !imgWin || imgWin.isDestroyed() || !imgWin.isVisible();
    const win = createImagePanel();
    if (fresh) positionImagePanel();
    const show = () => { if (!win || win.isDestroyed()) return; if (!win.isVisible()) win.show(); win.focus(); setTimeout(arrangeDeck, 500); };
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', show); else show();
    return;
  }
  const fresh = !panelWin || panelWin.isDestroyed() || !panelWin.isVisible();
  const win = createPanel();
  if (fresh) positionPanel();
  const show = () => { if (!win || win.isDestroyed()) return; if (!win.isVisible()) win.show(); win.focus(); };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', show);
  else show();
}
ipcMain.handle('panel:open', (_e, tab) => { openPanel(tab); return { ok: true }; });
ipcMain.on('panel:flip', () => flipDeck());
ipcMain.on('panel:close', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w && !w.isDestroyed()) w.close(); });

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.ico'));
  tray = new Tray(icon);
  tray.setToolTip('ZERO STUDIO 工作台');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '中控台', click: createConsole },
    { label: '显示 / 隐藏悬浮窗', click: () => { if (!widgetWin) createWidget(); else widgetWin.isVisible() ? widgetWin.hide() : widgetWin.show(); } },
    { label: '设置…', click: openSettings },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ]));
  tray.on('double-click', () => { if (!widgetWin) createWidget(); else widgetWin.show(); });
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 1000, height: 760, title: 'ZERO STUDIO 设置', backgroundColor: '#0b0d12', autoHideMenuBar: true,
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  settingsWin.loadFile('settings.html');
  settingsWin.on('closed', () => { settingsWin = null; });
}

async function aiChat({ provider, messages }) {
  const ai = loadSettings().ai || {};
  const isGrs = provider === 'grs';
  const key = decrypt(isGrs ? ai.grsKeyEnc : ai.deepseekKeyEnc);
  if (!key) throw new Error(`请先在设置里填写 ${isGrs ? 'GRS' : 'DeepSeek'} API Key`);
  const base = String((isGrs ? ai.grsBase : ai.deepseekBase) || '').replace(/\/+$/, '');
  const url = base.endsWith('/v1') ? base + '/chat/completions' : base + '/v1/chat/completions';
  const res = await net.fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ model: isGrs ? ai.grsModel : ai.deepseekModel, messages, temperature: 0.6 }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message || data.message || '请求失败 ' + res.status);
  const text = data.choices?.[0]?.message?.content || '';
  if (!text) throw new Error('响应中没有文本');
  return { text };
}

function pickImageUrl(payload) {
  if (!payload) return '';
  for (const k of ['url', 'image_url', 'imageUrl', 'output_url']) if (typeof payload[k] === 'string' && /^https?:|^data:image\//i.test(payload[k])) return payload[k];
  for (const list of [payload.results, payload.data, payload.images, payload.output]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item === 'string' && /^https?:|^data:image\//i.test(item)) return item;
      if (item && typeof item === 'object') {
        for (const k of ['url', 'image_url', 'imageUrl']) if (typeof item[k] === 'string' && /^https?:|^data:image\//i.test(item[k])) return item[k];
        if (item.b64_json) return 'data:image/png;base64,' + item.b64_json;
      }
    }
  }
  return '';
}
async function aiImage({ prompt, aspectRatio, imageSize, images }) {
  const ai = loadSettings().ai || {};
  const key = decrypt(ai.grsKeyEnc);
  if (!key) throw new Error('请先在设置里填写 GRS API Key');
  const base = String(ai.grsBase || 'https://grsai.dakka.com.cn').replace(/\/+$/, '');
  const body = {
    model: ai.imageModel || 'nano-banana-2.1',
    prompt,
    aspectRatio: aspectRatio || ai.aspectRatio || 'auto',
    imageSize: imageSize || ai.imageSize || '1K',
    replyType: 'json',
  };
  if (Array.isArray(images) && images.length) body.images = images.filter((x) => typeof x === 'string' && x.startsWith('data:image/')).slice(0, 4);
  const gen = await net.fetch(base + '/v1/api/generate', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify(body),
  });
  const data = await gen.json().catch(() => ({}));
  if (!gen.ok) throw new Error(data.error?.message || data.message || 'GRS 生图请求失败 ' + gen.status);
  const payload = data.data && typeof data.data === 'object' ? data.data : data;
  let url = pickImageUrl(payload) || pickImageUrl(data);
  if (url) return { url };
  const taskId = payload.id || payload.taskId || payload.task_id || data.id;
  if (!taskId) throw new Error('GRS 未返回任务 ID');
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const poll = await net.fetch(base + '/v1/draw/result', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ id: taskId }),
    });
    const pdata = await poll.json().catch(() => ({}));
    const pp = pdata.data && typeof pdata.data === 'object' ? pdata.data : pdata;
    url = pickImageUrl(pp) || pickImageUrl(pdata);
    if (url) return { url };
    const status = String(pp.status || pp.state || '').toLowerCase();
    if (['failed', 'error', 'violation', 'cancelled', 'canceled'].includes(status)) throw new Error(pp.error || pp.message || '生图失败：' + status);
  }
  throw new Error('生图超时');
}

async function aiChatRaw({ provider, messages, tools }) {
  const ai = loadSettings().ai || {};
  const isGrs = provider === 'grs';
  const key = decrypt(isGrs ? ai.grsKeyEnc : ai.deepseekKeyEnc);
  if (!key) throw new Error(`请先在设置里填写 ${isGrs ? 'GRS' : 'DeepSeek'} API Key`);
  const base = String((isGrs ? ai.grsBase : ai.deepseekBase) || '').replace(/\/+$/, '');
  const url = base.endsWith('/v1') ? base + '/chat/completions' : base + '/v1/chat/completions';
  const body = { model: isGrs ? ai.grsModel : ai.deepseekModel, messages, temperature: 0.4 };
  if (tools) { body.tools = tools; body.tool_choice = 'auto'; }
  const res = await net.fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message || data.message || '请求失败 ' + res.status);
  return data;
}

const AGENT_TOOLS = [
  { type: 'function', function: { name: 'open', description: '打开网址、文件或程序', parameters: { type: 'object', properties: { target: { type: 'string' } }, required: ['target'] } } },
  { type: 'function', function: { name: 'run_shell', description: '执行 PowerShell 命令（需要用户已开启 L4）', parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } } },
  { type: 'function', function: { name: 'read_file', description: '读取文本文件', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'write_file', description: '写入文本文件', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } } },
  { type: 'function', function: { name: 'list_dir', description: '列出目录', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'screenshot', description: '截取屏幕', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'computer_observe', description: '观察桌面：列出所有窗口、当前前台窗口；指定 window 或 pid 时返回该窗口的 UI Automation 控件树和截图路径。做任何鼠标键盘操作前先调用它。', parameters: { type: 'object', properties: { window: { type: 'string', description: '窗口标题包含的文字' }, pid: { type: 'number' }, depth: { type: 'number', description: 'UIA 深度，默认 4' }, limit: { type: 'number', description: '最多返回控件数，默认 220' } } } } },
  { type: 'function', function: { name: 'computer_act', description: '执行桌面操作。action: list_windows/foreground/uia/screenshot/focus/click/move/scroll/drag/type/key/invoke。click 用屏幕绝对坐标；type 输入文字；key 例如 Ctrl+S、Enter、Alt+Tab；invoke 按控件名点击。危险操作会弹窗让用户确认。', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['list_windows', 'foreground', 'uia', 'screenshot', 'focus', 'click', 'move', 'scroll', 'drag', 'type', 'key', 'invoke'] }, window: { type: 'string' }, pid: { type: 'number' }, x: { type: 'number' }, y: { type: 'number' }, x1: { type: 'number' }, y1: { type: 'number' }, x2: { type: 'number' }, y2: { type: 'number' }, text: { type: 'string' }, combo: { type: 'string' }, name: { type: 'string' }, button: { type: 'string', enum: ['left', 'right', 'middle'] }, double: { type: 'boolean' }, delta: { type: 'number' }, depth: { type: 'number' }, limit: { type: 'number' } }, required: ['action'] } } },
  { type: 'function', function: { name: 'computer_look', description: '让视觉模型看当前屏幕/指定窗口截图，返回界面描述和按钮坐标建议。需要 GRS Key；UIA 读不到控件时用它。', parameters: { type: 'object', properties: { window: { type: 'string' }, pid: { type: 'number' }, prompt: { type: 'string' } } } } },
  { type: 'function', function: { name: 'add_todo', description: '添加待办', parameters: { type: 'object', properties: { text: { type: 'string' }, due: { type: 'string' } }, required: ['text'] } } },
  { type: 'function', function: { name: 'generate_image', description: '用 GRS 生成图片', parameters: { type: 'object', properties: { prompt: { type: 'string' } }, required: ['prompt'] } } },
];

async function executeTool(name, args) {
  const s = loadSettings();
  if (name === 'open') return String(controlOpen(args.target));
  if (name === 'run_shell') { if (!s.control?.allowShell) throw new Error('命令行权限未开启'); const r = await controlShell(args.command); return (r.stdout || '') + (r.stderr || '') + '\n[exit ' + r.code + ']'; }
  if (name === 'read_file') return fs.readFileSync(String(args.path), 'utf8').slice(0, 20000);
  if (name === 'write_file') { fs.mkdirSync(path.dirname(String(args.path)), { recursive: true }); fs.writeFileSync(String(args.path), String(args.content || ''), 'utf8'); return '已写入 ' + args.path; }
  if (name === 'list_dir') return fs.readdirSync(String(args.path)).join('\n');
  if (name === 'screenshot') { await controlScreenshot(); return '已截图'; }
  if (name === 'computer_observe') return JSON.stringify(await computerObserve(args)).slice(0, 16000);
  if (name === 'computer_act') return JSON.stringify(await computerAct(String(args.action || ''), args)).slice(0, 6000);
  if (name === 'computer_look') return JSON.stringify(await visionLook(args)).slice(0, 8000);
  if (name === 'add_todo') { const t = addTodo(args.text, args.due); return '已添加待办 #' + t.id; }
  if (name === 'generate_image') { const r = await aiImage({ prompt: args.prompt }); return '已生成：' + r.url; }
  throw new Error('未知工具 ' + name);
}

function dshKernelPaths() {
  const base = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'DeepSeek Harness');
  const exe = path.join(base, 'DeepSeek Harness.exe');
  const bin = path.join(base, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
  if (!fs.existsSync(exe) || !fs.existsSync(bin)) return null;
  return { exe, bin };
}
function setConversationSession(conversationId, sessionId) {
  const s = loadConvStore();
  const conv = s.items.find((c) => c.id === conversationId);
  if (!conv) return;
  conv.dshSessionId = sessionId;
  saveConvStore(s);
}
function dshKernelRun(task, conv) {
  return new Promise((resolve, reject) => {
    const p = dshKernelPaths();
    if (!p) return reject(new Error('未找到 DeepSeek Harness 安装'));
    const ai = loadSettings().ai || {};
    const key = decrypt(ai.deepseekKeyEnc);
    if (!key) return reject(new Error('未配置 DeepSeek Key，无法使用 DSH 内核'));
    const cwd = path.join(app.getPath('userData'), 'dsh-workspace');
    fs.mkdirSync(cwd, { recursive: true });
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', DEEPSEEK_API_KEY: key };
    delete env.DEEPSEEK_BASE_URL;
    delete env.DEEPSEEK_MODEL;
    const args = ['--profile', 'headless', '--json', '--approval-policy', 'never'];
    if (conv.dshSessionId) args.push('--session-id', conv.dshSessionId);
    args.push(String(task || ''));
    const child = spawn(p.exe, [p.bin, ...args], { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', sessionId = '';
    let finalText = null, finalErr = null;
    const timer = setTimeout(() => { try { child.kill(); } catch (_) {} reject(new Error('DSH 内核执行超时')); }, 240000);
    const handle = (line) => {
      if (!line.trim()) return;
      try {
        const ev = JSON.parse(line);
        if (ev.type === 'session' && ev.sessionId) sessionId = ev.sessionId;
        if (ev.type === 'final') {
          finalText = ev.text || '';
          if (ev.reason?.kind === 'error') finalErr = ev.reason.error?.message || 'DSH 执行失败';
        }
      } catch (_) {}
    };
    child.stdout.on('data', (b) => {
      out += b.toString('utf8');
      let i;
      while ((i = out.indexOf('\n')) >= 0) { handle(out.slice(0, i)); out = out.slice(i + 1); }
    });
    child.stderr.on('data', (b) => { err += b.toString('utf8'); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (out.trim()) handle(out);
      if (finalErr) return reject(new Error(finalErr));
      if (code !== 0 && !finalText) return reject(new Error((err || 'DSH 内核退出 ' + code).slice(0, 600)));
      if (sessionId) setConversationSession(conv.id, sessionId);
      resolve({ reply: finalText || '', steps: [], kernel: 'dsh', sessionId });
    });
  });
}
async function agentRun(task) {
  const conv = currentConversation();
  try {
    const r = await dshKernelRun(task, conv);
    appendConversation(task, r.reply);
    return r;
  } catch (e) {
    const fb = await agentRunLocal(task, conv);
    fb.kernelError = e.message;
    return fb;
  }
}
async function agentRunLocal(task, conv) {
  const history = conv.messages.slice(-20).map((m) => ({ role: m.role, content: m.content }));
  const msgs = [
    { role: 'system', content: '你是 ZERO STUDIO 桌面工作台的执行型助手（类似 Codex）。可以调用工具完成任务；危险操作（删除/关机/格式化）必须先说明并等待用户确认，不要直接执行。涉及桌面操作时先调用 computer_observe 观察窗口和控件，再决定 computer_act；坐标使用屏幕绝对像素，点击前确认目标窗口在前台。回答用中文，简洁。' },
    ...history,
    { role: 'user', content: String(task || '') },
  ];
  const steps = [];
  for (let i = 0; i < 6; i++) {
    const data = await aiChatRaw({ provider: 'deepseek', messages: msgs, tools: AGENT_TOOLS });
    const msg = data.choices?.[0]?.message || {};
    msgs.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls });
    if (!msg.tool_calls || !msg.tool_calls.length) {
      const reply = msg.content || '';
      appendConversation(task, reply);
      return { reply, steps, conversationId: conv.id };
    }
    for (const call of msg.tool_calls) {
      let result = '';
      try {
        const args = JSON.parse(call.function.arguments || '{}');
        result = await executeTool(call.function.name, args);
        steps.push({ tool: call.function.name, args, ok: true, result: String(result).slice(0, 2000) });
      } catch (e) {
        result = '错误：' + e.message;
        steps.push({ tool: call.function.name, ok: false, result });
      }
      msgs.push({ role: 'tool', tool_call_id: call.id, content: String(result).slice(0, 8000) });
    }
  }
  return { reply: '执行步骤过多，已暂停。', steps, conversationId: conv.id };
}
async function controlScreenshot() {
  const s = loadSettings();
  if (!s.control?.allowScreen) throw new Error('截图权限未开启');
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1600, height: 900 } });
  if (!sources.length) throw new Error('没有可截图的屏幕');
  return { dataUrl: sources[0].thumbnail.toDataURL() };
}
function controlOpen(target) {
  const s = loadSettings();
  if (!s.control?.allowOpen) throw new Error('打开权限未开启');
  if (/^https?:\/\//i.test(target)) shell.openExternal(target);
  else if (fs.existsSync(target)) shell.openPath(target);
  else exec(`start "" "${String(target).replace(/"/g, '')}"`);
  return { ok: true };
}
function controlClipboard(mode, text) {
  const s = loadSettings();
  if (!s.control?.allowClipboard) throw new Error('剪贴板权限未开启');
  if (mode === 'write') { clipboard.writeText(String(text || '')); return { ok: true }; }
  return { text: clipboard.readText() };
}
function controlInput(text) {
  const s = loadSettings();
  if (!s.control?.allowInput) throw new Error('输入权限未开启');
  clipboard.writeText(String(text || ''));
  exec(`powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms; Start-Sleep -Milliseconds 300; [System.Windows.Forms.SendKeys]::SendWait('^v')"`);
  return { ok: true };
}
function computerScriptPath() {
  const dest = path.join(app.getPath('userData'), 'computer.ps1');
  const src = path.join(__dirname, 'scripts', 'computer.ps1');
  try {
    const sm = fs.statSync(src).mtimeMs;
    if (!fs.existsSync(dest) || fs.statSync(dest).mtimeMs !== sm) fs.copyFileSync(src, dest);
  } catch (e) {
    throw new Error('电脑操控脚本缺失：' + e.message);
  }
  return dest;
}
function computerAudit(action, args, ok, result) {
  try {
    const p = path.join(app.getPath('userData'), 'computer_audit.jsonl');
    const row = { ts: new Date().toISOString(), action, args, ok, result: String(result || '').slice(0, 300) };
    fs.appendFileSync(p, JSON.stringify(row) + '\n', 'utf8');
  } catch (_) {}
}
function computerRun(action, args) {
  return new Promise((resolve, reject) => {
    const script = computerScriptPath();
    const payload = JSON.stringify(args || {});
    execFile('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', action, '-Json', payload],
      { timeout: 45000, windowsHide: true, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => {
        const out = String(stdout || '').replace(/^\uFEFF/, '').trim();
        const line = out.split(/\r?\n/).filter(Boolean).pop() || '';
        if (line) {
          try {
            const parsed = JSON.parse(line);
            resolve(parsed);
            return;
          } catch (_) {}
        }
        reject(new Error(String(stderr || out || (err && err.message) || '电脑操控执行失败').slice(0, 800)));
      });
  });
}
let computerApproveUntil = 0;
async function computerConfirm(action, args) {
  const labels = { click: '点击鼠标', type: '输入文字', key: '按键', scroll: '滚动', drag: '拖拽', move: '移动鼠标', invoke: '点击控件', screenshot: '截屏' };
  if (Date.now() < computerApproveUntil) return;
  const r = await dialog.showMessageBox({
    type: 'warning',
    title: '电脑操控确认',
    message: 'AI 请求：' + (labels[action] || action),
    detail: JSON.stringify(args || {}).slice(0, 600),
    buttons: ['允许', '取消'],
    defaultId: 1,
    cancelId: 1,
    checkboxLabel: '2 分钟内不再询问',
    checkboxChecked: false,
    noLink: true,
  });
  if (r.response !== 0) throw new Error('用户取消了电脑操控');
  if (r.checkboxChecked) computerApproveUntil = Date.now() + 120000;
}
async function computerObserve(args) {
  const s = loadSettings();
  if (!s.control?.allowScreen) throw new Error('截图/读取窗口权限未开启');
  const windows = await computerRun('list_windows', {});
  const foreground = await computerRun('foreground', {});
  let uia = null;
  if (args?.window || args?.pid) {
    uia = await computerRun('uia', { window: args.window, pid: args.pid, depth: args.depth || 4, limit: args.limit || 220 });
  }
  const shot = await computerRun('screenshot', { window: args?.window, pid: args?.pid });
  return { windows, foreground, uia, screenshot: shot.path };
}
async function computerAct(action, args) {
  if (computerPaused) throw new Error('电脑操控已暂停，按 Ctrl+Alt+Q 恢复');
  const s = loadSettings();
  const readOnly = ['list_windows', 'foreground', 'uia', 'screenshot'].includes(action);
  if (readOnly && !s.control?.allowScreen) throw new Error('读取窗口/截屏权限未开启');
  if (!readOnly && !s.control?.allowInput) throw new Error('鼠标键盘权限未开启');
  if (!readOnly) await computerConfirm(action, args);
  const result = await computerRun(action, args || {});
  computerAudit(action, args, true, JSON.stringify(result));
  return result;
}
async function visionLook(args) {
  if (computerPaused) throw new Error('电脑操控已暂停，按 Ctrl+Alt+Q 恢复');
  const s = loadSettings();
  if (!s.control?.allowScreen) throw new Error('截屏权限未开启');
  const key = decrypt(s.ai?.grsKeyEnc);
  if (!key) throw new Error('需要先在设置里填写 GRS API Key 才能让 AI 看屏幕');
  const shot = await computerRun('screenshot', { window: args?.window, pid: args?.pid });
  const b64 = fs.readFileSync(shot.path).toString('base64');
  const base = String(s.ai?.grsBase || 'https://grsaiapi.com/v1').replace(/\/+$/, '');
  const url = base.endsWith('/v1') ? base + '/chat/completions' : base + '/v1/chat/completions';
  const model = String(s.ai?.visionModel || 'gpt-6.1-terra');
  const prompt = String(args?.prompt || '请描述这张屏幕截图的内容。列出可点击的按钮、输入框及其屏幕坐标（像素），用简洁中文回答。');
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: 'data:image/png;base64,' + b64 } }] }], max_tokens: 1200 }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error('视觉模型失败：' + (data.error?.message || res.status));
  const text = data.choices?.[0]?.message?.content || '';
  computerAudit('vision_look', { window: args?.window }, true, text);
  return { description: String(text).slice(0, 6000), screenshot: shot.path };
}
function speechScriptPath() {
  const dest = path.join(app.getPath('userData'), 'speech.ps1');
  const src = path.join(__dirname, 'scripts', 'speech.ps1');
  const sm = fs.statSync(src).mtimeMs;
  if (!fs.existsSync(dest) || fs.statSync(dest).mtimeMs !== sm) fs.copyFileSync(src, dest);
  return dest;
}
function speechListen(seconds) {
  return new Promise((resolve, reject) => {
    const script = speechScriptPath();
    const sec = Math.max(2, Math.min(30, Number(seconds) || 8));
    execFile('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script, '-Seconds', String(sec)],
      { timeout: (sec + 15) * 1000, windowsHide: true, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => {
        const out = String(stdout || '').replace(/^\uFEFF/, '').trim();
        try { resolve(JSON.parse(out.split(/\r?\n/).filter(Boolean).pop() || '{}')); }
        catch (_) { reject(new Error(String(stderr || out || '语音识别失败').slice(0, 400))); }
      });
  });
}
function controlShell(command) {
  const s = loadSettings();
  if (!s.control?.allowShell) throw new Error('命令行权限未开启');
  return new Promise((resolve) => {
    exec(String(command || ''), { timeout: 60000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? err.code : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function addTodo(text, due) {
  const list = loadTodos();
  const item = { id: Date.now(), text: String(text || '').trim(), due: due || null, done: false, notified: false, created: Date.now() };
  if (!item.text) throw new Error('待办内容为空');
  list.push(item);
  saveTodos(list);
  return item;
}
function doneTodo(id) {
  const list = loadTodos();
  const t = list.find((x) => String(x.id) === String(id));
  if (t) t.done = true;
  saveTodos(list);
  return list;
}

ipcMain.handle('settings:get', () => {
  const s = loadSettings();
  const ai = { ...s.ai }; const hasDeepseekKey = Boolean(ai.deepseekKeyEnc); const hasGrsKey = Boolean(ai.grsKeyEnc);
  delete ai.deepseekKeyEnc; delete ai.grsKeyEnc;
  return { ...s, ai, hasDeepseekKey, hasGrsKey, passwordEnc: undefined, hasPassword: Boolean(s.passwordEnc) };
});
ipcMain.handle('settings:save', async (_e, next) => {
  const cur = loadSettings();
  const merged = { ...cur, ...next };
  if (next.password) merged.passwordEnc = encrypt(next.password);
  delete merged.password;
  merged.ai = { ...(cur.ai || {}), ...(next.ai || {}) };
  merged.control = { ...(cur.control || {}), ...(next.control || {}) };
  if (next.ai?.deepseekKey) merged.ai.deepseekKeyEnc = encrypt(next.ai.deepseekKey);
  if (next.ai?.grsKey) merged.ai.grsKeyEnc = encrypt(next.ai.grsKey);
  delete merged.ai.deepseekKey; delete merged.ai.grsKey;
  saveSettings(merged);
  resolvedBase = '';
  applyWindowSettings();
  startPolling();
  if (!consoleWin) createConsole();
  return { ok: true };
});
ipcMain.handle('settings:test', async () => {
  try {
    await login();
    const r = await fetchJson('/api/monitor/metrics');
    const mode = resolvedLan ? '内网' : '公网';
    return { ok: true, msg: `连接成功（${mode} ${resolvedBase}）CPU ` + Math.round(r.metrics?.cpu?.pct ?? 0) + '%' };
  } catch (e) { return { ok: false, msg: e.message }; }
});
ipcMain.handle('snapshot:get', () => lastSnapshot || refresh());
ipcMain.handle('todos:list', () => loadTodos());
ipcMain.handle('todos:add', (_e, text, due) => addTodo(text, due));
ipcMain.handle('todos:done', (_e, id) => doneTodo(id));
ipcMain.handle('conversations:current', () => { const c = currentConversation(); return { id: c.id, title: c.title, messages: c.messages }; });
ipcMain.handle('conversations:new', () => newConversation());
ipcMain.handle('conversations:list', () => conversationList());
ipcMain.handle('conversations:load', (_e, id) => loadConversation(id));
ipcMain.handle('ai:chat', (_e, p) => aiChat(p || {}));
ipcMain.handle('ai:image', (_e, p) => aiImage(p || {}));
ipcMain.handle('agent:run', (_e, text) => agentRun(text));
ipcMain.handle('control:screenshot', () => controlScreenshot());
ipcMain.handle('control:open', (_e, t) => controlOpen(String(t || '')));
ipcMain.handle('control:clipboard', (_e, m, t) => controlClipboard(m, t));
ipcMain.handle('control:input', (_e, t) => controlInput(t));
ipcMain.handle('control:shell', (_e, c) => controlShell(c));
ipcMain.handle('computer:observe', (_e, a) => computerObserve(a || {}));
ipcMain.handle('computer:act', (_e, action, a) => computerAct(String(action || ''), a || {}));
ipcMain.handle('speech:listen', (_e, s) => speechListen(s));
ipcMain.handle('ps:capture', () => psCapture());
ipcMain.handle('ps:lastCanvas', () => lastPsCanvas);
ipcMain.on('widget:hide', () => { if (widgetWin) widgetWin.hide(); });
ipcMain.handle('widget:panel', (_e, open) => {
  if (!widgetWin || widgetWin.isDestroyed()) return { side: null };
  const want = Boolean(open);
  if (want && !panelOpen) {
    const base = widgetWin.getBounds();
    panelBaseBounds = base;
    const disp = screen.getDisplayMatching(base).workArea;
    const center = base.x + base.width / 2;
    const side = center < disp.x + disp.width / 2 ? 'right' : 'left';
    const extra = 370;
    let x = side === 'left' ? base.x - extra : base.x;
    x = Math.max(disp.x, Math.min(x, disp.x + disp.width - (base.width + extra)));
    const targetH = Math.max(base.height, 640);
    let y = base.y;
    if (y + targetH > disp.y + disp.height) y = Math.max(disp.y, disp.y + disp.height - targetH);
    panelSide = side;
    panelOpen = true;
    widgetWin.setBounds({ x, y, width: base.width + extra, height: targetH }, true);
    return { side };
  }
  if (!want && panelOpen) {
    panelOpen = false;
    if (panelBaseBounds) widgetWin.setBounds(panelBaseBounds, true);
    const side = panelSide;
    panelSide = null;
    return { side };
  }
  return { side: panelSide };
});
ipcMain.on('widget:openSettings', openSettings);
ipcMain.on('widget:console', () => createConsole());
ipcMain.on('widget:lock', () => { const s = loadSettings(); saveSettings({ ...s, locked: !s.locked }); applyWindowSettings(); });
ipcMain.on('app:quit', () => app.quit());
ipcMain.on('widget:resize', (_e, h) => {
  if (!widgetWin || panelOpen) return;
  const b = widgetWin.getBounds();
  widgetWin.setBounds({ x: b.x, y: b.y, width: b.width, height: Math.max(260, Math.min(900, Number(h) || 380)) });
});

// ==================== PS 桥（WebSocket 8798） ====================
let psServer = null;
let psSocket = null;
let pendingCapture = null;
let lastPsCanvas = '';

function startPsBridge() {
  if (psServer) return;
  try {
    psServer = new WebSocketServer({ host: '127.0.0.1', port: 8798 });
  } catch (e) { console.error('PS 桥启动失败', e); return; }
  psServer.on('connection', (ws) => {
    psSocket = ws;
    broadcast('ps:bridge', true);
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'canvas' && typeof msg.dataUrl === 'string' && msg.dataUrl.startsWith('data:image/')) {
          lastPsCanvas = msg.dataUrl.slice(0, 30 * 1024 * 1024);
          if (pendingCapture) { pendingCapture.resolve(lastPsCanvas); pendingCapture = null; }
          broadcast('ps:canvas', lastPsCanvas);
        }
      } catch (_) {}
    });
    ws.on('close', () => { if (psSocket === ws) { psSocket = null; broadcast('ps:bridge', false); } });
    ws.on('error', () => {});
  });
  psServer.on('error', (e) => console.error('PS 桥错误', e.message));
}

function psCapture() {
  return new Promise((resolve, reject) => {
    if (!psSocket || psSocket.readyState !== 1) return reject(new Error('PS 桥未连接：请先在 Photoshop 打开 ZERO 桥插件'));
    pendingCapture = { resolve, reject };
    try { psSocket.send(JSON.stringify({ type: 'capture' })); } catch (e) { pendingCapture = null; return reject(e); }
    setTimeout(() => {
      if (pendingCapture) { pendingCapture = null; reject(new Error('PS 截取超时')); }
    }, 20000);
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => createConsole());
  app.whenReady().then(() => {
    app.setAppUserModelId('online.zezero.workbench');
    createWidget();
    try { globalShortcut.register('CommandOrControl+Alt+Q', () => { computerPaused = !computerPaused; try { new Notification({ title: 'ZERO STUDIO', body: computerPaused ? '电脑操控已暂停' : '电脑操控已恢复' }).show(); } catch (_) {} }); } catch (_) {}
    try { createTray(); } catch (e) { console.error('tray failed', e); }
    startPolling();
    startDomainMonitor();
    startPSDetect();
  startPsBridge();
    startTodoReminders();
  startPushPolling();
    const firstRun = !fs.existsSync(settingsPath());
    if (firstRun) openSettings();
    else if (!process.argv.includes('--hidden')) createConsole();
    app.on('activate', () => { if (!widgetWin) createWidget(); });
  });
}
app.on('window-all-closed', () => {});
