/* ============================================================================
 * 피클 합동 비서실 · app.js
 *  - 지도(가구 SVG + 캐릭터 DOM), 실시간 톡/말풍선, 공용 보드, 피클 목록
 *  - db.js 의 subscribe/set/update/remove 만 사용합니다.
 * ========================================================================= */

import { OFFICE_CONFIG, DEFAULT_MEMBERS } from './config.js';
import { createOfficeDB } from './db.js';

/* ------------------------------------------------------------------ 상수 */
const MAP_W = 1000;
const MAP_H = 620;
const BOUNDS = { minX: 46, maxX: 954, minY: 108, maxY: 578 };

const LOCAL_SPEED = 245;   // 지도 단위 / 초
const REMOTE_SPEED = 460;
const KEY_SPEED = 245;
const STALE_MS = 45_000;   // 이 시간 넘게 소식이 없으면 오프라인으로 봅니다
const PUBLISH_MS = 220;

const ME_KEY = 'pickle-office:me';
const STATUS_KEY = 'pickle-office:status';

const STATUS = {
  work: { emoji: '💼', label: '업무중' },
  meeting: { emoji: '💬', label: '회의중' },
  break: { emoji: '☕', label: '휴식중' },
  out: { emoji: '🚀', label: '외출중' },
};

const COLORS = {
  lilac: { main: '#CDBDFF', dark: '#9A84E6', text: '#5F4FC4' },
  mint: { main: '#B4E8CE', dark: '#7DC9A8', text: '#24866A' },
  peach: { main: '#FFCBAE', dark: '#F0A87F', text: '#C4712F' },
  sky: { main: '#BEDCFF', dark: '#8CBCE8', text: '#3877BE' },
  lemon: { main: '#FFE7A0', dark: '#E9C967', text: '#A9761E' },
  rose: { main: '#FFC5D6', dark: '#EFA3B8', text: '#C05575' },
};
const COLOR_KEYS = Object.keys(COLORS);
const COLOR_NAMES = { lilac: '라일락', mint: '민트', peach: '피치', sky: '스카이', lemon: '레몬', rose: '로즈' };

const MEMO_COLORS = ['lemon', 'lilac', 'mint', 'sky', 'rose', 'peach'];

const ZONES = [
  { id: 'desks', name: '개인 책상 구역', icon: '🪑', suggest: 'work', rect: { x: 52, y: 108, w: 352, h: 250 }, label: { x: 150, y: 114 } },
  { id: 'meeting', name: '대회의실', icon: '💬', suggest: 'meeting', rect: { x: 448, y: 100, w: 508, h: 254 }, label: { x: 700, y: 112 } },
  { id: 'lounge', name: '커피 라운지', icon: '☕', suggest: 'break', rect: { x: 496, y: 368, w: 460, h: 218 }, label: { x: 762, y: 382 } },
  { id: 'board', name: '전달사항 보드', icon: '📌', suggest: 'work', rect: { x: 52, y: 368, w: 404, h: 218 }, label: { x: 200, y: 382 } },
];

const SEATS = [
  { id: 0, x: 128, y: 232, label: '책상 1' },
  { id: 1, x: 294, y: 232, label: '책상 2' },
  { id: 2, x: 128, y: 350, label: '책상 3' },
  { id: 3, x: 294, y: 350, label: '책상 4' },
];

/* 자음 모양별 눈 위치 (viewBox 72x76 기준) */
const FACES = {
  'ㅇ': { x: 36, y: 41 },
  'ㅁ': { x: 36, y: 41 },
  'ㄱ': { x: 41, y: 33 },
  'ㄴ': { x: 33, y: 36 },
  'ㄷ': { x: 36, y: 40 },
  'ㅅ': { x: 36, y: 44 },
  'ㅈ': { x: 36, y: 38 },
  'ㅎ': { x: 36, y: 49 },
  'ㅂ': { x: 36, y: 39 },
  'ㅊ': { x: 36, y: 47 },
};

/* ------------------------------------------------------------------ 상태 */
const state = {
  db: null,
  me: null,
  members: {},
  presence: {},
  messages: {},
  tasks: {},
  memos: {},
  chars: new Map(),
  keys: new Set(),
  msgInit: false,
  lastMsgTs: 0,
  joinInit: false,
  drag: false,
  dirty: false,
  lastPublish: 0,
  suggestedFor: null,
  lastZone: null,
  boardTab: 'tasks',
};

/* ------------------------------------------------------------------ 도구 */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

