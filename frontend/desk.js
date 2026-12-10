// 生产图册窗口（模拟线上还在打开的旧发布页面）。
// 每次打开登记一条会话，每次请求分片写一条访问记录，供工作台死码检测核对。
// 键名与 src/atlas/protocol.ts 保持一致，改动时必须同步。
const CURRENT_RELEASE_KEY = 'chunk-station:current-release';
const ATLAS_SESSIONS_KEY = 'chunk-station:atlas-sessions';
const ATLAS_ACCESS_KEY = 'chunk-station:atlas-access';
const ATLAS_HOLD_KEY = 'chunk-station:atlas-hold';
const ATLAS_FAIL_KEY = 'chunk-station:atlas-fail';

// 本图册可能用到的分片：入口脚本 + 沿线剖面（按需加载）
const CHUNKS = ['desk.js', 'profile.js'];

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function makeId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

// 窗口打开时的发布版本就是这只图册的"原发布"，之后切换当前发布不影响它
const current = readJSON(CURRENT_RELEASE_KEY, null);
const release = current && current.release ? current.release : '未发布';
const openedAt = new Date().toISOString();
const session = { id: makeId('ATL'), release, openedAt, closedAt: null, chunks: CHUNKS };

const sessions = readJSON(ATLAS_SESSIONS_KEY, []);
sessions.push(session);
writeJSON(ATLAS_SESSIONS_KEY, sessions);

const accesses = readJSON(ATLAS_ACCESS_KEY, []);
function recordAccess(access) {
  accesses.push(access);
  writeJSON(ATLAS_ACCESS_KEY, accesses);
  renderStatus();
}
function resolveAccess(id, patch) {
  const access = accesses.find((item) => item.id === id);
  if (access) {
    Object.assign(access, patch, { resolvedAt: new Date().toISOString() });
    writeJSON(ATLAS_ACCESS_KEY, accesses);
  }
  renderStatus();
}

// 入口分片随页面加载已经完成，记一笔已取得
recordAccess({
  id: makeId('ACC'),
  sessionId: session.id,
  release,
  chunk: 'desk.js',
  state: 'loaded',
  requestedAt: openedAt,
  resolvedAt: openedAt,
});

window.addEventListener('pagehide', () => {
  session.closedAt = new Date().toISOString();
  writeJSON(ATLAS_SESSIONS_KEY, sessions);
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 演练开关挂起时，模拟旧分片还在传输，响应迟迟不返回
async function waitWhileHeld() {
  while (localStorage.getItem(ATLAS_HOLD_KEY) === '1') {
    renderStatus();
    await sleep(200);
  }
}

const button = document.querySelector('#open');
button.addEventListener('click', async () => {
  const access = {
    id: makeId('ACC'),
    sessionId: session.id,
    release,
    chunk: 'profile.js',
    state: 'requested',
    requestedAt: new Date().toISOString(),
    resolvedAt: null,
  };
  recordAccess(access);
  try {
    await waitWhileHeld();
    if (localStorage.getItem(ATLAS_FAIL_KEY) === '1') {
      throw new Error('分片响应 404（模拟旧分片已无法取得）');
    }
    const { renderProfile } = await import('./profile.js');
    renderProfile(document.querySelector('#profile'));
    resolveAccess(access.id, { state: 'loaded' });
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    resolveAccess(access.id, { state: 'failed', error: message });
    document.querySelector('#profile').textContent = `沿线剖面加载失败：${message}`;
  }
});

// ===== 演练开关与状态展示 =====

const holdToggle = document.querySelector('#toggle-hold');
const failToggle = document.querySelector('#toggle-fail');
holdToggle.checked = localStorage.getItem(ATLAS_HOLD_KEY) === '1';
failToggle.checked = localStorage.getItem(ATLAS_FAIL_KEY) === '1';
holdToggle.addEventListener('change', () => {
  if (holdToggle.checked) localStorage.setItem(ATLAS_HOLD_KEY, '1');
  else localStorage.removeItem(ATLAS_HOLD_KEY);
  renderStatus();
});
failToggle.addEventListener('change', () => {
  if (failToggle.checked) localStorage.setItem(ATLAS_FAIL_KEY, '1');
  else localStorage.removeItem(ATLAS_FAIL_KEY);
  renderStatus();
});

const STATE_TEXT = { requested: '请求中', loaded: '已取得', failed: '未取得' };

function renderStatus() {
  const panel = document.querySelector('#session');
  if (!panel) return;
  const mine = accesses.filter((access) => access.sessionId === session.id);
  const lines = [
    `会话：${session.id}`,
    `原发布：${session.release}`,
    `分片：${CHUNKS.join('、')}`,
  ];
  for (const access of mine) {
    const state = STATE_TEXT[access.state] || access.state;
    lines.push(`访问 ${access.id}：${access.chunk} ${state}${access.error ? `（${access.error}）` : ''}`);
  }
  if (localStorage.getItem(ATLAS_HOLD_KEY) === '1') lines.push('分片响应挂起中（演练开关）');
  if (localStorage.getItem(ATLAS_FAIL_KEY) === '1') lines.push('旧分片缺失模拟开启（演练开关）');
  panel.textContent = lines.join('\n');
}

renderStatus();
