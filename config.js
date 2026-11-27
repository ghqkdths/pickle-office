/* ============================================================================
 * 피클 합동 비서실 · 설정 파일
 * ----------------------------------------------------------------------------
 * 지금은 Firebase Realtime Database 가 연결되어 있어, 이 파일만 있으면
 * 어디서든(휴대폰·PC) 같은 사무실을 함께 쓸 수 있습니다.
 *
 * 잠깐 인터넷이 끊기거나 Firebase 연결에 실패하면 자동으로 "데모 모드"
 * (같은 브라우저의 탭끼리만 동기화)로 열립니다.
 *
 * ── 다른 DB 로 바꾸고 싶다면 ─────────────────────────────────────────────
 * 1) Firebase Realtime Database
 *    https://console.firebase.google.com > 프로젝트 > 빌드 > Realtime Database
 *    프로젝트 설정 > 내 앱 > 웹 앱 에서 아래와 같은 값을 복사해 FIREBASE_CONFIG 에 넣으세요.
 *
 * 2) Supabase (무료)
 *    https://supabase.com 에서 프로젝트를 만들고 SQL Editor 에서 아래를 실행하세요.
 *
 *      create table if not exists office_kv (
 *        key text primary key,
 *        value jsonb,
 *        updated_at timestamptz default now()
 *      );
 *      alter table office_kv enable row level security;
 *      create policy "office_kv read"   on office_kv for select using (true);
 *      create policy "office_kv write"  on office_kv for insert with check (true);
 *      create policy "office_kv update" on office_kv for update using (true);
 *      create policy "office_kv delete" on office_kv for delete using (true);
 *      alter publication supabase_realtime add table office_kv;
 *
 *    그다음 SUPABASE_CONFIG 에 url / anonKey 를 넣고 OFFICE_CONFIG.supabase 에 연결하세요.
 * ========================================================================= */

/* Firebase 콘솔 > 프로젝트 설정 > 내 앱 에서 복사한 값 (공개되어도 되는 클라이언트 키입니다) */
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBUAE-tbbt-dIRp8ZUd5gtFaSs-JGSL0B8',
  authDomain: 'pickle-office-1a576.firebaseapp.com',
  databaseURL: 'https://pickle-office-1a576-default-rtdb.firebaseio.com',
  projectId: 'pickle-office-1a576',
  storageBucket: 'pickle-office-1a576.firebasestorage.app',
  messagingSenderId: '126960445682',
  appId: '1:126960445682:web:e1cf8e4eb8003b5a7d086b',
};

/* Supabase 로 바꾸고 싶을 때만 채우세요. */
export const SUPABASE_CONFIG = null;

export const OFFICE_CONFIG = {
  /* DB 안에서 이 사무실을 구분하는 이름 (바꾸면 다른 방이 됩니다) */
  room: 'main-office',

  /* 사무실 이름 (화면 표시용) */
  title: '피클 합동 비서실',

  /* --- DB 설정: 하나만 채우세요 --- */
  firebase: FIREBASE_CONFIG,
  supabase: SUPABASE_CONFIG,
};

/* 처음 방을 열었을 때 기본으로 놓여 있는 피클들.
 * 새 피클은 화면에서 직접 만들 수 있습니다. */
export const DEFAULT_MEMBERS = [
  {
    id: 'arikari',
    name: '아리까리한',
    owner: '기헌 님',
    glyph: 'ㅇ',
    color: 'lilac',
    status: 'work',
  },
  {
    id: 'soyeon',
    name: '소연 피클',
    owner: '소연 님',
    glyph: 'ㅅ',
    color: 'peach',
    status: 'work',
  },
];