const uid = (prefix = 'x') => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const timeOf = (ts) => {
  const d = new Date(ts || Date.now());
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const colorOf = (key) => COLORS[key] || COLORS.lilac;

const isTyping = (event) => {
  const el = event.target;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
};

/* ------------------------------------------------------------------ DOM */
const officeEl = $('#office');
const charsEl = $('#chars');
const stageEl = $('#stage');
const labelsEl = $('#zoneLabels');
const mapArea = $('#mapArea');
const chatLog = $('#chatLog');
const chatForm = $('#chatForm');
const chatInput = $('#chatInput');
const taskForm = $('#taskForm');
const taskInput = $('#taskInput');
const taskAssignee = $('#taskAssignee');
const taskListEl = $('#taskList');
const memoForm = $('#memoForm');
const memoInput = $('#memoInput');
const memoAssignee = $('#memoAssignee');
const memoListEl = $('#memoList');
const peopleListEl = $('#peopleList');
const joinModal = $('#joinModal');
const memberGrid = $('#memberGrid');
const paletteEl = $('#palette');
const connChip = $('#connChip');
const meChip = $('#meChip');
const meDot = $('#meDot');
const meName = $('#meName');
const statusBar = $('#statusBar');
const toastEl = $('#mapToast');
const toastText = $('#toastText');
const toastAction = $('#toastAction');
const toastClose = $('#toastClose');
const mapHint = $('#mapHint');
const panel = $('#panel');

/* ================================================================ 캐릭터 */
function spriteMarkup(glyph, colorKey) {
  const color = colorOf(colorKey);
  const face = FACES[glyph] || FACES['ㅇ'];
  const { x: fx, y: fy } = face;
  const eye = (dx) => `
    <g class="eye" style="--bd:${(Math.random() * 3.6).toFixed(2)}s">
      <ellipse cx="${fx + dx}" cy="${fy}" rx="4.3" ry="5" fill="#FFFFFF" stroke="#5A4A66" stroke-width="1"/>
      <circle cx="${fx + dx}" cy="${fy + 0.6}" r="2.2" fill="#3B2F4A"/>
      <circle cx="${fx + dx - 0.7}" cy="${fy - 0.6}" r="0.7" fill="#FFFFFF"/>
    </g>`;

  return `
  <svg viewBox="0 0 72 78" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <ellipse cx="36" cy="73" rx="17" ry="4.6" fill="#6B4E6E" opacity=".15"/>
    <text class="glyph" x="36" y="40" text-anchor="middle" dominant-baseline="central"
      font-size="52" font-weight="900" fill="${color.main}" stroke="${color.dark}"
      stroke-width="7" stroke-linejoin="round" stroke-linecap="round">${glyph}</text>
    <g class="face">
      ${eye(-8)}${eye(8)}
      <ellipse cx="${fx - 14}" cy="${fy + 7}" rx="3.6" ry="2.2" fill="#FF9BB0" opacity=".62"/>
      <ellipse cx="${fx + 14}" cy="${fy + 7}" rx="3.6" ry="2.2" fill="#FF9BB0" opacity=".62"/>
      <path d="M${fx - 3.4} ${fy + 6.6} q3.4 3.6 6.8 0" fill="none" stroke="#3B2F4A" stroke-width="1.7" stroke-linecap="round"/>
    </g>
    <path d="M${fx + 15} ${fy - 22} q10 -7 14 2 q-9 6 -14 -2z" fill="#9CD7A9" stroke="#7DBF8D" stroke-width="1.6" stroke-linejoin="round"/>
  </svg>`;
}

function ensureChar(id, info = {}) {
  let c = state.chars.get(id);
  if (!c) {
    const el = document.createElement('div');
    el.className = 'pickle';
    el.dataset.id = id;
    el.innerHTML =
      '<div class="speech"></div>' +
      '<div class="nametag"><span class="nt-dot"></span><span class="nt"></span></div>' +
      '<div class="sprite"></div>' +
      '<div class="status-chip"></div>';
    charsEl.appendChild(el);
    c = {
      id,
      el,
      x: info.x ?? 500,
      y: info.y ?? 480,
      tx: info.x ?? 500,
      ty: info.y ?? 480,
      walking: false,
      bubbleTimer: null,
      glyph: null,
      color: null,
    };
    state.chars.set(id, c);
    el.querySelector('.sprite').innerHTML = spriteMarkup(info.glyph || 'ㅇ', info.color || 'lilac');
  }

  const name = info.name || '피클';
  const color = colorOf(info.color);
  const nameEl = c.el.querySelector('.nt');
  if (nameEl.textContent !== name) nameEl.textContent = name;

  const dot = c.el.querySelector('.nt-dot');
  dot.style.background = color.main;
  dot.style.borderColor = color.dark;

  const isMe = state.me && state.me.id === id;
  c.el.classList.toggle('is-me', Boolean(isMe));
  let badge = c.el.querySelector('.nametag .mine');
  if (isMe && !badge) {
    badge = document.createElement('span');
    badge.className = 'mine';
    badge.textContent = '나';
    c.el.querySelector('.nametag').appendChild(badge);
  } else if (!isMe && badge) {
    badge.remove();
  }

  const statusKey = STATUS[info.status] ? info.status : 'work';
  const st = STATUS[statusKey];
  const chip = c.el.querySelector('.status-chip');
  const chipText = `${st.emoji} ${st.label}`;
  if (chip.textContent !== chipText) chip.textContent = chipText;
  chip.dataset.status = statusKey;
  c.el.dataset.status = statusKey;
  c.el.title = info.owner ? `${name} · ${info.owner}` : name;

  if (c.glyph !== (info.glyph || 'ㅇ') || c.color !== (info.color || 'lilac')) {
    c.glyph = info.glyph || 'ㅇ';
    c.color = info.color || 'lilac';
    c.el.querySelector('.sprite').innerHTML = spriteMarkup(c.glyph, c.color);
  }

  return c;
}

function removeChar(id) {
  const c = state.chars.get(id);
  if (!c) return;
  clearTimeout(c.bubbleTimer);
  c.el.remove();
  state.chars.delete(id);
}

function place(c) {
  c.el.style.left = `${(c.x / MAP_W) * 100}%`;
  c.el.style.top = `${(c.y / MAP_H) * 100}%`;
  c.el.style.zIndex = String(Math.round(c.y));
}

function stepToward(c, speed, dt, onStop) {
  const dx = c.tx - c.x;
  const dy = c.ty - c.y;
  const dist = Math.hypot(dx, dy);

  if (dist < 1) {
    c.x = c.tx;
    c.y = c.ty;
    if (c.walking) {
      c.walking = false;
      c.el.classList.remove('walking');
      onStop?.();
    }
    return;
  }

  const len = Math.min(dist, speed * dt);
  c.x += (dx / dist) * len;
  c.y += (dy / dist) * len;

  if (!c.walking) {
    c.walking = true;
    c.el.classList.add('walking');
  }
  if (Math.abs(dx) > 1) {
    c.el.querySelector('.sprite').style.setProperty('--flip', dx < 0 ? '-1' : '1');
  }
}

function paletteDot(glyph, colorKey) {
  const color = colorOf(colorKey);
  return `<span class="person-avatar" style="background:${color.main};color:#3D3247">${esc(glyph)}</span>`;
}

/* ------------------------------------------------------------- 말풍선/ping */
function showBubble(id, text, ms = 8500) {
  if (!text) return;
  const c = state.chars.get(id);
  if (!c) return;
  const bubble = c.el.querySelector('.speech');
  bubble.textContent = String(text).slice(0, 160);
  bubble.classList.add('show');
  clearTimeout(c.bubbleTimer);
  c.bubbleTimer = setTimeout(() => bubble.classList.remove('show'), ms);
}

function pulse(id) {
  const c = state.chars.get(id);
  if (!c) return;
  c.el.classList.remove('ping');
  void c.el.offsetWidth;
  c.el.classList.add('ping');
  setTimeout(() => c.el.classList.remove('ping'), 1700);
}

/* ------------------------------------------------------------------ 지도 */
function layout() {
  const pads = window.innerWidth <= 900 ? 16 : 32;
  const availW = Math.max(240, mapArea.clientWidth - pads);
  const availH = Math.max(180, mapArea.clientHeight - pads);
  let w = Math.min(availW, (availH * MAP_W) / MAP_H);
  w = Math.max(240, w);
  const h = (w * MAP_H) / MAP_W;
  officeEl.style.width = `${w}px`;
  officeEl.style.height = `${h}px`;
  officeEl.style.setProperty('--u', `${w / MAP_W}px`);
}

function buildZoneLabels() {
  labelsEl.innerHTML = ZONES.map(
    (z) => `<div class="zone-label" style="left:${(z.label.x / MAP_W) * 100}%;top:${(z.label.y / MAP_H) * 100}%">
      <span>${z.icon}</span><b>${esc(z.name)}</b></div>`,
  ).join('');
}

function buildHotspots() {
  const g = $('#hotspots');
  const room = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  room.innerHTML =
    SEATS.map(
      (s) => `<rect class="hotspot" data-seat="${s.id}" x="${s.x - 30}" y="${s.y - 18}" width="60" height="54" rx="16"><title>${esc(s.label)}로 이동</title></rect>`,
    ).join('') +
    '<rect class="hotspot" data-action="board" x="86" y="392" width="306" height="176" rx="14"><title>전달사항 보드 열기</title></rect>' +
    '<rect class="hotspot" data-action="door" x="660" y="556" width="144" height="48" rx="14"><title>외출하기</title></rect>';
  g.appendChild(room);
}

function zoneAt(x, y) {
  return ZONES.find((z) => x >= z.rect.x && x <= z.rect.x + z.rect.w && y >= z.rect.y && y <= z.rect.y + z.rect.h) || null;
}

function pointFromEvent(event) {
  const rect = officeEl.getBoundingClientRect();
  return {
    x: clamp(((event.clientX - rect.left) / rect.width) * MAP_W, BOUNDS.minX, BOUNDS.maxX),
    y: clamp(((event.clientY - rect.top) / rect.height) * MAP_H, BOUNDS.minY, BOUNDS.maxY),
  };
}

function moveMeTo(x, y) {
  if (!state.me) { openJoin(); return; }
  const c = state.chars.get(state.me.id);
  if (!c) return;
  c.tx = clamp(x, BOUNDS.minX, BOUNDS.maxX);
  c.ty = clamp(y, BOUNDS.minY, BOUNDS.maxY);
  state.suggestedFor = null;
  state.lastZone = null;
}

/* ------------------------------------------------------------------ 루프 */
function driveMe(c, dt) {
  let dx = 0;
  let dy = 0;
  if (state.keys.has('arrowleft') || state.keys.has('a')) dx -= 1;
  if (state.keys.has('arrowright') || state.keys.has('d')) dx += 1;
  if (state.keys.has('arrowup') || state.keys.has('w')) dy -= 1;
  if (state.keys.has('arrowdown') || state.keys.has('s')) dy += 1;

  if (dx || dy) {
    const len = Math.hypot(dx, dy);
    c.tx = clamp(c.tx + (dx / len) * KEY_SPEED * dt, BOUNDS.minX, BOUNDS.maxX);
    c.ty = clamp(c.ty + (dy / len) * KEY_SPEED * dt, BOUNDS.minY, BOUNDS.maxY);
  }

  stepToward(c, LOCAL_SPEED, dt, onArrive);
}

function onArrive() {
  if (!state.me) return;
  publish(true);
  const c = state.chars.get(state.me.id);
  if (!c) return;

  const zone = zoneAt(c.x, c.y);
  if (!zone) {
    state.lastZone = null;
    return;
  }
  if (state.lastZone !== zone.id) {
    state.lastZone = zone.id;
    state.suggestedFor = null;
  }
  if (!zone.suggest || state.me.status === zone.suggest) return;
  if (state.suggestedFor === zone.id) return;
  if (state.me.status === 'out') return;

  state.suggestedFor = zone.id;
  toast(
    `${zone.icon} ${zone.name}에 도착했어요`,
    `상태를 '${STATUS[zone.suggest].label}'(으)로 바꿀까요?`,
    { label: '바꾸기', onClick: () => setStatus(zone.suggest) },
  );
}

let lastFrame = performance.now();

function loop(now) {
  const dt = Math.min(0.06, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;

  const meChar = state.me ? state.chars.get(state.me.id) : null;
  if (meChar) driveMe(meChar, dt);

  for (const c of state.chars.values()) {
    if (!meChar || c.id !== meChar.id) stepToward(c, REMOTE_SPEED, dt);
    place(c);
  }

  if (meChar && state.me && now - state.lastPublish > PUBLISH_MS) {
    const last = state.lastPublishedPos || { x: -999, y: -999 };
    if (Math.hypot(meChar.x - last.x, meChar.y - last.y) > 2) publish();
  }

  requestAnimationFrame(loop);
}

/* ---------------------------------------------------------------- presence */
function publish(force = false) {
  if (!state.me || !state.db) return;
  const c = state.chars.get(state.me.id);
  if (!c) return;
  const now = Date.now();
  if (!force && now - state.lastPublish < PUBLISH_MS) return;

  const payload = {
    name: state.me.name,
    owner: state.me.owner || '',
    glyph: state.me.glyph || 'ㅇ',
    color: state.me.color || 'lilac',
    status: state.me.status || 'work',
    x: Math.round(c.x * 10) / 10,
    y: Math.round(c.y * 10) / 10,
    ts: now,
  };

  state.lastPublish = now;
  state.lastPublishedPos = { x: c.x, y: c.y };
  state.db.set(`presence/${state.me.id}`, payload);
}

function onPresence(value) {
  state.presence = value || {};
  const now = Date.now();

  for (const [id, p] of Object.entries(state.presence)) {
    if (state.me && id === state.me.id) continue;
    if (!p || now - (p.ts || 0) > STALE_MS) {
      removeChar(id);
      continue;
    }
    const c = ensureChar(id, p);
    if (!c.seen) {
      c.seen = true;
      c.x = p.x;
      c.y = p.y;
    }
    c.tx = clamp(Number(p.x) || c.tx, BOUNDS.minX, BOUNDS.maxX);
    c.ty = clamp(Number(p.y) || c.ty, BOUNDS.minY, BOUNDS.maxY);
  }

  for (const id of Array.from(state.chars.keys())) {
    if (state.me && id === state.me.id) continue;
    const p = state.presence[id];
    if (!p || now - (p.ts || 0) > STALE_MS) removeChar(id);
  }

  schedulePeople();
}

function prunePresence() {
  if (!state.db) return;
  const now = Date.now();
  for (const [id, p] of Object.entries(state.presence || {})) {
    if (state.me && id === state.me.id) continue;
    if (!p) continue;
    if (now - (p.ts || 0) > STALE_MS * 2.2) state.db.remove(`presence/${id}`);
  }
}

/* ------------------------------------------------------------------- 톡 */
function sortedMessages() {
  return Object.values(state.messages || {})
    .filter((m) => m && m.ts)
    .sort((a, b) => a.ts - b.ts);
}

function onMessages(value) {
  state.messages = value || {};
  const list = sortedMessages();
  renderChat(list);

  if (!state.msgInit) {
    state.msgInit = true;
    state.lastMsgTs = list.length ? Math.max(...list.map((m) => m.ts || 0)) : Date.now();
    return;
  }

  const fresh = list.filter((m) => (m.ts || 0) > state.lastMsgTs);
  if (!fresh.length) return;
  state.lastMsgTs = Math.max(state.lastMsgTs, ...fresh.map((m) => m.ts || 0));
  fresh.forEach(handleIncoming);
}

function handleIncoming(m) {
  const fresh = Date.now() - (m.ts || 0) < 90_000;
  if (!fresh) return;

  if (m.kind === 'ping') {
    if (state.me && m.target === state.me.id) {
      showBubble(state.me.id, '👋 부르셨어요?');
      pulse(state.me.id);
      toast(`${m.name || '다른 피클'} 님이 콕!`, '톡 탭에서 답해 주세요.');
    }
    return;
  }

  if (state.me && m.from === state.me.id) return;
  showBubble(m.from, m.text);
}

function sendMessage(text) {
  if (!state.me) { openJoin(); return; }
  const value = text.trim();
  if (!value) return;
  const msg = {
    id: uid('m'),
    from: state.me.id,
    name: state.me.name,
    text: value,
    ts: Date.now(),
    kind: 'chat',
  };
  state.db.set(`messages/${msg.id}`, msg);
  showBubble(state.me.id, value);
  chatInput.value = '';
}

function pingPickle(id) {
  if (!state.me) { openJoin(); return; }
  if (id === state.me.id) return;
  const target = state.members[id] || state.presence[id];
  const msg = {
    id: uid('m'),
    from: state.me.id,
    name: state.me.name,
    kind: 'ping',
    target: id,
    text: `${state.me.name} 님이 콕!`,
    ts: Date.now(),
  };
  state.db.set(`messages/${msg.id}`, msg);
  showBubble(state.me.id, `👋 ${target?.name || '피클'} 콕!`);
  pulse(id);
}

function msgHtml(m) {
  if (m.kind === 'ping') {
    const target = state.members[m.target] || state.presence[m.target];
    return `<div class="msg-system">👋 ${esc(m.name || '피클')} 님이 ${esc(target?.name || '피클')} 님을 콕 찔렀어요 · ${timeOf(m.ts)}</div>`;
  }
  const member = state.members[m.from] || state.presence[m.from] || {};
  const color = colorOf(member.color || 'lilac');
  const mine = state.me && m.from === state.me.id;
  return `<div class="msg ${mine ? 'mine' : ''}">
    <span class="avatar" style="background:${color.main};color:#3D3247">${esc(member.glyph || 'ㅇ')}</span>
    <div class="msg-body">
      <div class="msg-meta"><b>${esc(m.name || member.name || '피클')}</b><span>${timeOf(m.ts)}</span></div>
      <div class="msg-text">${esc(m.text)}</div>
    </div>
  </div>`;
}

function renderChat(list) {
  if (!list.length) {
    chatLog.innerHTML = `<div class="chat-empty"><span class="big">💬</span>아직 조용해요.<br>첫 마디를 남겨 볼까요?</div>`;
    return;
  }
  const nearBottom = chatLog.scrollHeight - chatLog.scrollTop - chatLog.clientHeight < 90;
  chatLog.innerHTML = list.map(msgHtml).join('');
  if (nearBottom) chatLog.scrollTop = chatLog.scrollHeight;
}

/* ------------------------------------------------------------------ 보드 */
function assigneeChip(id) {
  if (!id || id === 'all') return '<span class="chip">전체</span>';
  const m = state.members[id] || (state.me && state.me.id === id ? state.me : null);
  if (!m) return '<span class="chip">전체</span>';
  return `<span class="chip" data-color="${esc(m.color || 'lilac')}">${esc(m.name)}</span>`;
}

function renderTasks() {
  const list = Object.values(state.tasks || {})
    .filter((t) => t && t.text)
    .sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || (a.ts || 0) - (b.ts || 0));

  taskListEl.innerHTML = list.length
    ? list
        .map(
          (t) => `<div class="task ${t.done ? 'done' : ''}" data-id="${esc(t.id)}">
        <button class="task-check" type="button" data-act="toggle" aria-label="${t.done ? '완료 취소' : '완료'}">${t.done ? '✓' : ''}</button>
        <div class="task-main">
          <div class="task-text">${esc(t.text)}</div>
          <div class="task-meta">${assigneeChip(t.assignee)}<span class="chip">${timeOf(t.ts)}</span></div>
        </div>
        <button class="icon-btn" type="button" data-act="del" aria-label="삭제">✕</button>
      </div>`,
        )
        .join('')
    : `<div class="list-empty"><span class="big">✅</span>아직 할 일이 없어요.<br>위에 적어서 함께 나눠 보세요.</div>`;

  const openCount = list.filter((t) => !t.done).length;
  $('#taskCount').textContent = String(openCount);
  updateBoardCount();
  renderBoardNotes();
}

function renderMemos() {
  const list = Object.values(state.memos || {})
    .filter((m) => m && m.text)
    .sort((a, b) => (b.ts || 0) - (a.ts || 0));

  memoListEl.innerHTML = list.length
    ? list
        .map(
          (m) => `<div class="memo" data-color="${esc(m.color || 'lemon')}">
        ${esc(m.text)}
        <div class="memo-foot">
          <span>${esc(state.members[m.assignee]?.name || (m.assignee === 'all' ? '전체' : m.by || '메모'))} · ${timeOf(m.ts)}</span>
          <button class="icon-btn" type="button" data-act="del" data-id="${esc(m.id)}" aria-label="메모 삭제">✕</button>
        </div>
      </div>`,
        )
        .join('')
    : `<div class="list-empty" style="grid-column:1/-1"><span class="big">🗒️</span>전달할 메모를 붙여 보세요.</div>`;

  $('#memoCount').textContent = String(list.length);
  updateBoardCount();
  renderBoardNotes();
}

function updateBoardCount() {
  const openTasks = Object.values(state.tasks || {}).filter((t) => t && !t.done).length;
  const memos = Object.keys(state.memos || {}).length;
  $('#boardCount').textContent = String(openTasks + memos);
}

function renderBoardNotes() {
  const g = document.getElementById('boardNotes');
  if (!g) return;

  const tasks = Object.values(state.tasks || {})
    .filter((t) => t && !t.done && t.text)
    .sort((a, b) => (a.ts || 0) - (b.ts || 0))
    .slice(0, 3)
    .map((t) => ({ text: `☑ ${t.text}`, color: 'lemon' }));

  const memos = Object.values(state.memos || {})
    .filter((m) => m && m.text)
    .sort((a, b) => (b.ts || 0) - (a.ts || 0))
    .slice(0, 3)
    .map((m) => ({ text: m.text, color: m.color || 'sky' }));

  const notes = [...tasks, ...memos].slice(0, 6);
  if (!notes.length) {
    g.innerHTML = `
      <g transform="translate(106,410)">
        <rect width="86" height="58" rx="4" fill="#FFF7DB" stroke="#EBD9A6" stroke-width="1.5" opacity=".9"/>
        <text x="43" y="24" text-anchor="middle" font-size="8" fill="#B79A6A" font-family="'Noto Sans KR',sans-serif">비어 있어요</text>
        <text x="43" y="38" text-anchor="middle" font-size="8" fill="#B79A6A" font-family="'Noto Sans KR',sans-serif">메모를 붙여 보세요</text>
      </g>`;
    return;
  }

  const pastel = {
    lemon: '#FFF3C4',
    lilac: '#E9E2FF',
    mint: '#D9F5E8',
    sky: '#DFEEFF',
    rose: '#FFE1E9',
    peach: '#FFE7D6',
  };

  g.innerHTML = notes
    .map((note, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const x = 106 + col * 94;
      const y = 410 + row * 66;
      const text = String(note.text).replace(/</g, '‹').replace(/>/g, '›');
      const line1 = text.slice(0, 8);
      const line2 = text.length > 8 ? `${text.slice(8, 16)}${text.length > 16 ? '…' : ''}` : '';
      return `<g transform="translate(${x},${y}) rotate(${((i % 3) - 1) * 1.2})">
        <rect width="86" height="56" rx="4" fill="${pastel[note.color] || '#FFF3C4'}" stroke="rgba(0,0,0,.06)" stroke-width="1"/>
        <text x="7" y="18" font-size="8" font-weight="700" fill="#5B4A3F" font-family="'Noto Sans KR',sans-serif">${esc(line1)}</text>
        ${line2 ? `<text x="7" y="30" font-size="8" font-weight="700" fill="#5B4A3F" font-family="'Noto Sans KR',sans-serif">${esc(line2)}</text>` : ''}
      </g>`;
    })
    .join('');
}

function onTasks(value) {
  state.tasks = value || {};
  renderTasks();
}

function onMemos(value) {
  state.memos = value || {};
  renderMemos();
}

/* ---------------------------------------------------------------- 피클 목록 */
function renderPeople() {
  const now = Date.now();
  const ids = new Set([
    ...Object.keys(state.members || {}),
    ...Object.keys(state.presence || {}),
    ...(state.me ? [state.me.id] : []),
  ]);
  const rows = Array.from(ids).map((id) => {
    const member = state.members[id] || state.presence[id] || (state.me && state.me.id === id ? state.me : null) || { id, name: id };
    const presence = state.presence[id];
    const online = Boolean(presence) && now - (presence.ts || 0) < STALE_MS;
    const status = (presence && presence.status) || member.status || 'work';
    const zone = presence && online ? zoneAt(Number(presence.x) || 0, Number(presence.y) || 0) : null;
    return { id, member, presence, online, status, zone, isMe: state.me && state.me.id === id };
  });

  rows.sort((a, b) => Number(b.isMe) - Number(a.isMe) || Number(b.online) - Number(a.online) || String(a.member.name).localeCompare(String(b.member.name), 'ko'));

  const onlineCount = rows.filter((r) => r.online).length;
  $('#peopleCount').textContent = String(onlineCount);

  const html = rows.length
    ? rows
        .map((r) => {
          const color = colorOf(r.member.color || 'lilac');
          const st = STATUS[r.status] || STATUS.work;
          const sub = r.online
            ? `${r.zone ? r.zone.name : '사무실 안'} · ${st.label}`
            : r.isMe
              ? '내 피클'
              : `${r.member.owner || '비서'} · 오프라인`;
          return `<div class="person ${r.isMe ? 'me' : ''} ${r.online ? '' : 'offline'}">
            ${paletteDot(r.member.glyph || 'ㅇ', r.member.color || 'lilac')}
            <div class="person-main">
              <div class="person-name">${esc(r.member.name || '피클')}${r.isMe ? ' <span class="chip" data-color="lilac">나</span>' : ''}</div>
              <div class="person-sub">${esc(sub)}</div>
            </div>
            <div class="person-actions">
              ${r.isMe
                ? '<button type="button" data-act="desk" data-id="' + esc(r.id) + '">자리로</button>'
                : `<button type="button" data-act="ping" data-id="${esc(r.id)}">콕</button>
                   <button type="button" data-act="find" data-id="${esc(r.id)}">찾기</button>`}
            </div>
          </div>`;
        })
        .join('')
    : `<div class="list-empty"><span class="big">🥒</span>아직 피클이 없어요.</div>`;

  if (html !== state.peopleHtml) {
    state.peopleHtml = html;
    peopleListEl.innerHTML = html;
  }
}

let peopleTimer = null;
function schedulePeople() {
  clearTimeout(peopleTimer);
  peopleTimer = setTimeout(renderPeople, 240);
}

/* --------------------------------------------------------------- 입장/설정 */
function openJoin(preselect) {
  renderJoinGrid(preselect);
  joinModal.classList.add('show');
}

function closeJoin() {
  joinModal.classList.remove('show');
}

function renderJoinGrid(preselect) {
  const list = [...Object.values(state.members || {})];
  for (const d of DEFAULT_MEMBERS) {
    if (!list.some((m) => m.id === d.id)) list.push(d);
  }
  if (state.me && !list.some((m) => m.id === state.me.id)) list.push(state.me);

  memberGrid.innerHTML = list
    .map(
      (m) => `<button type="button" class="member-btn ${m.id === preselect ? 'selected' : ''}" data-id="${esc(m.id)}">
        ${paletteDot(m.glyph || 'ㅇ', m.color || 'lilac')}
        <span><b>${esc(m.name)}</b><small>${esc(m.owner || '비서')}</small></span>
      </button>`,
    )
    .join('');

  const note = $('#joinNote');
  if (note) {
    const label = state.db ? state.db.modeLabel.text : '연결 중…';
    note.textContent = `지금 연결: ${label}. 다른 사람의 피클과 실시간으로 만날 수 있어요.`;
  }
}

function joinAs(member, options = {}) {
  if (!member) return;

  const oldId = state.me?.id;
  if (oldId && oldId !== member.id) {
    state.db.remove(`presence/${oldId}`);
    removeChar(oldId);
  }

  const storedStatus = localStorage.getItem(`${STATUS_KEY}:${member.id}`);
  const status = STATUS[options.status] ? options.status : STATUS[storedStatus] ? storedStatus : STATUS[member.status] ? member.status : 'work';

  state.me = { ...member, status };

  const index = deskIndex(member.id);
  const seat = SEATS[index];
  const existing = state.presence[member.id];
  const usable = existing && Date.now() - (existing.ts || 0) < 120_000;
  const startX = usable ? clamp(Number(existing.x) || seat.x, BOUNDS.minX, BOUNDS.maxX) : seat.x;
  const startY = usable ? clamp(Number(existing.y) || seat.y, BOUNDS.minY, BOUNDS.maxY) : seat.y;

  const c = ensureChar(member.id, { ...member, status, x: startX, y: startY });
  c.x = startX;
  c.y = startY;
  c.tx = startX;
  c.ty = startY;
  c.seen = true;

  localStorage.setItem(ME_KEY, member.id);
  closeJoin();
  updateMeChip();
  updateStatusBar();
  renderPeople();
  renderAssigneeSelects();
  publish(true);
  state.db.armDisconnect(`presence/${member.id}`);
  showBubble(member.id, `${member.name} 입장! 🥒`, 6000);
  toast(`🥒 ${member.name}(으)로 입장했어요`, '바닥을 눌러 걸어 보세요. 방향키도 돼요.');
  officeEl.focus({ preventScroll: true });
}

function deskIndex(id) {
  let sum = 0;
  for (let i = 0; i < id.length; i += 1) sum += id.charCodeAt(i);
  return sum % SEATS.length;
}

function updateMeChip() {
  if (!state.me) {
    meName.textContent = '피클 고르기';
    meDot.textContent = '?';
    meDot.style.background = 'var(--accent)';
    return;
  }
  const color = colorOf(state.me.color);
  meName.textContent = state.me.name;
  meDot.textContent = state.me.glyph || 'ㅇ';
  meDot.style.background = color.main;
  meDot.style.color = '#3D3247';
}

function updateStatusBar() {
  const current = state.me ? state.me.status : null;
  for (const btn of $$('#statusBar button')) {
    btn.classList.toggle('active', btn.dataset.status === current);
  }
}

function setStatus(status) {
  if (!state.me || !STATUS[status]) return;
  state.me.status = status;
  localStorage.setItem(`${STATUS_KEY}:${state.me.id}`, status);
  updateStatusBar();
  publish(true);
  hideToast();
}

/* ------------------------------------------------------------------ 토스트 */
let toastTimer = null;

function toast(text, sub = '', action = null) {
  toastText.innerHTML = `${esc(text)}${sub ? `<small>${esc(sub)}</small>` : ''}`;
  toastAction.classList.toggle('hidden', !action);
  if (action) {
    toastAction.textContent = action.label || '확인';
    toastAction.onclick = () => {
      action.onClick?.();
      hideToast();
    };
  }
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? 9000 : 4200);
}

