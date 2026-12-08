# 바통 · 같이가

교환학생끼리 쓰려고 만든 웹앱 두 개입니다. 계정 하나로 둘 다 쓸 수 있습니다.

- 바통: 귀국하는 학생이 쓰던 물건을 다음 학기에 오는 학생에게 넘기는 게시판
- 같이가: 여행 동행, 식사·관광·사진 같은 짧은 동행 모집과 여행 경비 정산

사이트: https://tobynn.github.io/exchange-apps/

로그인은 이메일로 받은 인증 코드로 합니다. 따로 비밀번호를 만들 필요는 없습니다.


## 주요 기능

바통
- 학교별 양도글, 구매 희망 글, 보관 등록
- 내 도착일 기준으로 받을 수 있는 물건만 보기
- 예약 요청, 메시지, 송금 확인
- 출국 후 보관함에 맡기는 경우 보관 위치와 비밀번호를 송금 확인된 구매자에게만 공개

같이가
- 날짜와 도시로 동행 찾기, 일정 겹치는 날 표시
- 식사, 관광·투어, 사진 등 하루짜리 동행 모집
- 단톡방에 올린 모집글을 붙여넣으면 날짜와 도시 자동 입력
- 동행 확정 후 후기 작성, 초대 코드로 여행 경비 정산
- 가족에게 보낼 수 있는 일정 공유 링크

목록에 없는 학교나 도시는 사용자가 직접 추가할 수 있습니다.


## 파일

빌드 없이 정적 파일만으로 돌아갑니다. main 브랜치에 올리면 GitHub Pages에 1~2분 뒤 반영됩니다.

```
index.html     첫 화면
baton.html     바통
gachiga.html   같이가
share.html     일정 공유 페이지 (로그인 없이 열림)
core.js        로그인, 프로필, 사진 업로드, 신고 등 공통 기능
config.js      Supabase 주소와 공개 키
supabase.js    Supabase 라이브러리 (v2.119)
schema.sql     DB 테이블, 권한, 서버 함수
manifest.webmanifest, icon-*.png   홈 화면 추가용 앱 정보와 아이콘
og.png         카톡 등에 링크 보낼 때 뜨는 미리보기 이미지
```

데이터는 Supabase(무료 플랜)에 저장합니다.


## 처음부터 직접 배포하려면

1. Supabase 프로젝트를 만듭니다. 지역은 유럽에서 쓸 거면 Frankfurt가 빠릅니다.
2. SQL Editor에 schema.sql 전체를 붙여넣고 실행합니다. 여러 번 실행해도 기존 데이터는 그대로 남습니다.
3. Authentication > Emails > SMTP Settings에서 메일 서버를 연결합니다. 기본 메일 서버는 프로젝트 팀원에게만 메일이 가서, 이걸 안 하면 다른 사람이 로그인할 수 없습니다. Gmail을 쓸 경우:
   ```
   Host      smtp.gmail.com
   Port      465
   Username  Gmail 주소
   Password  Google 앱 비밀번호 (2단계 인증을 켜야 만들 수 있음)
   ```
   사용자가 많아지면 Brevo 같은 메일 서비스(무료 하루 300통)로 바꾸는 게 낫습니다.
4. Authentication > Emails > Templates에서 Magic Link와 Confirm signup 메일 본문에 `{{ .Token }}`을 넣습니다. 그래야 메일에 인증 코드가 나옵니다.
   ```html
   <h2>바통·같이가 로그인 코드</h2>
   <p>앱 화면에 아래 코드를 입력하세요.</p>
   <p style="font-size:28px;font-weight:700;letter-spacing:4px">{{ .Token }}</p>
   <p>또는 <a href="{{ .ConfirmationURL }}">이 링크</a>를 눌러 로그인할 수 있습니다.</p>
   ```
5. config.js에 Project Settings > API Keys의 URL과 publishable 키를 넣습니다. otpLength는 Authentication > Sign In / Providers > Email의 OTP 길이(6 또는 8)와 맞춥니다.
   ```js
   window.APP_CONFIG = {
     supabaseUrl: "https://xxxx.supabase.co",
     supabaseKey: "sb_publishable_xxxx",
     otpLength: 8
   };
   ```
   publishable 키는 공개돼도 괜찮습니다. secret 키나 service_role 키는 저장소에 올리면 안 됩니다.
6. Authentication > URL Configuration에 사이트 주소를 넣습니다.
   ```
   Site URL       https://아이디.github.io/exchange-apps/
   Redirect URLs  https://아이디.github.io/exchange-apps/**
   ```

배포 후에는 계정 두 개로 글 올리기, 예약 요청, 메시지가 오가는지 한 번 확인해 보면 됩니다.


## 운영할 때

- 신고 내역: Supabase Table Editor > reports
- 문제 있는 글 삭제: baton_posts 또는 gachiga_trips에서 해당 행 삭제
- 학교 메일 인증: schools 테이블의 domains에 학교 메일 도메인을 넣으면, 그 메일로 로그인한 사용자에게 인증 표시가 붙습니다.
- 무료 플랜은 일주일 정도 사용이 없으면 프로젝트가 일시 정지됩니다. 대시보드에서 Restore를 누르면 다시 켜집니다.
- 무료 플랜은 자동 백업이 없어서 학기 끝날 때마다 CSV로 내려받아 두는 걸 추천합니다.
- 무료 한도는 DB 500MB, 파일 1GB입니다. 사진은 올릴 때 긴 변 1280px로 줄이기 때문에 몇천 장 정도는 문제없습니다.


## 권한 관련

화면에서 막는 것과 별개로 DB(RLS)에서도 같은 규칙을 걸어 두었습니다.

- 보관함 비밀번호, 위치, 사진은 판매자와 송금 확인된 구매자만 볼 수 있습니다.
- 송금 확인은 판매자만 누를 수 있고, 요청 금액은 서버에서 계산합니다.
- 요청과 메시지는 거래 당사자 두 명만 봅니다.
- 학교 인증 표시는 사용자가 직접 켤 수 없습니다.
- 같이가 후기는 동행이 확정된 사람끼리, 출발일 이후에만 쓸 수 있습니다.
- 정산은 초대 코드로 참여한 사람만 보고 수정할 수 있습니다.
- 계정을 삭제하면 글, 요청, 메시지, 후기가 같이 삭제됩니다.


## 아직 안 된 것

- 알림은 앱 안에서만 표시됩니다. 푸시나 메일 알림은 없습니다.
- 메시지는 실시간이 아니라 대화창을 열어 두면 몇 초마다 새로 불러오는 방식입니다.
- 송금은 앱 밖에서 하고, 판매자가 직접 확인을 누릅니다.
- 하트로 저장한 글은 기기별로 따로 저장됩니다.
- 사용자가 많아지면 개인정보 처리방침 페이지를 따로 만들어야 합니다. 앱에서 받는 정보는 이메일(비공개), 닉네임, 학교, 성별, 출생 연도(선택), 올린 글과 사진입니다.
