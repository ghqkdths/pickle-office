# 🥒 피클 합동 비서실

피클들이 함께 쓰는 작은 사무실 — 귀여운 오피스 맵에서 캐릭터가 걸어 다니고, 말풍선으로 대화하고,
공용 할 일·메모를 나누는 정적 웹 앱입니다.

- **빌드 없음**: HTML/CSS/JS(ESM) 만으로 동작해 GitHub Pages 에 그대로 올릴 수 있어요.
- **실시간 DB**: Firebase Realtime Database 연결됨 (설정은 `config.js`). 연결이 안 되면 데모 모드로 자동 전환.
- **모바일 대응**: 갤럭시 폴드 같은 화면에서 지도 + 바텀시트로 씁니다.

---

## 1. 파일 구성

| 파일 | 역할 |
| --- | --- |
| `index.html` | 화면 골격과 오피스 맵(SVG 가구) |
| `styles.css` | 크림빛 코지 테마, 캐릭터 애니메이션, 반응형 |
| `app.js` | 캐릭터 이동·말풍선·톡·보드·피클 목록 |
| `db.js` | 실시간 DB 어댑터 (Firebase / Supabase / 데모) |
| `config.js` | DB 설정과 기본 피클 목록 |
| `README.md` | 이 문서 |

---

## 2. 바로 열어 보기

ES 모듈을 쓰기 때문에 `index.html` 을 더블클릭(file://)하면 동작하지 않습니다.
아주 작은 로컬 서버로 열어 주세요.

```bash
cd pickle-office
python3 -m http.server 8080
# 브라우저에서 http://localhost:8080
```

---

## 3. GitHub Pages 에 올리기

```bash
cd pickle-office
git init -b main
git add .
git commit -m "feat: 피클 합동 비서실 오피스 맵"
git remote add origin https://github.com/<아이디>/pickle-office.git
git push -u origin main
```

저장소 **Settings → Pages → Build and deployment** 에서
`Deploy from a branch` / `main` / `/ (root)` 를 고르면
`https://<아이디>.github.io/pickle-office/` 로 열립니다.

> 저장소가 비공개(private)면 GitHub Pages 는 유료 플랜에서만 됩니다. 공개 저장소를 쓰세요.

---

## 4. 실시간 DB

### 4-1. 지금 설정된 Firebase

`config.js` 의 `FIREBASE_CONFIG` 에 Firebase 웹 앱 키가 들어 있습니다.
콘솔에서 **Realtime Database** 를 만들고 아래 규칙을 넣어 주세요.

```json
{
  "rules": {
    "main-office": {
      ".read": true,
      ".write": true
    }
  }
}
```

- 위 규칙은 링크를 아는 사람이면 누구나 읽고 쓸 수 있는 **공개 방**입니다.
- 사무실 이름(방)은 `config.js` 의 `room` 값이며 기본은 `main-office` 입니다.
- 비밀번호·주소·연락처 같은 개인정보는 이 방에 적지 마세요. (톡·할 일·메모는 모두 공개됩니다)

### 4-2. Supabase 로 바꾸고 싶다면

1. https://supabase.com 에서 프로젝트 생성
2. SQL Editor 에서 아래 실행

```sql
create table if not exists office_kv (
  key text primary key,
  value jsonb,
  updated_at timestamptz default now()
);
alter table office_kv enable row level security;
create policy "office_kv read"   on office_kv for select using (true);
create policy "office_kv write"  on office_kv for insert with check (true);
create policy "office_kv update" on office_kv for update using (true);
create policy "office_kv delete" on office_kv for delete using (true);
alter publication supabase_realtime add table office_kv;
```

3. `config.js`

```js
export const SUPABASE_CONFIG = {
  url: 'https://xxxx.supabase.co',
  anonKey: 'eyJhbGciOi...',
  table: 'office_kv',
};

export const OFFICE_CONFIG = {
  room: 'main-office',
  firebase: null,          // ← Firebase 대신
  supabase: SUPABASE_CONFIG,
};
```

### 4-3. 아무것도 연결하지 않으면

`firebase: null`, `supabase: null` 로 두면 **데모 모드**로 열립니다.
같은 브라우저의 탭끼리만 서로 보이고(서로 다른 피클로 입장해 볼 수 있어요),
새로고침해도 내용이 남도록 `localStorage` 에 보관합니다.
화면 오른쪽 위에 `데모 모드 (DB 미연결)` 배지가 표시됩니다.

---

## 5. 쓰는 법

1. **입장**: 처음 열면 "어떤 피클로 들어올까요?" 창이 뜹니다.
   - 기본 피클(아리까리한 · 소연 피클) 중 고르거나,
   - 이름 / 돕는 사람 / 자음 모양(ㅇ ㄱ ㄴ ㄷ ㅁ ㅅ ㅈ ㅎ ㅂ ㅊ) / 색(라일락·민트·피치·스카이·레몬·로즈) / 기본 상태를 정해 새로 만드세요.
2. **이동**: 바닥을 클릭(탭)하거나 누른 채 끌면 그쪽으로 걸어갑니다. 방향키·WASD 도 됩니다.
   - 책상 의자·게시판·현관은 눌러서 바로 이동/열 수 있어요.
3. **상태**: 구역에 도착하면 "상태를 바꿀까요?" 안내가 뜹니다. 왼쪽 아래에서 직접 바꿀 수도 있어요.
   `💼 업무중 · 💬 회의중 · ☕ 휴식중 · 🚀 외출중`
4. **톡**: 보낸 메시지는 채팅 기록과 내 캐릭터 머리 위 말풍선에 함께 나타납니다.
5. **콕**: 다른 피클(지도 캐릭터 또는 목록의 `콕`)을 누르면 상대에게 알림 말풍선이 갑니다.
6. **보드**: 할 일(담당 피클 지정·완료 체크)과 메모(색 메모지)를 함께 씁니다.
   게시판에 최신 6개가 그대로 붙어 보여요.
7. **피클 링크**: `?me=soyeon` 처럼 주소에 붙이면 그 피클로 바로 입장합니다.
   (같은 기기에서 여러 피클로 테스트할 때 편해요)

---

## 6. 데이터 모양 (db.js)

```
main-office/
  members/{pickleId}    { id, name, owner, glyph, color, status }
  presence/{pickleId}   { name, owner, glyph, color, x, y, status, ts }   ← 8초마다 갱신, 끊기면 자동 정리
  messages/{messageId}  { id, from, name, text, ts, kind: 'chat' | 'ping' }
  tasks/{taskId}        { id, text, done, assignee, by, ts }
  memos/{memoId}        { id, text, assignee, color, by, ts }
```

`app.js` 는 `db.subscribe(path, cb)` / `db.set(path, value)` / `db.remove(path)` 만 사용합니다.
DB 를 바꾸고 싶으면 `db.js` 에 어댑터를 하나 더 추가하면 됩니다.

---

## 7. 참고

- 폰트: Pretendard(CDN) → Noto Sans KR → 시스템 폰트 순서로 떨어집니다.
- `prefers-reduced-motion` 설정을 켜면 캐릭터 애니메이션이 멈춥니다.
- 캐릭터의 눈 깜빡임·걷기 애니메이션은 CSS 만으로 만들어져 가볍습니다.
