/* ============================================================================
 * 피클 합동 비서실 · 실시간 DB 어댑터
 * ----------------------------------------------------------------------------
 * app.js 는 이 파일의 db.subscribe / db.set / db.update / db.remove 만 알면 됩니다.
 * 내부에서 아래 세 가지 중 하나로 자동 연결됩니다.
 *
 *   · firebase  : Firebase Realtime Database (config.js 의 FIREBASE 설정)
 *   · supabase  : Supabase Realtime + Postgres KV 표 (config.js 의 SUPABASE 설정)
 *   · demo      : 설정이 없을 때. 같은 브라우저의 탭끼리 BroadcastChannel 로
 *                 동기화하고, 새로고침해도 남도록 localStorage 에 보관합니다.
 *
 * 데이터 모양 (모두 "경로" 기반):
 *   members/{pickleId}   = { id, name, owner, glyph, color }
 *   presence/{pickleId}  = { name, owner, glyph, color, x, y, status, ts }
 *   messages/{messageId} = { id, from, name, text, ts, kind }
 *   tasks/{taskId}       = { id, text, done, assignee, ts, by }
 *   memos/{memoId}       = { id, text, assignee, color, ts, by }
 * ========================================================================= */

import { OFFICE_CONFIG } from './config.js';

const ROOM = String(OFFICE_CONFIG.room || 'pickle-office').replace(/^\/+|\/+$/g, '');

/* ---------------------------------------------------------------- 내부 상태 */
let tree = {};                 // 이 사무실의 전체 데이터
let mode = 'demo';             // 'firebase' | 'supabase' | 'demo'
let status = 'connecting';     // 'connecting' | 'online' | 'demo' | 'error'
let statusDetail = '';
let adapter = null;

const listeners = new Set();   // { path, cb }
const statusListeners = new Set();

/* --------------------------------------------------------------- 작은 도구들 */
const splitPath = (path) =>
  String(path || '').split('/').map((s) => s.trim()).filter(Boolean);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function readAt(path) {
  let node = tree;
  for (const key of splitPath(path)) {
    if (!isObj(node)) return null;
    node = node[key];
  }
  return node === undefined ? null : node;
}

function assignAt(target, path, value) {
  const parts = splitPath(path);
  if (!parts.length) return value ?? {};
  let node = target;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i];
    if (!isObj(node[key])) node[key] = {};
    node = node[key];
  }
  const last = parts[parts.length - 1];
  if (value === null || value === undefined) delete node[last];
  else node[last] = value;
  return target;
}

const related = (a, b) => !a || !b || a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

let pendingPaths = [];
let flushQueued = false;

function notify(path) {
  pendingPaths.push(path);
  if (flushQueued) return;
  flushQueued = true;
  queueMicrotask(() => {
    flushQueued = false;
    const changed = pendingPaths;
    pendingPaths = [];
    for (const sub of Array.from(listeners)) {
      if (!changed.some((p) => related(sub.path, p))) continue;
      try {
        sub.cb(readAt(sub.path));
      } catch (err) {
        console.error('[db] listener error', err);
      }
    }
  });
}

function applyPatch(path, value) {
  if (!path) {
    tree = isObj(value) ? value : {};
  } else {
    assignAt(tree, path, value);
  }
  notify(path);
}

function applyAll(next) {
  tree = isObj(next) ? next : {};
  notify('');
}

function emitStatus(next, detail = '') {
  status = next;
  statusDetail = detail;
  for (const cb of Array.from(statusListeners)) {
    try { cb(status, statusDetail); } catch (err) { console.error(err); }
  }
}

