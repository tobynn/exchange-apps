/* 바통 · 같이가 공통 모듈: Supabase 연결, 이메일 코드 로그인, 프로필, 사진 업로드, 신고
   각 앱은 Core.init({openSheet, closeSheet, toast, onChange, accountExtra}) 로 연결해요. */
(function () {
  const cfg = window.APP_CONFIG || {};
  const KEY = cfg.supabaseKey || cfg.supabaseAnonKey;
  const OTP = Math.min(10, Math.max(6, Number(cfg.otpLength) || 6));   // Supabase 이메일 코드 자릿수 (6~10)
  const configured = !!(cfg.supabaseUrl && KEY && window.supabase);
  const sb = configured ? window.supabase.createClient(cfg.supabaseUrl, KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'exch-auth' }
  }) : null;

  let ui = null, user = null, profile = null, schools = [], pending = null, step = null, emailSent = '', resendAt = 0, timer = null;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = id => document.getElementById(id);
  const GEN = [['f', '여성'], ['m', '남성'], ['x', '밝히지 않음']];

  // ---------- 오류 메시지 ----------
  const CODES = {
    NOT_SIGNED_IN: '로그인이 필요해요', PROFILE_REQUIRED: '프로필을 먼저 만들어 주세요', POST_CLOSED: '마감된 글이에요',
    OWN_POST: '내 글에는 요청할 수 없어요', ALREADY_REQUESTED: '이 글에 이미 진행 중인 요청이 있어요. 내 거래에서 확인해 주세요',
    ITEM_SOLD: '그사이 판매된 물건이 있어요. 새로고침해 주세요', NO_BUNDLE: '일괄 양도가 없는 글이에요', NO_ITEMS: '물건을 하나 이상 골라 주세요',
    ITEM_INVALID: '물건 이름(40자 이내)과 가격(€0~5000)을 확인해 주세요', ITEMS_INVALID: '물건은 1~40개까지 올릴 수 있어요',
    METHOD_REQUIRED: '인계 방법을 하나 이상 골라 주세요', KEEPER_NOT_FOUND: '선택한 보관자를 찾을 수 없어요', LOCKER_FEE_INVALID: '보관함 요금을 확인해 주세요',
    BAD_TRANSITION: '지금 단계에서는 할 수 없어요. 새로고침해 주세요', NOT_FOUND: '찾을 수 없어요', CODE_NOT_FOUND: '초대 코드를 찾을 수 없어요',
    PAYER_INVALID: '낸 사람을 다시 골라 주세요', AMONG_INVALID: '나눌 사람을 다시 골라 주세요', STOPS_INVALID: '도시는 1~15개까지예요',
    STOP_INVALID: '도시 도착일이 전체 일정 안에 있어야 해요'
  };
  function msg(e) {
    const m = String((e && (e.message || e.error_description || e.msg)) || e || '');
    const code = (m.match(/\b[A-Z][A-Z_]{4,}\b/) || [])[0];
    if (code && CODES[code]) return CODES[code];
    if (/expired or is invalid|invalid.*otp|Token has expired/i.test(m)) return '코드가 틀렸거나 만료됐어요. 다시 받아 주세요';
    const sec = m.match(/after (\d+) seconds?/i); if (sec) return `${sec[1]}초 뒤에 다시 받을 수 있어요`;
    if (/rate limit/i.test(m)) return '메일을 너무 자주 요청했어요. 잠시 뒤 다시 시도해 주세요';
    if (/Signups not allowed/i.test(m)) return '지금은 새 가입을 받지 않아요';
    if (/invalid.*email|Unable to validate email/i.test(m)) return '이메일 주소를 확인해 주세요';
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return '인터넷 연결을 확인해 주세요';
    if (/row-level security|permission denied/i.test(m)) return '권한이 없어요. 다시 로그인해 주세요';
    if (e && e.code === '23505') return '이미 있는 항목이에요';
    if (e && e.code === '23514') return '입력값을 확인해 주세요';
    if (e && e.code === '23503') return '연결된 항목이 있어서 할 수 없어요';
    return m ? '문제가 생겼어요: ' + m.slice(0, 80) : '문제가 생겼어요';
  }

  // ---------- 상태 ----------
  async function loadSchools() {
    if (!sb) return;
    const { data } = await sb.from('schools').select('code,name,city,country').order('name');
    schools = data || [];
  }
  async function loadProfile() {
    profile = null;
    if (!sb || !user) return;
    const { data } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
    profile = data || null;
  }
  const emit = () => ui && ui.onChange && ui.onChange();

  async function init(hooks) {
    ui = hooks;
    injectCSS();
    if (!sb) return { configured: false };
    const { data: { session } } = await sb.auth.getSession();
    user = session ? session.user : null;
    await Promise.all([loadSchools(), loadProfile()]);
    sb.auth.onAuthStateChange((ev, s) => {
      const u = s ? s.user : null;
      if ((u && u.id) === (user && user.id)) return;
      user = u;
      setTimeout(async () => {          // 콜백 안에서 바로 쿼리하지 않기 (supabase-js 권장)
        await loadProfile(); emit();
        if (user && !profile && step !== 'profile') openLogin('', 'profile');
      }, 0);
    });
    if (user && !profile) setTimeout(() => openLogin('', 'profile'), 300);
    return { configured: true };
  }

  // ---------- 로그인 시트 ----------
  function requireLogin(reason) {
    if (!sb) { ui.toast('아직 서버가 연결되지 않았어요'); return Promise.resolve(false); }
    if (user && profile) return Promise.resolve(true);
    return new Promise(res => { pending = res; openLogin(reason, user ? 'profile' : 'email'); });
  }
  function finish(ok) { const p = pending; pending = null; if (p) p(ok); }
  function sheetClosed() { step = null; clearInterval(timer); finish(!!(user && profile)); }

  function openLogin(reason, s) {
    step = s || 'email';
    if (step === 'email') {
      ui.openSheet('로그인', `<p class="lead" style="margin:0 0 14px">${esc(reason || '이메일로 받은 코드로 로그인해요. 비밀번호는 없어요.')}</p>
        <div class="field"><label class="flabel" for="cxEmail">이메일</label>
        <input class="in" id="cxEmail" type="email" inputmode="email" autocomplete="email" placeholder="name@example.com" value="${esc(emailSent)}">
        <div class="cx-note">학교 메일로 로그인하면 <b>학교 인증</b> 배지가 붙어요.</div>
        <div class="cx-err" id="cxErr" role="alert"></div></div>`,
        `<button class="btn" data-cx="send">코드 받기</button>`, true);
      setTimeout(() => $('cxEmail') && $('cxEmail').focus(), 360);
    } else if (step === 'code') {
      ui.openSheet('코드 입력', `<p class="lead" style="margin:0 0 14px"><b>${esc(emailSent)}</b>로 코드를 보냈어요. 메일이 안 보이면 스팸함도 확인해 주세요. 메일 속 링크를 눌러도 로그인돼요.</p>
        <input class="in cx-code" id="cxCode" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="${'0'.repeat(OTP)}" aria-label="받은 코드">
        <div class="cx-err" id="cxErr" role="alert"></div>
        <div class="cx-row"><button class="cx-link" data-cx="back">이메일 다시 입력</button><button class="cx-link" data-cx="resend" id="cxResend"></button></div>`,
        `<button class="btn" data-cx="verify">로그인</button>`, true);
      tick(); clearInterval(timer); timer = setInterval(tick, 1000);
      setTimeout(() => $('cxCode') && $('cxCode').focus(), 360);
    } else {
      ui.openSheet('프로필 만들기', `<p class="lead" style="margin:0 0 14px">글과 요청에 보이는 정보예요. 이메일은 다른 사람에게 보이지 않아요.</p>${profileFields(profile || {})}
        <div class="cx-err" id="cxErr" role="alert"></div>`, `<button class="btn" data-cx="saveProfile">시작하기</button>`, false);
    }
  }
  function tick() {
    const b = $('cxResend'); if (!b) { clearInterval(timer); return; }
    const left = Math.ceil((resendAt - Date.now()) / 1000);
    b.disabled = left > 0; b.textContent = left > 0 ? `코드 다시 받기 (${left}초)` : '코드 다시 받기';
  }
  const showErr = t => { const e = $('cxErr'); if (e) { e.textContent = t; e.classList.add('show'); } };
  function busy(btn, on, label) { if (!btn) return; btn.disabled = on; if (label) btn.textContent = label; }

  async function sendCode(btn) {
    const v = ($('cxEmail') ? $('cxEmail').value : emailSent).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return showErr('이메일 주소를 확인해 주세요');
    busy(btn, true, '보내는 중…');
    const { error } = await sb.auth.signInWithOtp({ email: v, options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname } });
    busy(btn, false, '코드 받기');
    if (error) return showErr(msg(error));
    emailSent = v; resendAt = Date.now() + 60000; openLogin('', 'code');
  }
  async function verify(btn) {
    const code = ($('cxCode').value || '').replace(/\D/g, '');
    if (code.length < OTP) return showErr('받은 코드를 모두 입력해 주세요');
    busy(btn, true, '확인 중…');
    const { data, error } = await sb.auth.verifyOtp({ email: emailSent, token: code, type: 'email' });
    busy(btn, false, '로그인');
    if (error) return showErr(msg(error));
    user = data.user; await loadProfile(); emit();
    if (profile) { ui.closeSheet(); ui.toast(`${profile.nickname}님, 다시 왔어요`); finish(true); }
    else openLogin('', 'profile');
  }

  // ---------- 프로필 ----------
  function schoolOptions(sel) {
    return `<option value="">고르지 않음</option>` + schools.map(s => `<option value="${esc(s.code)}"${s.code === sel ? ' selected' : ''}>${esc(s.name)} · ${esc(s.city)}</option>`).join('') + `<option value="__add">+ 목록에 없어요 (학교 추가)</option>`;
  }
  function profileFields(p) {
    const y = new Date().getFullYear();
    return `<div class="field"><label class="flabel" for="cxNick">닉네임</label><input class="in" id="cxNick" maxlength="20" value="${esc(p.nickname || '')}" placeholder="예: 뮌헨곰"></div>
      <div class="field"><label class="flabel" for="cxSchool">교환 학교 <span class="hint">바통 글이 이 학교로 모여요</span></label><select class="in" id="cxSchool">${schoolOptions(p.school)}</select></div>
      <div class="field"><span class="flabel">성별 <span class="hint">같이가 성별 조건에만 쓰여요</span></span><div class="seg cx-seg" id="cxGender">${GEN.map(([k, n]) => `<button type="button" data-cxg="${k}" aria-pressed="${(p.gender || 'x') === k}">${n}</button>`).join('')}</div></div>
      <div class="field"><label class="flabel" for="cxBirth">태어난 해 <span class="hint">선택 · 나이로만 보여요</span></label><select class="in" id="cxBirth"><option value="">밝히지 않음</option>${Array.from({ length: 30 }, (_, i) => y - 17 - i).map(v => `<option${v === p.birth_year ? ' selected' : ''}>${v}</option>`).join('')}</select></div>`;
  }
  function readProfile() {
    const nickname = ($('cxNick').value || '').trim();
    const g = document.querySelector('[data-cxg][aria-pressed=true]');
    return { nickname, school: $('cxSchool').value || null, gender: g ? g.dataset.cxg : 'x', birth_year: $('cxBirth').value ? Number($('cxBirth').value) : null };
  }
  async function saveProfile(btn, extra) {
    const v = readProfile();
    if (!v.nickname) return showErr('닉네임을 적어 주세요');
    if (v.school === '__add') return showErr('학교를 골라 주세요');
    busy(btn, true);
    const row = { id: user.id, ...v, ...(extra || {}) };
    const { data, error } = profile
      ? await sb.from('profiles').update(row).eq('id', user.id).select().single()
      : await sb.from('profiles').insert(row).select().single();
    busy(btn, false);
    if (error) return showErr(msg(error));
    const first = !profile; profile = data; emit();
    ui.closeSheet(); ui.toast(first ? `환영해요, ${profile.nickname}님` : '저장했어요');
    finish(true);
  }

  function openAccount() {
    if (!user) return requireLogin();
    if (!profile) return openLogin('', 'profile');
    const ex = ui.accountExtra ? ui.accountExtra(profile) : '';
    ui.openSheet('내 정보', `${profileFields(profile)}${ex}
      <div class="cx-box"><b>${profile.school_verified ? '학교 메일 인증됨' : '학교 메일 인증 안 됨'}</b><span>${esc(user.email || '')} 로 로그인했어요. ${profile.school_verified ? '' : '학교 메일로 로그인하면 인증 배지가 붙어요.'}</span></div>
      <div class="cx-err" id="cxErr" role="alert"></div>
      <div class="cx-row" style="margin-top:18px"><button class="cx-link" data-cx="logout">로그아웃</button><button class="cx-link danger" data-cx="delete">계정 삭제</button></div>`,
      `<button class="btn" data-cx="saveAccount">저장</button>`, false);
  }
  function openDelete() {
    ui.openSheet('계정 삭제', `<p class="lead" style="margin:0 0 10px">올린 글, 요청, 메시지, 후기, 정산 기록이 모두 지워지고 되돌릴 수 없어요.</p>
      <div class="field"><label class="flabel" for="cxDel">확인을 위해 <b>삭제</b>라고 적어 주세요</label><input class="in" id="cxDel" autocomplete="off"></div><div class="cx-err" id="cxErr" role="alert"></div>`,
      `<button class="btn ghost" data-cx="account">취소</button><button class="btn cx-danger" data-cx="deleteNow">계정 삭제</button>`, true);
  }
  async function deleteNow(btn) {
    if (($('cxDel').value || '').trim() !== '삭제') return showErr('삭제라고 적어 주세요');
    busy(btn, true);
    const { error } = await sb.rpc('delete_my_account');
    if (error) { busy(btn, false); return showErr(msg(error)); }
    await sb.auth.signOut({ scope: 'local' }); user = null; profile = null; emit();
    ui.closeSheet(); ui.toast('계정을 삭제했어요');
  }

  // ---------- 학교 추가 ----------
  let afterAddSchool = null;
  function openAddSchool(back) {
    afterAddSchool = back;
    ui.openSheet('학교 추가', `<p class="lead" style="margin:0 0 14px">목록에 없는 교환 학교를 추가해요. 학교 메일 인증 도메인은 관리자가 따로 확인해서 넣어요.</p>
      <div class="field"><label class="flabel" for="cxSn">학교 이름</label><input class="in" id="cxSn" maxlength="60" placeholder="예: Universität Hamburg"></div>
      <div class="row2"><div class="field"><label class="flabel" for="cxSc">도시</label><input class="in" id="cxSc" maxlength="30" placeholder="예: 함부르크"></div>
      <div class="field"><label class="flabel" for="cxSk">나라</label><input class="in" id="cxSk" maxlength="30" placeholder="예: 독일"></div></div><div class="cx-err" id="cxErr" role="alert"></div>`,
      `<button class="btn" data-cx="addSchool">추가</button>`, true);
  }
  async function addSchool(btn) {
    const name = $('cxSn').value.trim(), city = $('cxSc').value.trim(), country = $('cxSk').value.trim();
    if (name.length < 2 || !city) return showErr('학교 이름과 도시를 적어 주세요');
    let code = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 18);
    if (code.length < 2) code = 's';
    code = (code + '-' + Math.random().toString(36).slice(2, 6)).slice(0, 24);
    busy(btn, true);
    const { error } = await sb.from('schools').insert({ code, name, city, country });
    busy(btn, false);
    if (error) return showErr(msg(error));
    await loadSchools(); emit();
    ui.toast('학교를 추가했어요');
    const cb = afterAddSchool; afterAddSchool = null;
    if (cb) cb(code); else ui.closeSheet();
  }

  // ---------- 신고 ----------
  let reportTarget = null;
  function report(kind, id) {
    if (!user) return requireLogin('신고하려면 로그인이 필요해요');
    reportTarget = { kind, id };
    const R = ['사기가 의심돼요', '부적절한 내용이에요', '스팸·광고예요', '이미 끝난 글이에요'];
    ui.openSheet('신고하기', `<p class="lead" style="margin:0 0 12px">운영자가 확인하고 처리해요. 신고한 사람은 상대에게 알려지지 않아요.</p>
      <div class="pick" id="cxReasons">${R.map(r => `<button type="button" class="chip" data-cxr="${esc(r)}" aria-pressed="false">${esc(r)}</button>`).join('')}</div>
      <textarea class="in" id="cxRep" maxlength="400" style="margin-top:12px" placeholder="자세한 내용 (선택)"></textarea><div class="cx-err" id="cxErr" role="alert"></div>`,
      `<button class="btn" data-cx="sendReport">신고하기</button>`, true);
  }
  async function sendReport(btn) {
    const tags = [...document.querySelectorAll('[data-cxr][aria-pressed=true]')].map(b => b.dataset.cxr);
    const text = ($('cxRep').value || '').trim();
    const reason = [tags.join(', '), text].filter(Boolean).join(' / ');
    if (!reason) return showErr('이유를 골라 주세요');
    busy(btn, true);
    const { error } = await sb.from('reports').insert({ kind: reportTarget.kind, target_id: String(reportTarget.id), reason: reason.slice(0, 500) });
    busy(btn, false);
    if (error) return showErr(msg(error));
    ui.closeSheet(); ui.toast('신고했어요. 확인 후 처리할게요');
  }

  // ---------- 사진 ----------
  async function compress(file, max = 1280, q = 0.82) {
    let src;
    try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) {
      src = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
    }
    const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight, k = Math.min(1, max / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return await new Promise(res => c.toBlob(res, 'image/jpeg', q));
  }
  async function upload(file, bucket, sub) {
    if (!user) throw new Error('NOT_SIGNED_IN');
    if (!/^image\//.test(file.type || 'image/')) throw new Error('사진 파일만 올릴 수 있어요');
    const blob = await compress(file);
    const path = `${user.id}/${sub ? sub + '/' : ''}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}.jpg`;
    const { error } = await sb.storage.from(bucket).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
    if (error) throw error;
    return path;
  }
  const photoUrl = p => (p && sb) ? sb.storage.from('photos').getPublicUrl(p).data.publicUrl : '';
  async function signedUrl(bucket, p) {
    if (!p || !sb) return '';
    const { data, error } = await sb.storage.from(bucket).createSignedUrl(p, 3600);
    return error ? '' : data.signedUrl;
  }

  // ---------- 이벤트 ----------
  document.addEventListener('click', e => {
    const g = e.target.closest('[data-cxg]');
    if (g) { document.querySelectorAll('[data-cxg]').forEach(b => b.setAttribute('aria-pressed', b === g)); return; }
    const r = e.target.closest('[data-cxr]');
    if (r) { r.setAttribute('aria-pressed', r.getAttribute('aria-pressed') !== 'true'); return; }
    const b = e.target.closest('[data-cx]'); if (!b) return;
    const a = b.dataset.cx;
    if (a === 'send' || a === 'resend') sendCode(b);
    else if (a === 'back') openLogin('', 'email');
    else if (a === 'verify') verify(b);
    else if (a === 'saveProfile') saveProfile(b);
    else if (a === 'saveAccount') saveProfile(b, ui.readAccountExtra ? ui.readAccountExtra() : null);
    else if (a === 'logout') { sb.auth.signOut().then(() => { user = null; profile = null; emit(); ui.closeSheet(); ui.toast('로그아웃했어요'); }); }
    else if (a === 'delete') openDelete();
    else if (a === 'account') openAccount();
    else if (a === 'deleteNow') deleteNow(b);
    else if (a === 'addSchool') addSchool(b);
    else if (a === 'sendReport') sendReport(b);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    if (e.target.id === 'cxEmail') { e.preventDefault(); sendCode(document.querySelector('[data-cx=send]')); }
    if (e.target.id === 'cxCode') { e.preventDefault(); verify(document.querySelector('[data-cx=verify]')); }
  });
  document.addEventListener('input', e => {
    if (e.target.id === 'cxCode') { const v = e.target.value.replace(/\D/g, ''); e.target.value = v; if (v.length === OTP) verify(document.querySelector('[data-cx=verify]')); }
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'cxSchool' && e.target.value === '__add') {
      const keep = readProfile(); keep.school = null;
      const wasStep = step;
      openAddSchool(code => {
        const p = { ...(profile || {}), ...keep, school: code };
        if (wasStep === 'profile' || !profile) { step = 'profile'; ui.openSheet('프로필 만들기', `<p class="lead" style="margin:0 0 14px">글과 요청에 보이는 정보예요.</p>${profileFields(p)}<div class="cx-err" id="cxErr" role="alert"></div>`, `<button class="btn" data-cx="saveProfile">시작하기</button>`, false); }
        else { const save = profile; profile = p; openAccount(); profile = save; }
      });
    }
  });

  function injectCSS() {
    if ($('cx-css')) return;
    const s = document.createElement('style'); s.id = 'cx-css';
    s.textContent = `.cx-err{color:var(--accent,var(--acc,#d93a2b));font-size:13px;margin-top:8px;min-height:0}.cx-err:empty{display:none}
.cx-note{font-size:13px;color:var(--ink3);margin-top:8px}.cx-note b{color:var(--ink2)}
.cx-code{height:60px!important;font-size:28px!important;letter-spacing:.35em;text-align:center;font-feature-settings:"tnum"}
.cx-row{display:flex;justify-content:space-between;gap:12px;margin-top:14px}
.cx-link{height:40px;font-size:14px;color:var(--ink2);text-decoration:underline;text-underline-offset:3px}
.cx-link:disabled{color:var(--ink3);text-decoration:none;cursor:default}.cx-link.danger{color:var(--accent,var(--acc,#d93a2b))}
.cx-box{border-radius:12px;background:var(--soft);padding:12px 14px;margin-top:6px;font-size:13px;color:var(--ink2)}.cx-box b{display:block;color:var(--ink);font-size:14px;margin-bottom:2px}
.cx-danger{background:#d93a2b!important;color:#fff!important}.cx-seg{margin:0!important}
.setup{margin:18px 0;border-radius:16px;background:var(--soft);padding:16px;font-size:14px;color:var(--ink2)}.setup b{display:block;color:var(--ink);font-size:16px;margin-bottom:4px}`;
    document.head.appendChild(s);
  }

  window.Core = {
    configured, sb, init, requireLogin, sheetClosed, openAccount, openAddSchool, report, upload, photoUrl, signedUrl, msg, esc,
    loadSchools, refreshProfile: async () => { await loadProfile(); emit(); },
    get user() { return user; }, get profile() { return profile; }, get schools() { return schools; },
    school: code => schools.find(s => s.code === code) || null
  };
})();
