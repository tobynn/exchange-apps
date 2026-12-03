-- =====================================================================
-- 바통 · 같이가  데이터베이스 스키마 (Supabase)
-- Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run 하세요.
-- 여러 번 실행해도 안전하게 만들어 두었어요(이미 있는 건 건너뜀).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. 공통: 학교, 프로필, 신고, 계정 삭제
-- ---------------------------------------------------------------------
create table if not exists public.schools (
  code        text primary key check (code ~ '^[a-z0-9-]{2,24}$'),
  name        text not null check (char_length(name) between 2 and 60),
  city        text not null check (char_length(city) between 1 and 30),
  country     text not null default '' check (char_length(country) <= 30),
  domains     text[] not null default '{}',          -- 학교 메일 도메인 (관리자만 수정)
  created_by  uuid references auth.users on delete set null,
  created_at  timestamptz not null default now()
);

insert into public.schools (code, name, city, country, domains) values
  ('lmu',        'LMU München',                   '뮌헨',        '독일',     '{lmu.de}'),
  ('tum',        'TU München',                    '뮌헨',        '독일',     '{tum.de,mytum.de}'),
  ('hu-berlin',  'Humboldt-Universität zu Berlin','베를린',      '독일',     '{hu-berlin.de}'),
  ('fu-berlin',  'Freie Universität Berlin',      '베를린',      '독일',     '{fu-berlin.de}'),
  ('heidelberg', 'Universität Heidelberg',        '하이델베르크', '독일',     '{uni-heidelberg.de}'),
  ('mannheim',   'Universität Mannheim',          '만하임',      '독일',     '{uni-mannheim.de}'),
  ('univie',     'Universität Wien',              '빈',          '오스트리아', '{univie.ac.at}'),
  ('wu',         'WU Wien',                       '빈',          '오스트리아', '{wu.ac.at}'),
  ('uva',        'Universiteit van Amsterdam',    '암스테르담',   '네덜란드',  '{uva.nl}'),
  ('maastricht', 'Maastricht University',         '마스트리흐트', '네덜란드',  '{maastrichtuniversity.nl}'),
  ('kuleuven',   'KU Leuven',                     '루뱅',        '벨기에',    '{kuleuven.be}'),
  ('uu',         'Uppsala University',            '웁살라',      '스웨덴',    '{uu.se}'),
  ('lund',       'Lund University',               '룬드',        '스웨덴',    '{lu.se}'),
  ('ku-dk',      'University of Copenhagen',      '코펜하겐',    '덴마크',    '{ku.dk}'),
  ('sciencespo', 'Sciences Po',                   '파리',        '프랑스',    '{sciencespo.fr}'),
  ('bocconi',    'Università Bocconi',            '밀라노',      '이탈리아',  '{unibocconi.it,studbocconi.it}'),
  ('ethz',       'ETH Zürich',                    '취리히',      '스위스',    '{ethz.ch}'),
  ('cuni',       'Charles University',            '프라하',      '체코',      '{cuni.cz}')
on conflict (code) do nothing;

