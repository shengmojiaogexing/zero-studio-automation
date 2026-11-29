const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function setTab(tab) {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $('paneImg').classList.toggle('active', tab === 'img');
  $('paneChat').classList.toggle('active', tab === 'chat');
  if (tab === 'chat') setTimeout(() => $('cmdInput').focus(), 60);
}
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
const ONLY = new URLSearchParams(location.search).get('only');
if (ONLY === 'chat' || ONLY === 'img') {
  document.querySelectorAll('.tab').forEach((b) => { b.style.display = 'none'; });
  setTab(ONLY);
}
$('closeBtn').addEventListener('click', () => window.zs.closePanel());
window.zs.onPanelTab((tab) => setTab(tab));
let deckMode = false;
let lastFlip = 0;
window.zs.onDeck((s) => {
  deckMode = Boolean(s && s.on);
  document.body.classList.toggle('deck', deckMode);
});
window.addEventListener('wheel', (e) => {
  if (!deckMode) return;
  e.preventDefault();
  const now = Date.now();
  if (now - lastFlip < 360) return;
  lastFlip = now;
  window.zs.flipPanel();
}, { passive: false });

function showEmptyChat() {
  $('chatLog').innerHTML = '<div class="emptyChat"><div><b>开始对话</b>输入一句话，或点下面的快捷指令<br>AI 会直接帮你处理订单、文件和电脑操作</div></div>';
  $('chatLog').classList.add('show');
}
function addMsg(role, text, err) {
  const empty = $('chatLog').querySelector('.emptyChat');
  if (empty) empty.remove();
  const d = document.createElement('div');
  d.className = 'msg ' + role + (err ? ' err' : '');
  d.textContent = text;
  $('chatLog').appendChild(d);
  $('chatLog').classList.add('show');
  $('chatLog').scrollTop = $('chatLog').scrollHeight;
}

async function refreshConvList() {
  const list = await window.zs.listConversations();
  $('convSelect').innerHTML = list.map((c) =>
    `<option value="${c.id}" ${c.active ? 'selected' : ''}>${esc(c.title || '新对话')}（${c.count}）</option>`
  ).join('');
}
async function renderConversation() {
  const c = await window.zs.getConversation();
  $('chatLog').innerHTML = '';
  if (!c.messages.length) showEmptyChat();
  else c.messages.forEach((m) => addMsg(m.role === 'user' ? 'user' : 'assistant', m.content));
  await refreshConvList();
}
$('newConv').addEventListener('click', async () => {
  await window.zs.newConversation();
  $('chatLog').innerHTML = '';
  showEmptyChat();
  await refreshConvList();
  $('cmdInput').focus();
});
$('convSelect').addEventListener('change', async (e) => {
  if (!e.target.value) return;
  await window.zs.loadConversation(e.target.value);
  await renderConversation();
});

function syncComposer() {
  const t = $('cmdInput');
  t.style.height = 'auto';
  t.style.height = Math.min(108, Math.max(42, t.scrollHeight)) + 'px';
  $('cmdSend').disabled = !t.value.trim();
}
$('cmdInput').addEventListener('input', syncComposer);