/* ------------------------------------------------------------- 데모 어댑터 */
function createDemoAdapter() {
  const KEY = `pickle-office:demo:${ROOM}`;
  let channel = null;
  try {
    channel = new BroadcastChannel(`pickle-office:${ROOM}`);
  } catch {
    channel = null;
  }

  return {
    async init({ patch, applyAll: applyEverything }) {
      try {
        const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
        if (isObj(saved)) applyEverything(saved);
      } catch { /* 저장된 값이 없거나 깨졌으면 빈 방으로 시작 */ }

      if (channel) {
        channel.onmessage = (event) => {
          const data = event.data;
          if (!data || data.room !== ROOM) return;
          if (data.type === 'patch') patch(data.path, data.value);
          else if (data.type === 'sync') {
            channel.postMessage({ room: ROOM, type: 'snapshot', tree });
          } else if (data.type === 'snapshot' && isObj(data.tree)) {
            applyEverything(data.tree);
          }
        };
        channel.postMessage({ room: ROOM, type: 'sync' });
      }

      window.addEventListener('storage', (event) => {
        if (event.key !== KEY) return;
        try {
          const next = JSON.parse(event.newValue || 'null');
          if (isObj(next)) applyEverything(next);
        } catch { /* 무시 */ }
      });
    },

    write(path, value) {
      try {
        localStorage.setItem(KEY, JSON.stringify(tree));
      } catch { /* 용량 초과 등은 무시 */ }
      channel?.postMessage({ room: ROOM, type: 'patch', path, value });
      return Promise.resolve();
    },

    leave(path) {
      return this.write(path, null);
    },
  };
}

/* ---------------------------------------------------------- Firebase 어댑터 */
async function createFirebaseAdapter(config) {
  const version = '10.14.1';
  const appMod = await import(`https://www.gstatic.com/firebasejs/${version}/firebase-app.js`);
  const dbMod = await import(`https://www.gstatic.com/firebasejs/${version}/firebase-database.js`);

  const app = appMod.getApps && appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(config);
  const rtdb = dbMod.getDatabase(app);
  const rootRef = dbMod.ref(rtdb, ROOM);
  const refOf = (path) => dbMod.ref(rtdb, path ? `${ROOM}/${path}` : ROOM);

  return {
    async init({ applyAll: applyEverything }) {
      await new Promise((resolve, reject) => {
        let settled = false;
        dbMod.onValue(
          rootRef,
          (snap) => {
            applyEverything(snap.val() || {});
            if (!settled) { settled = true; resolve(); }
          },
          (err) => {
            if (!settled) { settled = true; reject(err); }
            else emitStatus('error', err?.message || String(err));
          },
        );
        setTimeout(() => { if (!settled) { settled = true; resolve(); } }, 6000);
      });
    },

    write(path, value) {
      const r = refOf(path);
      return value === null ? dbMod.remove(r) : dbMod.set(r, value);
    },

    /* 탭을 그냥 닫아도 내 자리가 자동으로 정리되도록 예약해 둡니다. */
    async armDisconnect(path) {
      try { await dbMod.onDisconnect(refOf(path)).remove(); } catch { /* 무시 */ }
    },

    leave(path) {
      return this.write(path, null);
    },
  };
}

/* ---------------------------------------------------------- Supabase 어댑터 */
async function createSupabaseAdapter(config) {
  const version = '2.45.4';
  const { createClient } = await import(`https://cdn.jsdelivr.net/npm/@supabase/supabase-js@${version}/+esm`);
  const client = createClient(config.url, config.anonKey);
  const table = config.table || 'office_kv';
  const PREFIX = `${ROOM}/`;

  const keyOf = (path) => PREFIX + splitPath(path).join('/');

  return {
    async init({ patch, applyAll: applyEverything }) {
      const { data, error } = await client.from(table).select('key,value').like('key', `${PREFIX}%`);
      if (error) throw error;
      const next = {};
      for (const row of data || []) {
        if (typeof row?.key !== 'string' || !row.key.startsWith(PREFIX)) continue;
        assignAt(next, row.key.slice(PREFIX.length), row.value ?? null);
      }
      applyEverything(next);

      client
        .channel(`office-${ROOM}`)
        .on('postgres_changes', { event: '*', schema: 'public', table }, (payload) => {
          const row = payload.new && payload.new.key ? payload.new : payload.old;
          if (!row || typeof row.key !== 'string' || !row.key.startsWith(PREFIX)) return;
          patch(row.key.slice(PREFIX.length), payload.new ? payload.new.value : null);
        })
        .subscribe((state) => {
          if (state === 'SUBSCRIBED') emitStatus('online');
          if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') emitStatus('error', 'Supabase 실시간 채널 오류');
        });
    },

    write(path, value) {
      const key = keyOf(path);
      if (value === null) {
        return client.from(table).delete().eq('key', key);
      }
      return client
        .from(table)
        .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    },
  };
}

