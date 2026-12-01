# 회원가입 · 로그인 · 소셜 계정 연동

## 계정 종류

| 역할 | 저장 위치 | 만드는 방법 | 로그인 |
|---|---|---|---|
| 관리자 (`admin`) | `users` | `npm run seed` (SEED_ADMIN_*)로만 생성 | 이메일+비밀번호만 (소셜 연결 불가) |
| 교수자 (`professor`) | `users` + `professors` | 관리자가 발급 (`POST /professors/account`). 회원가입 없음 | 이메일+비밀번호, 연결한 소셜 계정 |
| 학생 (`student`) | `students` | `/login?mode=signup` 가입 또는 소셜 첫 로그인 시 자동 가입 | 이메일+비밀번호, 소셜. QR 게스트 입장은 그대로 |

### 교수자 계정 발급 (관리자)

관리자 화면 **`/admin`** → "교수 계정"에서 이름·이메일·소속 학과·초기 비밀번호(자동 생성)를 넣고 만든다.
소속 학과가 없으면 같은 화면의 "학교·학과 추가"로 먼저 만든다. 만든 직후 로그인 주소·이메일·초기
비밀번호가 한 번만 표시되니 교수자에게 전달한다. 관리자는 `/login` 교수자 탭에서 로그인하면 `/admin` 으로 간다.

API 로 직접 할 때는 Swagger(`/docs`)에서 관리자로 로그인(`POST /auth/login`)한 뒤:

```http
POST /professors/account
Authorization: Bearer <admin JWT>

{ "email": "prof@univ.ac.kr", "password": "초기비밀번호", "name": "김교수", "departmentId": "<학과 UUID>" }
```

User(role=professor)와 교수 프로필이 한 트랜잭션으로 만들어진다. 교수자는 로그인 후
`/account` 에서 비밀번호를 바꾸고 Google/네이버를 연결할 수 있다.

## 화면

| 경로 | 내용 |
|---|---|
| `/login?role=student\|professor` | 로그인, 학생 회원가입(`&mode=signup`), 소셜 로그인 버튼 |
| `/account?role=student\|professor` | 연결된 소셜 계정 연결/해제, 비밀번호 설정·변경, (학생) 이름·선호 언어 |
| `/admin` | 관리자 화면. 지금은 교수 계정 발급·목록. 관리자 토큰이 없으면 로그인으로, 교수자 토큰이면 안내만 보인다 |

### 관리자 화면에 기능 추가하기

`public/admin.js` 는 로그인 확인·메뉴·해시 라우팅(`/admin#professors`)만 맡는 셸이다. 새 기능은
`public/admin-<이름>.js` 를 만들어 `UniVoiceAdmin.register({ id, label, title, description, render(container, ctx) })`
로 등록하고 `admin.html` 아래쪽 `<script>` 목록에 한 줄 추가한다. `ctx.api` 는 관리자 토큰을 붙여 호출하고
만료되면 로그인으로 보낸다. 예시는 `public/admin-professors.js`.

메인 화면에서는 교수자 로그인 카드 아래, 학생 로그인 다이얼로그 아래에 소셜 로그인 버튼과
회원가입 링크가 붙는다. 교수자 수업 준비 화면의 하단 "설정", 학생 프로필 메뉴의
"개인정보 수정"을 누르면 `/account` 로 간다. 이 진입점들은 `public/account-links.js` 가 채운다.

QR 링크(`/join?token=...`)로 들어온 학생이 로그인/가입하면 같은 링크로 돌아온다.

## 소셜 로그인 흐름

```text
브라우저                     Core API                          Google/Naver
  │ GET /auth/oauth/google/start?role=student
  │──────────────────────────▶│ state(JWT, 10분) 서명, nonce 쿠키 설정
  │◀────────── 302 ───────────│
  │──────────────── 로그인·동의 ───────────────────────────────▶│
  │◀─────── 302 /auth/oauth/google/callback?code&state ─────────│
  │──────────────────────────▶│ state 서명·nonce 쿠키 대조 → code 교환 → 프로필
  │                           │ 계정 찾기/생성 → 1회용 코드(Redis, 60초)
  │◀── 302 /login?oauth_code ─│  + binder 쿠키(uv_oauth_login, path /auth/oauth/exchange)
  │ POST /auth/oauth/exchange { code } (+binder 쿠키) ──▶ JWT (코드는 한 번만 쓸 수 있음)
```

