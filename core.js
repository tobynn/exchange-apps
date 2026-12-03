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
    NOT_SIGNED_IN: '로그인이 필요합니다', PROFILE_REQUIRED: '프로필을 먼저 등록해 주세요', POST_CLOSED: '마감된 글입니다',
    OWN_POST: '본인 글에는 요청할 수 없습니다', ALREADY_REQUESTED: '이 글에 진행 중인 요청이 있습니다. 내 거래에서 확인해 주세요',
    ITEM_SOLD: '그사이 판매된 물품이 있습니다. 새로고침해 주세요', NO_BUNDLE: '묶음 판매를 하지 않는 글입니다', NO_ITEMS: '물품을 하나 이상 선택해 주세요',
    ITEM_INVALID: '물품명(40자 이내)과 가격(€0~5000)을 확인해 주세요', ITEMS_INVALID: '물품은 1~40개까지 등록할 수 있습니다',
    METHOD_REQUIRED: '전달 방법을 하나 이상 선택해 주세요', KEEPER_NOT_FOUND: '선택한 보관 등록을 찾을 수 없습니다', LOCKER_FEE_INVALID: '보관함 요금을 확인해 주세요',
    BAD_TRANSITION: '현재 단계에서는 진행할 수 없습니다. 새로고침해 주세요', NOT_FOUND: '찾을 수 없습니다', CODE_NOT_FOUND: '초대 코드를 찾을 수 없습니다',
    PAYER_INVALID: '결제자를 다시 선택해 주세요', AMONG_INVALID: '분담 인원을 다시 선택해 주세요', STOPS_INVALID: '도시는 1~15개까지 입력할 수 있습니다',
    STOP_INVALID: '도시 도착일은 전체 일정 내에 있어야 합니다'
  };
  function msg(e) {
    const m = String((e && (e.message || e.error_description || e.msg)) || e || '');
    const code = (m.match(/\b[A-Z][A-Z_]{4,}\b/) || [])[0];
    if (code && CODES[code]) return CODES[code];
    if (/expired or is invalid|invalid.*otp|Token has expired/i.test(m)) return '코드가 올바르지 않거나 만료되었습니다. 다시 받아 주세요';
    const sec = m.match(/after (\d+) seconds?/i); if (sec) return `${sec[1]}초 후에 다시 받을 수 있습니다`;
    if (/rate limit/i.test(m)) return '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요';
    if (/Signups not allowed/i.test(m)) return '현재 신규 가입을 받지 않습니다';
    if (/invalid.*email|Unable to validate email/i.test(m)) return '이메일 주소를 확인해 주세요';
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return '인터넷 연결을 확인해 주세요';
    if (/row-level security|permission denied/i.test(m)) return '권한이 없습니다. 다시 로그인해 주세요';
    if (e && e.code === '23505') return '이미 등록된 항목입니다';
    if (e && e.code === '23514') return '입력값을 확인해 주세요';
    if (e && e.code === '23503') return '연결된 항목이 있어 진행할 수 없습니다';
    return m ? '오류가 발생했습니다: ' + m.slice(0, 80) : '오류가 발생했습니다';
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
    if (!sb) { ui.toast('서버가 연결되지 않았습니다'); return Promise.resolve(false); }
    if (user && profile) return Promise.resolve(true);
    return new Promise(res => { pending = res; openLogin(reason, user ? 'profile' : 'email'); });
  }
  function finish(ok) { const p = pending; pending = null; if (p) p(ok); }
  function sheetClosed() { step = null; clearInterval(timer); finish(!!(user && profile)); }

  function openLogin(reason, s) {
    step = s || 'email';
    if (step === 'email') {
      ui.openSheet('로그인', `<p class="lead" style="margin:0 0 14px">${esc(reason || '이메일로 받은 인증 코드로 로그인합니다.')}</p>
        <div class="field"><label class="flabel" for="cxEmail">이메일</label>
        <input class="in" id="cxEmail" type="email" inputmode="email" autocomplete="email" placeholder="name@example.com" value="${esc(emailSent)}">
        <div class="cx-note">학교 메일로 로그인하면 <b>학교 인증</b> 배지가 표시됩니다.</div>
        <div class="cx-err" id="cxErr" role="alert"></div></div>`,
        `<button class="btn" data-cx="send">코드 받기</button>`, true);
      setTimeout(() => $('cxEmail') && $('cxEmail').focus(), 360);
    } else if (step === 'code') {
      ui.openSheet('코드 입력', `<p class="lead" style="margin:0 0 14px"><b>${esc(emailSent)}</b>로 인증 코드를 보냈습니다. 메일이 없으면 스팸함을 확인해 주세요.</p>
        <input class="in cx-code" id="cxCode" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="${'0'.repeat(OTP)}" aria-label="받은 코드">
        <div class="cx-err" id="cxErr" role="alert"></div>
        <div class="cx-row"><button class="cx-link" data-cx="back">이메일 다시 입력</button><button class="cx-link" data-cx="resend" id="cxResend"></button></div>`,
        `<button class="btn" data-cx="verify">로그인</button>`, true);
      tick(); clearInterval(timer); timer = setInterval(tick, 1000);
      setTimeout(() => $('cxCode') && $('cxCode').focus(), 360);
    } else {
      ui.openSheet('프로필 만들기', `<p class="lead" style="margin:0 0 14px">다른 사용자에게 공개되는 정보입니다. 이메일은 공개되지 않습니다.</p>${profileFields(profile || {})}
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
    if (code.length < OTP) return showErr('인증 코드를 모두 입력해 주세요');
    busy(btn, true, '확인 중…');
    const { data, error } = await sb.auth.verifyOtp({ email: emailSent, token: code, type: 'email' });
    busy(btn, false, '로그인');
    if (error) return showErr(msg(error));
    user = data.user; await loadProfile(); emit();
    if (profile) { ui.closeSheet(); ui.toast(`${profile.nickname}님, 환영합니다`); finish(true); }
    else openLogin('', 'profile');
  }

  // ---------- 프로필 ----------
  function schoolOptions(sel) {
    return `<option value="">고르지 않음</option>` + schools.map(s => `<option value="${esc(s.code)}"${s.code === sel ? ' selected' : ''}>${esc(s.name)} · ${esc(s.city)}</option>`).join('') + `<option value="__add">+ 학교 추가</option>`;
  }
  function profileFields(p) {
    const y = new Date().getFullYear();
    return `<div class="field"><label class="flabel" for="cxNick">닉네임</label><input class="in" id="cxNick" maxlength="20" value="${esc(p.nickname || '')}" placeholder="예: 뮌헨곰"></div>
      <div class="field"><label class="flabel" for="cxSchool">교환 학교 <span class="hint">바통에서 이 학교 게시판이 표시됩니다</span></label><select class="in" id="cxSchool">${schoolOptions(p.school)}</select></div>
      <div class="field"><span class="flabel">성별 <span class="hint">같이가 성별 조건에만 사용됩니다</span></span><div class="seg cx-seg" id="cxGender">${GEN.map(([k, n]) => `<button type="button" data-cxg="${k}" aria-pressed="${(p.gender || 'x') === k}">${n}</button>`).join('')}</div></div>
      <div class="field"><label class="flabel" for="cxBirth">태어난 해 <span class="hint">선택 · 나이로만 표시됩니다</span></label><select class="in" id="cxBirth"><option value="">밝히지 않음</option>${Array.from({ length: 30 }, (_, i) => y - 17 - i).map(v => `<option${v === p.birth_year ? ' selected' : ''}>${v}</option>`).join('')}</select></div>`;
  }
  function readProfile() {
    const nickname = ($('cxNick').value || '').trim();
    const g = document.querySelector('[data-cxg][aria-pressed=true]');
    return { nickname, school: $('cxSchool').value || null, gender: g ? g.dataset.cxg : 'x', birth_year: $('cxBirth').value ? Number($('cxBirth').value) : null };
  }
  async function saveProfile(btn, extra) {
    const v = readProfile();
    if (!v.nickname) return showErr('닉네임을 입력해 주세요');
    if (v.school === '__add') return showErr('학교를 선택해 주세요');
    busy(btn, true);
    const row = { id: user.id, ...v, ...(extra || {}) };
    const { data, error } = profile
      ? await sb.from('profiles').update(row).eq('id', user.id).select().single()
      : await sb.from('profiles').insert(row).select().single();
    busy(btn, false);
    if (error) return showErr(msg(error));
    const first = !profile; profile = data; emit();
    ui.closeSheet(); ui.toast(first ? `환영합니다, ${profile.nickname}님` : '저장되었습니다');
    finish(true);
  }

  function openAccount() {
    if (!user) return requireLogin();
    if (!profile) return openLogin('', 'profile');
    const ex = ui.accountExtra ? ui.accountExtra(profile) : '';
    ui.openSheet('내 정보', `${profileFields(profile)}${ex}
      <div class="cx-box"><b>${profile.school_verified ? '학교 메일 인증됨' : '학교 메일 인증 안 됨'}</b><span>${esc(user.email || '')} 로 로그인했습니다. ${profile.school_verified ? '' : '학교 메일로 로그인하면 인증 배지가 표시됩니다.'}</span></div>
      <div class="cx-err" id="cxErr" role="alert"></div>
      <div class="cx-row" style="margin-top:18px"><button class="cx-link" data-cx="logout">로그아웃</button><button class="cx-link danger" data-cx="delete">계정 삭제</button></div>`,
      `<button class="btn" data-cx="saveAccount">저장</button>`, false);
  }
  function openDelete() {
    ui.openSheet('계정 삭제', `<p class="lead" style="margin:0 0 10px">등록한 글, 요청, 메시지, 후기, 정산 기록이 모두 삭제되며 되돌릴 수 없습니다.</p>
      <div class="field"><label class="flabel" for="cxDel">확인을 위해 <b>삭제</b>라고 입력해 주세요</label><input class="in" id="cxDel" autocomplete="off"></div><div class="cx-err" id="cxErr" role="alert"></div>`,
      `<button class="btn ghost" data-cx="account">취소</button><button class="btn cx-danger" data-cx="deleteNow">계정 삭제</button>`, true);
  }
  async function deleteNow(btn) {
    if (($('cxDel').value || '').trim() !== '삭제') return showErr('삭제라고 입력해 주세요');
    busy(btn, true);
    const { error } = await sb.rpc('delete_my_account');
    if (error) { busy(btn, false); return showErr(msg(error)); }
    await sb.auth.signOut({ scope: 'local' }); user = null; profile = null; emit();
    ui.closeSheet(); ui.toast('계정이 삭제되었습니다');
  }

  // ---------- 학교 추가 ----------
  let afterAddSchool = null;
  function openAddSchool(back) {
    if (!user) return requireLogin('학교 추가는 로그인 후 이용할 수 있습니다');
    afterAddSchool = back;
    ui.openSheet('학교 추가', `<p class="lead" style="margin:0 0 14px">목록에 없는 학교를 추가합니다.</p>
      <div class="field"><label class="flabel" for="cxSn">학교 이름</label><input class="in" id="cxSn" maxlength="60" placeholder="예: Universität Hamburg"></div>
      <div class="row2"><div class="field"><label class="flabel" for="cxSc">도시</label><input class="in" id="cxSc" maxlength="30" placeholder="예: 함부르크"></div>
      <div class="field"><label class="flabel" for="cxSk">나라</label><input class="in" id="cxSk" maxlength="30" placeholder="예: 독일"></div></div><div class="cx-err" id="cxErr" role="alert"></div>`,
      `<button class="btn" data-cx="addSchool">추가</button>`, true);
  }
  async function addSchool(btn) {
    const name = $('cxSn').value.trim(), city = $('cxSc').value.trim(), country = $('cxSk').value.trim();
    if (name.length < 2 || !city) return showErr('학교 이름과 도시를 입력해 주세요');
    let code = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 18);
    if (code.length < 2) code = 's';
    code = (code + '-' + Math.random().toString(36).slice(2, 6)).slice(0, 24);
    busy(btn, true);
    const { error } = await sb.from('schools').insert({ code, name, city, country });
    busy(btn, false);
    if (error) return showErr(msg(error));
    await loadSchools(); emit();
    ui.toast('학교가 추가되었습니다');
    const cb = afterAddSchool; afterAddSchool = null;
    if (cb) cb(code); else ui.closeSheet();
  }

  // ---------- 신고 ----------
  let reportTarget = null;
  function report(kind, id) {
    if (!user) return requireLogin('신고는 로그인 후 이용할 수 있습니다');
    reportTarget = { kind, id };
    const R = ['사기 의심', '부적절한 내용', '스팸·광고', '종료된 글'];
    ui.openSheet('신고하기', `<p class="lead" style="margin:0 0 12px">신고자 정보는 상대방에게 공개되지 않습니다.</p>
      <div class="pick" id="cxReasons">${R.map(r => `<button type="button" class="chip" data-cxr="${esc(r)}" aria-pressed="false">${esc(r)}</button>`).join('')}</div>
      <textarea class="in" id="cxRep" maxlength="400" style="margin-top:12px" placeholder="자세한 내용 (선택)"></textarea><div class="cx-err" id="cxErr" role="alert"></div>`,
      `<button class="btn" data-cx="sendReport">신고하기</button>`, true);
  }
  async function sendReport(btn) {
    const tags = [...document.querySelectorAll('[data-cxr][aria-pressed=true]')].map(b => b.dataset.cxr);
    const text = ($('cxRep').value || '').trim();
    const reason = [tags.join(', '), text].filter(Boolean).join(' / ');
    if (!reason) return showErr('사유를 선택해 주세요');
    busy(btn, true);
    const { error } = await sb.from('reports').insert({ kind: reportTarget.kind, target_id: String(reportTarget.id), reason: reason.slice(0, 500) });
    busy(btn, false);
    if (error) return showErr(msg(error));
    ui.closeSheet(); ui.toast('신고가 접수되었습니다');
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
    if (!/^image\//.test(file.type || 'image/')) throw new Error('사진 파일만 업로드할 수 있습니다');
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
    else if (a === 'logout') { sb.auth.signOut().then(() => { user = null; profile = null; emit(); ui.closeSheet(); ui.toast('로그아웃되었습니다'); }); }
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
        if (wasStep === 'profile' || !profile) { step = 'profile'; ui.openSheet('프로필 만들기', `<p class="lead" style="margin:0 0 14px">글과 요청에 표시되는 정보입니다.</p>${profileFields(p)}<div class="cx-err" id="cxErr" role="alert"></div>`, `<button class="btn" data-cx="saveProfile">시작하기</button>`, false); }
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