function hideToast() {
  toastEl.classList.remove('show');
  clearTimeout(toastTimer);
}

/* ------------------------------------------------------------------ 탭/폼 */
function switchTab(name) {
  $$('.tab').forEach((tab) => {
    const on = tab.dataset.tab === name;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $$('.pane').forEach((pane) => pane.classList.toggle('active', pane.dataset.pane === name));
  if (window.innerWidth <= 900) panel.classList.remove('collapsed');

  if (name === 'chat') {
    chatLog.scrollTop = chatLog.scrollHeight;
  }
}

function switchBoardTab(name) {
  state.boardTab = name;
  $$('.mini-tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.board === name));
  const isTasks = name === 'tasks';
  taskForm.classList.toggle('hidden', !isTasks);
  taskListEl.classList.toggle('hidden', !isTasks);
  memoForm.classList.toggle('hidden', isTasks);
  memoListEl.classList.toggle('hidden', isTasks);
}

function renderAssigneeSelects() {
  const members = Object.values(state.members || {});
  const taskValue = taskAssignee.value;
  const memoValue = memoAssignee.value;

  taskAssignee.innerHTML =
    '<option value="all">모두</option>' +
    members.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('');
  memoAssignee.innerHTML =
    '<option value="all">전체</option>' +
    members.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('');

  if (taskValue) taskAssignee.value = taskValue;
  if (memoValue) memoAssignee.value = memoValue;
  if (state.me) {
    if (!taskAssignee.value) taskAssignee.value = 'all';
  }
}

function addTask(text, assignee) {
  if (!state.me) { openJoin(); return; }
  const value = text.trim();
  if (!value) return;
  const task = { id: uid('t'), text: value, done: false, assignee: assignee || 'all', by: state.me.name, ts: Date.now() };
  state.db.set(`tasks/${task.id}`, task);
  taskInput.value = '';
}

function addMemo(text, assignee) {
  if (!state.me) { openJoin(); return; }
  const value = text.trim();
  if (!value) return;
  const color = MEMO_COLORS[Math.floor(Math.random() * MEMO_COLORS.length)];
  const memo = { id: uid('n'), text: value, assignee: assignee || 'all', color, by: state.me.name, ts: Date.now() };
  state.db.set(`memos/${memo.id}`, memo);
  memoInput.value = '';
}

/* ------------------------------------------------------------------ 이벤트 */
function bindEvents() {
  window.addEventListener('resize', layout);
  if ('ResizeObserver' in window) new ResizeObserver(layout).observe(mapArea);

  /* 지도 조작 */
  officeEl.addEventListener('pointerdown', (event) => {
    if (event.button !== undefined && event.button > 0) return;
    const target = event.target;

    const pickleEl = target.closest?.('.pickle');
    if (pickleEl) {
      const id = pickleEl.dataset.id;
      if (!state.me) { openJoin(); return; }
      if (id === state.me.id) {
        toast('내 피클이에요', '다른 피클을 누르면 콕 찔러 부를 수 있어요.');
      } else {
        pingPickle(id);
      }
      return;
    }

    if (target.closest?.('[data-action="board"]')) {
      switchTab('board');
      return;
    }

    if (target.closest?.('[data-action="door"]')) {
      toast('🚀 외출하시나요?', '상태를 외출중으로 바꿀까요?', { label: '외출중으로', onClick: () => setStatus('out') });
      return;
    }

    const seatEl = target.closest?.('[data-seat]');
    if (seatEl) {
      const seat = SEATS[Number(seatEl.dataset.seat)];
      if (seat) {
        moveMeTo(seat.x, seat.y);
        toast(`🪑 ${seat.label}로 가요`, '도착하면 상태를 바꿀지 물어볼게요.', null);
      }
      return;
    }

    if (!state.me) { openJoin(); return; }
    const point = pointFromEvent(event);
    moveMeTo(point.x, point.y);
    state.drag = true;
    officeEl.setPointerCapture?.(event.pointerId);
    officeEl.focus({ preventScroll: true });
  });

  officeEl.addEventListener('pointermove', (event) => {
    if (!state.drag || !state.me) return;
    const point = pointFromEvent(event);
    moveMeTo(point.x, point.y);
  });

  const endDrag = () => { state.drag = false; };
  officeEl.addEventListener('pointerup', endDrag);
  officeEl.addEventListener('pointercancel', endDrag);
  officeEl.addEventListener('pointerleave', endDrag);

  /* 키보드 이동 */
  const keys = {
    arrowup: 1, w: 1, arrowdown: 1, s: 1, arrowleft: 1, a: 1, arrowright: 1, d: 1,
  };

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { closeJoin(); return; }
    if (isTyping(event)) return;
    const key = event.key.toLowerCase();
    if (!keys[key]) return;
    event.preventDefault();
    if (state.me) {
      const c = state.chars.get(state.me.id);
      if (c) { c.tx = c.x; c.ty = c.y; }
    }
    state.keys.add(key);
    if (state.me) officeEl.focus({ preventScroll: true });
  });

  window.addEventListener('keyup', (event) => {
    state.keys.delete(event.key.toLowerCase());
  });

  window.addEventListener('blur', () => state.keys.clear());

  /* 상태 바 */
  statusBar.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-status]');
    if (!btn) return;
    if (!state.me) { openJoin(); return; }
    setStatus(btn.dataset.status);
  });

  /* 탭 */
  $$('.tab').forEach((tab) => tab.addEventListener('click', () => switchTab(tab.dataset.tab)));
  $$('.mini-tab').forEach((tab) => tab.addEventListener('click', () => switchBoardTab(tab.dataset.board)));

  /* 톡 */
  chatForm.addEventListener('submit', (event) => {
    event.preventDefault();
    sendMessage(chatInput.value);
  });

  /* 할 일 */
  taskForm.addEventListener('submit', (event) => {
    event.preventDefault();
    addTask(taskInput.value, taskAssignee.value);
  });

  taskListEl.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-act]');
    if (!btn) return;
    const row = btn.closest('.task');
    if (!row) return;
    const task = state.tasks[row.dataset.id];
    if (!task) return;
    if (btn.dataset.act === 'toggle') {
      state.db.set(`tasks/${task.id}`, { ...task, done: !task.done, ts: Date.now() });
    } else if (btn.dataset.act === 'del') {
      state.db.remove(`tasks/${task.id}`);
    }
  });

  /* 메모 */
  memoForm.addEventListener('submit', (event) => {
    event.preventDefault();
    addMemo(memoInput.value, memoAssignee.value);
  });

  memoListEl.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-act="del"]');
    if (!btn) return;
    state.db.remove(`memos/${btn.dataset.id}`);
  });

  /* 피클 목록 */
  peopleListEl.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-act]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.dataset.act === 'ping') pingPickle(id);
    if (btn.dataset.act === 'find') {
      const c = state.chars.get(id);
      if (c) {
        pulse(id);
        showBubble(id, '여기 있어요! 🙌', 4000);
        if (window.innerWidth <= 900) panel.classList.add('collapsed');
      }
    }
    if (btn.dataset.act === 'desk' && state.me) {
      const seat = SEATS[deskIndex(state.me.id)];
      moveMeTo(seat.x, seat.y);
      toast(`🪑 내 자리로 가요`, seat.label);
    }
  });

  /* 입장 모달 */
  meChip.addEventListener('click', () => openJoin(state.me?.id));
  $('#joinClose').addEventListener('click', () => {
    if (state.me) closeJoin();
    else toast('피클을 먼저 골라 주세요', '사무실에 들어가려면 내 피클이 필요해요.');
  });

  memberGrid.addEventListener('click', (event) => {
    const btn = event.target.closest('.member-btn');
    if (!btn) return;
    const member = state.members[btn.dataset.id] || DEFAULT_MEMBERS.find((m) => m.id === btn.dataset.id) || (state.me?.id === btn.dataset.id ? state.me : null);
    if (member) joinAs(member);
  });

  joinModal.addEventListener('click', (event) => {
    if (event.target === joinModal && state.me) closeJoin();
  });

  /* 새 피클 만들기 */
  $('#newMemberForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const name = $('#newName').value.trim();
    if (!name) {
      toast('피클 이름을 먼저 적어 주세요');
      $('#newName').focus();
      return;
    }
    const owner = $('#newOwner').value.trim();
    const glyph = $('#newGlyph').value;
    const colorInput = document.querySelector('input[name="newColor"]:checked');
    const color = colorInput ? colorInput.value : 'mint';
    const statusInput = $('#newStatus');
    const status = statusInput ? statusInput.value : 'work';

    const member = { id: uid('p'), name, owner, glyph, color, status };
    state.members[member.id] = member;
    state.db.set(`members/${member.id}`, member);
    joinAs(member, { status });
  });

  /* 모바일 바텀시트 */
  $('#sheetHandle').addEventListener('click', () => {
    panel.classList.toggle('collapsed');
  });

  toastClose.addEventListener('click', hideToast);

  /* 떠날 때 자리 정리 */
  window.addEventListener('pagehide', () => {
    if (state.me && state.db) state.db.leave(`presence/${state.me.id}`);
  });
}

