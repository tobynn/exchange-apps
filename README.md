# 바통 · 같이가 — 실서비스 버전과 배포 가이드

교환학생을 위한 두 서비스예요. 계정 하나로 둘 다 써요.

- **바통**: 떠나는 교환학생의 물건을 다음 학기 사람에게 넘겨요. 도착일로 받을 수 있는지, 보관함 비밀번호까지 앱 안에서 처리해요.
- **같이가**: 여행 동행을 날짜와 도시로 찾고, 다녀와서 후기와 공동경비 정산까지 해요.

프로토타입과 달라진 점은 데이터가 진짜로 공유된다는 거예요.

- 친구가 올린 글이 모두에게 보여요.
- 요청·메시지·PIN·후기·정산이 서버에 저장되고, 권한은 서버가 지켜요.
- 로그인은 이메일로 받은 코드로 해요. 비밀번호도, Claude 계정도 필요 없어요.

---

## 폴더 구성

이 저장소의 맨 위 폴더가 그대로 사이트예요. GitHub Pages가 `main` 브랜치를 바로 배포해요.

```
exchange-apps/
├─ index.html          ← 두 서비스 첫 화면
├─ config.js           ← Supabase 주소와 키를 적는 곳 (4단계)
├─ core.js             ← 공통: 로그인, 프로필, 사진 업로드, 신고
├─ vendor/supabase.js  ← Supabase 브라우저 라이브러리 (v2.119)
├─ baton/index.html    ← 바통
├─ gachiga/index.html  ← 같이가
├─ share/index.html    ← 가족 공유용 일정 페이지 (로그인 없이 보기)
├─ supabase/schema.sql ← DB 구조·권한 규칙·서버 함수 (Supabase에 한 번 붙여 넣기)
└─ README.md           ← 지금 읽는 파일
```

빌드 과정이 없어요. 파일을 고쳐서 `main`에 올리면 1~2분 뒤 사이트에 반영돼요.

---

## 배포하기 (30~40분)

### 1단계. Supabase 프로젝트 만들기 (무료)