- JWT 는 URL 에 실리지 않는다. 주소창에는 60초짜리 1회용 코드만 잠깐 나타나고 화면이 바로 지운다.
- `state` 는 access token 과 다른 키(`JWT_SECRET + ':oauth-state'`)로 서명해 Bearer 로 쓸 수 없다.
- nonce 쿠키(`uv_oauth_nonce`, HttpOnly, SameSite=Lax, path `/auth/oauth`)로 흐름을 시작한
  브라우저에서만 콜백이 통과한다 (로그인 CSRF 방지).
- 1회용 코드도 콜백이 심은 binder 쿠키(`uv_oauth_login`, Redis 에는 SHA-256 만 저장)가 있는 브라우저에서만
  교환된다. 공격자가 자기 계정의 `/login?oauth_code=...` 링크를 보내도 피해자 브라우저에서는 로그인되지 않는다.
- 로그인 후 `next` 로 돌아갈 경로는 같은 origin 의 경로만 허용한다 (제어문자·역슬래시 거부 후 URL 파싱).

### 민감한 계정 작업

- 소셜 계정 **연결**과 소셜 전용 계정의 **비밀번호 최초 설정**은 최근 10분 안에 발급된 토큰만 허용한다.
  오래된 토큰이면 `403 reauth_required` → `/account` 화면이 다시 로그인시킨 뒤 돌아온다.
  (토큰이 유출돼도 공격자 소셜 계정을 붙여 접근을 영구화할 수 없게 하기 위함)
- 관리자 계정은 소셜 연결·로그인을 막는다. 관리자 권한이 외부 계정 보안에 묶이지 않게.
- 연결 해제는 계정 행을 잠근 트랜잭션에서 처리해, 동시 요청으로 모든 로그인 수단이 지워지지 않는다.

### 요청 횟수 제한 (Redis)

| 대상 | 기준 | 한도 |
|---|---|---|
| `/auth/login`, `/auth/student/login` | IP+이메일 | 5분 10회 |
| 위와 같음 | IP | 5분 300회 (강의실 NAT 고려) |
| `/auth/student/signup` | IP | 10분 60회 |
| `/auth/password` | 계정 | 5분 10회 |
| `/auth/oauth/:provider/start`, `/auth/oauth/exchange` | IP | 1분 120회 |

초과하면 `429` + `Retry-After`. Redis 가 죽으면 제한 없이 통과시킨다 (로그인 자체가 막히지 않게).
한 강의실이 공인 IP 하나를 쓰므로 IP 단독 한도는 넉넉하게 잡았다. 실제 수업 규모에 맞춰
`src/modules/auth/auth.controller.ts` 의 상수를 조정한다.

### 계정 매칭 규칙

| 상황 | 결과 |
|---|---|
| 이 소셜 계정이 학생에 연결돼 있음 | 그 학생으로 로그인 |
| 연결 없음 + 같은 이메일 학생 없음 | 학생 자동 가입 (비밀번호 없음) |
| 연결 없음 + 같은 이메일 학생 있음 | `email_exists` — 자동 연결하지 않음. 이메일로 로그인 후 `/account` 에서 연결 |
| 교수자 탭에서 연결 없는 소셜 계정 | `not_linked` — 교수자 계정은 만들지 않음 |
| 이메일 미인증 (Google `email_verified=false`) / 이메일 제공 거부 | `email_unverified` / `email_required` |
| 이미 다른 계정에 연결된 소셜 계정을 연결 | `already_linked` |
| 계정에 같은 제공자가 이미 연결됨 | `provider_already_linked` (해제 후 다시) |
| 비밀번호 없는 계정의 마지막 소셜 연결 해제 | 400 — 먼저 비밀번호 설정 |