function buildPalette() {
  paletteEl.innerHTML = COLOR_KEYS.map(
    (key, index) =>
      `<label title="${COLOR_NAMES[key]}" style="background:${COLORS[key].main}">
        <input type="radio" name="newColor" value="${key}" ${index === 1 ? 'checked' : ''}/>
        <span style="background:${COLORS[key].main};display:block;width:100%;height:100%;border-radius:50%"></span>
      </label>`,
  ).join('');
}

/* ------------------------------------------------------------------ 시작 */
function updateConnChip(status, detail) {
  if (!state.db) return;
  const label = state.db.modeLabel;
  connChip.textContent = detail || label.text;
  connChip.dataset.kind = status === 'error' ? 'error' : label.kind;
  connChip.title = detail || (label.kind === 'online' ? '실시간으로 연결되어 있어요' : '같은 브라우저의 탭끼리만 함께 보여요');
}

async function boot() {
  buildZoneLabels();
  buildHotspots();
  buildPalette();
  bindEvents();
  layout();
  switchBoardTab('tasks');
  renderChat([]);
  renderTasks();
  renderMemos();
  renderPeople();
  updateStatusBar();
  updateMeChip();

  state.db = await createOfficeDB();
  state.db.onStatus(updateConnChip);
  updateConnChip(state.db.status);

  state.db.subscribe('members', (value) => {
    state.members = value || {};
    const missing = DEFAULT_MEMBERS.filter((m) => !state.members[m.id]);
    if (missing.length && !state.joinInit) {
      for (const m of missing) state.db.set(`members/${m.id}`, { ...m });
    }
    renderAssigneeSelects();
    renderPeople();
    if (joinModal.classList.contains('show')) renderJoinGrid(state.me?.id);
  });

  state.db.subscribe('presence', onPresence);
  state.db.subscribe('messages', onMessages);
  state.db.subscribe('tasks', onTasks);
  state.db.subscribe('memos', onMemos);

  const params = new URLSearchParams(location.search);
  const autoId = params.get('me');
  const wanted = autoId || localStorage.getItem(ME_KEY);
  const autoMember = autoId ? state.members[autoId] || DEFAULT_MEMBERS.find((m) => m.id === autoId) : null;

  if (autoMember) joinAs(autoMember);
  else openJoin(wanted || undefined);
  state.joinInit = true;

  setInterval(() => {
    if (state.me) publish(true);
  }, 8000);

  setInterval(prunePresence, 12_000);

  setTimeout(() => mapHint.classList.add('gone'), 9000);

  requestAnimationFrame(loop);
  document.body.dataset.appReady = '1';
}

boot().catch((err) => {
  console.error('[app] 시작 실패', err);
  const note = document.createElement('div');
  note.style.cssText = 'position:fixed;inset:auto 16px 16px;z-index:999;background:#FDEEF2;border:1px solid #F5CFDA;color:#B04560;padding:12px 16px;border-radius:14px;font:600 13px var(--font)';
  note.textContent = '앱을 시작하지 못했어요. 새로고침해 주세요.';
  document.body.appendChild(note);
});