1. [supabase.com](https://supabase.com)에 GitHub 계정으로 가입해요.
2. **New project**를 눌러요.
   - 이름: `exchange` 같은 아무 이름
   - 데이터베이스 비밀번호: 아무거나 길게 (따로 저장해 두세요)
   - Region: 유럽 교환학생이 주로 쓴다면 **Frankfurt (eu-central-1)**, 한국에서 주로 쓴다면 **Seoul**
3. 프로젝트가 만들어질 때까지 1~2분 기다려요.

### 2단계. DB 만들기 (SQL 한 번 실행)

1. 왼쪽 메뉴에서 **SQL Editor** → **New query**를 눌러요.
2. `supabase/schema.sql` 파일 내용을 **전부** 복사해서 붙여 넣고 **Run**을 눌러요.
3. 아래에 `Success. No rows returned`가 나오면 끝이에요.

이 SQL은 여러 번 실행해도 안전해요. 나중에 스키마를 고쳐도 다시 실행하면 돼요.
2026년 5월 이후 새 프로젝트는 테이블이 앱에 자동으로 열리지 않는데, 필요한 권한은 이 SQL 안에 다 들어 있어요.

### 3단계. 로그인 메일 설정 (중요)

#### 3-1. 메일 발송 서버(SMTP) 연결 — 필수

Supabase 기본 메일 서버는 **프로젝트 팀원에게만** 메일을 보내요. 그대로 두면 친구들이 로그인 코드를 받지 못해요.
**Authentication → Emails → SMTP Settings**에서 **Enable custom SMTP**를 켜고, 아래 둘 중 하나를 입력해요.

**A. Gmail로 보내기 (가장 간단, 친구들끼리 쓸 때)**

1. Google 계정에서 2단계 인증을 켜요.
2. [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords)에서 앱 비밀번호(16자리)를 만들어요.
3. Supabase에 이렇게 입력해요.

| 칸 | 값 |
|---|---|
| Sender email | 내 Gmail 주소 |
| Sender name | 바통·같이가 |
| Host | `smtp.gmail.com` |
| Port | `465` |
| Username | 내 Gmail 주소 |
| Password | 방금 만든 앱 비밀번호 |

**B. Brevo로 보내기 (사람이 늘어나면)**

[brevo.com](https://www.brevo.com)은 무료로 하루 300통까지 보낼 수 있어요. 가입하고 보낼 주소를 인증한 뒤, **SMTP & API**에서 SMTP 키를 만들어 넣어요.

| 칸 | 값 |
|---|---|
| Host | `smtp-relay.brevo.com` |
| Port | `587` |
| Username | Brevo SMTP 화면에 나오는 Login 값 |
| Password | Brevo SMTP 키 |

SMTP를 연결하면 시간당 발송 한도가 30통이 돼요. 한 번에 많이 가입할 때는 **Authentication → Rate Limits**에서 늘려 주세요.

#### 3-2. 메일에 로그인 코드 넣기

앱은 메일로 받은 **숫자 코드**로 로그인해요. 메일 속 링크도 같이 넣어 두면 링크를 눌러도 로그인돼요.
**Authentication → Emails → Templates**에서 **Magic Link**와 **Confirm signup** 두 개 모두 본문을 아래로 바꿔요.

```html
<h2>바통·같이가 로그인 코드</h2>
<p>앱 화면에 이 코드를 입력하세요.</p>
<p style="font-size:28px;font-weight:700;letter-spacing:4px">{{ .Token }}</p>
<p>또는 <a href="{{ .ConfirmationURL }}">여기를 눌러 바로 로그인</a>하세요.</p>
<p style="color:#888">요청하지 않았다면 이 메일은 무시해도 돼요.</p>
```

제목(Subject)은 `바통·같이가 로그인 코드`처럼 바꿔요.
같은 메뉴 **Authentication → Sign In / Providers → Email**에서 **Email OTP Length** 값(6 또는 8)을 확인해 두세요. 4단계에서 써요.

#### 3-3. 로그인 후 돌아올 주소

5단계에서 사이트 주소가 생긴 뒤 다시 와서 설정해요.
**Authentication → URL Configuration**에 아래처럼 넣어요.

- Site URL: `https://내-사이트-주소/`
- Redirect URLs: `https://내-사이트-주소/**`

### 4단계. config.js 채우기

**Project Settings → API Keys**에서 두 값을 복사해요. 그다음 GitHub 저장소에서 `config.js`를 열고 연필 아이콘(Edit)을 눌러 아래처럼 고친 뒤 **Commit changes**를 눌러요.

```js
window.APP_CONFIG = {
  supabaseUrl: "https://abcdefghijkl.supabase.co",
  supabaseKey: "sb_publishable_xxxxxxxx",   // publishable 키 (예전 프로젝트는 anon public 키)
  otpLength: 6                               // 3-2에서 확인한 Email OTP Length
};
```

이 두 값은 브라우저에 공개돼도 괜찮아요. 데이터는 2단계의 권한 규칙이 지켜요.
**secret 키(`sb_secret_…`)나 service_role 키는 절대 넣지 마세요.** 공개 저장소라 누구나 볼 수 있고, 그 키는 모든 권한 규칙을 무시해요.

### 5단계. 사이트 주소

이 저장소는 GitHub Pages로 이미 배포돼 있어요. **Settings → Pages**에 나오는 주소(예: `https://아이디.github.io/exchange-apps/`)가 사이트예요.
4단계에서 `config.js`를 커밋하면 1~2분 뒤 자동으로 반영돼요. 진행 상황은 저장소의 **Actions** 탭에서 볼 수 있어요.

이 주소를 **3-3단계**의 Site URL과 Redirect URLs에 넣어 주세요.

### 6단계. 확인하기

1. 내 주소의 `/baton/`을 열고 오른쪽 위 **로그인** → 내 이메일 → 받은 코드 입력 → 프로필 만들기.
2. 양도글을 하나 올려요 (사진 포함).
3. 시크릿 창에서 다른 이메일로 로그인해 그 글에 **예약 요청** → 첫 창의 **내 거래 > 받은 요청**에 뜨는지 봐요.
4. 확인되면 테스트 글은 **내 거래 > 내 글 > 글 내리기**로 정리해요.

친구들에게는 첫 화면 주소(`https://내-사이트-주소/`)나 각 앱 주소를 보내면 돼요.
글마다 있는 **링크 복사** 버튼으로 카톡방에 글 하나만 공유할 수도 있어요.

---

## 운영 팁

| 하고 싶은 일 | 방법 |
|---|---|
| 신고 확인 | Supabase **Table Editor → reports** |
| 문제 글 지우기 | Table Editor → `baton_posts` 또는 `gachiga_trips`에서 해당 줄 삭제 |
| 학교 추가 | 사용자가 앱에서 직접 추가할 수 있어요. 관리자는 Table Editor → `schools` |
| 학교 메일 인증 도메인 넣기 | `schools` 표의 `domains` 칸에 `uni-hamburg.de` 같은 도메인 추가 (사용자가 추가한 학교는 도메인이 비어 있어요) |
| 프로젝트가 멈췄을 때 | 무료 플랜은 일주일 동안 사용이 거의 없으면 일시정지돼요. 대시보드에서 **Restore**를 누르면 다시 켜져요 |
| 백업 | 무료 플랜은 자동 백업이 없어요. 학기 끝날 때 Table Editor에서 CSV로 내려받아 두세요 |
| 스키마 업데이트 | 새 `schema.sql`을 SQL Editor에서 다시 실행 (기존 데이터는 그대로) |

**무료 플랜 한도:** DB 0.5GB, 사진 저장 1GB, 월 활성 사용자 5만 명이에요. 사진은 올릴 때 자동으로 줄여서(긴 변 1280px, 보통 200KB 안팎) 몇천 장까지 충분해요.

---

## 서버가 지키는 규칙 (테스트 75개 통과)

화면을 조작해도 우회할 수 없도록 DB에서 막아요.

- 보관함 **비밀번호·위치·사진**은 판매자, 그리고 판매자가 **송금 확인**을 누른 구매자에게만 보여요.
- 구매자는 "송금 확인"을 스스로 누를 수 없어요. 요청 금액과 물건은 서버가 계산해요 (가격 조작 불가).
- 팔린 물건은 요청할 수 없고, 다 팔리면 글이 자동 마감돼요.
- 요청과 대화는 판매자와 구매자 둘만 봐요.
- **학교 인증 배지**는 로그인한 메일 주소가 학교 도메인일 때 서버가 붙여요. 사용자가 직접 켤 수 없어요.
- 같이가 **후기**는 모집자가 참여를 확인한 사람끼리, 출발일 이후에만 쓸 수 있어요.
- **정산**은 초대 코드로 들어온 사람만 보고 고칠 수 있어요.
- 저장한 검색은 본인만 봐요. 신고는 쓰기만 되고 운영자만 봐요.
- 계정을 삭제하면 글·요청·메시지·후기가 함께 지워져요.

이 저장소의 테스트는 Supabase와 같은 구성(로그인 서버·DB API·저장소)을 로컬에 띄워 실제 계정 3개로 돌렸어요.
두 사람이 거래하는 전체 흐름과, 모집 → 참여 → 후기 → 공동 정산 흐름도 브라우저로 끝까지 확인했어요.

---

## 지금 버전의 한계와 다음 단계

- **알림**: 새 요청·새 메시지·조건에 맞는 새 동행글은 앱 안의 숫자로만 보여요. 휴대폰이나 메일 알림을 보내려면 Supabase Edge Function과 메일 발송을 붙여야 해요.
- **대화**: 실시간 채팅이 아니라, 대화창을 열어 두면 8초마다 새 메시지를 불러와요.
- **송금**: 앱 밖에서 해요. 판매자가 받은 걸 확인하고 "송금 확인"을 눌러요.
- **사진의 정확한 위치 정보**: 업로드할 때 이미지를 다시 그려서 사진의 GPS 정보(EXIF)는 지워진 채로 올라가요.
- **저장한 글(하트)**: 기기마다 따로 저장돼요.
- **공개 운영 전**: 실제 사용자가 많아지면 개인정보 처리방침 페이지(어떤 정보를 왜 모으는지, 삭제 방법)를 두는 걸 권해요. 앱이 모으는 정보는 이메일(비공개), 닉네임, 학교, 성별, 태어난 해(선택), 올린 글과 사진이에요.