create table if not exists public.profiles (
  id              uuid primary key references auth.users on delete cascade,
  nickname        text not null check (char_length(btrim(nickname)) between 1 and 20),
  school          text references public.schools(code) on delete set null,
  gender          text not null default 'x' check (gender in ('f','m','x')),
  birth_year      int check (birth_year between 1950 and 2015),
  card            smallint[] not null default '{1,1,1,1,1}'
                  check (array_length(card,1) = 5 and 0 <= all(card) and 2 >= all(card)),
  school_verified boolean not null default false,   -- 서버가 로그인 메일 주소로 자동 판정
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- 로그인 메일이 학교 메일인지
create or replace function public.is_school_domain(d text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(d,'') <> '' and (
    exists (select 1 from public.schools s, unnest(s.domains) x where d = x or d like '%.' || x)
    or d ~ '\.(ac|edu)\.[a-z]{2}$'
    or d ~ '\.edu$'
    or d ~ '(^|\.)(uni|tu)-[a-z-]+\.de$'
  );
$$;

create or replace function public.profiles_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare e text;
begin
  select email into e from auth.users where id = new.id;
  new.school_verified := public.is_school_domain(lower(split_part(coalesce(e,''), '@', 2)));
  new.nickname := btrim(new.nickname);
  new.updated_at := now();
  if tg_op = 'UPDATE' then new.created_at := old.created_at; end if;
  return new;
end $$;
drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before insert or update on public.profiles
  for each row execute function public.profiles_guard();

-- 사용자가 추가한 학교는 메일 도메인을 가질 수 없게 (인증 배지 악용 방지)
create or replace function public.schools_guard() returns trigger
language plpgsql as $$
begin
  if current_user in ('anon','authenticated') then
    new.domains := '{}';
    new.created_by := auth.uid();
  end if;
  return new;
end $$;
drop trigger if exists schools_guard on public.schools;
create trigger schools_guard before insert on public.schools
  for each row execute function public.schools_guard();

create table if not exists public.reports (
  id         bigint generated always as identity primary key,
  reporter   uuid not null default auth.uid() references auth.users on delete cascade,
  kind       text not null check (kind in ('baton_post','baton_want','baton_keeper','gachiga_trip','profile','review','message')),
  target_id  text not null check (char_length(target_id) <= 64),
  reason     text not null check (char_length(reason) between 1 and 500),
  created_at timestamptz not null default now()
);

create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  delete from auth.users where id = auth.uid();
end $$;

-- ---------------------------------------------------------------------
-- 1. 바통: 양도글, 구해요, 보관자, 예약 요청, 메시지, 인계 기록
-- ---------------------------------------------------------------------
create table if not exists public.baton_keepers (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  school     text not null references public.schools(code),
  kind       text not null default '' check (char_length(kind) <= 20),
  area       text not null default '' check (char_length(area) <= 60),
  from_date  date not null,
  to_date    date not null,
  capacity   text not null default '' check (char_length(capacity) <= 60),
  fee_type   text not null default 'free' check (fee_type in ('free','flat','day')),
  fee        numeric(6,2) not null default 0 check (fee >= 0),
  note       text not null default '' check (char_length(note) <= 300),
  chat_url   text not null check (chat_url ~ '^https://open\.kakao\.com/'),
  created_at timestamptz not null default now(),
  check (to_date >= from_date)
);
create index if not exists baton_keepers_school on public.baton_keepers (school, to_date);

create table if not exists public.baton_posts (
  id              uuid primary key default gen_random_uuid(),
  seller_id       uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  school          text not null references public.schools(code),
  dorm            text not null default '' check (char_length(dorm) <= 60),
  leave_date      date not null,
  methods         jsonb not null default '{"direct":true}',
  split           text not null default 'buyer' check (split in ('buyer','seller','half')),
  bundle_price    numeric(8,2) check (bundle_price >= 0),
  pay             text not null default '' check (char_length(pay) <= 80),
  chat_url        text check (chat_url is null or chat_url ~ '^https://open\.kakao\.com/'),
  note            text not null default '' check (char_length(note) <= 500),
  items           jsonb not null,
  handover_ready  boolean not null default false,
  status          text not null default 'open' check (status in ('open','closed')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists baton_posts_school on public.baton_posts (school, status, leave_date);
create index if not exists baton_posts_seller on public.baton_posts (seller_id);

-- 물건 목록·인계 방법 검사
create or replace function public.baton_posts_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare it jsonb; k uuid;
begin
  if jsonb_typeof(new.items) <> 'array' or jsonb_array_length(new.items) not between 1 and 40 then
    raise exception 'ITEMS_INVALID';
  end if;
  for it in select * from jsonb_array_elements(new.items) loop
    if jsonb_typeof(it) <> 'object'
       or char_length(coalesce(it->>'n','')) not between 1 and 40
       or jsonb_typeof(it->'p') <> 'number' or (it->>'p')::numeric not between 0 and 5000
       or coalesce(it->>'c','') not in ('kitchen','bed','home','elec','etc')
       or char_length(coalesce(it->>'s','')) > 20
       or (it ? 'img' and it->>'img' is not null and it->>'img' not like new.seller_id::text || '/%')
    then raise exception 'ITEM_INVALID'; end if;
  end loop;
  if jsonb_typeof(new.methods) <> 'object' or not (new.methods ?| array['direct','friend','keeper','locker']) then
    raise exception 'METHOD_REQUIRED';
  end if;
  if new.methods ? 'keeper' then
    k := (new.methods->'keeper'->>'id')::uuid;
    if not exists (select 1 from public.baton_keepers where id = k) then raise exception 'KEEPER_NOT_FOUND'; end if;
  end if;
  if new.methods ? 'locker' and ((new.methods->'locker'->>'fee')::numeric < 0 or (new.methods->'locker'->>'fee')::numeric > 100) then
    raise exception 'LOCKER_FEE_INVALID';
  end if;
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    new.seller_id := old.seller_id; new.created_at := old.created_at;
    if coalesce(current_setting('baton.sys', true),'') <> '1' then
      new.handover_ready := old.handover_ready;   -- 인계 기록 트리거만 바꿀 수 있어요
    end if;
  else
    new.handover_ready := false;
  end if;
  return new;
end $$;
drop trigger if exists baton_posts_guard on public.baton_posts;
create trigger baton_posts_guard before insert or update on public.baton_posts
  for each row execute function public.baton_posts_guard();

create table if not exists public.baton_wants (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  school     text not null references public.schools(code),
  arrive     date not null,
  dorm       text not null default '' check (char_length(dorm) <= 60),
  needs      text[] not null check (array_length(needs,1) between 1 and 12),
  budget     numeric(8,2) check (budget >= 0),
  chat_url   text not null check (chat_url ~ '^https://open\.kakao\.com/'),
  created_at timestamptz not null default now()
);
create index if not exists baton_wants_school on public.baton_wants (school, arrive);

create table if not exists public.baton_requests (
  id              uuid primary key default gen_random_uuid(),
  post_id         uuid not null references public.baton_posts(id) on delete cascade,
  buyer_id        uuid not null references public.profiles(id) on delete cascade,
  seller_id       uuid not null references public.profiles(id) on delete cascade,
  item_ix         int[] not null,
  item_names      text[] not null,
  is_bundle       boolean not null default false,
  total           numeric(8,2) not null,
  arrive          date not null,
  how             text not null default '' check (char_length(how) <= 120),
  status          smallint not null default 0 check (status between -1 and 3),
  last_msg_at     timestamptz,
  last_msg_by     uuid,
  buyer_read_at   timestamptz not null default now(),
  seller_read_at  timestamptz not null default 'epoch',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
alter table public.baton_requests add column if not exists last_kind text not null default 'new';  -- new | msg | status
create index if not exists baton_requests_buyer on public.baton_requests (buyer_id);
create index if not exists baton_requests_seller on public.baton_requests (seller_id);

create table if not exists public.baton_messages (
  id          bigint generated always as identity primary key,
  request_id  uuid not null references public.baton_requests(id) on delete cascade,
  sender_id   uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  body        text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at  timestamptz not null default now()
);
create index if not exists baton_messages_req on public.baton_messages (request_id, created_at);

create or replace function public.baton_messages_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.baton_requests set last_msg_at = new.created_at, last_msg_by = new.sender_id, last_kind = 'msg' where id = new.request_id;
  return null;
end $$;
drop trigger if exists baton_messages_after on public.baton_messages;
create trigger baton_messages_after after insert on public.baton_messages
  for each row execute function public.baton_messages_after();

-- 인계 기록(보관함 위치·번호·비밀번호·사진): 판매자, 그리고 송금 확인을 받은 구매자만
create table if not exists public.baton_handover (
  post_id    uuid primary key references public.baton_posts(id) on delete cascade,
  seller_id  uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  place      text not null default '' check (char_length(place) <= 80),
  locker_no  text not null default '' check (char_length(locker_no) <= 40),
  pin        text not null default '' check (char_length(pin) <= 40),
  photo      text,
  updated_at timestamptz not null default now()
);

create or replace function public.baton_can_see_handover(p_post uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    exists (select 1 from public.baton_posts where id = p_post and seller_id = auth.uid())
    or exists (select 1 from public.baton_requests where post_id = p_post and buyer_id = auth.uid() and status >= 2)
  );
$$;

create or replace function public.baton_handover_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('baton.sys','1',true);
  if tg_op = 'DELETE' then
    update public.baton_posts set handover_ready = false where id = old.post_id;
  else
    update public.baton_posts set handover_ready = (new.place <> '' or new.locker_no <> '' or new.pin <> '' or new.photo is not null)
      where id = new.post_id;
  end if;
  perform set_config('baton.sys','',true);
  return null;
end $$;
drop trigger if exists baton_handover_after on public.baton_handover;
create trigger baton_handover_after after insert or update or delete on public.baton_handover
  for each row execute function public.baton_handover_after();

-- 예약 요청 만들기
create or replace function public.baton_request_create(
  p_post uuid, p_items int[], p_bundle boolean, p_arrive date, p_how text, p_message text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare p public.baton_posts; ix int; names text[] := '{}'; tot numeric := 0; it jsonb; rid uuid; n int;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid()) then raise exception 'PROFILE_REQUIRED'; end if;
  select * into p from public.baton_posts where id = p_post;
  if not found or p.status <> 'open' then raise exception 'POST_CLOSED'; end if;
  if p.seller_id = auth.uid() then raise exception 'OWN_POST'; end if;
  if exists (select 1 from public.baton_requests where post_id = p_post and buyer_id = auth.uid() and status between 0 and 2) then
    raise exception 'ALREADY_REQUESTED';
  end if;
  n := jsonb_array_length(p.items);
  if p_bundle then
    if p.bundle_price is null then raise exception 'NO_BUNDLE'; end if;
    if exists (select 1 from jsonb_array_elements(p.items) e where coalesce((e->>'sold')::boolean,false)) then raise exception 'ITEM_SOLD'; end if;
    p_items := array(select generate_series(0, n-1));
    tot := p.bundle_price;
  else
    if p_items is null or cardinality(p_items) = 0 then raise exception 'NO_ITEMS'; end if;
    p_items := array(select distinct x from unnest(p_items) x order by 1);
  end if;
  foreach ix in array p_items loop
    if ix < 0 or ix >= n then raise exception 'ITEM_INVALID'; end if;
    it := p.items->ix;
    if coalesce((it->>'sold')::boolean,false) then raise exception 'ITEM_SOLD'; end if;
    names := names || (it->>'n');
    if not p_bundle then tot := tot + (it->>'p')::numeric; end if;
  end loop;
  insert into public.baton_requests (post_id, buyer_id, seller_id, item_ix, item_names, is_bundle, total, arrive, how, last_msg_at, last_msg_by)
  values (p_post, auth.uid(), p.seller_id, p_items, names, coalesce(p_bundle,false), tot, p_arrive, left(coalesce(p_how,''),120), now(), auth.uid())
  returning id into rid;
  if coalesce(btrim(p_message),'') <> '' then
    insert into public.baton_messages (request_id, sender_id, body) values (rid, auth.uid(), left(p_message,1000));
  end if;
  return rid;
end $$;

-- 예약 상태 바꾸기: 0 요청 → 1 송금했어요(구매자) → 2 송금 확인(판매자) → 3 인계 완료,  -1 취소/거절
create or replace function public.baton_request_status(p_req uuid, p_to int) returns int
language plpgsql security definer set search_path = public as $$
declare r public.baton_requests; me uuid := auth.uid(); p public.baton_posts; ix int; v_items jsonb; ok boolean := false;
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;
  select * into r from public.baton_requests where id = p_req for update;
  if not found or me not in (r.buyer_id, r.seller_id) then raise exception 'NOT_FOUND'; end if;
  if me = r.buyer_id then
    ok := (r.status = 0 and p_to = 1) or (r.status in (0,1) and p_to = -1) or (r.status = 2 and p_to = 3);
  end if;
  if me = r.seller_id then
    ok := ok or (r.status in (0,1) and p_to in (2,-1)) or (r.status = 2 and p_to = 3);
  end if;
  if not ok then raise exception 'BAD_TRANSITION'; end if;
  if p_to = 2 then
    select * into p from public.baton_posts where id = r.post_id for update;
    v_items := p.items;
    foreach ix in array r.item_ix loop
      if coalesce((v_items->ix->>'sold')::boolean,false) then raise exception 'ITEM_SOLD'; end if;
      v_items := jsonb_set(v_items, array[ix::text,'sold'], 'true'::jsonb);
    end loop;
    update public.baton_posts bp set items = v_items,
      bundle_price = case when r.is_bundle then bp.bundle_price else null end,
      status = case when not exists (select 1 from jsonb_array_elements(v_items) e where not coalesce((e->>'sold')::boolean,false)) then 'closed' else bp.status end
      where bp.id = r.post_id;
  end if;
  update public.baton_requests set status = p_to, updated_at = now(), last_msg_at = now(), last_msg_by = me, last_kind = 'status' where id = p_req;  -- 상대에게 새 소식으로 표시
  return p_to;
end $$;

create or replace function public.baton_request_read(p_req uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.baton_requests set buyer_read_at = now() where id = p_req and buyer_id = auth.uid();
  update public.baton_requests set seller_read_at = now() where id = p_req and seller_id = auth.uid();
end $$;

-- ---------------------------------------------------------------------
-- 2. 같이가: 동행글, 참여, 후기, 저장한 검색, 공동경비 정산
-- ---------------------------------------------------------------------
create table if not exists public.gachiga_trips (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  stops       jsonb not null,
  date_from   date not null,
  date_to     date not null,
  gender      text not null default 'any' check (gender in ('any','f','m')),
  total       smallint not null check (total between 2 and 12),
  now_count   smallint not null default 1,
  styles      text[] not null default '{}' check (cardinality(styles) <= 3),
  stay        text not null default '호스텔' check (char_length(stay) <= 20),
  share       boolean not null default true,
  stay_cost   numeric(8,2) check (stay_cost >= 0),
  budget_min  int not null default 0 check (budget_min >= 0),
  budget_max  int not null default 0,
  partial     boolean not null default true,
  intro       text not null default '' check (char_length(intro) <= 500),
  chat_url    text not null check (chat_url ~ '^https://open\.kakao\.com/'),
  status      text not null default 'open' check (status in ('open','closed')),
  created_at  timestamptz not null default now(),
  check (date_to >= date_from and date_to - date_from <= 120),
  check (now_count between 1 and total),
  check (budget_max >= budget_min)
);
create index if not exists gachiga_trips_dates on public.gachiga_trips (date_to, date_from);

-- 짧은 동행(식사·관광·사진 등)
alter table public.gachiga_trips add column if not exists kind text not null default 'trip';
alter table public.gachiga_trips add column if not exists meet_time time;
alter table public.gachiga_trips add column if not exists place text not null default '';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'gachiga_trips_kind_chk') then
    alter table public.gachiga_trips add constraint gachiga_trips_kind_chk check (kind in ('trip','meal','tour','photo','etc'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'gachiga_trips_place_chk') then
    alter table public.gachiga_trips add constraint gachiga_trips_place_chk check (char_length(place) <= 60);
  end if;
end $$;


create or replace function public.gachiga_trips_guard() returns trigger
language plpgsql as $$
declare s jsonb;
begin
  if jsonb_typeof(new.stops) <> 'array' or jsonb_array_length(new.stops) not between 1 and 15 then raise exception 'STOPS_INVALID'; end if;
  for s in select * from jsonb_array_elements(new.stops) loop
    if char_length(coalesce(s->>'c','')) not between 1 and 30
       or (s->>'d') is null or (s->>'d')::date < new.date_from or (s->>'d')::date > new.date_to
    then raise exception 'STOP_INVALID'; end if;
  end loop;
  if tg_op = 'UPDATE' then new.owner_id := old.owner_id; new.created_at := old.created_at; end if;
  return new;
end $$;
drop trigger if exists gachiga_trips_guard on public.gachiga_trips;
create trigger gachiga_trips_guard before insert or update on public.gachiga_trips
  for each row execute function public.gachiga_trips_guard();

create table if not exists public.gachiga_members (
  trip_id    uuid not null references public.gachiga_trips(id) on delete cascade,
  user_id    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  status     text not null default 'pending' check (status in ('pending','approved')),
  created_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);

create or replace function public.gachiga_is_owner(p_trip uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.gachiga_trips where id = p_trip and owner_id = auth.uid());
$$;
create or replace function public.gachiga_is_participant(p_trip uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_user is not null and (
    exists (select 1 from public.gachiga_trips where id = p_trip and owner_id = p_user)
    or exists (select 1 from public.gachiga_members where trip_id = p_trip and user_id = p_user and status = 'approved')
  );
$$;

create table if not exists public.gachiga_reviews (
  id           bigint generated always as identity primary key,
  trip_id      uuid not null references public.gachiga_trips(id) on delete cascade,
  reviewer_id  uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  reviewee_id  uuid not null references public.profiles(id) on delete cascade,
  tags         text[] not null default '{}'
               check (tags <@ array['시간 약속 잘 지켜요','정산이 깔끔해요','대화가 편해요','일정 조율을 잘해요','다시 같이 가고 싶어요']),
  body         text not null default '' check (char_length(body) <= 300),
  created_at   timestamptz not null default now(),
  unique (trip_id, reviewer_id, reviewee_id),
  check (reviewer_id <> reviewee_id),
  check (cardinality(tags) > 0 or char_length(btrim(body)) > 0)
);
create index if not exists gachiga_reviews_reviewee on public.gachiga_reviews (reviewee_id);

create table if not exists public.gachiga_searches (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  q          jsonb not null,
  seen_at    timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.settle_groups (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(btrim(title)) between 1 and 40),
  trip_id     uuid references public.gachiga_trips(id) on delete set null,
  invite_code text not null unique default upper(substr(replace(gen_random_uuid()::text,'-',''),1,6)),
  rates       jsonb not null default '{}',
  created_by  uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at  timestamptz not null default now()
);
create table if not exists public.settle_access (
  group_id   uuid not null references public.settle_groups(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create table if not exists public.settle_members (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.settle_groups(id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 12),
  created_at timestamptz not null default now(),
  unique (group_id, name)
);
create table if not exists public.settle_expenses (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.settle_groups(id) on delete cascade,
  what       text not null check (char_length(btrim(what)) between 1 and 40),
  amount     numeric(12,2) not null check (amount > 0),
  currency   text not null check (currency in ('EUR','CZK','HUF','CHF','GBP','ISK','PLN','DKK','SEK','NOK','USD','KRW')),
  payer      uuid not null references public.settle_members(id),
  among      uuid[] not null check (cardinality(among) > 0),
  created_by uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- 돈 낸 사람은 지출을 먼저 지워야 뺄 수 있어요 (정산 전체 삭제는 가능)
alter table public.settle_expenses drop constraint if exists settle_expenses_payer_fkey;
alter table public.settle_expenses add constraint settle_expenses_payer_fkey foreign key (payer) references public.settle_members(id);

create or replace function public.settle_has_access(p_group uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.settle_access where group_id = p_group and user_id = auth.uid());
$$;

create or replace function public.settle_groups_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.settle_access (group_id, user_id) values (new.id, new.created_by) on conflict do nothing;
  return null;
end $$;
drop trigger if exists settle_groups_after on public.settle_groups;
create trigger settle_groups_after after insert on public.settle_groups
  for each row execute function public.settle_groups_after();

create or replace function public.settle_members_before_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.settle_groups where id = old.group_id) then return old; end if;  -- 정산 전체 삭제 중
  update public.settle_expenses set among = array_remove(among, old.id) where group_id = old.group_id and old.id = any(among);
  delete from public.settle_expenses where group_id = old.group_id and cardinality(among) = 0;
  return old;
end $$;
drop trigger if exists settle_members_before_delete on public.settle_members;
create trigger settle_members_before_delete before delete on public.settle_members
  for each row execute function public.settle_members_before_delete();

create or replace function public.settle_expenses_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.settle_members where id = new.payer and group_id = new.group_id) then raise exception 'PAYER_INVALID'; end if;
  if exists (select 1 from unnest(new.among) m where not exists (select 1 from public.settle_members where id = m and group_id = new.group_id)) then
    raise exception 'AMONG_INVALID';
  end if;
  return new;
end $$;
drop trigger if exists settle_expenses_guard on public.settle_expenses;
create trigger settle_expenses_guard before insert or update on public.settle_expenses
  for each row execute function public.settle_expenses_guard();

create or replace function public.settle_join(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare g uuid;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  select id into g from public.settle_groups where invite_code = upper(btrim(p_code));
  if g is null then raise exception 'CODE_NOT_FOUND'; end if;
  insert into public.settle_access (group_id, user_id) values (g, auth.uid()) on conflict do nothing;
  return g;
end $$;

-- ---------------------------------------------------------------------
-- 3. 권한 규칙 (Row Level Security)
-- ---------------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['schools','profiles','reports','baton_keepers','baton_posts','baton_wants','baton_requests',
    'baton_messages','baton_handover','gachiga_trips','gachiga_members','gachiga_reviews','gachiga_searches',
    'settle_groups','settle_access','settle_members','settle_expenses'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- 정책은 지우고 다시 만들기
do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- 누구나 읽기 (로그인 안 해도 둘러보기 가능)
create policy read_all on public.schools          for select using (true);
create policy read_all on public.profiles         for select using (true);
create policy read_all on public.baton_keepers    for select using (true);
create policy read_all on public.baton_posts      for select using (true);
create policy read_all on public.baton_wants      for select using (true);
create policy read_all on public.gachiga_trips    for select using (true);
create policy read_all on public.gachiga_reviews  for select using (true);

-- 학교 추가는 로그인한 사람 누구나 (도메인은 트리거가 비움)
create policy add_school on public.schools for insert to authenticated with check (true);

-- 프로필은 본인만 만들고 고치기
create policy own_insert on public.profiles for insert to authenticated with check (id = auth.uid());
create policy own_update on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- 신고는 쓰기만 (관리자는 대시보드에서 확인)
create policy own_insert on public.reports for insert to authenticated with check (reporter = auth.uid());

-- 바통: 내 글만 쓰고 고치고 지우기
create policy own_insert on public.baton_posts   for insert to authenticated with check (seller_id = auth.uid());
create policy own_update on public.baton_posts   for update to authenticated using (seller_id = auth.uid()) with check (seller_id = auth.uid());
create policy own_delete on public.baton_posts   for delete to authenticated using (seller_id = auth.uid());
create policy own_insert on public.baton_wants   for insert to authenticated with check (user_id = auth.uid());
create policy own_update on public.baton_wants   for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own_delete on public.baton_wants   for delete to authenticated using (user_id = auth.uid());
create policy own_insert on public.baton_keepers for insert to authenticated with check (user_id = auth.uid());
create policy own_update on public.baton_keepers for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own_delete on public.baton_keepers for delete to authenticated using (user_id = auth.uid());

-- 예약 요청: 당사자 둘만 보기 (만들기·상태 변경은 위 함수로만)
create policy parties_read on public.baton_requests for select to authenticated using (auth.uid() in (buyer_id, seller_id));
create policy parties_read on public.baton_messages for select to authenticated
  using (exists (select 1 from public.baton_requests r where r.id = request_id and auth.uid() in (r.buyer_id, r.seller_id)));
create policy parties_write on public.baton_messages for insert to authenticated
  with check (sender_id = auth.uid() and exists (select 1 from public.baton_requests r where r.id = request_id and auth.uid() in (r.buyer_id, r.seller_id) and r.status >= 0));

-- 인계 기록: 판매자 + 송금 확인된 구매자만 읽기, 판매자만 쓰기
create policy handover_read on public.baton_handover for select to authenticated using (public.baton_can_see_handover(post_id));
create policy handover_insert on public.baton_handover for insert to authenticated
  with check (seller_id = auth.uid() and exists (select 1 from public.baton_posts p where p.id = post_id and p.seller_id = auth.uid()));
create policy handover_update on public.baton_handover for update to authenticated using (seller_id = auth.uid()) with check (seller_id = auth.uid());
create policy handover_delete on public.baton_handover for delete to authenticated using (seller_id = auth.uid());

-- 같이가
create policy own_insert on public.gachiga_trips for insert to authenticated with check (owner_id = auth.uid());
create policy own_update on public.gachiga_trips for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy own_delete on public.gachiga_trips for delete to authenticated using (owner_id = auth.uid());

create policy members_read on public.gachiga_members for select to authenticated
  using (user_id = auth.uid() or public.gachiga_is_owner(trip_id) or public.gachiga_is_participant(trip_id, auth.uid()));
create policy members_join on public.gachiga_members for insert to authenticated
  with check (user_id = auth.uid() and status = 'pending' and not public.gachiga_is_owner(trip_id));
create policy members_approve on public.gachiga_members for update to authenticated
  using (public.gachiga_is_owner(trip_id)) with check (public.gachiga_is_owner(trip_id));
create policy members_leave on public.gachiga_members for delete to authenticated
  using (user_id = auth.uid() or public.gachiga_is_owner(trip_id));

create policy review_write on public.gachiga_reviews for insert to authenticated
  with check (reviewer_id = auth.uid()
    and public.gachiga_is_participant(trip_id, auth.uid())
    and public.gachiga_is_participant(trip_id, reviewee_id)
    and exists (select 1 from public.gachiga_trips t where t.id = trip_id and t.date_from <= current_date));
create policy review_edit on public.gachiga_reviews for update to authenticated using (reviewer_id = auth.uid()) with check (reviewer_id = auth.uid());
create policy review_delete on public.gachiga_reviews for delete to authenticated using (reviewer_id = auth.uid());

create policy own_all on public.gachiga_searches for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 정산: 초대 코드로 들어온 사람끼리
create policy g_read   on public.settle_groups for select to authenticated using (public.settle_has_access(id) or created_by = auth.uid());
create policy g_insert on public.settle_groups for insert to authenticated with check (created_by = auth.uid());
create policy g_update on public.settle_groups for update to authenticated using (public.settle_has_access(id)) with check (public.settle_has_access(id));
create policy g_delete on public.settle_groups for delete to authenticated using (created_by = auth.uid());
create policy a_read   on public.settle_access for select to authenticated using (public.settle_has_access(group_id));
create policy a_leave  on public.settle_access for delete to authenticated using (user_id = auth.uid());
create policy m_all    on public.settle_members for all to authenticated using (public.settle_has_access(group_id)) with check (public.settle_has_access(group_id));
create policy e_read   on public.settle_expenses for select to authenticated using (public.settle_has_access(group_id));
create policy e_insert on public.settle_expenses for insert to authenticated with check (public.settle_has_access(group_id) and created_by = auth.uid());
create policy e_update on public.settle_expenses for update to authenticated using (public.settle_has_access(group_id)) with check (public.settle_has_access(group_id));
create policy e_delete on public.settle_expenses for delete to authenticated using (public.settle_has_access(group_id));

-- ---------------------------------------------------------------------
-- 4. 사진 저장소 (Storage)
--   photos   : 물건 사진, 누구나 보기 / 본인 폴더에만 올리기
--   handover : 보관함 사진, 판매자와 송금 확인된 구매자만 보기
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos','photos', true, 5242880, array['image/jpeg','image/png','image/webp']),
       ('handover','handover', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

drop policy if exists "photos_insert_own" on storage.objects;
drop policy if exists "photos_read_own" on storage.objects;
drop policy if exists "photos_delete_own" on storage.objects;
drop policy if exists "handover_insert_own" on storage.objects;
drop policy if exists "handover_read" on storage.objects;
drop policy if exists "handover_delete_own" on storage.objects;

create policy "photos_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "photos_read_own" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "photos_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "handover_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'handover' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "handover_read" on storage.objects for select to authenticated
  using (bucket_id = 'handover' and public.baton_can_see_handover(((storage.foldername(name))[2])::uuid));
create policy "handover_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'handover' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------
-- 5. 권한 부여
--    2026년 5월 30일 이후 만든 Supabase 프로젝트는 테이블을 앱에 자동으로 열지 않아요.
--    아래 문장이 앱(anon/authenticated)에 필요한 만큼만 직접 열어 줘요. 실제 접근은 위 권한 규칙이 막아요.
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke insert, update, delete on public.baton_requests from authenticated;   -- 함수로만
revoke update, delete on public.baton_messages from authenticated;
revoke all on public.reports from anon;
revoke select on public.reports from authenticated;
revoke execute on function public.delete_my_account() from public, anon;
revoke execute on function public.baton_request_create(uuid,int[],boolean,date,text,text) from public, anon;
revoke execute on function public.baton_request_status(uuid,int) from public, anon;
revoke execute on function public.baton_request_read(uuid) from public, anon;
revoke execute on function public.settle_join(text) from public, anon;
grant execute on function public.delete_my_account() to authenticated;
grant execute on function public.baton_request_create(uuid,int[],boolean,date,text,text) to authenticated;
grant execute on function public.baton_request_status(uuid,int) to authenticated;
grant execute on function public.baton_request_read(uuid) to authenticated;
grant execute on function public.settle_join(text) to authenticated;
-- 권한 규칙 안에서 쓰는 보조 함수 (2026년 5월 이후 새 프로젝트는 직접 허용해야 해요)
grant execute on function public.baton_can_see_handover(uuid) to authenticated;
grant execute on function public.gachiga_is_owner(uuid) to anon, authenticated;
grant execute on function public.gachiga_is_participant(uuid,uuid) to anon, authenticated;
grant execute on function public.settle_has_access(uuid) to anon, authenticated;
grant execute on function public.is_school_domain(text) to anon, authenticated;

notify pgrst, 'reload schema';

-- 사용자가 추가한 도시
create table if not exists public.cities (
  name        text primary key check (char_length(name) between 1 and 30),
  country     text not null check (char_length(country) between 1 and 30),
  created_by  uuid default auth.uid() references auth.users on delete set null,
  created_at  timestamptz not null default now()
);
alter table public.cities enable row level security;
drop policy if exists read_all on public.cities;
create policy read_all on public.cities for select using (true);
drop policy if exists add_city on public.cities;
create policy add_city on public.cities for insert to authenticated with check (created_by = auth.uid());
grant select on public.cities to anon, authenticated;
grant insert on public.cities to authenticated;


notify pgrst, 'reload schema';