async function runAgent() {
  const text = $('cmdInput').value.trim();
  if (!text) return;
  $('cmdInput').value = '';
  syncComposer();
  addMsg('user', text);
  addMsg('assistant', '执行中…');
  const pending = $('chatLog').lastElementChild;
  $('cmdSend').disabled = true;
  $('state').textContent = '思考中…';
  try {
    const r = await window.zs.agent(text);
    pending.remove();
    if (r.steps?.length) addMsg('assistant', '执行步骤：\n' + r.steps.map((s) => `${s.ok ? '✓' : '✗'} ${s.tool} → ${String(s.result || '').slice(0, 200)}`).join('\n'));
    if (r.kernelError) addMsg('assistant', 'DSH 内核不可用，已回退内置：' + r.kernelError, true);
    if (r.reply) addMsg('assistant', r.reply);
    $('state').textContent = r.kernel ? 'DSH 内核' : '内置工具';
    await refreshConvList();
  } catch (e) {
    pending.remove();
    addMsg('assistant', '失败：' + e.message, true);
    $('state').textContent = '出错';
  } finally {
    syncComposer();
  }
}
function quickAsk(text) { $('cmdInput').value = text; runAgent(); }
$('cmdSend').addEventListener('click', runAgent);
$('cmdInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); runAgent(); } });
$('cmdMic').addEventListener('click', async () => {
  const b = $('cmdMic'); b.disabled = true; const old = b.innerHTML; b.textContent = '聆听中（请说话）…';
  try {
    const r = await window.zs.speechListen(10);
    const t = String(r?.text || '').trim();
    if (t) { $('cmdInput').value = ($('cmdInput').value ? $('cmdInput').value + ' ' : '') + t; $('cmdInput').focus(); }
    else addMsg('assistant', '没有识别到语音：请检查 Windows 麦克风权限，或靠近麦克风再说一次。');
  } catch (e) { addMsg('assistant', '语音识别失败：' + e.message, true); }
  finally { b.disabled = false; b.innerHTML = old; }
});

let refImages = [];
function renderRefs() {
  $('refPreviews').innerHTML = refImages.map((src, i) =>
    `<span class="refImg"><img src="${src}"><button class="btn" onclick="removeRef(${i})">×</button></span>`
  ).join('') + (refImages.length ? `<span class="hint">已附加 ${refImages.length} 张</span>` : '');
}
function removeRef(i) { refImages.splice(i, 1); renderRefs(); }
window.removeRef = removeRef;
function addRefFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  const reader = new FileReader();
  reader.onload = () => { refImages.push(String(reader.result)); if (refImages.length > 4) refImages = refImages.slice(-4); renderRefs(); };
  reader.readAsDataURL(file);
}
$('imgPick').addEventListener('click', () => $('imgFile').click());
$('imgFile').addEventListener('change', (e) => Array.from(e.target.files || []).forEach(addRefFile));
$('imgPrompt').addEventListener('paste', (e) => Array.from(e.clipboardData?.items || []).forEach((it) => { if (it.type.startsWith('image/')) addRefFile(it.getAsFile()); }));
$('imgPrompt').addEventListener('dragover', (e) => e.preventDefault());
$('imgPrompt').addEventListener('drop', (e) => { e.preventDefault(); Array.from(e.dataTransfer?.files || []).forEach(addRefFile); });
$('psGrab').addEventListener('click', async () => {
  try { $('imgHint').textContent = '正在从 PS 截取…'; await window.zs.psCapture(); $('imgHint').textContent = '已从 PS 截取画布'; }
  catch (e) { $('imgHint').textContent = 'PS 截取失败：' + e.message; }
});
window.zs.onPsBridge((on) => { $('psGrab').textContent = on ? '从 PS 截取' : 'PS 桥未连接'; });
window.zs.onPsCanvas((data) => { refImages.push(data); if (refImages.length > 4) refImages = refImages.slice(-4); renderRefs(); });
$('imgGen').addEventListener('click', async () => {
  const prompt = $('imgPrompt').value.trim();
  if (!prompt && !refImages.length) return;
  $('imgHint').textContent = '生成中…';
  $('imgGen').disabled = true;
  try {
    const r = await window.zs.generateImage({ prompt, aspectRatio: $('imgAspect').value.trim() || 'auto', imageSize: $('imgSize').value, images: refImages });
    $('genImg').src = r.url; $('genImg').style.display = 'block'; $('imgPlaceholder').style.display = 'none'; $('imgHint').textContent = '完成';
  } catch (e) { $('imgHint').textContent = '失败：' + e.message; }
  finally { $('imgGen').disabled = false; }
});

syncComposer();
renderConversation();