/* ------------------------------------------------------------------- 공개 API */
function makeId(prefix = 'x') {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

const api = {
  get mode() { return mode; },
  get status() { return status; },
  get detail() { return statusDetail; },

  /* path 아래 값을 구독합니다. 구독 즉시 현재 값으로 한 번 호출됩니다. */
  subscribe(path, cb) {
    const sub = { path: splitPath(path).join('/'), cb };
    listeners.add(sub);
    try { cb(readAt(sub.path)); } catch (err) { console.error(err); }
    return () => listeners.delete(sub);
  },

  get(path) { return readAt(path); },

  /* 값 통째로 쓰기 (null 이면 삭제) */
  set(path, value) {
    const clean = splitPath(path).join('/');
    applyPatch(clean, value ?? null);
    return Promise.resolve(adapter?.write(clean, value ?? null)).catch((err) => {
      console.error('[db] write failed', clean, err);
      emitStatus('error', '저장에 실패했어요. 연결을 확인해 주세요.');
    });
  },

  /* 객체 일부만 합치기 */
  update(path, partial) {
    const current = readAt(path);
    const next = isObj(current) ? { ...current } : {};
    for (const [key, value] of Object.entries(partial || {})) {
      if (value === null || value === undefined) delete next[key];
      else next[key] = value;
    }
    return api.set(path, next);
  },

  remove(path) { return api.set(path, null); },

  push(path, value) {
    const id = makeId('m');
    api.set(`${splitPath(path).join('/')}/${id}`, { ...value, id });
    return id;
  },

  /* 탭을 닫아도 내 자리(presence)가 남지 않도록 미리 예약합니다. (Firebase) */
  armDisconnect(path) {
    const clean = splitPath(path).join('/');
    if (adapter && typeof adapter.armDisconnect === 'function') {
      return Promise.resolve(adapter.armDisconnect(clean)).catch(() => {});
    }
    return Promise.resolve();
  },

  /* 페이지를 떠날 때 내 자리(presence)를 정리합니다. */
  leave(path) {
    if (!adapter) return Promise.resolve();
    if (typeof adapter.leave === 'function') return Promise.resolve(adapter.leave(splitPath(path).join('/'))).catch(() => {});
    return api.set(path, null);
  },

  onStatus(cb) {
    statusListeners.add(cb);
    try { cb(status, statusDetail); } catch (err) { console.error(err); }
    return () => statusListeners.delete(cb);
  },

  /* 화면 표시용 */
  get modeLabel() {
    if (mode === 'firebase') return { text: 'Firebase 실시간 연결', kind: 'online' };
    if (mode === 'supabase') return { text: 'Supabase 실시간 연결', kind: 'online' };
    return { text: '데모 모드 (DB 미연결)', kind: 'demo' };
  },
};

let bootPromise = null;

export function createOfficeDB() {
  if (bootPromise) return bootPromise;

  bootPromise = (async () => {
    const cfg = OFFICE_CONFIG || {};

    if (cfg.firebase && cfg.firebase.databaseURL) {
      mode = 'firebase';
      try {
        adapter = await createFirebaseAdapter(cfg.firebase);
        await adapter.init({ patch: applyPatch, applyAll });
        emitStatus('online');
      } catch (err) {
        console.warn('[db] Firebase 연결 실패, 데모 모드로 전환합니다.', err);
        adapter = createDemoAdapter();
        await adapter.init({ patch: applyPatch, applyAll });
        mode = 'demo';
        emitStatus('demo', 'Firebase 연결에 실패해 데모 모드로 열었어요.');
      }
    } else if (cfg.supabase && cfg.supabase.url && cfg.supabase.anonKey) {
      mode = 'supabase';
      try {
        adapter = await createSupabaseAdapter(cfg.supabase);
        await adapter.init({ patch: applyPatch, applyAll });
        emitStatus('online');
      } catch (err) {
        console.warn('[db] Supabase 연결 실패, 데모 모드로 전환합니다.', err);
        adapter = createDemoAdapter();
        await adapter.init({ patch: applyPatch, applyAll });
        mode = 'demo';
        emitStatus('demo', 'Supabase 연결에 실패해 데모 모드로 열었어요.');
      }
    } else {
      mode = 'demo';
      adapter = createDemoAdapter();
      await adapter.init({ patch: applyPatch, applyAll });
      emitStatus('demo');
    }

    return api;
  })();

  return bootPromise;
}
