const { app, core } = require('photoshop');
const uxp = require('uxp');
const fsLocal = uxp.storage.localFileSystem;

let socket = null;
let retry = null;

function setState(text, on) {
  const el = document.getElementById('state');
  const dot = document.getElementById('dot');
  if (el) el.textContent = text;
  if (dot) dot.classList.toggle('on', !!on);
}

function log(text) {
  const el = document.getElementById('log');
  if (el) el.textContent = text;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function captureCanvas() {
  let file = null;
  await core.executeAsModal(async () => {
    const doc = app.activeDocument;
    if (!doc) throw new Error('没有打开的文档');
    const folder = await fsLocal.getTemporaryFolder();
    file = await folder.createFile('zs-ps-capture.png', { overwrite: true });
    await doc.saveAs.png(file, { compression: 6 }, true);
  }, { commandName: 'ZERO 截取画布' });
  if (!file) throw new Error('截取失败');
  const buffer = await file.read({ format: fsLocal.formats.binary });
  return 'data:image/png;base64,' + arrayBufferToBase64(buffer);
}

async function sendCanvas() {
  if (!socket || socket.readyState !== 1) { log('未连接工作台'); return; }
  try {
    document.getElementById('send').disabled = true;
    log('截取中…');
    const dataUrl = await captureCanvas();
    socket.send(JSON.stringify({ type: 'canvas', dataUrl }));
    log('已发送画布（' + Math.round(dataUrl.length / 1024) + ' KB）');
  } catch (e) {
    log('失败：' + (e.message || e));
  } finally {
    document.getElementById('send').disabled = false;
  }
}

function connect() {
  try { socket = new WebSocket('ws://127.0.0.1:8798'); }
  catch (e) { setState('无法创建连接', false); return; }
  socket.onopen = () => {
    setState('已连接工作台', true);
    document.getElementById('send').disabled = false;
    log('可以发送画布');
  };
  socket.onmessage = async (event) => {
    try {
      const msg = JSON.parse(String(event.data));
      if (msg.type === 'capture') await sendCanvas();
    } catch (_) {}
  };
  socket.onclose = () => {
    setState('工作台未连接，重试中…', false);
    document.getElementById('send').disabled = true;
    if (retry) clearTimeout(retry);
    retry = setTimeout(connect, 3000);
  };
  socket.onerror = () => { try { socket.close(); } catch (_) {} };
}

document.getElementById('send').addEventListener('click', sendCanvas);
connect();