## 제공자 앱 등록

redirect URI 는 `OAUTH_REDIRECT_BASE_URL` + `/auth/oauth/{provider}/callback` 이다.
스테이징 compose 는 `OAUTH_REDIRECT_BASE_URL=https://${STAGING_DOMAIN}` 으로 고정한다.

| 환경 | Google | Naver |
|---|---|---|
| 로컬 | `http://localhost:3000/auth/oauth/google/callback` | `http://localhost:3000/auth/oauth/naver/callback` |
| EC2 스테이징 | `https://<STAGING_DOMAIN>/auth/oauth/google/callback` | `https://<STAGING_DOMAIN>/auth/oauth/naver/callback` |

> Google 은 localhost 가 아니면 **https + 도메인**만 redirect URI 로 받는다. EC2 공인 IP(`http://3.x.x.x`)로는
> 등록할 수 없으니 Caddy 가 인증서를 받는 스테이징 도메인을 써야 한다.

### Google

1. Google Cloud Console → API 및 서비스 → **OAuth 동의 화면**: 외부(External), 앱 이름·지원 이메일 입력,
   범위는 `openid`, `email`, `profile` 만.
2. 게시 상태가 "테스트"면 **테스트 사용자**로 등록한 계정만 로그인할 수 있다. 시연 전에 "프로덕션으로 게시"하거나
   시연 계정을 테스트 사용자에 넣는다 (기본 범위만 쓰면 별도 심사는 필요 없다).
3. 사용자 인증 정보 → **OAuth 클라이언트 ID** → 웹 애플리케이션 → 승인된 리디렉션 URI 에 위 표의 URI 추가.
4. 발급된 클라이언트 ID/보안 비밀번호를 `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` 에 넣는다.

### 네이버

1. [NAVER Developers](https://developers.naver.com/apps) → 애플리케이션 등록 → 사용 API: **네이버 로그인**.
2. 제공 정보: **이메일 주소(필수)**, 이름(선택). 이메일을 필수로 받지 않으면 학생 자동 가입이 `email_required` 로 실패한다.
3. 서비스 환경: PC 웹, 서비스 URL `https://<STAGING_DOMAIN>`, Callback URL 에 위 표의 URI.
4. 개발 중 상태에서는 **멤버 관리**에 등록한 네이버 아이디만 로그인된다. 공개하려면 검수 요청이 필요하다.
5. Client ID/Secret 을 `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` 에 넣는다.

## 환경변수

| 이름 | 설명 |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | 둘 다 있으면 Google 버튼이 켜진다. 하나만 있으면 서버가 시작하지 않는다 |
| `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` | 위와 같음 |
| `OAUTH_REDIRECT_BASE_URL` | redirect URI origin (path 없이). production 에서 제공자를 켜면 필수, https 만 허용 |

EC2 에 반영할 때: `.env.staging` 에 위 값을 넣고 `npm run staging:validate` 로 확인한 뒤
`docker compose --env-file .env.staging -f docker-compose.staging.yml up -d --build`.
`migrate` 서비스가 `1716530000000-AddSocialAccounts` 마이그레이션을 실행한다.

이 마이그레이션은 기존 이메일을 소문자로 바꾸고 `LOWER(email)` unique 인덱스를 만든다.
대소문자만 다른 이메일이 이미 두 개 이상 있으면 (예: `Kim@univ.ac.kr`, `kim@univ.ac.kr`) 어느 쪽을
남길지 정해야 하므로 마이그레이션이 멈추고 해당 이메일을 알려 준다. 정리한 뒤 다시 실행한다.

## 아직 없는 것

- 이메일 인증·비밀번호 재설정 메일 (메일 발송 인프라가 없음). 학생 이메일 가입은 소유 확인 없이 만들어진다.
- refresh token (기존 정책대로 access token 1일).
- 카카오 로그인 (이메일 수집에 비즈앱 전환이 필요해 제외).
