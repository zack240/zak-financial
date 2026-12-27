'use strict';
(function () {
  const C = window.ZF_CONFIG || {};
  const sb = window.supabase.createClient(C.url, C.key, {
    // sessionStorage: tutup tab = log keluar. Tiada sesi kekal dalam browser.
    auth: { persistSession: true, storage: window.sessionStorage, autoRefreshToken: true, detectSessionInUrl: false },
  });

  const BUCKETS = { komitmen: 'Komitmen', invest: 'Invest', reward: 'Self Reward' };
  const KINDS = { kecemasan: 'Dana kecemasan', pelaburan: 'Pelaburan', matlamat: 'Matlamat belanja' }; // jenis dalam bucket invest
  const STATUS = [
    { k: 'done', sym: '✓', label: 'Dah bayar' },
    { k: 'skip', sym: '0', label: 'Tak bayar bulan ni' },
    { k: 'missed', sym: 'X', label: 'Terlepas' },
    { k: 'company', sym: 'Co', label: 'Company bayar' },
  ];
  const MONTHS = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogo', 'Sep', 'Okt', 'Nov', 'Dis'];

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => Number(v || 0);
  // format nombor (tetapan per peranti): full RM10,034.75 · nosen RM10,035 · short RM10.0k
  let numFmt = 'full'; try { numFmt = localStorage.getItem('zf-num') || 'full'; } catch (_) {}
  const rmAs = (n, f) => {
    const v = num(n);
    if (f === 'nosen') return 'RM' + Math.round(v).toLocaleString('en-MY');
    if (f === 'short' && Math.abs(v) >= 1000) return 'RM' + (v / 1000).toLocaleString('en-MY', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + 'k';
    return 'RM' + v.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };
  const rm = (n) => rmAs(n, numFmt);
  const amt = (n, cls = '') => `<span class="amt ${cls}"${numFmt !== 'full' ? ` title="${rmAs(n, 'full')}"` : ''}>${rm(n)}</span>`;
  const monthLabel = (iso) => { const d = new Date(iso + 'T00:00:00'); return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
  const shortMonth = (iso) => { const d = new Date(iso + 'T00:00:00'); return `${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`; };
  const fmtDate = (iso) => { if (!iso) return '—'; const d = new Date(iso + 'T00:00:00'); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
  const round2 = (n) => Math.round(n * 100) / 100;
  const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const monthsBetween = (a, b) => { const x = new Date(a + 'T00:00:00'), y = new Date(b + 'T00:00:00'); return (y.getFullYear() - x.getFullYear()) * 12 + y.getMonth() - x.getMonth(); };

  const S = {
    settings: {}, accounts: [], items: [], periods: [], entries: [], transfers: [], loans: [], payments: [], payslips: [], goals: [], whatIfScenarios: [], taxClaims: [],
    view: 'ringkasan', periodId: null, matrix: (() => { try { return localStorage.getItem('zf-rekod') !== 'list'; } catch (_) { return true; } })(), wiCalcAmount: 0, // Rekod lalai ikut tetapan peranti
  };

  // ---------- toast ----------
  let toastT;
  function toast(msg, bad) {
    const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, bad ? 5000 : 2200);
  }
  async function q(promise) {
    const { data, error } = await promise;
    if (error) { toast(error.message, true); throw error; }
    return data;
  }

  // ================= AUTH =================
  let mfaState = null; // { factorId, enrolling }

  function showAuth() { $('#app').hidden = true; $('#auth').hidden = false; }
  function showLogin() { showAuth(); $('#loginForm').hidden = false; $('#mfaForm').hidden = true; }

  async function route() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return showLogin();
    const { data: aal, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if (error) return showLogin();
    if (aal.currentLevel === 'aal2') return startApp();
    return startMfa();
  }

  async function startMfa() {
    showAuth();
    $('#loginForm').hidden = true; $('#mfaForm').hidden = false; $('#mfaErr').textContent = ''; $('#mfaCode').value = '';
    const { data, error } = await sb.auth.mfa.listFactors();
    if (error) { $('#mfaErr').textContent = error.message; return; }
    const verified = (data.totp || []).find((f) => f.status === 'verified');
    if (verified) {
      mfaState = { factorId: verified.id, enrolling: false };
      $('#mfaTitle').textContent = 'Pengesahan 2 langkah'; $('#mfaEnroll').hidden = true;
    } else {
      // buang faktor tak siap dari cubaan lama
      for (const f of data.all || []) if (f.status !== 'verified') await sb.auth.mfa.unenroll({ factorId: f.id });
      const { data: en, error: e2 } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Zak Financial ' + Date.now() });
      if (e2) { $('#mfaErr').textContent = e2.message; return; }
      mfaState = { factorId: en.id, enrolling: true };
      $('#mfaTitle').textContent = 'Aktifkan pengesahan 2 langkah';
      $('#mfaQr').src = en.totp.qr_code; $('#mfaSecret').textContent = en.totp.secret; $('#mfaEnroll').hidden = false;
    }
    $('#mfaCode').focus();
  }

  // butang mata: tunjuk/sorok kata laluan sebelum log masuk
  const setPassShown = (on) => {
    $('#loginPass').type = on ? 'text' : 'password';
    const t = on ? 'Sorok kata laluan' : 'Tunjuk kata laluan';
    $('#passToggle').innerHTML = `<svg class="ico"><use href="#${on ? 'i-eyeoff' : 'i-eye'}"/></svg>`;
    $('#passToggle').title = t; $('#passToggle').setAttribute('aria-label', t);
  };
  $('#passToggle').onclick = () => { setPassShown($('#loginPass').type === 'password'); $('#loginPass').focus(); };

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault(); $('#loginErr').textContent = '';
    setPassShown(false); // sentiasa sorok semula bila hantar
    const { error } = await sb.auth.signInWithPassword({ email: $('#loginEmail').value.trim(), password: $('#loginPass').value });
    $('#loginPass').value = '';
    if (error) { $('#loginErr').textContent = 'Log masuk gagal.'; return; }
    route();
  });

  $('#mfaForm').addEventListener('submit', async (e) => {
    e.preventDefault(); $('#mfaErr').textContent = '';
    const code = $('#mfaCode').value.trim();
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: mfaState.factorId, code });
    if (error) { $('#mfaErr').textContent = 'Kod salah atau tamat tempoh.'; return; }
    $('#mfaQr').removeAttribute('src'); $('#mfaSecret').textContent = '';
    route();
  });

  $('#mfaCancel').addEventListener('click', logout);
  $('#logoutBtn').addEventListener('click', logout);
  async function logout() {
    await sb.auth.signOut();
    Object.assign(S, { settings: {}, accounts: [], items: [], periods: [], entries: [], transfers: [], loans: [], payments: [], payslips: [], goals: [], whatIfScenarios: [], taxClaims: [] });
    $('#view').innerHTML = '';
    showLogin();
  }

  // idle logout
  let idleT;
  const idleMin = () => ([5, 15, 30, 60].includes(num(S.settings.idle_min)) ? num(S.settings.idle_min) : 15);
  function bumpIdle() { clearTimeout(idleT); const m = idleMin(); idleT = setTimeout(() => { if (!$('#app').hidden) { logout(); toast(`Log keluar automatik (tiada aktiviti ${m} minit).`); } }, m * 60000); }
  ['click', 'keydown', 'touchstart', 'scroll'].forEach((ev) => window.addEventListener(ev, bumpIdle, { passive: true }));

  // saiz teks (diingati per peranti: telefon & PC boleh berbeza). Semua font dlm CSS ikut rem.
  const FONT_SIZES = [[0.875, 'Kecil'], [1, 'Biasa'], [1.125, 'Sederhana'], [1.25, 'Besar'], [1.375, 'Sangat besar']];
  const fontScale = () => { try { const v = Number(localStorage.getItem('zf-font')); return FONT_SIZES.some(([s]) => s === v) ? v : 1; } catch (_) { return 1; } };
  function setFontScale(v) {
    document.documentElement.style.fontSize = v === 1 ? '' : (v * 100) + '%';
    try { localStorage.setItem('zf-font', String(v)); } catch (_) {}
  }
  setFontScale(fontScale());

  // ---------- pilihan per peranti (localStorage zf-*) ----------
  const PREF_KEYS = ['font', 'theme', 'density', 'motion', 'num', 'side', 'start', 'rekod', 'lang', 'private-start', 'blur-away', 'private'];
  const pref = (k, d) => { try { return localStorage.getItem('zf-' + k) ?? d; } catch (_) { return d; } };
  const setPref = (k, val) => { try { localStorage.setItem('zf-' + k, val); } catch (_) {} };
  const NAV = { ringkasan: ['Ringkasan', 'Dashboard'], rekod: ['Rekod', 'Records'], matlamat: ['Matlamat', 'Goals'], item: ['Item', 'Items'], pinjaman: ['Pinjaman', 'Loans'],
    gaji: ['Gaji', 'Payslips'], cukai: ['Cukai', 'Tax'], whatif: ['What If', 'What If'], tetapan: ['Tetapan', 'Settings'] };
  const isEn = () => pref('lang', 'ms') === 'en';
  const navName = (view) => (NAV[view] || [view, view])[isEn() ? 1 : 0];
  function applyPrefs() {
    const h = document.documentElement, th = pref('theme', 'auto');
    if (th === 'light' || th === 'dark') h.setAttribute('data-theme', th); else h.removeAttribute('data-theme');
    h.classList.toggle('compact', pref('density', 'comfy') === 'compact');
    const mo = pref('motion', 'auto'); h.classList.toggle('reduce-motion', mo === 'reduce'); h.classList.toggle('full-motion', mo === 'full');
    $$('#tabs button[data-view]').forEach((b) => { b.querySelector('.nl').textContent = navName(b.dataset.view); b.title = navName(b.dataset.view); });
    $('#logoutBtn .nl').textContent = isEn() ? 'Log out' : 'Keluar'; $('#logoutBtn').title = $('#logoutBtn .nl').textContent;
    if ($('#privacyBtn .nl')) setPrivate(document.body.classList.contains('private'));
    $('#mtopTitle').textContent = navName(S.view);
  }

  // privacy blur (diingati per peranti)
  function setPrivate(on) {
    document.body.classList.toggle('private', on);
    $('#privacyBtn').innerHTML = `<svg class="ico"><use href="#${on ? 'i-eye' : 'i-eyeoff'}"/></svg><span class="nl">${on ? (isEn() ? 'Show RM' : 'Tunjuk RM') : (isEn() ? 'Hide RM' : 'Sorok RM')}</span>`;
    $('#privacyBtn').title = on ? 'Tunjuk amaun' : 'Sorok amaun';
    try { localStorage.setItem('zf-private', on ? '1' : '0'); } catch (_) {}
  }
  $('#privacyBtn').addEventListener('click', () => setPrivate(!document.body.classList.contains('private')));
  try { setPrivate(localStorage.getItem('zf-private') === '1'); } catch (_) { setPrivate(false); }
  if (pref('private-start', '0') === '1') setPrivate(true);
  applyPrefs();
  // kabur bila tab/app tak aktif (cth app switcher iPhone)
  const away = (on) => document.body.classList.toggle('away', on && pref('blur-away', '0') === '1');
  document.addEventListener('visibilitychange', () => away(document.hidden));
  window.addEventListener('pagehide', () => away(true));
  window.addEventListener('blur', () => away(true));
  window.addEventListener('focus', () => away(false));
  window.addEventListener('pageshow', () => away(false));
  // PWA: tangkap prompt pasang (Chrome/Edge/Android)
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; if (S.view === 'tetapan' && !$('#app').hidden) render(); });
  window.addEventListener('appinstalled', () => { installEvt = null; toast('Zak Financial dah dipasang.'); });

  // ================= DATA =================
  async function loadAll() {
    const [settings, accounts, items, periods, entries, transfers, loans, payments, payslips, goals, whatIfScenarios, taxClaims] = await Promise.all([
      q(sb.from('settings').select('*')),
      q(sb.from('accounts').select('*').order('sort')),
      q(sb.from('items').select('*').order('sort')),
      q(sb.from('periods').select('*').order('month', { ascending: false })),
      q(sb.from('entries').select('*')),
      q(sb.from('transfers').select('*').order('created_at')),
      q(sb.from('loans').select('*').order('created_at')),
      q(sb.from('loan_payments').select('*').order('paid_on', { ascending: false })),
      q(sb.from('payslips').select('*').order('month', { ascending: false })),
      q(sb.from('goals').select('*').order('sort')),
      q(sb.from('what_if_scenarios').select('*').order('created_at', { ascending: false })),
      q(sb.from('tax_claims').select('*').order('claim_date', { ascending: false })),
    ]);
    periods.sort((a, b) => b.month.localeCompare(a.month));
    payslips.sort((a, b) => b.month.localeCompare(a.month));
    accounts.sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code));
    items.sort(itemOrder);
    S.settings = Object.fromEntries(settings.map((r) => [r.key, r.value]));
    goals.sort((a, b) => a.sort - b.sort);
    taxClaims.sort((a, b) => b.claim_date.localeCompare(a.claim_date) || String(b.created_at).localeCompare(String(a.created_at)));
    Object.assign(S, { accounts, items, periods, entries, transfers, loans, payments, payslips, goals, whatIfScenarios, taxClaims });
    if (!S.periodId || !periods.find((p) => p.id === S.periodId)) S.periodId = periods[0]?.id || null;
  }

  const income = () => num(S.settings.income ?? 0);
  const split = () => S.settings.split || { komitmen: 60, invest: 20, reward: 20 };
  const acct = (id) => S.accounts.find((a) => a.id === id);
  const slipOf = (month) => S.payslips.find((s) => s.month === month);
  const activeSelfItems = () => S.items.filter((i) => i.active && i.paid_by === 'self');
  const investRuleTotal = () => round2(income() * num(split().invest) / 100);
  const investTargetTotal = () => {
    const tg = S.settings.invest_target || { mode: 'current' };
    if (tg.mode === 'rule') return investRuleTotal();
    if (tg.mode === 'custom') return round2(num(tg.amount));
    return round2(activeSelfItems().filter((i) => i.bucket === 'invest').reduce((s, i) => s + num(i.amount), 0));
  };

  async function startApp() {
    if (document.activeElement) document.activeElement.blur();
    $('#auth').hidden = true; $('#app').hidden = false; bumpIdle();
    $('#view').innerHTML = '<p class="muted">Memuatkan…</p>';
    try { await loadAll(); } catch (e) { $('#view').innerHTML = `<div class="alert bad">Gagal muat data: ${esc(e.message)}</div>`; return; }
    bumpIdle(); // masa ikut tetapan DB
    if (pref('private-start', '0') === '1') setPrivate(true);
    const st = pref('start', 'ringkasan');
    goView(NAV[st] && st !== 'tetapan' ? st : 'ringkasan');
  }

  // ---------- side navbar: anak panah besar/kecil (desktop, diingati per peranti) · laci (telefon) ----------
  const isPhone = () => window.matchMedia('(max-width: 760px)').matches;
  const setDrawer = (on) => $('#app').classList.toggle('drawer', on);
  function setCollapsed(on) {
    $('#app').classList.toggle('collapsed', on);
    $('#sideToggle').setAttribute('aria-expanded', String(!on));
    try { localStorage.setItem('zf-side', on ? '1' : '0'); } catch (_) {}
  }
  try { setCollapsed(localStorage.getItem('zf-side') === '1'); } catch (_) { setCollapsed(false); }
  $('#sideToggle').addEventListener('click', () => (isPhone() ? setDrawer(false) : setCollapsed(!$('#app').classList.contains('collapsed'))));
  $('#sideOpen').addEventListener('click', () => setDrawer(true));
  $('#sideBackdrop').addEventListener('click', () => setDrawer(false));
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') setDrawer(false); });

  function goView(view) {
    S.view = view;
    $$('#tabs button').forEach((x) => x.classList.toggle('on', x.dataset.view === view));
    $('#mtopTitle').textContent = navName(view);
    setDrawer(false); render(); window.scrollTo(0, 0);
  }
  $('#view').addEventListener('click', (e) => { const g = e.target.closest('[data-goto]'); if (g) goView(g.dataset.goto); if (e.target.closest('[data-backup]')) exportJson().then(render); });
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]'); if (b) goView(b.dataset.view);
  });

  function render() {
    const v = $('#view');
    ({ ringkasan: renderSummary, rekod: renderRecord, matlamat: renderGoals, item: renderItems, pinjaman: renderLoans, gaji: renderPayslips, cukai: renderTax, whatif: renderWhatIf, tetapan: renderSettings })[S.view](v);
  }

  // ================= RINGKASAN =================
  function taxNudge() { // Okt-Dis: baki had pelepasan tahun semasa
    const d = new Date(), y = d.getFullYear();
    if (d.getMonth() < 9 || !RELIEFS[y] || !S.payslips.some((s) => s.month.startsWith(String(y)))) return '';
    const T = taxCalc(y, true), rooms = yearEndRooms(T);
    return `<div class="card row payday-bar"><span class="grow"><b>Cukai YA ${y}</b> <span class="muted small">Anggaran ${rm(T.tax)}${rooms.length ? ' · baki had ' + rooms.slice(0, 3).map(([n, r]) => `${esc(n)} ${rm(r)}`).join(', ') : ''} · simpan resit sebelum 31 Dis.</span></span><button class="btn sm" data-goto="cukai">Buka Cukai</button></div>`;
  }

  function renderSummary(v) {
    const inc = income();
    const items = activeSelfItems();
    // amaun sebenar bulan semasa (Rekod) ganti amaun asal item kalau diubah
    const curP = S.periods[0];
    const amtNow = (i) => { const e = curP && S.entries.find((x) => x.period_id === curP.id && x.item_id === i.id); return num(e?.amount ?? i.amount); };
    const changedNow = (i) => round2(amtNow(i)) !== round2(num(i.amount));
    const total = round2(items.reduce((s, i) => s + amtNow(i), 0));
    const diff = round2(inc - total);
    const sp = split();
    const saved = S.periods.reduce((s, p) => s + num(p.leftover), 0);
    const closed = S.periods.filter((p) => p.leftover !== null);
    const avgSaved = closed.length ? saved / closed.length : 0;

    // disiplin = done / (done+missed) 6 bulan terakhir
    const recent = S.periods.slice(0, 6).map((p) => p.id);
    const re = S.entries.filter((e) => recent.includes(e.period_id));
    const dDone = re.filter((e) => e.status === 'done').length;
    const dMiss = re.filter((e) => e.status === 'missed').length;
    const disc = dDone + dMiss ? Math.round((dDone / (dDone + dMiss)) * 100) : null;

    // arah "baik" setiap bucket: komitmen & reward elok bawah sasaran, invest elok atas sasaran
    const GOOD_DIR = { komitmen: 'under', invest: 'over', reward: 'under' };
    const byBucket = Object.keys(BUCKETS).map((k) => {
      const actual = round2(items.filter((i) => i.bucket === k).reduce((s, i) => s + amtNow(i), 0));
      const target = round2(inc * num(sp[k]) / 100);
      const gap = round2(actual - target);
      const bad = GOOD_DIR[k] === 'under' ? gap > 0 : gap < 0;
      const tone = !bad ? 'good' : Math.abs(gap) > target * 0.05 ? 'bad' : 'warn';
      const msg = k === 'komitmen' ? (gap > 0 ? `Lebih ${amt(gap)} dari sasaran` : `Bawah sasaran ${amt(-gap)}, bagus`)
        : k === 'invest' ? (gap >= 0 ? `Lebih ${amt(gap)} dari sasaran, bagus` : `Kurang ${amt(-gap)} dari sasaran`)
        : (gap > 0 ? `Lebih ${amt(gap)} dari had` : `Belanja ${amt(-gap)} bawah had, tak perlu dihabiskan`);
      return { k, actual, target, pct: num(sp[k]), real: inc ? round2(actual / inc * 100) : 0, tone, bad, msg };
    });

    const accts = S.accounts.filter((a) => a.active).map((a) => {
      const its = items.filter((i) => i.account_id === a.id);
      return { a, its, total: round2(its.reduce((s, i) => s + amtNow(i), 0)) };
    }).filter((x) => x.its.length || x.a.balance_cap);
    const company = S.items.filter((i) => i.active && i.paid_by === 'company');
    const noAcct = items.filter((i) => !i.account_id);

    const pvNow = planVsReality(inc, S.payslips[0] && round2(num(S.payslips[0].net)) === round2(inc) ? S.payslips[0].month : null);
    v.innerHTML = `
      ${diff < 0 ? `<div class="alert bad"><b>Peruntukan melebihi gaji sebanyak ${amt(-diff)}.</b> Jumlah item aktif ${amt(total)} berbanding pendapatan ${amt(inc)}. Kurangkan item atau ambil dari baki bulan lepas.</div>` : ''}
      ${loanNudge()}
      ${paydayBar()}
      ${taxNudge()}
      ${backupNudge()}
      <div class="grid g4">
        <div class="card kpi"><div class="lbl">Pendapatan bulanan</div><div class="val">${amt(inc)}</div><div class="sub">Gaji masuk ${esc(S.accounts.find((a) => /gaji/i.test(a.role || ''))?.code || '')}</div></div>
        <div class="card kpi"><div class="lbl">Jumlah peruntukan</div><div class="val">${amt(total)}</div><div class="sub">${items.length} item aktif${curP && items.some(changedNow) ? ` · ikut Rekod ${monthLabel(curP.month)}` : ''}</div></div>
        <div class="card kpi"><div class="lbl">${diff < 0 ? 'Defisit' : 'Lebihan'} bulanan</div><div class="val ${diff < 0 ? 'bad' : 'good'}">${amt(diff)}</div><div class="sub">Pendapatan − peruntukan</div></div>
        <div class="card kpi"><div class="lbl">Simpanan terkumpul</div><div class="val">${amt(saved)}</div><div class="sub">Purata ${amt(avgSaved)} / bulan · ${closed.length} bulan</div></div>
      </div>

      <div class="grid g2">
        <div class="card">
          <div class="card-h"><h2>Peraturan ${byBucket.map((b) => b.pct).join('/')}</h2><span class="muted small">Sasaran vs sebenar</span></div>
          ${byBucket.map((b) => {
            const w = b.target ? Math.min(100, (b.actual / b.target) * 100) : 0;
            return `<div class="bucket">
              <div class="row"><b class="grow">${BUCKETS[b.k]} <span class="muted small">sasaran ${b.pct}% · sebenar ${b.real}%</span></b>
                <span class="${b.bad ? b.tone : ''}">${amt(b.actual)}</span><span class="muted small">/ ${amt(b.target)}</span></div>
              <div class="bar"><i class="${b.bad ? (b.tone === 'bad' ? 'over' : 'warn') : ''}" data-w="${w}"></i></div>
              <div class="small ${b.tone === 'good' ? 'good' : b.tone}">${b.msg}</div>
              ${b.k === 'invest' ? `<div class="small muted">${kindSplit(items, amtNow).map(([l, n]) => `${l} ${rm(n)}`).join(' · ')}</div>` : ''}
            </div>`;
          }).join('')}
          ${diff > 0 ? `<div class="bucket">
              <div class="row"><b class="grow">Belum diagih <span class="muted small">${inc ? round2(diff / inc * 100) : 0}%</span></b><span class="${diff < 20 ? 'good' : 'warn'}">${amt(diff)}</span></div>
              <div class="small ${diff < 20 ? 'good' : 'muted'}">${diff < 20 ? 'Seimbang, hampir setiap ringgit dah ada tugas.' : 'Duit tanpa tugas biasanya habis dalam belanja harian. Lihat cadangan di bawah.'}</div>
            </div>` : ''}
        </div>
        <div class="card">
          <div class="card-h"><h2>Simpanan bulanan</h2><span class="muted small">Baki ("ALL BALANCE") setiap bulan</span></div>
          ${savingsChart()}
          <div class="row small muted" style="margin-top:8px">
            <span>Disiplin bayaran 6 bulan: <b class="${disc !== null && disc < 95 ? 'warn' : 'good'}">${disc === null ? '—' : disc + '%'}</b></span>
            <span>· Bulan simpanan RM0: <b>${closed.filter((p) => num(p.leftover) === 0).length}</b></span>
          </div>
        </div>
      </div>

      ${adviceCard(inc, items, byBucket, diff)}

      <div class="card">
        <div class="card-h"><h2>Pindahan hari gaji</h2><span class="muted small">Berapa nak masuk ke setiap akaun bila gaji masuk</span></div>
        <div class="grid fit">
          ${accts.map(({ a, its, total }) => `
            <div class="card acct" style="--acct:${esc(a.color)}">
              <div class="row"><b class="grow">${esc(a.code)}</b><span class="muted small">${esc(a.role || '')}</span></div>
              <div class="total">${amt(total)}</div>
              ${a.balance_cap ? `<div class="small warn">Had simpanan ${amt(a.balance_cap)} — ${esc(a.cap_note || '')}</div>` : ''}
              <ul>${its.map((i) => `<li><span>${esc(i.name)}${changedNow(i) ? ` <span class="muted small">(asal ${rm(i.amount)})</span>` : ''}</span>${amt(amtNow(i))}</li>`).join('')}</ul>
            </div>`).join('')}
        </div>
        ${noAcct.length ? `<p class="warn small">Item tanpa akaun: ${noAcct.map((i) => esc(i.name)).join(', ')}</p>` : ''}
        ${company.length ? `<p class="muted small" style="margin-top:12px">Dibayar company (tak dikira): ${company.map((i) => `${esc(i.name)} ${amt(amtNow(i))}`).join(', ')}</p>` : ''}
      </div>
      <div class="card">
        <div class="card-h"><h2>Pelan ${byBucket.map((b) => b.pct).join('/')} vs Realiti</h2>${pvNow.canAdjust ? '<button class="btn primary sm" id="pvrAdjust">Laras Invest ke pelan</button>' : '<span class="muted small">Invest dah ikut pelan</span>'}</div>
        ${pvrHtml(pvNow)}
      </div>`;
    $$('.bar > i', v).forEach((i) => { i.style.width = i.dataset.w + '%'; });
    $$('[data-nudge-pay]', v).forEach((b) => (b.onclick = () => payDialog(S.loans.find((l) => l.id === b.dataset.nudgePay))));
    $$('[data-advice-item]', v).forEach((b) => (b.onclick = () => itemDialog(null, JSON.parse(b.dataset.adviceItem))));
    // pintasan: buka tab Gaji + pemilih fail dalam klik yang sama (pemilih fail perlu gerak isyarat pengguna)
    if ($('#sumQuickSlip', v)) $('#sumQuickSlip', v).onclick = () => quickSlipDialog(paydayStatus().monthIso);
    $('#sumImportSlip', v).onclick = () => { $('#tabs button[data-view=gaji]').click(); $('#slipFile').click(); };
    if ($('#pvrAdjust', v)) $('#pvrAdjust', v).onclick = () => { if (confirm(`Laras Invest ke pelan ${rm(pvNow.investPlan)}?\n\n${pvNow.changes.map((r) => `${r.item.name}: ${rm(r.item.amount)} → ${rm(r.newAmount)}`).join('\n')}\n\nKomitmen & Self Reward kekal. Rekod bulan lepas tak berubah.`)) adjustInvestToPlan(pvNow); };
  }

  // pecahan bucket invest ikut jenis: [[label, jumlah]]
  function kindSplit(items, amtOf = (i) => num(i.amount)) {
    const inv = items.filter((i) => i.bucket === 'invest');
    const out = Object.entries(KINDS).map(([k, l]) => [l, round2(inv.filter((i) => i.kind === k).reduce((s, i) => s + amtOf(i), 0))]);
    const none = round2(inv.filter((i) => !KINDS[i.kind]).reduce((s, i) => s + amtOf(i), 0));
    if (none) out.push(['Belum ditanda', none]);
    return out.filter(([, n]) => n);
  }

  // ---------- cadangan penganalisis (peraturan, dari data sebenar) ----------
  const PHONE_RE = /celcom|maxis|digi|umobile|u mobile|unifi mobile|yes\b|hotlink|telefon|phone bill/i;
  const SUBS_RE = /spotify|netflix|icloud|njoi|astro|youtube|disney|viu|apple music|google one|prime/i;
  const EF_RE = /kecemasan|emergency/i;

  function adviceCard(inc, items, byBucket, diff) {
    if (!inc) return '';
    const pctOf = (n) => round2(num(n) / inc * 100);
    const K = byBucket.find((b) => b.k === 'komitmen'), I = byBucket.find((b) => b.k === 'invest'), R = byBucket.find((b) => b.k === 'reward');
    const companyNeeds = S.items.filter((i) => i.active && i.paid_by === 'company' && i.bucket === 'komitmen').reduce((s, i) => s + num(i.amount), 0);
    const needs = round2(K.actual + companyNeeds); // keperluan sebenar termasuk yg dipotong dari gaji (cth staff house)
    const efTarget = Math.ceil((needs * 3) / 100) * 100;
    const ef = items.find((i) => i.kind === 'kecemasan' || EF_RE.test(i.name));
    const recs = []; // { tone, title, body, action }
    const suggestEf = diff > 0 ? Math.max(50, Math.floor(diff / 10) * 10) : 100;

    if (!ef) recs.push({ tone: 'bad', title: 'Tiada dana kecemasan',
      body: `Keutamaan nombor satu. Sasaran 3 bulan keperluan ≈ <b>${rm(efTarget)}</b> (keperluan ${rm(needs)}/bulan termasuk rumah). Dengan ${rm(suggestEf)}/bulan, siap dalam ~${Math.ceil(efTarget / suggestEf)} bulan. Simpan di akaun berasingan yang tiada kad debit.`,
      action: { label: `Cipta item Dana kecemasan ${rm(suggestEf)}`, item: { name: 'Dana kecemasan', amount: suggestEf, bucket: 'invest', kind: 'kecemasan', notes: `Sasaran ${rm(efTarget)} (3 bulan keperluan)` } } });
    else recs.push({ tone: 'good', title: `Dana kecemasan ${rm(ef.amount)}/bulan`,
      body: `Sasaran ${rm(efTarget)} siap dalam ~${num(ef.amount) ? Math.ceil(efTarget / num(ef.amount)) : '∞'} bulan dari kosong. Lepas capai, alihkan caruman ini ke pelaburan jangka panjang.` });

    if (diff >= 20) recs.push({ tone: 'warn', title: `${rm(diff)} belum diagih (${pctOf(diff)}%)`,
      body: ef ? 'Beri setiap ringgit tugas: tambah ke dana kecemasan atau pelaburan, supaya tak bocor ke belanja harian.' : `Cadangan: ${rm(suggestEf)} ke dana kecemasan${diff - suggestEf > 0 ? `, baki ${rm(round2(diff - suggestEf))} sebagai penampan` : ''}.` });

    const jpa = S.loans.filter((l) => l.active && !num(l.monthly));
    for (const l of jpa) recs.push({ tone: 'warn', title: `${esc(l.name)}: bayaran belum diketahui`,
      body: `Bila bayaran ${esc(l.name)} bermula, komitmen akan naik melebihi ${K.pct}%. Kalau ada "belum diagih", jangan biasakan diri belanja duit tu. Ia akan diperlukan untuk ansuran ini.` });

    const phone = items.filter((i) => i.bucket === 'komitmen' && PHONE_RE.test(i.name) && num(i.amount) > 100 && !i.end_date);
    for (const p of phone) recs.push({ tone: 'warn', title: `${esc(p.name)} ${rm(p.amount)} (${pctOf(p.amount)}% gaji)`,
      body: `Plan telefon biasa RM40–100. Kalau ${rm(p.amount)} termasuk ansuran fon, catat tarikh tamat dalam nota item. Kalau tak, turun plan boleh jimat ~${rm(num(p.amount) - 100)}/bulan = ${rm((num(p.amount) - 100) * 12)} setahun.` });

    // item bertempoh: amaran bila hampir/dah tamat, ringkasan baki komitmen
    const termed = items.filter((i) => i.end_date).sort((a, b) => a.end_date.localeCompare(b.end_date));
    for (const t of termed) {
      const left = monthsLeft(t.end_date);
      if (left < 0) recs.push({ tone: 'bad', title: `${esc(t.name)} dah tamat ${fmtDate(t.end_date)}`, body: 'Kemas kini amaun (cth plan tanpa ansuran) atau nyahaktif item ini.' });
      else if (left <= 3) recs.push({ tone: 'warn', title: `${esc(t.name)} tamat ${fmtDate(t.end_date)} (${left} bulan lagi)`, body: `Bersedia: semak plan baharu yang lebih murah, jangan auto-sambung kontrak. ${rm(t.amount)}/bulan boleh dialih ke simpanan.` });
    }
    if (termed.length) recs.push({ tone: 'muted', title: `Komitmen bertempoh: ${rm(round2(termed.reduce((s, t) => s + num(t.amount) * Math.max(0, monthsLeft(t.end_date)), 0)))} lagi`,
      body: termed.map((t) => `${esc(t.name)} ${rm(t.amount)} × ${Math.max(0, monthsLeft(t.end_date))} bulan (tamat ${fmtDate(t.end_date)})`).join('<br>') + '<br>Bila tamat, alihkan amaun tu ke simpanan, jangan biar ia jadi belanja.' });

    const subs = items.filter((i) => SUBS_RE.test(i.name));
    const subsTot = round2(subs.reduce((s, i) => s + num(i.amount), 0));
    if (subs.length >= 2) recs.push({ tone: 'muted', title: `Langganan ${rm(subsTot)}/bulan = ${rm(subsTot * 12)} setahun`,
      body: `${subs.map((i) => esc(i.name)).join(', ')}. Semak yang jarang guna, atau kongsi plan keluarga.` });

    if (!R.bad && R.actual < R.target) recs.push({ tone: 'good', title: `Self reward ${R.real}% (had ${R.pct}%)`,
      body: `Bagus. Had ${R.pct}% ialah siling, bukan sasaran. Baki ruang ${rm(round2(R.target - R.actual))} lebih berguna jadi simpanan.` });
    if (I.actual >= I.target) recs.push({ tone: 'good', title: `Simpanan & invest ${I.real}% (sasaran ${I.pct}%)`,
      body: `Atas sasaran. ${kindSplit(items).map(([l, n]) => `${l} ${rm(n)} (${pctOf(n)}%)`).join(', ')}. Matlamat belanja perlu ada sasaran amaun dan tarikh. Hanya pelaburan yang membina kekayaan jangka panjang.` });
    const lateGoals = S.goals.map(goalCalc).filter((c) => c.g.phase === nowPhase() && (c.tone === 'warn' || c.tone === 'bad'));
    if (lateGoals.length) recs.push({ tone: 'warn', title: `${lateGoals.length} matlamat ${PHASES[nowPhase()][0]} lewat`,
      body: lateGoals.map((c) => `${esc(c.g.name)}: ${c.need != null ? `perlu ${rm(c.need)}/bulan, sekarang ${rm(c.monthly)}` : esc(c.status)}`).join('<br>') + '<br>Lihat tab Matlamat.' });
    if (K.bad) recs.push({ tone: K.tone, title: `Komitmen ${K.real}% (sasaran ${K.pct}%)`,
      body: `Item terbesar: ${items.filter((i) => i.bucket === 'komitmen').sort((a, b) => num(b.amount) - num(a.amount)).slice(0, 3).map((i) => `${esc(i.name)} ${pctOf(i.amount)}%`).join(', ')}.${companyNeeds ? ` Rumah ${rm(companyNeeds)} dipotong dari gaji, jadi keperluan sebenar ${pctOf(needs)}% dari gaji bersih.` : ''}` });

    // unjuran selepas ikut cadangan dana kecemasan
    const after = !ef && diff > 0 ? { k: K.real, i: pctOf(I.actual + suggestEf), r: R.real, u: pctOf(diff - suggestEf) } : null;
    return `<div class="card"><div class="card-h"><h2>Cadangan penganalisis</h2><span class="muted small">Ikut gaji bersih ${rm(inc)}</span></div>
      <div class="advice">${recs.map((r) => `<div class="adv ${r.tone}"><b>${r.title}</b><div class="small">${r.body}</div>
        ${r.action ? `<button class="btn sm primary" data-advice-item='${esc(JSON.stringify(r.action.item))}'>${r.action.label}</button>` : ''}</div>`).join('')}</div>
      ${after ? `<p class="small muted" style="margin-top:12px">Selepas cadangan: Komitmen ${after.k}% · Simpanan &amp; invest ${after.i}% · Self reward ${after.r}% · Belum diagih ${after.u}%. Lebih baik dari 60/20/20 sebab simpanan lebih tinggi.</p>` : ''}
    </div>`;
  }

  function savingsChart() {
    const ps = S.periods.slice(0, 14).reverse();
    if (!ps.length) return '<p class="muted">Tiada data.</p>';
    const W = 560, H = 180, pad = 24, bw = (W - pad) / ps.length;
    const max = Math.max(100, ...ps.map((p) => num(p.leftover)));
    const bars = ps.map((p, i) => {
      const val = num(p.leftover); const h = Math.max(2, (val / max) * (H - 50));
      const x = pad + i * bw + bw * 0.15, y = H - 22 - h;
      return `<rect class="b ${val ? '' : 'zero'}" x="${x}" y="${y}" width="${bw * 0.7}" height="${h}" rx="3"><title>${monthLabel(p.month)}: ${rm(val)}</title></rect>
        <text x="${x + bw * 0.35}" y="${H - 6}" text-anchor="middle">${MONTHS[new Date(p.month + 'T00:00:00').getMonth()]}</text>
        <text class="amt" x="${x + bw * 0.35}" y="${y - 4}" text-anchor="middle">${val ? Math.round(val) : ''}</text>`;
    }).join('');
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Simpanan bulanan"><line class="axis" x1="${pad}" x2="${W}" y1="${H - 22}" y2="${H - 22}"/>${bars}</svg>`;
  }

  // ================= REKOD =================
  // hari gaji: tetapan payday_day (1-31) atau median 3 bulan terakhir (auto)
  function paydayDayOf(autoOnly) {
    const d = num(S.settings.payday_day);
    if (!autoOnly && d >= 1 && d <= 31) return d;
    const days = S.periods.slice(0, 3).map((p) => p.payday && new Date(p.payday + 'T00:00:00').getDate()).filter(Boolean).sort((a, b) => a - b);
    return days.length ? days[Math.floor(days.length / 2)] : 25;
  }
  const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const paydayIn = (y, m) => new Date(y, m, Math.min(new Date(y, m + 1, 0).getDate(), paydayDayOf()));
  function paydayStatus() {
    const t = new Date(); t.setHours(0, 0, 0, 0);
    const pThis = paydayIn(t.getFullYear(), t.getMonth());
    const monthIso = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-01`;
    const slipDone = !!slipOf(monthIso);
    if (t >= pThis && !slipDone) return { due: true, date: pThis, daysAgo: Math.round((t - pThis) / 86400000), monthIso };
    const next = t < pThis ? pThis : paydayIn(t.getFullYear(), t.getMonth() + 1);
    return { due: false, date: next, daysTo: Math.round((next - t) / 86400000), slipDone, monthIso };
  }
  function paydayBar() {
    const p = paydayStatus(), last = S.payslips[0];
    if (p.due) return `<div class="card row payday-bar due"><span class="grow"><b>Hari gaji!</b> <span class="small">${fmtDate(isoOf(p.date))}${p.daysAgo ? ` (${p.daysAgo} hari lepas)` : ''} · slip ${monthLabel(p.monthIso)} belum diimport. Import slip PDF, kemudian semak Pelan vs Realiti.</span></span><button class="btn sm" id="sumQuickSlip">Gaji dah masuk, slip belum ada</button><button class="btn primary sm" id="sumImportSlip">Import slip gaji (PDF)</button></div>`;
    const cur = slipOf(p.monthIso);
    if (isProvSlip(cur)) return `<div class="card row payday-bar due"><span class="grow"><b>Slip ${monthLabel(p.monthIso)} sementara ⏳</b> <span class="small">Gaji masuk bank ${amt(cur.net)}. Import slip PDF bila dapat untuk ganti angka sebenar.</span></span><button class="btn primary sm" id="sumImportSlip">Import slip gaji (PDF)</button></div>`;
    return `<div class="card row payday-bar"><span class="grow"><b>Gaji seterusnya</b> <span class="muted small">~${fmtDate(isoOf(p.date))} (${p.daysTo === 0 ? 'hari ini' : p.daysTo + ' hari lagi'})${p.slipDone ? ` · slip ${monthLabel(p.monthIso)} dah diimport ✓` : last ? ` · slip terakhir ${monthLabel(last.month)}` : ''}.</span></span><button class="btn ghost sm" id="sumImportSlip">Import slip gaji (PDF)</button></div>`;
  }
  function backupNudge() {
    const d = daysSince(S.settings.last_backup);
    if (d != null && d <= 30) return '';
    return `<div class="card row payday-bar"><span class="grow"><b>Backup data</b> <span class="muted small">${d == null ? 'Belum pernah backup.' : `Backup terakhir ${d} hari lalu.`} Disyorkan sebulan sekali (fail JSON ke komputer anda).</span></span><button class="btn sm" data-backup>Backup sekarang</button></div>`;
  }

  // Bulan seterusnya yang dah bermula tapi belum dibuka -> { month, payday, daysTo }
  function nextDraft() {
    if (!S.periods.length) return null;
    const month = nextMonthIso();
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const start = new Date(month + 'T00:00:00');
    if (today < start) return null;
    // hari gaji = tetapan (payday_day) atau median hari gaji 3 bulan terakhir
    const dim = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    const day = Math.min(dim, paydayDayOf());
    const pay = new Date(start.getFullYear(), start.getMonth(), day);
    const payday = `${pay.getFullYear()}-${String(pay.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return { month, payday, daysTo: Math.round((pay - today) / 86400000) };
  }

  function renderRecord(v) {
    const p = S.periods.find((x) => x.id === S.periodId);
    const dr = nextDraft();
    v.innerHTML = `
      ${dr ? `<div class="alert ${dr.daysTo < 0 ? 'bad' : 'warn'} row draft-alert"><span class="grow"><b>${monthLabel(dr.month)} belum direkod.</b>
        Gaji dijangka ~${fmtDate(dr.payday)} ${dr.daysTo > 0 ? `(${dr.daysTo} hari lagi)` : dr.daysTo === 0 ? '(hari ini)' : `(dah lepas ${-dr.daysTo} hari)`}.</span>
        <button class="btn primary sm" data-open-draft>＋ Buka ${monthLabel(dr.month)}</button></div>` : ''}
      <div class="card">
        <div class="row">
          <select id="periodSel" class="grow" aria-label="Pilih bulan">${S.periods.map((x) => `<option value="${x.id}" ${x.id === S.periodId ? 'selected' : ''}>${monthLabel(x.month)}</option>`).join('')}</select>
          <button class="btn primary" id="newPeriod">＋ Bulan baru</button>
          <button class="btn ghost" id="toggleMatrix">${S.matrix ? 'Senarai semak' : 'Jadual penuh'}</button>
        </div>
      </div>
      <div id="recBody"></div>`;
    $('#periodSel').onchange = (e) => { S.periodId = e.target.value; renderRecord(v); };
    $('#newPeriod').onclick = () => newPeriodDialog(dr);
    $('#toggleMatrix').onclick = () => { S.matrix = !S.matrix; renderRecord(v); };
    const body = $('#recBody');
    const bindDraft = () => $$('[data-open-draft]', v).forEach((b) => (b.onclick = () => newPeriodDialog(dr)));
    if (S.matrix) { renderMatrix(body, dr); return bindDraft(); }
    bindDraft();
    if (!p) { body.innerHTML = '<div class="card muted">Belum ada bulan. Tekan "＋ Bulan baru".</div>'; return; }

    const ents = S.entries.filter((e) => e.period_id === p.id);
    const entOf = (iid) => ents.find((e) => e.item_id === iid);
    // item yg aktif + item yg ada rekod bulan ni
    const its = S.items.filter((i) => i.active || entOf(i.id));
    const doneCount = its.filter((i) => ['done', 'company'].includes(entOf(i.id)?.status)).length;
    const paid = its.reduce((s, i) => { const e = entOf(i.id); return e?.status === 'done' ? s + num(e.amount ?? i.amount) : s; }, 0);
    const trs = S.transfers.filter((t) => t.period_id === p.id);

    // item company (cth Rumah/staff house) dipotong terus dari gaji kasar → segmen sendiri, bukan bawah akaun bank
    const isCo = (i) => i.paid_by === 'company';
    const own = its.filter((i) => !isCo(i));
    const slip = slipOf(p.month);
    const groups = [...S.accounts.map((a) => ({ a, list: own.filter((i) => i.account_id === a.id) })), { a: null, list: own.filter((i) => !i.account_id) },
      { co: true, list: its.filter(isCo) }].filter((g) => g.list.length);
    const segHead = (g) => g.co
      ? `<h3><span><span class="dot"></span>Potong gaji · auto dari gaji kasar</span><span class="muted small">${amt(g.list.reduce((s, i) => s + num(entOf(i.id)?.amount ?? i.amount), 0))}</span></h3>
         <p class="muted small" style="margin:0 0 4px">${slip ? `Kasar ${rm(slip.gross)} → bersih ${rm(slip.net)}. ` : ''}Dah ditolak sebelum gaji masuk bank, jadi tak dikira dalam bajet gaji bersih.</p>`
      : `<h3><span><span class="dot"></span>${esc(g.a ? `${g.a.code} · ${g.a.role || ''}` : 'Tiada akaun')}</span>
              <span class="muted small">${amt(round2(g.list.reduce((s, i) => s + num(entOf(i.id)?.amount ?? i.amount), 0)))}</span></h3>`;

    body.innerHTML = `
      <div class="grid g4">
        <div class="card kpi"><div class="lbl">Hari gaji</div><div class="val">${fmtDate(p.payday)}</div></div>
        <div class="card kpi"><div class="lbl">Pendapatan</div><div class="val">${amt(p.income)}</div>${slipOf(p.month) ? `<div class="sub">Bersih · kasar ${rm(slipOf(p.month).gross)}</div>` : ''}</div>
        <div class="card kpi"><div class="lbl">Selesai</div><div class="val">${doneCount}/${its.length}</div><div class="sub">${amt(paid)} dibayar</div></div>
        <div class="card kpi"><div class="lbl">Baki / Saving</div><div class="val">${p.leftover === null ? '—' : amt(p.leftover)}</div><div class="sub">${p.closed ? 'Bulan ditutup' : 'Masih terbuka'}</div></div>
      </div>
      <div class="card">
        <div class="card-h"><h2>${monthLabel(p.month)}</h2><button class="btn sm" id="editPeriod">Edit bulan</button></div>
        ${p.notes ? `<p class="muted small">${esc(p.notes)}</p>` : ''}
      </div>
        ${groups.map((g) => { const { a, list } = g; return `
          <div class="card seg${g.co ? ' seg-co' : ''}" style="--acct:${g.co ? '#6b7280' : esc(a?.color || '#999999')}">
            ${segHead(g)}
            ${list.map((i) => {
              const e = entOf(i.id); const st = e?.status || 'pending';
              return `<div class="citem">
                <div><div class="nm">${esc(i.name)}${i.active ? '' : ' <span class="muted small">(tak aktif)</span>'}</div>
                  <div class="meta">${amt(e?.amount ?? i.amount)}${e?.amount != null && num(e.amount) !== num(i.amount) ? ` <span class="small">(asal ${rm(i.amount)})</span>` : ''}${e?.note ? ' · ' + esc(e.note) : ''}</div></div>
                <div class="chips">
                  ${STATUS.map((s) => `<button class="chip ${s.k} ${st === s.k ? 'on' : ''}" data-item="${i.id}" data-st="${s.k}" title="${s.label}">${s.sym}</button>`).join('')}
                  <button class="chip ${st === 'other' ? 'on other' : ''}" data-item="${i.id}" data-note="1" title="Nota / amaun lain">⋯</button>
                </div>
              </div>`;
            }).join('')}
          </div>`; }).join('')}
      <div class="card">
        <div class="card-h"><h2>Pindahan gabung</h2><button class="btn sm" id="addTransfer">＋ Tambah</button></div>
        ${trs.length ? `<div class="tbl-wrap"><table><thead><tr><th>Akaun</th><th>Untuk</th><th class="r">Amaun</th><th></th></tr></thead><tbody>
          ${trs.map((t) => `<tr><td><span class="dot" style="--acct:${esc(acct(t.account_id)?.color || '#999')}"></span>${esc(acct(t.account_id)?.code || '—')}</td><td>${esc(t.label)}</td><td class="r">${amt(t.amount)}</td>
            <td class="r"><button class="btn ghost sm danger" data-del-transfer="${t.id}">Padam</button></td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted small">Tiada. Guna ini bila satu pindahan meliputi beberapa item (cth TNG RM250).</p>'}
      </div>`;

    $('#editPeriod').onclick = () => periodDialog(p);
    $('#addTransfer').onclick = () => transferDialog(p);
    $$('[data-del-transfer]', body).forEach((b) => (b.onclick = async () => {
      if (!confirm('Padam pindahan ini?')) return;
      await q(sb.from('transfers').delete().eq('id', b.dataset.delTransfer)); await reload();
    }));
    $$('.chip', body).forEach((b) => (b.onclick = async () => {
      const item = S.items.find((i) => i.id === b.dataset.item); const e = entOf(item.id);
      if (b.dataset.note) return entryNoteDialog(p, item, e);
      const next = e?.status === b.dataset.st ? 'pending' : b.dataset.st; // tekan semula = batal
      await upsertEntry(p.id, item.id, { status: next });
    }));
  }

  async function upsertEntry(periodId, itemId, patch) {
    const e = S.entries.find((x) => x.period_id === periodId && x.item_id === itemId);
    const row = { period_id: periodId, item_id: itemId, status: e?.status || 'pending', amount: e?.amount ?? null, note: e?.note ?? null, ...patch };
    const data = await q(sb.from('entries').upsert(row, { onConflict: 'period_id,item_id' }).select().single());
    S.entries = S.entries.filter((x) => !(x.period_id === periodId && x.item_id === itemId)).concat(data);
    render();
  }

  function renderMatrix(body, dr) {
    const ps = S.periods.slice(); // terbaru di kiri
    // lajur draf: bulan seterusnya yg belum dibuka, item aktif ditunjuk sebagai belum
    const dHead = dr ? `<th class="draft">${shortMonth(dr.month)}<br><span class="small">~${new Date(dr.payday + 'T00:00:00').getDate()}/${new Date(dr.payday + 'T00:00:00').getMonth() + 1}</span><br><button class="btn primary sm" data-open-draft>＋ Buka</button></th>` : '';
    const dCell = (i) => (dr ? `<td class="draft">${i.active && !(i.end_date && i.end_date < dr.month) ? (i.paid_by === 'company' ? '<span class="sym-company">Co</span>' : '<span class="draft-dot" title="Belum">○</span>') : ''}</td>` : '');
    const its = S.items.filter((i) => i.active || S.entries.some((e) => e.item_id === i.id));
    const sym = (e) => {
      if (!e) return '';
      // titik kecil atas kanan = ada nota; klik untuk popup nota
      const n = (cls, t) => e.note ? `<button type="button" class="${cls} has-note" data-note-e="${e.id}" title="${esc(e.note)}">${t}<i class="note-dot" aria-label="ada nota"></i></button>` : `<span class="${cls}">${t}</span>`;
      if (e.status === 'done') return n('sym-done', '✓');
      if (e.status === 'skip') return n('sym-skip', '0');
      if (e.status === 'missed') return n('sym-missed', 'X');
      if (e.status === 'company') return n('sym-company', 'Co');
      if (e.status === 'other') return `<span class="sym-other">${esc(e.note || '?')}</span>`;
      return '<span class="muted">·</span>';
    };
    body.innerHTML = `<div class="card"><div class="tbl-wrap"><table class="matrix">
      <thead><tr><th>Item</th><th class="amt-col">Amaun</th>${dHead}${ps.map((p) => `<th>${shortMonth(p.month)}<br><span class="small">${p.payday ? new Date(p.payday + 'T00:00:00').getDate() + '/' + (new Date(p.payday + 'T00:00:00').getMonth() + 1) : ''}</span></th>`).join('')}</tr></thead>
      <tbody>
        ${its.map((i) => `<tr><td><span class="dot" style="--acct:${esc(acct(i.account_id)?.color || '#999')}"></span>${esc(i.name)}</td><td class="amt-col"><span class="amt ${i.paid_by === 'company' ? 'muted' : ''}">${i.active ? rm(i.amount) : ''}</span></td>${dCell(i)}${ps.map((p) => `<td>${sym(S.entries.find((e) => e.period_id === p.id && e.item_id === i.id))}</td>`).join('')}</tr>`).join('')}
        <tr><td><b>Saving</b></td><td class="amt-col"></td>${dr ? '<td class="draft muted">—</td>' : ''}${ps.map((p) => `<td><b>${p.leftover === null ? '' : `<span class="amt">${Math.round(num(p.leftover))}</span>`}</b></td>`).join('')}</tr>
      </tbody></table></div>
      <p class="muted small">✓ dah bayar · 0 tak bayar · X terlepas · Co company · ○ draf (bulan belum dibuka) · teks = nota asal sheet. Titik oren atas kanan = ada nota; klik untuk baca.</p></div>`;
    $$('[data-note-e]', body).forEach((b) => (b.onclick = () => noteView(S.entries.find((x) => x.id === b.dataset.noteE))));
    const w = $('table.matrix th', body)?.offsetWidth || 0;
    $$('table.matrix .amt-col', body).forEach((c) => { c.style.left = w + 'px'; });
  }

  // ================= DIALOG helper =================
  function dialog(html, onSubmit) {
    const d = $('#dlg'), f = $('#dlgForm');
    f.innerHTML = html + `<p class="err" id="dlgErr"></p><div class="dlg-actions"><button class="btn ghost" type="button" id="dlgCancel">Batal</button><button class="btn primary" type="submit">Simpan</button></div>`;
    f.oninput = null; // borang dikongsi semua dialog; buang pendengar dialog sebelum ni
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { const ok = await onSubmit(new FormData(f)); if (ok !== false) d.close(); }
      catch (err) { $('#dlgErr').textContent = err.message || String(err); }
    };
    $('#dlgCancel').onclick = () => d.close();
    d.showModal();
    f.querySelector('input,select,textarea')?.focus();
  }
  const optAccounts = (sel) => `<option value="">— tiada —</option>` + S.accounts.map((a) => `<option value="${a.id}" ${a.id === sel ? 'selected' : ''}>${esc(a.code)} · ${esc(a.role || '')}</option>`).join('');
  const nOrNull = (v) => (v === '' || v == null ? null : Number(v));

  async function reload() { await loadAll(); render(); }

  function nextMonthIso() {
    const last = S.periods[0]?.month;
    const d = last ? new Date(last + 'T00:00:00') : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    if (last) d.setMonth(d.getMonth() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  }

  function newPeriodDialog(dr) {
    const m = nextMonthIso();
    const pd = paydayIn(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1);
    const payday = dr?.month === m ? dr.payday : isoOf(pd);
    dialog(`<h2>Bulan baru</h2>
      <label>Bulan<input name="month" type="month" value="${m.slice(0, 7)}" required></label>
      <label>Tarikh gaji masuk<input name="payday" type="date" value="${payday}"></label>
      <label>Pendapatan (RM)<input name="income" type="number" step="0.01" min="0" value="${num(slipOf(m)?.net) || income()}" required></label>
      <p class="muted small">Semua item aktif akan dimasukkan sebagai "belum". Item company ditanda "Co".</p>`, async (fd) => {
      const month = fd.get('month') + '-01';
      if (S.periods.some((p) => p.month === month)) throw new Error('Bulan ini dah wujud.');
      const p = await q(sb.from('periods').insert({ month, payday: fd.get('payday') || null, income: Number(fd.get('income')) }).select().single());
      const rows = S.items.filter((i) => i.active && !(i.end_date && i.end_date < month)).map((i) => ({ period_id: p.id, item_id: i.id, status: i.paid_by === 'company' ? 'company' : 'pending' }));
      if (rows.length) await q(sb.from('entries').insert(rows));
      S.periodId = p.id; await reload(); toast('Bulan ' + monthLabel(month) + ' dibuka.');
    });
  }

  function periodDialog(p) {
    dialog(`<h2>${monthLabel(p.month)}</h2>
      <label>Tarikh gaji masuk<input name="payday" type="date" value="${p.payday || ''}"></label>
      <label>Pendapatan (RM)<input name="income" type="number" step="0.01" min="0" value="${num(p.income)}" required></label>
      <label>Baki / Saving bulan ni (RM)<input name="leftover" type="number" step="0.01" value="${p.leftover ?? ''}" placeholder="kosong = belum kira"></label>
      <label>Nota<textarea name="notes" rows="2">${esc(p.notes || '')}</textarea></label>
      <label class="check"><input type="checkbox" name="closed" ${p.closed ? 'checked' : ''}> Tutup bulan ini</label>
      <button type="button" class="btn ghost danger sm" id="delPeriod">Padam bulan ini</button>`, async (fd) => {
      await q(sb.from('periods').update({ payday: fd.get('payday') || null, income: Number(fd.get('income')), leftover: nOrNull(fd.get('leftover')), notes: fd.get('notes') || null, closed: fd.get('closed') === 'on' }).eq('id', p.id));
      await reload();
    });
    $('#delPeriod').onclick = async () => {
      if (!confirm(`Padam ${monthLabel(p.month)} berserta semua rekodnya? (Masih ada dalam audit log)`)) return;
      await q(sb.from('periods').delete().eq('id', p.id)); $('#dlg').close(); S.periodId = null; await reload();
    };
  }

  // popup baca nota rekod (dari Jadual penuh), dengan butang Edit
  function noteView(e) {
    if (!e) return;
    const p = S.periods.find((x) => x.id === e.period_id), item = S.items.find((i) => i.id === e.item_id);
    if (!p || !item) return;
    const st = [...STATUS, { k: 'other', label: 'Lain' }].find((x) => x.k === e.status)?.label || 'Belum';
    const amtTxt = e.amount != null && num(e.amount) !== num(item.amount) ? `${amt(e.amount)} <span class="muted small">(asal ${rm(item.amount)})</span>` : amt(e.amount ?? item.amount);
    const d = $('#dlg'), f = $('#dlgForm');
    f.innerHTML = `<h2>${esc(item.name)} · ${monthLabel(p.month)}</h2>
      <p class="small" style="margin:0 0 8px">${esc(st)} · ${amtTxt}</p>
      <div class="note-view">${esc(e.note || '')}</div>
      <div class="dlg-actions"><button class="btn ghost" type="button" id="noteEdit">Edit</button><button class="btn primary" type="button" id="noteClose">Tutup</button></div>`;
    f.oninput = null; f.onsubmit = (ev) => ev.preventDefault();
    $('#noteClose').onclick = () => d.close();
    $('#noteEdit').onclick = () => { d.close(); entryNoteDialog(p, item, e); };
    // klik luar popup (backdrop) = tutup; pendengar dibuang bila tutup supaya dialog borang lain tak terkesan
    d.onclick = (ev) => { if (ev.target !== d) return; const r = d.getBoundingClientRect(); if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) d.close(); };
    d.addEventListener('close', () => { d.onclick = null; }, { once: true });
    d.showModal(); $('#noteClose').focus();
  }

  function entryNoteDialog(p, item, e) {
    dialog(`<h2>${esc(item.name)} · ${monthLabel(p.month)}</h2>
      <label>Status<select name="status">${[{ k: 'pending', label: 'Belum' }, ...STATUS, { k: 'other', label: 'Lain (ikut nota)' }].map((s) => `<option value="${s.k}" ${(e?.status || 'pending') === s.k ? 'selected' : ''}>${s.label}</option>`).join('')}</select></label>
      <label>Amaun sebenar (RM)<input name="amount" type="number" step="0.01" min="0" value="${e?.amount ?? ''}" placeholder="kosong = ${num(item.amount)}"></label>
      <label>Nota<input name="note" value="${esc(e?.note || '')}" maxlength="200"></label>`, async (fd) => {
      await upsertEntry(p.id, item.id, { status: fd.get('status'), amount: nOrNull(fd.get('amount')), note: fd.get('note') || null });
    });
  }

  function transferDialog(p) {
    dialog(`<h2>Pindahan gabung · ${monthLabel(p.month)}</h2>
      <label>Akaun<select name="account_id">${optAccounts('')}</select></label>
      <label>Untuk (item)<input name="label" required placeholder="cth Spotify + iCloud + Shopee"></label>
      <label>Amaun (RM)<input name="amount" type="number" step="0.01" min="0" required></label>`, async (fd) => {
      await q(sb.from('transfers').insert({ period_id: p.id, account_id: fd.get('account_id') || null, label: fd.get('label'), amount: Number(fd.get('amount')) }));
      await reload();
    });
  }

  // ================= MATLAMAT =================
  const PHASES = { 1: ['Fasa 1', 'Bina asas', null, 30], 2: ['Fasa 2', 'Keluarga & aset', 30, 40], 3: ['Fasa 3', 'Kembang & lindungi', 40, 50], 4: ['Fasa 4', 'Sedia bersara', 50, 60] };
  const GOAL_KINDS = { simpanan: 'Simpanan', hutang: 'Langsai hutang', kwsp: 'KWSP', pencapaian: 'Pencapaian' };
  // Simpanan Asas KWSP ikut umur (anggaran, rangka Belanjawanku / RIA)
  const KWSP_BENCH = [[30, 38000], [40, 107000], [50, 217000], [60, 390000]];
  const KWSP_DIV = 0.05; // anggaran dividen konservatif (sejarah ~5-6%)
  // nilai masa depan: baki + caruman bulanan, dividen dikompaun bulanan
  const kwspFv = (saved, monthly, m) => { const r = KWSP_DIV / 12, f = (1 + r) ** m; return round2(saved * f + monthly * (f - 1) / r); };

  const birth = () => S.settings.birthdate || null;
  const ageAt = (iso) => { const b = birth(); if (!b || !iso) return null; const x = new Date(b + 'T00:00:00'), y = new Date(iso + 'T00:00:00'); return y.getFullYear() - x.getFullYear() - (y < new Date(y.getFullYear(), x.getMonth(), x.getDate()) ? 1 : 0); };
  const birthdayAt = (age) => { const b = birth(); return b ? `${Number(b.slice(0, 4)) + age}${b.slice(4)}` : null; };
  const nowPhase = () => { const a = ageAt(todayIso()); return a == null ? 1 : a < 30 ? 1 : a < 40 ? 2 : a < 50 ? 3 : 4; };
  const addMonths = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(1); d.setMonth(d.getMonth() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; };

  // baki pinjaman = baki penyata terakhir − bayaran selepas penyata tu (anggaran, tanpa ujrah baru)
  function loanBal(l) {
    const pays = S.payments.filter((p) => p.loan_id === l.id);
    const bi = pays.findIndex((p) => p.balance_after != null);
    const paid = pays.reduce((s, p) => s + num(p.amount), 0);
    const bal = bi >= 0 ? num(pays[bi].balance_after) - pays.slice(0, bi).reduce((s, p) => s + num(p.amount), 0)
      : (l.original_amount != null ? num(l.original_amount) - paid : null);
    return { pays, bi, paid, bal };
  }

  const addDaysIso = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const NO_INTEREST_RE = /jpa|jabatan perkhidmatan awam/i; // pinjaman tanpa faedah/ujrah

  // jadual ansuran. Bayaran sebelum tarikh mula (cth bayaran awal) tak dikira sebagai ansuran.
  // Beza jadual vs baki < 1 ansuran = ansuran akhir lebih kecil, bukan ujrah.
  function loanSched(l, pays, bal) {
    const mon = num(l.monthly);
    const inst = l.start_date ? pays.filter((p) => p.paid_on >= l.start_date) : pays;
    const totalInst = l.start_date && l.end_date ? monthsBetween(l.start_date, l.end_date) + 1 : null;
    const done = bal != null && bal <= 0;
    const leftSched = done ? 0 : totalInst != null ? Math.max(0, totalInst - inst.length) : null;
    const leftBal = done ? 0 : bal != null && mon > 0 ? Math.ceil(round2(bal / mon)) : null;
    const gap = !done && leftSched && bal != null && mon > 0 ? round2(leftSched * mon - bal) : null;
    const lastInst = gap != null && gap > 0 && (gap < mon || NO_INTEREST_RE.test(`${l.name} ${l.provider || ''}`)) ? round2(bal - (leftBal - 1) * mon) : null;
    const extra = gap != null && gap > 0 && lastInst == null ? gap : null;
    return { mon, inst, totalInst, done, leftSched, leftBal, lastInst, extra };
  }

  // dah tick ✓ dalam tab Rekod untuk bulan ym (YYYY-MM)? Item dipadankan ikut nama pinjaman (cth item "PTPTN" ↔ pinjaman "PTPTN")
  function rekodPaid(l, ym) {
    const key = String(l.name || '').trim().toLowerCase();
    const p = key && S.periods.find((x) => x.month.slice(0, 7) === ym);
    if (!p) return false;
    const its = S.items.filter((i) => String(i.name || '').trim().toLowerCase() === key);
    return S.entries.some((e) => e.period_id === p.id && e.status === 'done' && its.some((i) => i.id === e.item_id));
  }

  // Ringkasan: bayaran pertama (tempoh 30 hari dari tarikh mula) + bayaran bulan semasa belum direkod
  function loanNudge() {
    const today = todayIso(), month = today.slice(0, 7);
    return S.loans.filter((l) => l.active && num(l.monthly) > 0 && l.start_date).map((l) => {
      const { pays, bal } = loanBal(l);
      const sc = loanSched(l, pays, bal);
      if (sc.done || (l.end_date && today > l.end_date && !(bal > 0))) return '';
      const name = esc(l.name), btn = `<button class="btn sm" data-nudge-pay="${l.id}">＋ Bayaran</button>`;
      const risk = NO_INTEREST_RE.test(`${l.name} ${l.provider || ''}`) ? ' Lewat lebih 30 hari: diskaun boleh ditarik balik dan jumlah pinjaman asal penuh boleh dituntut.' : '';
      if (!sc.inst.length) {
        const due = addDaysIso(l.start_date, 30), dTo = Math.round((new Date(due + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000);
        if (today < l.start_date && monthsBetween(today, l.start_date) > 1) return '';
        const when = dTo < 0 ? `lewat ${-dTo} hari` : dTo === 0 ? 'hari ini' : `${dTo} hari lagi`;
        const sd = new Date(l.start_date + 'T00:00:00'), pay1 = isoOf(paydayIn(sd.getFullYear(), sd.getMonth()));
        const plan = pay1 >= l.start_date && pay1 <= due ? ` Gaji masuk ~${fmtDate(pay1)}, bayar terus lepas tu.` : '';
        return `<div class="alert ${today >= pay1 || dTo <= 3 ? 'bad' : 'warn'} row payday-bar"><span class="grow"><b>${name}: bayaran pertama ${amt(l.monthly)}</b> mula ${fmtDate(l.start_date)}, mesti masuk sebelum <b>${fmtDate(due)}</b> (${when}).${plan}${risk}</span>${btn}</div>`;
      }
      // ansuran dibayar lepas gaji masuk (minggu ke-4). Sebelum hari gaji bulan ni, yang patut dah dibayar = ansuran bulan lepas.
      const now = new Date(today + 'T00:00:00'), payThis = paydayIn(now.getFullYear(), now.getMonth());
      const due = now >= payThis ? month : isoOf(new Date(now.getFullYear(), now.getMonth() - 1, 1)).slice(0, 7);
      if (due < l.start_date.slice(0, 7) || (l.end_date && due > l.end_date.slice(0, 7)) || pays.some((p) => p.paid_on.slice(0, 7) === due) || rekodPaid(l, due)) return '';
      const owe = amt(sc.lastInst != null && sc.leftBal === 1 ? sc.lastInst : l.monthly);
      if (due === month) return `<div class="alert warn row payday-bar"><span class="grow"><b>${name}: ansuran ${monthLabel(due + '-01')} (${owe})</b> gaji dah masuk ~${fmtDate(isoOf(payThis))}, bayar sebelum hujung bulan.${risk}</span>${btn}</div>`;
      return `<div class="alert bad row payday-bar"><span class="grow"><b>${name}: ansuran ${monthLabel(due + '-01')} tiada rekod</b> (${owe}). Kalau dah bayar, rekod dengan tarikh sebenar. Kalau belum, bayar segera.${risk}</span>${btn}</div>`;
    }).join('');
  }

  // kemajuan satu matlamat: { saved, target, monthly, need, eta, tone, status }
  function goalCalc(g) {
    const after = (m) => !g.balance_as_of || m > g.balance_as_of;
    let saved = num(g.opening_balance), target = g.target_amount == null ? null : num(g.target_amount), monthly = 0, date = g.target_date, src = '';
    if (g.kind === 'simpanan') {
      const it = S.items.find((i) => i.id === g.item_id);
      if (it) {
        monthly = it.active ? num(it.amount) : 0; src = it.name;
        for (const e of S.entries) {
          if (e.item_id !== it.id || e.status !== 'done') continue;
          const p = S.periods.find((x) => x.id === e.period_id);
          if (p && after(p.month)) saved += e.amount != null ? num(e.amount) : num(it.amount);
        }
      }
    } else if (g.kind === 'kwsp') {
      for (const s of S.payslips) if (after(s.month)) saved += num(s.epf) + num(s.epf_employer);
      monthly = S.payslips[0] ? num(S.payslips[0].epf) + num(S.payslips[0].epf_employer) : 0; src = 'slip gaji';
    } else if (g.kind === 'hutang') {
      const l = S.loans.find((x) => x.id === g.loan_id);
      if (!l || l.original_amount == null) return { g, tone: 'muted', status: 'Maklumat belum ada', info: l ? `Isi jumlah & bayaran bulanan ${esc(l.name)} dalam tab Pinjaman.` : 'Pinjaman belum dipautkan.' };
      const { bal } = loanBal(l);
      target = num(l.original_amount); monthly = num(l.monthly); date = date || l.end_date;
      if (bal <= 0) return { g, saved: target, target, date, tone: 'good', status: 'Langsai', pct: 100 };
      saved = round2(target - bal);
      const late = l.end_date && date && l.end_date > date;
      return { g, saved, target, monthly, date, pct: saved / target * 100, tone: late ? 'warn' : 'good',
        status: late ? 'Lewat dari sasaran' : 'Ikut jadual', info: `Baki ${rm(bal)} · ${rm(monthly)}/bulan · tamat ${fmtDate(l.end_date)}` };
    } else {
      if (g.done_on) return { g, tone: 'good', status: 'Dicapai ' + fmtDate(g.done_on) };
      return { g, date, tone: 'muted', status: 'Belum' };
    }
    saved = round2(saved);
    if (g.done_on || (target != null && saved >= target)) return { g, saved, target, monthly, src, date, pct: 100, tone: 'good', status: g.done_on ? 'Dicapai ' + fmtDate(g.done_on) : 'Sasaran dicapai' };
    if (target == null) return { g, saved, monthly, src, date, tone: 'muted', status: 'Tiada sasaran amaun' };
    if (g.kind === 'kwsp' && date) {
      const m = Math.max(1, monthsBetween(todayIso(), date)), r = KWSP_DIV / 12, f = (1 + r) ** m;
      const proj = kwspFv(saved, monthly, m), need = Math.max(0, round2((target - saved * f) * r / (f - 1)));
      const ok = proj >= target;
      return { g, saved, target, monthly, src, date, need, pct: saved / target * 100, tone: ok ? 'good' : 'warn', status: ok ? 'Ikut jadual' : 'Lewat',
        info: `Unjuran ${fmtDate(date)}: <b class="${ok ? 'good' : 'warn'}">${rm(proj)}</b> <span class="muted">(dividen ${KWSP_DIV * 100}%)</span>` };
    }
    const remaining = round2(target - saved);
    const mLeft = date ? Math.max(1, monthsBetween(todayIso(), date)) : null;
    const need = mLeft ? round2(remaining / mLeft) : null;
    const eta = monthly > 0 ? addMonths(todayIso(), Math.ceil(remaining / monthly)) : null;
    const future = g.phase > nowPhase();
    const tone = need == null ? (monthly > 0 ? 'good' : 'muted') : monthly >= need - 0.5 ? 'good' : monthly > 0 ? 'warn' : future ? 'muted' : 'bad';
    const status = tone === 'good' ? 'Ikut jadual' : tone === 'warn' ? 'Lewat' : future ? 'Belum mula' : 'Tiada caruman';
    return { g, saved, target, monthly, src, date, remaining, need, eta, pct: saved / target * 100, tone, status };
  }

  function renderGoals(v) {
    const age = ageAt(todayIso()), np = nowPhase();
    const calcs = S.goals.map(goalCalc);
    // keperluan fasa semasa: item dikongsi (cth kecemasan 3 & 6 bulan) dikira sekali, ambil keperluan tertinggi
    const cur = calcs.filter((c) => c.g.phase === np && c.need != null && c.g.kind === 'simpanan');
    const byItem = {};
    for (const c of cur) { const k = c.g.item_id || c.g.id; byItem[k] = Math.max(byItem[k] || 0, c.need); }
    const needNow = round2(Object.values(byItem).reduce((s, n) => s + n, 0));
    const haveNow = round2([...new Set(cur.map((c) => c.g.item_id).filter(Boolean))].reduce((s, id) => { const it = S.items.find((i) => i.id === id); return s + (it?.active ? num(it.amount) : 0); }, 0));
    const invest = round2(activeSelfItems().filter((i) => i.bucket === 'invest').reduce((s, i) => s + num(i.amount), 0));
    const late = calcs.filter((c) => c.g.phase === np && (c.tone === 'warn' || c.tone === 'bad'));

    const card = (c) => {
      const g = c.g, ad = c.date ? ageAt(c.date) : null;
      return `<div class="card goal ${c.tone}">
        <div class="card-h"><h3>${g.priority ? `<span class="prio">#${g.priority}</span>` : ''}${esc(g.name)}</h3><span class="tag ${c.tone}">${esc(c.status)}</span></div>
        ${c.target != null ? `<div class="row"><b class="grow">${amt(c.saved)} <span class="muted small">/ ${amt(c.target)}</span></b><span class="small muted">${Math.floor(Math.min(100, c.pct || 0))}%</span></div>
          <div class="bar"><i class="${c.tone === 'warn' || c.tone === 'bad' ? 'warn' : ''}" data-w="${Math.min(100, c.pct || 0)}"></i></div>` : ''}
        <div class="small goal-meta">
          ${c.date ? `<span>Sasaran <b>${fmtDate(c.date)}</b>${ad != null ? ` · umur ${ad}` : ''}</span>` : '<span class="muted">Tiada tarikh sasaran</span>'}
          ${g.kind === 'simpanan' || g.kind === 'kwsp' ? `<span>Caruman ${c.monthly ? `<b>${rm(c.monthly)}</b>/bulan${c.src ? ` (${esc(c.src)})` : ''}` : '<b>tiada</b>'}</span>` : ''}
          ${c.need != null ? `<span>Perlu <b class="${c.tone === 'muted' ? '' : c.tone}">${rm(c.need)}</b>/bulan untuk capai tepat masa</span>` : ''}
          ${c.eta && c.tone !== 'good' ? `<span>Ikut kadar sekarang siap <b>${monthLabel(c.eta)}</b>${ageAt(c.eta) != null ? ` (umur ${ageAt(c.eta)})` : ''}</span>` : ''}
          ${c.info ? `<span>${c.info}</span>` : ''}
          ${g.kind === 'kwsp' && c.saved != null ? kwspBench(c) : ''}
        </div>
        ${g.notes ? `<details class="note"><summary>Nota</summary><div>${esc(g.notes)}</div></details>` : ''}
        <div class="row" style="margin-top:8px"><button class="btn ghost sm" data-edit-goal="${g.id}">Edit</button>
          ${g.kind === 'pencapaian' && !g.done_on ? `<button class="btn sm" data-done-goal="${g.id}">Tanda dicapai</button>` : ''}</div>
      </div>`;
    };

    v.innerHTML = `
      <div class="card">
        <div class="card-h"><h2>Pelan hidup</h2>${age != null ? `<span class="muted small">Umur ${age} · ${PHASES[np][0]} sekarang</span>` : ''}</div>
        ${!birth() ? '<p class="warn small">Tarikh lahir belum ditetapkan, jadi umur & fasa tak dapat dikira.</p>' : ''}
        <div class="phases">${Object.entries(PHASES).map(([k, [n, t, a, b]]) => `<div class="ph ${Number(k) === np ? 'on' : Number(k) < np ? 'past' : ''}"><b>${n}</b><span>${a == null ? `${age ?? ''}→${b}` : `${a}an`}</span><span class="small">${t}</span></div>`).join('')}</div>
        ${needNow ? `<p class="small" style="margin-top:12px">${PHASES[np][0]} perlu <b>${rm(needNow)}</b>/bulan untuk capai semua sasaran tepat masa. Caruman sekarang <b class="${haveNow >= needNow ? 'good' : 'warn'}">${rm(haveNow)}</b>/bulan (pot Invest ${rm(invest)}).
          ${haveNow < needNow ? 'Tak cukup untuk semua serentak: ikut keutamaan #1 dulu, dan bila satu siap, pindahkan carumannya ke yang seterusnya.' : ''}</p>` : ''}
        ${late.length ? `<p class="small warn">${late.length} matlamat ${PHASES[np][0]} lewat: ${late.map((c) => esc(c.g.name)).join(', ')}.</p>` : ''}
        <div class="row" style="margin-top:8px"><button class="btn primary sm" id="addGoal">＋ Matlamat</button><span class="muted small">Angka anggaran, ubah bila-bila masa (Edit).</span></div>
      </div>
      ${Object.entries(PHASES).map(([k, [n, t, a, b]]) => {
        const list = calcs.filter((c) => c.g.phase === Number(k)).sort((x, y) => (!!x.g.done_on - !!y.g.done_on) || x.g.priority - y.g.priority || x.g.sort - y.g.sort);
        const from = a == null ? null : birthdayAt(a), to = birthdayAt(b);
        return `<section class="phase-sec">
          <h2>${n} · ${t} <span class="muted small">${a == null ? `sekarang → umur ${b}` : `umur ${a}–${b - 1}`}${to ? ` · ${from ? from.slice(0, 4) : 'kini'}–${to.slice(0, 4)}` : ''}</span></h2>
          <div class="grid g2">${list.map(card).join('') || '<div class="card muted small">Tiada matlamat.</div>'}</div>
        </section>`;
      }).join('')}`;
    $$('.bar > i', v).forEach((i) => { i.style.width = i.dataset.w + '%'; });
    $('#addGoal').onclick = () => goalDialog(null);
    $$('[data-edit-goal]', v).forEach((b) => (b.onclick = () => goalDialog(S.goals.find((g) => g.id === b.dataset.editGoal))));
    $$('[data-done-goal]', v).forEach((b) => (b.onclick = async () => { await q(sb.from('goals').update({ done_on: todayIso() }).eq('id', b.dataset.doneGoal)); await reload(); toast('Tahniah, matlamat dicapai.'); }));
  }

  // KWSP: unjuran ke penanda aras umur seterusnya (caruman sekarang, tanpa dividen)
  function kwspBench(c) {
    const age = ageAt(todayIso()); if (age == null) return '';
    const nb = KWSP_BENCH.find(([a]) => a > age); if (!nb) return '';
    const at = birthdayAt(nb[0]), proj = kwspFv(c.saved, c.monthly, Math.max(0, monthsBetween(todayIso(), at)));
    return `<span>Penanda aras umur ${nb[0]}: <b>${rm(nb[1])}</b> · unjuran ${fmtDate(at)}: <b class="${proj >= nb[1] ? 'good' : 'warn'}">${rm(proj)}</b></span>
      ${!num(c.g.opening_balance) ? '<span class="muted">Terkumpul = caruman dalam slip gaji sahaja. Isi baki i-Akaun sebenar (Edit) untuk angka tepat.</span>' : ''}`;
  }

  function goalDialog(gl) {
    const g = gl || { name: '', phase: nowPhase(), kind: 'simpanan', target_amount: '', target_date: '', item_id: '', loan_id: '', opening_balance: 0, balance_as_of: '', priority: 0, notes: '', sort: (S.goals.at(-1)?.sort || 0) + 1 };
    const invItems = S.items.filter((i) => i.bucket === 'invest' && (i.active || i.id === g.item_id));
    dialog(`<h2>${gl ? 'Edit matlamat' : 'Matlamat baru'}</h2>
      <label>Nama<input name="name" value="${esc(g.name)}" required maxlength="60"></label>
      <div class="grid g2"><label>Fasa<select name="phase">${Object.entries(PHASES).map(([k, [n, t]]) => `<option value="${k}" ${Number(g.phase) === Number(k) ? 'selected' : ''}>${n} · ${t}</option>`).join('')}</select></label>
        <label>Jenis<select name="kind">${Object.entries(GOAL_KINDS).map(([k, l]) => `<option value="${k}" ${g.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <div class="grid g2"><label>Sasaran (RM)<input name="target_amount" type="number" step="0.01" min="0" value="${g.target_amount ?? ''}"></label>
        <label>Tarikh sasaran<input name="target_date" type="date" value="${g.target_date || ''}"></label></div>
      <label>Item caruman (Simpanan)<select name="item_id"><option value="">— tiada —</option>${invItems.map((i) => `<option value="${i.id}" ${i.id === g.item_id ? 'selected' : ''}>${esc(i.name)} · ${rm(i.amount)}</option>`).join('')}</select></label>
      <label>Pinjaman (Langsai hutang)<select name="loan_id"><option value="">— tiada —</option>${S.loans.map((l) => `<option value="${l.id}" ${l.id === g.loan_id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
      <div class="grid g2"><label>Baki sedia ada (RM)<input name="opening_balance" type="number" step="0.01" min="0" value="${num(g.opening_balance)}"><span class="muted small">Cth simpanan lama / baki i-Akaun</span></label>
        <label>Baki pada tarikh<input name="balance_as_of" type="date" value="${g.balance_as_of || ''}"><span class="muted small">Caruman selepas tarikh ini ditambah</span></label></div>
      <div class="grid g2"><label>Keutamaan (1 = dulu)<input name="priority" type="number" min="0" value="${num(g.priority)}"></label>
        <label>Tarikh dicapai<input name="done_on" type="date" value="${g.done_on || ''}"></label></div>
      <label>Nota<input name="notes" value="${esc(g.notes || '')}" maxlength="300"></label>
      ${gl ? '<button type="button" class="btn ghost danger sm" id="delGoal">Padam matlamat</button>' : ''}`, async (fd) => {
      const kind = fd.get('kind');
      const row = { name: fd.get('name').trim(), phase: Number(fd.get('phase')), kind, target_amount: nOrNull(fd.get('target_amount')), target_date: fd.get('target_date') || null,
        item_id: kind === 'simpanan' ? (fd.get('item_id') || null) : null, loan_id: kind === 'hutang' ? (fd.get('loan_id') || null) : null,
        opening_balance: num(fd.get('opening_balance')), balance_as_of: fd.get('balance_as_of') || null, priority: Number(fd.get('priority')) || 0,
        done_on: fd.get('done_on') || null, notes: fd.get('notes') || null, sort: g.sort };
      if (gl) await q(sb.from('goals').update(row).eq('id', gl.id)); else await q(sb.from('goals').insert(row));
      await reload(); toast('Matlamat disimpan.');
    });
    if (gl) $('#delGoal').onclick = async () => {
      if (!confirm(`Padam matlamat "${gl.name}"? (Masih ada dalam audit log)`)) return;
      await q(sb.from('goals').delete().eq('id', gl.id)); $('#dlg').close(); await reload();
    };
  }

  // ================= ITEM =================
  function renderItems(v) {
    const f = S.itemFilter || 'all', fk = S.itemKind || 'all';
    const tot = (list) => round2(list.filter((i) => i.active && i.paid_by === 'self').reduce((s, i) => s + num(i.amount), 0));
    const inB = (k) => S.items.filter((i) => k === 'all' || i.bucket === k);
    const inK = (list) => list.filter((i) => fk === 'all' || i.kind === fk || (fk === 'none' && !KINDS[i.kind]));
    const rows = (f === 'invest' ? inK(inB('invest')) : inB(f)).sort(itemOrder);
    const pill = (attr, k, label, list, on) => `<button class="pill ${on ? 'on' : ''}" ${attr}="${k}">${label} <span class="small">${list.filter((i) => i.active).length} · ${rm(tot(list))}</span></button>`;
    const inv = inB('invest');
    v.innerHTML = `<div class="card">
      <div class="card-h"><h2>Item bajet bulanan</h2><button class="btn primary sm" id="addItem">＋ Item</button></div>
      <div class="pills">${pill('data-f', 'all', 'Semua', S.items, f === 'all')}${Object.entries(BUCKETS).map(([k, l]) => pill('data-f', k, l, inB(k), f === k)).join('')}</div>
      ${f === 'invest' ? `<div class="pills sub">${pill('data-k', 'all', 'Semua jenis', inv, fk === 'all')}${Object.entries(KINDS).map(([k, l]) => pill('data-k', k, l, inv.filter((i) => i.kind === k), fk === k)).join('')}
        ${inv.some((i) => !KINDS[i.kind]) ? pill('data-k', 'none', 'Belum ditanda', inv.filter((i) => !KINDS[i.kind]), fk === 'none') : ''}</div>` : ''}
      <div class="tbl-wrap"><table><thead><tr><th>Item</th><th>Kategori</th><th>Akaun</th><th class="r">Amaun</th><th>Bayar oleh</th><th>Rujukan</th><th></th></tr></thead><tbody>
        ${rows.map((i, idx) => `<tr class="${i.active ? '' : 'inactive'}"><td><b>${esc(i.name)}</b>${i.end_date ? endBadge(i) : ''}${i.notes ? `<details class="note"><summary>Nota</summary><div>${esc(i.notes)}</div></details>` : ''}</td><td>${BUCKETS[i.bucket]}${i.bucket === 'invest' && i.kind ? `<div class="muted small">${KINDS[i.kind]}</div>` : ''}</td>
          <td><span class="dot" style="--acct:${esc(acct(i.account_id)?.color || '#999')}"></span>${esc(acct(i.account_id)?.code || '—')}</td>
          <td class="r">${amt(i.amount)}</td><td>${i.paid_by === 'company' ? 'Company' : 'Sendiri'}</td><td class="small"><span class="amt">${esc(i.ref_no || '')}</span></td>
          <td class="r"><button class="btn ghost sm" data-move-item="${i.id}" data-dir="-1" title="Naik" aria-label="Naik ${esc(i.name)}" ${idx === 0 ? 'disabled' : ''}>↑</button><button class="btn ghost sm" data-move-item="${i.id}" data-dir="1" title="Turun" aria-label="Turun ${esc(i.name)}" ${idx === rows.length - 1 ? 'disabled' : ''}>↓</button>
            <button class="btn ghost sm" data-edit="${i.id}">Edit</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">Tiada item.</td></tr>'}
      </tbody></table></div></div>`;
    $$('[data-f]', v).forEach((b) => (b.onclick = () => { S.itemFilter = b.dataset.f; S.itemKind = 'all'; renderItems(v); }));
    $$('[data-k]', v).forEach((b) => (b.onclick = () => { S.itemKind = b.dataset.k; renderItems(v); }));
    // telefon: pill aktif mungkin di luar skrin (baris boleh swipe), tarik ke tengah
    $$('.pills', v).forEach((row) => { const on = $('.pill.on', row); if (on && row.scrollWidth > row.clientWidth) row.scrollLeft = on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2; });
    // item baru ikut tapisan semasa
    $('#addItem').onclick = () => itemDialog(null, f !== 'all' ? { bucket: f, kind: f === 'invest' && KINDS[fk] ? fk : null } : undefined);
    $$('[data-edit]', v).forEach((b) => (b.onclick = () => itemDialog(S.items.find((i) => i.id === b.dataset.edit))));
    $$('[data-move-item]', v).forEach((b) => (b.onclick = () => moveItem(b.dataset.moveItem, Number(b.dataset.dir), rows)));
  }

  // susunan item: aktif dulu, kemudian sort, nama (susunan sama tetap stabil)
  const itemOrder = (a, b) => (b.active - a.active) || a.sort - b.sort || a.name.localeCompare(b.name);

  // tukar dengan jiran yg NAMPAK dalam tapisan semasa, kemudian nomborkan semula semua item 1..n
  async function moveItem(id, dir, visible) {
    const i = visible.findIndex((x) => x.id === id), other = visible[i + dir];
    if (i < 0 || !other) return;
    const all = S.items.slice().sort(itemOrder);
    const a = all.findIndex((x) => x.id === id), b = all.findIndex((x) => x.id === other.id);
    [all[a], all[b]] = [all[b], all[a]];
    const changed = all.map((x, k) => ({ x, sort: k + 1 })).filter(({ x, sort }) => x.sort !== sort);
    await Promise.all(changed.map(({ x, sort }) => q(sb.from('items').update({ sort }).eq('id', x.id))));
    await reload();
  }

  // bulan bil yg tinggal hingga tarikh tamat (negatif = dah tamat)
  const monthsLeft = (end) => (end < todayIso() ? -1 : monthsBetween(todayIso(), end));
  const endBadge = (i) => { const l = monthsLeft(i.end_date); return `<div class="small ${l < 0 ? 'bad' : l <= 3 ? 'warn' : 'muted'}">Tamat ${fmtDate(i.end_date)} · ${l < 0 ? 'dah tamat' : l + ' bulan lagi'}</div>`; };

  function itemDialog(it, prefill) {
    const i = it || { name: '', amount: 0, bucket: 'komitmen', account_id: '', paid_by: 'self', ref_no: '', notes: '', sort: (S.items.at(-1)?.sort || 0) + 1, active: true, wi_floor: 0, ...prefill };
    dialog(`<h2>${it ? 'Edit item' : 'Item baru'}</h2>
      <label>Nama<input name="name" value="${esc(i.name)}" required maxlength="60"></label>
      <div class="grid g2"><label>Amaun (RM)<input name="amount" type="number" step="0.01" min="0" value="${num(i.amount)}" required></label>
        <label>Kategori<select name="bucket">${Object.entries(BUCKETS).map(([k, l]) => `<option value="${k}" ${i.bucket === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <label>Jenis (untuk Invest)<select name="kind"><option value="">—</option>${Object.entries(KINDS).map(([k, l]) => `<option value="${k}" ${i.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <div class="grid g2"><label>Akaun<select name="account_id">${optAccounts(i.account_id)}</select></label>
        <label>Bayar oleh<select name="paid_by"><option value="self" ${i.paid_by === 'self' ? 'selected' : ''}>Sendiri</option><option value="company" ${i.paid_by === 'company' ? 'selected' : ''}>Company</option></select></label></div>
      <label>No. rujukan / akaun<input name="ref_no" value="${esc(i.ref_no || '')}" maxlength="60"></label>
      <label>Nota<input name="notes" value="${esc(i.notes || '')}" maxlength="200"></label>
      <label>Tarikh tamat (pilihan)<input name="end_date" type="date" value="${i.end_date || ''}"><span class="muted small">Untuk kontrak / ansuran: kira bulan tinggal & peringatan</span></label>
      <div class="grid g2"><label>Susunan<input name="sort" type="number" value="${i.sort}"></label>
        <label class="check"><input type="checkbox" name="active" ${i.active ? 'checked' : ''}> Aktif</label></div>`, async (fd) => {
      const row = { name: fd.get('name').trim(), amount: Number(fd.get('amount')), bucket: fd.get('bucket'), kind: fd.get('bucket') === 'invest' ? (fd.get('kind') || null) : null, account_id: fd.get('account_id') || null,
        paid_by: fd.get('paid_by'), ref_no: fd.get('ref_no') || null, notes: fd.get('notes') || null, end_date: fd.get('end_date') || null, sort: Number(fd.get('sort')) || 0, active: fd.get('active') === 'on',
        wi_floor: fd.get('bucket') === 'invest' ? num(i.wi_floor) : 0 };
      // rekod lama tanpa amaun khusus ikut amaun semasa item; kunci dulu supaya sejarah tak berubah
      if (it && num(it.amount) !== row.amount) await q(sb.from('entries').update({ amount: num(it.amount) }).eq('item_id', it.id).is('amount', null));
      if (it) await q(sb.from('items').update(row).eq('id', it.id)); else await q(sb.from('items').insert(row));
      await reload(); toast('Item disimpan.');
    });
  }

  // ================= WHAT IF =================
  // Invest diagih ikut PEMBERAT 0-5 (wi_weight): amaun = pemberat item / jumlah pemberat SEMUA item x jumlah Invest.
  // (wi_locked kekal dalam DB tapi tiada UI lagi — semua item ikut pemberat.) wi_floor = had keras:
  // item yang jatuh bawah had dikunci kat had, baki diagih semula ikut pemberat item lain (water-filling).
  function allocateInvest(total) {
    const inv = activeSelfItems().filter((i) => i.bucket === 'invest');
    const locked = inv.filter((i) => i.wi_locked);
    const lockedSum = round2(locked.reduce((s, i) => s + num(i.amount), 0));
    const pool = inv.filter((i) => !i.wi_locked).map((i) => ({ item: i, w: Math.max(0, num(i.wi_weight ?? 5)), floor: num(i.wi_floor), clamped: false, newAmount: 0 }));
    const floorTotal = round2(pool.reduce((s, p) => s + p.floor, 0));
    const poolTarget = round2(total - lockedSum);
    const shortfall = Math.max(0, round2(floorTotal - poolTarget));
    const feasible = Math.max(poolTarget, floorTotal);
    for (let guard = pool.length + 1; guard > 0; guard--) {
      const clampedSum = pool.filter((p) => p.clamped).reduce((s, p) => s + p.floor, 0);
      const free = pool.filter((p) => !p.clamped);
      if (!free.length) break;
      const freeTarget = feasible - clampedSum;
      const freeW = free.reduce((s, p) => s + p.w, 0);
      let newly = false;
      free.forEach((p) => {
        const na = freeW > 0 ? p.w / freeW * freeTarget : 0;
        if (na < p.floor - 0.005) { p.clamped = true; p.newAmount = p.floor; newly = true; } else p.newAmount = na;
      });
      if (!newly) break;
    }
    pool.forEach((p) => (p.newAmount = round2(p.newAmount)));
    // sen yang hilang sebab bundar -> item tak kena had dengan pemberat tertinggi, supaya jumlah tepat
    const free = pool.filter((p) => !p.clamped && p.w > 0).sort((a, b) => b.w - a.w || num(b.item.amount) - num(a.item.amount));
    const diff = round2(feasible - pool.reduce((s, p) => s + p.newAmount, 0));
    if (free.length && diff) free[0].newAmount = round2(free[0].newAmount + diff);
    const unallocated = free.length ? 0 : Math.max(0, round2(feasible - floorTotal));
    const weightTotal = pool.reduce((s, p) => s + p.w, 0);
    const rows = [...pool.map((p) => ({ item: p.item, weight: p.w, locked: false, floored: p.clamped && p.floor > 0, newAmount: p.newAmount })),
      ...locked.map((i) => ({ item: i, weight: null, locked: true, floored: false, newAmount: num(i.amount) }))];
    return { rows, lockedSum, weightTotal, shortfall, unallocated, poolTarget };
  }

  function simulateWhatIf(amount) {
    const items = activeSelfItems();
    const inv = items.filter((i) => i.bucket === 'invest');
    const komitmenOld = round2(items.filter((i) => i.bucket === 'komitmen').reduce((s, i) => s + num(i.amount), 0));
    const investOld = round2(inv.reduce((s, i) => s + num(i.amount), 0));
    const al = allocateInvest(round2(investOld - amount));
    const cuts = al.rows.map((r) => ({ ...r, oldAmount: num(r.item.amount), cut: round2(num(r.item.amount) - r.newAmount) }));
    const investNew = round2(cuts.reduce((s, c) => s + c.newAmount, 0));
    return { cuts, shortfall: al.shortfall, unallocated: al.unallocated, weightTotal: al.weightTotal, komitmenOld, komitmenNew: round2(komitmenOld + amount), investOld, investNew };
  }

  // tukar amaun beberapa item; bekukan dulu entri lama (amount null) supaya sejarah bulan lepas tak ikut amaun baru.
  // Kecuali entri "belum" dalam bulan terbuka terkini — itu patut ikut amaun baru.
  async function setItemAmounts(changes) {
    const open = S.periods[0] && !S.periods[0].closed ? S.periods[0] : null;
    for (const { item, newAmount } of changes) {
      if (round2(num(item.amount)) === round2(newAmount)) continue;
      const frz = S.entries.filter((e) => e.item_id === item.id && e.amount == null && !(open && e.period_id === open.id && e.status === 'pending'));
      await Promise.all(frz.map((e) => q(sb.from('entries').update({ amount: num(item.amount) }).eq('id', e.id))));
      await q(sb.from('items').update({ amount: round2(newAmount) }).eq('id', item.id));
    }
  }

  // ===== Pelan 70/20/10 vs Realiti =====
  // Pelan = % peraturan x gaji bersih slip. Realiti = amaun item semasa + amaun sebenar Rekod bulan tu (slip terkini), atau rekod bulan tu sahaja (slip lama).
  // Komitmen (bil tetap) & Self Reward kekal; hanya Invest boleh dilaras ikut pemberat ke pelan.
  function planVsReality(net, month) {
    const sp = split();
    const isLatest = !month || month === S.payslips[0]?.month;
    const p = isLatest ? (S.periods.find((x) => x.month === (month || S.payslips[0]?.month)) || S.periods[0] || null) : S.periods.find((x) => x.month === month);
    const amtOf = (i) => { const e = p && S.entries.find((x) => x.period_id === p.id && x.item_id === i.id); return num(e ? (e.amount ?? i.amount) : i.amount); };
    const items = !isLatest && p ? S.items.filter((i) => i.paid_by === 'self' && S.entries.some((e) => e.period_id === p.id && e.item_id === i.id)) : activeSelfItems();
    const sumOf = (list, f = amtOf) => round2(list.reduce((s, i) => s + f(i), 0));
    const buckets = Object.keys(BUCKETS).map((k) => {
      const plan = round2(net * num(sp[k]) / 100), real = sumOf(items.filter((i) => i.bucket === k));
      return { k, pct: num(sp[k]), plan, real, gap: round2(real - plan) };
    });
    const totalReal = round2(buckets.reduce((s, b) => s + b.real, 0));
    const investPlan = buckets.find((b) => b.k === 'invest')?.plan || 0;
    const al = isLatest ? allocateInvest(investPlan) : null;
    const newAmt = new Map((al?.rows || []).map((r) => [r.item.id, r.newAmount]));
    const after = (i) => (newAmt.has(i.id) ? newAmt.get(i.id) : amtOf(i));
    const accts = [...S.accounts, null].map((a) => {
      const its = items.filter((i) => (i.account_id || null) === (a?.id || null));
      return { a, real: sumOf(its), after: sumOf(its, after) };
    }).filter((x) => x.real || x.after);
    const changes = (al?.rows || []).filter((r) => round2(r.newAmount) !== round2(num(r.item.amount)));
    const canAdjust = isLatest && changes.length > 0 && !(al.shortfall > 0 || al.unallocated > 0);
    return { net, month, buckets, totalReal, left: round2(net - totalReal), leftAfter: round2(net - accts.reduce((s, x) => s + x.after, 0)), accts, changes, canAdjust, investPlan, hist: !isLatest && !!p, isLatest };
  }

  function pvrHtml(pv) {
    const beza = (b) => {
      if (b.k === 'invest') return b.gap >= 0 ? `<span class="good">+${rm(b.gap)}</span>` : `<span class="warn">kurang ${rm(-b.gap)}</span>`;
      return b.gap <= 0 ? `<span class="good">ruang ${rm(-b.gap)}</span>` : `<span class="warn">lebih ${rm(b.gap)}</span>`;
    };
    return `<p class="small">Gaji bersih${pv.month ? ` ${monthLabel(pv.month)}` : ''}: <b>${rm(pv.net)}</b>${pv.hist ? ' · realiti = rekod bulan tu' : ''}</p>
      <div class="tbl-wrap"><table><thead><tr><th>Bucket</th><th class="r">Pelan</th><th class="r">Realiti</th><th class="r">Beza</th></tr></thead><tbody>
        ${pv.buckets.map((b) => `<tr><td><b>${BUCKETS[b.k]}</b> <span class="muted small">${b.pct}%</span></td><td class="r">${amt(b.plan)}</td><td class="r">${amt(b.real)}</td><td class="r small">${beza(b)}</td></tr>`).join('')}
        <tr><td><b>${pv.left >= 0 ? 'Belum diagih' : 'Defisit'}</b></td><td class="r muted">—</td><td class="r ${pv.left < 0 ? 'bad' : ''}">${amt(pv.left)}</td><td></td></tr>
      </tbody></table></div>
      <div class="tbl-wrap"><table><thead><tr><th>Pindahan per akaun</th><th class="r">Realiti</th>${pv.canAdjust ? '<th class="r">Lepas laras Invest</th>' : ''}</tr></thead><tbody>
        ${pv.accts.map((x) => `<tr><td><span class="dot" style="--acct:${esc(x.a?.color || '#999')}"></span>${esc(x.a ? `${x.a.code} · ${x.a.role || ''}` : 'Tiada akaun')}</td><td class="r">${amt(x.real)}</td>${pv.canAdjust ? `<td class="r ${round2(x.after) !== round2(x.real) ? '' : 'muted'}"><b>${amt(x.after)}</b></td>` : ''}</tr>`).join('')}
        ${pv.canAdjust ? `<tr><td class="muted">Belum diagih</td><td class="r">${amt(pv.left)}</td><td class="r">${amt(pv.leftAfter)}</td></tr>` : ''}
      </tbody></table></div>
      ${pv.canAdjust ? `<details class="note"><summary class="small">Perubahan item Invest (ikut pemberat, jumlah ${rm(pv.investPlan)})</summary>
        <ul class="small">${pv.changes.map((r) => `<li>${esc(r.item.name)} ${r.weight}/5: ${rm(r.item.amount)} → <b>${rm(r.newAmount)}</b></li>`).join('')}</ul></details>` : ''}`;
  }

  async function adjustInvestToPlan(pv) {
    await q(sb.from('settings').upsert({ key: 'invest_target', value: { mode: 'rule' } }));
    await setItemAmounts(pv.changes.map((r) => ({ item: r.item, newAmount: r.newAmount })));
    await reload(); toast(`Invest dilaras ke pelan ${rm(pv.investPlan)}.`);
  }

  // popup Pelan vs Realiti: lepas slip disimpan / dari tab Gaji / Ringkasan
  function pvrDialog(month, title) {
    const s = slipOf(month);
    if (!s) return;
    const pv = planVsReality(num(s.net), month);
    dialog(`<h2>${esc(title || `Pelan vs Realiti · ${monthLabel(month)}`)}</h2>${pvrHtml(pv)}
      ${pv.canAdjust ? `<label class="check"><input type="checkbox" name="adjust" checked> <b>Laras Invest ke pelan ${rm(pv.investPlan)}</b> ikut pemberat (Komitmen & Self Reward kekal)</label>`
        : pv.isLatest ? '<p class="small good">Invest dah ikut pelan.</p>' : ''}`, async (fd) => {
      if (fd.get('adjust') === 'on') await adjustInvestToPlan(pv);
    });
  }
  const postSlipFlow = (month) => { if (month === S.payslips[0]?.month) pvrDialog(month, `Slip ${monthLabel(month)} disimpan · Pelan vs Realiti`); };

  function renderWhatIf(v) {
    const drafts = S.whatIfScenarios.filter((s) => s.status === 'draft');
    const applied = S.whatIfScenarios.filter((s) => s.status === 'applied');
    const inv = S.items.filter((i) => i.bucket === 'invest' && i.active).sort((a, b) => num(b.amount) - num(a.amount));
    const investTotal = round2(inv.reduce((s, i) => s + num(i.amount), 0));
    // Jumlah Invest sasaran: 'rule' = % Invest peraturan x gaji bersih, 'custom' = angka sendiri, lain = jumlah semasa
    const ruleTotal = investRuleTotal();
    const tg = S.settings.invest_target || { mode: 'current' };
    const target = tg.mode === 'rule' ? ruleTotal : tg.mode === 'custom' ? round2(num(tg.amount)) : investTotal;
    const al = allocateInvest(target);
    const tDiff = round2(target - investTotal);
    v.innerHTML = `<div class="card">
        <div class="card-h"><h2>What If</h2><button class="btn primary sm" id="addScenario">＋ Scenario</button></div>
        <p class="muted small">Simulasi komitmen baharu (cth naik taraf takaful, ansuran kereta) — diselesaikan dengan pembahagian semula <b>Invest sahaja ikut pemberat</b>. Self Reward tak disentuh.</p>
      </div>
      <div class="card">
        <div class="card-h"><h2>Item Invest</h2><button class="btn sm" id="wiRebalance" ${al.rows.some((r) => !r.locked && round2(r.newAmount) !== round2(num(r.item.amount))) ? '' : 'disabled'}>Agih semula ikut pemberat</button></div>
        <div class="wi-target">
          <b>Jumlah Invest sasaran</b>
          <div class="pills wi-pills">
            <button type="button" class="pill ${tg.mode === 'rule' ? 'on' : ''}" data-wi-tmode="rule">Peraturan ${num(split().invest)}% · ${amt(ruleTotal)}</button>
            <button type="button" class="pill ${tg.mode !== 'rule' && tg.mode !== 'custom' ? 'on' : ''}" data-wi-tmode="current">Semasa · ${amt(investTotal)}</button>
            <label class="inline">Lain (RM)<input id="wiTargetCustom" type="number" step="0.01" min="0" value="${tg.mode === 'custom' ? round2(num(tg.amount)) : ''}" placeholder="${ruleTotal}" style="width:110px"></label>
          </div>
          <p class="muted small">${tg.mode === 'rule' ? `${num(split().invest)}% × gaji bersih ${rm(income())} (slip terkini).` : ''} ${tDiff ? `Berbanding sekarang: <b class="${tDiff < 0 ? 'warn' : ''}">${tDiff > 0 ? '+' : '−'}${rm(Math.abs(tDiff))}</b> ${tDiff < 0 ? '(pindah ke Belum diagih)' : '(diambil dari Belum diagih)'}.` : 'Sama dengan jumlah semasa.'}</p>
        </div>
        <p class="muted small">Klik kotak untuk set pemberat (klik kotak 1 sekali lagi = 0). Amaun = pemberat ÷ jumlah pemberat semua item (<b>${al.weightTotal}</b>) × jumlah Invest sasaran (${amt(target)}). Pemberat 0 = tak diagih.</p>
        <div class="tbl-wrap"><table><thead><tr><th>Item</th><th>Pemberat</th><th class="r">Amaun sekarang</th><th class="r">Ikut pemberat</th><th class="r">%</th></tr></thead><tbody>
          ${al.rows.map((r) => { const i = r.item; const differs = round2(r.newAmount) !== round2(num(i.amount)); return `<tr><td><b>${esc(i.name)}</b></td>
            <td><div class="wbox" role="group" aria-label="Pemberat ${esc(i.name)}: ${r.weight}/5">${[1, 2, 3, 4, 5].map((k) => `<button type="button" class="wb ${k <= r.weight ? 'on' : ''}" data-wi-w="${i.id}" data-k="${k}" data-cur="${r.weight}" title="${k}/5" aria-pressed="${k <= r.weight}">${k}</button>`).join('')}<span class="wnum">${r.weight}/5</span></div></td>
            <td class="r">${amt(i.amount)}</td>
            <td class="r ${differs ? '' : 'muted'}">${r.locked ? '<span class="muted small">dikunci</span>' : `${amt(r.newAmount)}${r.floored ? ' <span class="small warn">(had)</span>' : ''}`}</td>
            <td class="r muted small">${target ? round2(r.newAmount / target * 100) : 0}%</td></tr>`; }).join('') || '<tr><td colspan="5" class="muted">Tiada item invest aktif.</td></tr>'}
        </tbody></table></div>
        ${al.shortfall > 0 ? `<div class="alert bad">Had minimum melebihi baki Invest — kurang ${amt(al.shortfall)}.</div>` : ''}
        ${al.unallocated > 0 ? `<div class="alert warn">Semua pemberat 0 — ${amt(al.unallocated)} tak diagih.</div>` : ''}
      </div>
      <div class="card">
        <div class="card-h"><h2>Kalkulator pantas</h2><span class="muted small">Cuba-cuba amaun, tak disimpan</span></div>
        <label>Tambahan komitmen bulanan (RM)<input id="wiCalcAmount" type="number" step="0.01" min="0" value="${S.wiCalcAmount ? num(S.wiCalcAmount) : ''}" placeholder="cth 162"></label>
        <div id="wiCalcOut"></div>
      </div>
      ${drafts.length ? drafts.map((s) => scenarioCard(s)).join('') : '<div class="card muted">Tiada scenario draf. Cipta satu untuk mula simulasi.</div>'}
      ${applied.length ? `<div class="card"><div class="card-h"><h2>Sejarah di-apply</h2></div>
        <div class="tbl-wrap"><table><thead><tr><th>Scenario</th><th class="r">Amaun</th><th>Tarikh</th><th></th></tr></thead><tbody>
          ${applied.map((s) => `<tr><td><b>${esc(s.name)}</b>${s.notes ? `<div class="muted small">${esc(s.notes)}</div>` : ''}</td><td class="r">${amt(s.amount)}</td><td class="small">${fmtDate(s.applied_at?.slice(0, 10))}</td>
            <td class="r"><button class="btn ghost sm" data-view-snap="${s.id}">Lihat</button></td></tr>`).join('')}
        </tbody></table></div></div>` : ''}`;
    $('#addScenario').onclick = () => scenarioDialog();
    const calcInput = $('#wiCalcAmount', v), calcOut = $('#wiCalcOut', v);
    const paintCalc = () => {
      const amount = Number(calcInput.value) || 0;
      S.wiCalcAmount = amount;
      calcOut.innerHTML = amount > 0
        ? simBreakdownHtml(simulateWhatIf(amount), amount) + `<div class="row" style="margin-top:12px"><button class="btn primary sm" id="wiCalcSave">Simpan sebagai Scenario</button></div>`
        : '<p class="muted small">Masukkan amaun untuk tengok simulasi.</p>';
      const saveBtn = $('#wiCalcSave', v);
      if (saveBtn) saveBtn.onclick = () => scenarioDialog({ amount });
    };
    calcInput.oninput = paintCalc;
    paintCalc();
    $$('[data-wi-w]', v).forEach((b) => (b.onclick = () => { const k = Number(b.dataset.k), cur = Number(b.dataset.cur); const w = k === 1 && cur === 1 ? 0 : k;
      q(sb.from('items').update({ wi_weight: w }).eq('id', b.dataset.wiW)).then(reload); }));
    const saveTarget = async (val) => { await q(sb.from('settings').upsert({ key: 'invest_target', value: val })); await reload(); };
    $$('[data-wi-tmode]', v).forEach((b) => (b.onclick = () => saveTarget({ mode: b.dataset.wiTmode })));
    $('#wiTargetCustom', v).onchange = (e) => { const n = Number(e.target.value); saveTarget(n > 0 ? { mode: 'custom', amount: round2(n) } : { mode: 'current' }); };
    $('#wiRebalance', v).onclick = async () => {
      const ch = al.rows.filter((r) => !r.locked && round2(r.newAmount) !== round2(num(r.item.amount)));
      if (al.shortfall > 0 || al.unallocated > 0) return toast('Betulkan pemberat / had minimum dulu.', true);
      if (!confirm(`Agih semula Invest ikut pemberat?\n\n${ch.map((r) => `${r.item.name}: ${rm(r.item.amount)} → ${rm(r.newAmount)}`).join('\n')}\n\nJumlah Invest: ${rm(investTotal)} → ${rm(target)}. Rekod bulan lepas tak berubah.`)) return;
      await setItemAmounts(ch.map((r) => ({ item: r.item, newAmount: r.newAmount })));
      await reload(); toast('Invest diagih semula ikut pemberat.');
    };
    $$('[data-apply]', v).forEach((b) => (b.onclick = () => applyScenario(S.whatIfScenarios.find((s) => s.id === b.dataset.apply))));
    $$('[data-discard]', v).forEach((b) => (b.onclick = async () => { if (!confirm('Buang scenario draf ini?')) return; await q(sb.from('what_if_scenarios').delete().eq('id', b.dataset.discard)); await reload(); }));
    $$('[data-view-snap]', v).forEach((b) => (b.onclick = () => snapshotDialog(S.whatIfScenarios.find((s) => s.id === b.dataset.viewSnap))));
  }

  // bahagian paparan dikongsi antara scenario tersimpan & kalkulator pantas
  function simBreakdownHtml(sim, amount) {
    const sp = split(), inc = income();
    const komitmenPctNew = inc ? round2(sim.komitmenNew / inc * 100) : 0;
    const investPctNew = inc ? round2(sim.investNew / inc * 100) : 0;
    return `${sim.shortfall > 0 ? `<div class="alert bad"><b>Invest tak cukup untuk tampung ${rm(amount)}.</b> Kurang ${amt(sim.shortfall)} lagi — semua item Invest dah kena had minimum. Self Reward tak disentuh ikut rule, jadi ni akan jadi defisit sebenar kalau diteruskan.</div>` : ''}
      <div class="grid g2">
        <div class="bucket"><div class="row"><b class="grow">Komitmen</b><span>${amt(sim.komitmenOld)} → <b>${amt(sim.komitmenNew)}</b></span></div><div class="small muted">sasaran ${sp.komitmen}% · jadi ${komitmenPctNew}% sebenar</div></div>
        <div class="bucket"><div class="row"><b class="grow">Invest</b><span>${amt(sim.investOld)} → <b class="${sim.shortfall > 0 ? 'bad' : ''}">${amt(sim.investNew)}</b></span></div><div class="small muted">sasaran ${sp.invest}% · jadi ${investPctNew}% sebenar</div></div>
      </div>
      <div class="tbl-wrap"><table><thead><tr><th>Item invest</th><th class="r">Sekarang</th><th class="r">Lepas</th><th class="r">Beza</th><th class="r">% drpd Invest baharu</th></tr></thead><tbody>
        ${sim.cuts.map((c) => `<tr><td>${esc(c.item.name)}${c.locked ? ' <span class="small muted">(dikunci)</span>' : c.floored ? ' <span class="small warn">(kena had)</span>' : ''}${c.weight != null ? ` <span class="small muted">${c.weight}/5</span>` : ''}</td><td class="r">${amt(c.oldAmount)}</td><td class="r">${amt(c.newAmount)}</td><td class="r">${c.cut > 0 ? '−' + amt(c.cut) : c.cut < 0 ? '+' + amt(-c.cut) : '—'}</td><td class="r">${sim.investNew ? round2(c.newAmount / sim.investNew * 100) : 0}%</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Tiada item invest aktif.</td></tr>'}
      </tbody></table></div>`;
  }

  function scenarioCard(s) {
    const sim = simulateWhatIf(num(s.amount));
    const targetItem = s.target_item_id ? S.items.find((i) => i.id === s.target_item_id) : null;
    return `<div class="card">
      <div class="card-h"><h2>${esc(s.name)}</h2><span class="muted small">+${rm(s.amount)}/bulan</span></div>
      ${targetItem ? `<p class="small">Naikkan item <b>${esc(targetItem.name)}</b>: ${amt(targetItem.amount)} → <b>${amt(round2(num(targetItem.amount) + num(s.amount)))}</b></p>` : `<p class="muted small">Akan cipta item Komitmen baharu.</p>`}
      ${s.notes ? `<p class="muted small">${esc(s.notes)}</p>` : ''}
      ${simBreakdownHtml(sim, num(s.amount))}
      <div class="row" style="margin-top:12px"><button class="btn ghost sm" data-discard="${s.id}">Buang</button><button class="btn primary sm" data-apply="${s.id}" ${sim.shortfall > 0 ? 'disabled' : ''}>Apply — jadikan sebenar</button></div>
    </div>`;
  }

  function scenarioDialog(prefill = {}) {
    const komitmenItems = S.items.filter((i) => i.bucket === 'komitmen' && i.active).sort(itemOrder);
    dialog(`<h2>Scenario What If baharu</h2>
      <label>Nama<input name="name" required maxlength="80" placeholder="cth Naik taraf Takaful"></label>
      <label>Tambahan komitmen bulanan (RM)<input name="amount" type="number" step="0.01" min="0" required value="${prefill.amount ?? ''}"></label>
      <label>Naikkan item sedia ada?<select name="target_item_id"><option value="">— Item baharu (komitmen baru terus) —</option>${komitmenItems.map((i) => `<option value="${i.id}">${esc(i.name)} (${rm(i.amount)})</option>`).join('')}</select>
        <span class="muted small">Pilih item kalau ni naik taraf komitmen sedia ada (cth Takaful RM173 → RM335). Biar kosong untuk komitmen betul-betul baharu.</span></label>
      <label>Nota<input name="notes" maxlength="200" placeholder="cth 173 → 173+162"></label>`, async (fd) => {
      await q(sb.from('what_if_scenarios').insert({ name: fd.get('name').trim(), amount: Number(fd.get('amount')), notes: fd.get('notes') || null, target_item_id: fd.get('target_item_id') || null }));
      await reload(); toast('Scenario dicipta.');
    });
  }

  async function applyScenario(s) {
    const sim = simulateWhatIf(num(s.amount));
    if (sim.shortfall > 0) return toast('Invest tak cukup untuk tampung scenario ini.', true);
    const targetItem = s.target_item_id ? S.items.find((i) => i.id === s.target_item_id) : null;
    const confirmMsg = targetItem
      ? `Apply "${s.name}"? Ini akan naikkan item "${targetItem.name}" dari ${rm(targetItem.amount)} ke ${rm(round2(num(targetItem.amount) + num(s.amount)))}, dan agih semula ${sim.cuts.filter((c) => c.cut !== 0).length} item Invest ikut pemberat. Boleh edit manual lepas ni, tapi tiada auto-reverse.`
      : `Apply "${s.name}"? Ini akan cipta item Komitmen baharu ${rm(s.amount)} dan agih semula ${sim.cuts.filter((c) => c.cut !== 0).length} item Invest ikut pemberat. Boleh edit manual lepas ni, tapi tiada auto-reverse.`;
    if (!confirm(confirmMsg)) return;
    let affectedItemId, targetSnap = null;
    if (targetItem) {
      const newAmount = round2(num(targetItem.amount) + num(s.amount));
      await setItemAmounts([{ item: targetItem, newAmount }]);
      affectedItemId = targetItem.id;
      targetSnap = { name: targetItem.name, oldAmount: num(targetItem.amount), newAmount };
    } else {
      const newItem = await q(sb.from('items').insert({ name: s.name, amount: num(s.amount), bucket: 'komitmen', paid_by: 'self', active: true, notes: s.notes || 'Dari What If', sort: (S.items.at(-1)?.sort || 0) + 1 }).select().single());
      affectedItemId = newItem.id;
    }
    await setItemAmounts(sim.cuts.filter((c) => c.cut !== 0).map((c) => ({ item: c.item, newAmount: c.newAmount })));
    await q(sb.from('what_if_scenarios').update({
      status: 'applied', applied_at: new Date().toISOString(), item_id: affectedItemId,
      snapshot: { amount: num(s.amount), komitmenOld: sim.komitmenOld, komitmenNew: sim.komitmenNew, investOld: sim.investOld, investNew: sim.investNew, targetItem: targetSnap,
        cuts: sim.cuts.map((c) => ({ name: c.item.name, weight: c.weight, locked: c.locked, oldAmount: c.oldAmount, newAmount: c.newAmount, cut: c.cut })) },
    }).eq('id', s.id));
    await reload(); toast('Scenario di-apply.');
  }

  function snapshotDialog(s) {
    const snap = s.snapshot || {};
    dialog(`<h2>${esc(s.name)}</h2>
      <p class="muted small">Di-apply ${fmtDate(s.applied_at?.slice(0, 10))} · +${rm(s.amount)}/bulan</p>
      ${snap.targetItem ? `<p class="small">Item dinaikkan: <b>${esc(snap.targetItem.name)}</b> ${amt(snap.targetItem.oldAmount)} → <b>${amt(snap.targetItem.newAmount)}</b></p>` : `<p class="muted small">Item Komitmen baharu dicipta.</p>`}
      ${s.notes ? `<p class="small">${esc(s.notes)}</p>` : ''}
      <div class="grid g2">
        <div class="bucket"><div class="row"><b class="grow">Komitmen</b><span>${amt(snap.komitmenOld)} → <b>${amt(snap.komitmenNew)}</b></span></div></div>
        <div class="bucket"><div class="row"><b class="grow">Invest</b><span>${amt(snap.investOld)} → <b>${amt(snap.investNew)}</b></span></div></div>
      </div>
      <div class="tbl-wrap"><table><thead><tr><th>Item</th><th class="r">Sebelum</th><th class="r">Lepas</th></tr></thead><tbody>
        ${(snap.cuts || []).filter((c) => c.cut !== 0).map((c) => `<tr><td>${esc(c.name)}</td><td class="r">${amt(c.oldAmount)}</td><td class="r">${amt(c.newAmount)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Tiada potongan direkod.</td></tr>'}
      </tbody></table></div>`, () => false);
  }

  // ================= PINJAMAN =================
  function renderLoans(v) {
    v.innerHTML = `<div class="row"><h2 class="grow">Pinjaman</h2><button class="btn primary sm" id="addLoan">＋ Pinjaman</button></div>
      <div class="grid g2">${S.loans.map((l) => {
        const { pays, bi, paid: paidTotal, bal } = loanBal(l);
        const pct = l.original_amount && bal != null ? Math.max(0, Math.min(100, (1 - bal / num(l.original_amount)) * 100)) : null;
        const { mon, inst, totalInst, done, leftSched, leftBal, lastInst, extra } = loanSched(l, pays, bal);
        return `<div class="card">
          <div class="card-h"><h2>${esc(l.name)}</h2><div class="row"><button class="btn ghost sm" data-edit-loan="${l.id}">Edit</button><button class="btn sm" data-pay="${l.id}">＋ Bayaran</button></div></div>
          <div class="grid fit">
            <div class="kpi"><div class="lbl">Baki</div><div class="val">${bal == null ? '—' : amt(bal)}</div>${bi > 0 ? '<div class="sub">anggaran selepas penyata</div>' : ''}</div>
            <div class="kpi"><div class="lbl">Bulanan</div><div class="val">${l.monthly == null ? '—' : amt(l.monthly)}</div></div>
            <div class="kpi"><div class="lbl">Ansuran lagi</div><div class="val">${leftSched ?? leftBal ?? '—'}</div>
              <div class="sub">${done ? 'Langsai' : totalInst != null ? `${inst.length}/${totalInst} dah bayar · tamat ${fmtDate(l.end_date)}` : 'ikut baki'}</div></div>
          </div>
          ${pct != null ? `<div class="bar" style="margin-top:12px"><i data-w="${pct}"></i></div><div class="muted small">Baki turun ${Math.round(pct)}% dari ${rm(l.original_amount)} · ${pays.length} bayaran = ${rm(paidTotal)}</div>` : ''}
          ${lastInst != null ? `<p class="small muted">Ikut baki: ${leftBal > 1 ? `${leftBal - 1} × ${amt(mon)} + ` : ''}ansuran akhir ${amt(lastInst)}${leftSched !== leftBal ? ` (${leftBal} ansuran, jadual ${leftSched})` : ''}.</p>` : ''}
          ${extra != null ? `<p class="small warn">Ikut jadual, ${leftSched} × ${rm(mon)} = ${amt(leftSched * mon)}, iaitu ${amt(extra)} lebih dari baki (anggaran ujrah/kos). Kalau baki je dikira: ${leftBal} ansuran.</p>` : ''}
          ${l.notes ? `<p class="muted small">${esc(l.notes)}</p>` : ''}
          ${loanSchedBox(l, { mon, inst, leftBal, lastInst }, bal)}
          <div class="loan-docs"><div class="row"><b class="small grow">Dokumen</b><button class="btn ghost sm" type="button" data-add-doc="${l.id}">＋ Dokumen</button></div>
            <div class="small muted" data-docs="${l.id}">Memuat…</div></div>
          ${pays.length ? `<div class="tbl-wrap"><table><thead><tr><th>Tarikh</th><th class="r">Bayar</th><th class="r">Baki</th><th>Nota</th><th></th></tr></thead><tbody>
            ${pays.map((p) => `<tr><td>${fmtDate(p.paid_on)}</td><td class="r">${amt(p.amount)}</td><td class="r">${p.balance_after == null ? '' : amt(p.balance_after)}</td><td class="small">${esc(p.note || '')}</td>
              <td class="r"><button class="btn ghost sm danger" data-del-pay="${p.id}">✕</button></td></tr>`).join('')}
          </tbody></table></div>` : '<p class="muted small">Belum ada rekod bayaran.</p>'}
        </div>`;
      }).join('') || '<div class="card muted">Tiada pinjaman.</div>'}</div>`;
    $$('.bar > i', v).forEach((i) => { i.style.width = i.dataset.w + '%'; });
    $('#addLoan').onclick = () => loanDialog(null);
    $$('[data-edit-loan]', v).forEach((b) => (b.onclick = () => loanDialog(S.loans.find((l) => l.id === b.dataset.editLoan))));
    $$('[data-pay]', v).forEach((b) => (b.onclick = () => payDialog(S.loans.find((l) => l.id === b.dataset.pay))));
    $$('[data-del-pay]', v).forEach((b) => (b.onclick = async () => { if (!confirm('Padam rekod bayaran ini?')) return; await q(sb.from('loan_payments').delete().eq('id', b.dataset.delPay)); await reload(); }));
    $$('[data-add-doc]', v).forEach((b) => (b.onclick = () => loanDocDialog(S.loans.find((l) => l.id === b.dataset.addDoc))));
    S.loans.forEach((l) => loadLoanDocs(l));
  }

  const lastDayIso = (ym1) => { const d = new Date(ym1 + 'T00:00:00'); d.setMonth(d.getMonth() + 1, 0); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  // kotak jadual ansuran (macam Lampiran A surat): ansuran penuh + ansuran akhir lebih kecil, kiraan dari ansuran belum bayar
  function loanSchedBox(l, sc, bal) {
    const { mon, inst, leftBal, lastInst } = sc;
    if (lastInst == null || !l.start_date || !(leftBal > 0) || bal == null) return '';
    const first = addMonths(l.start_date, inst.length);
    const rows = [];
    if (leftBal > 1) rows.push([first, lastDayIso(addMonths(first, leftBal - 2)), leftBal - 1, mon]);
    const lastM = addMonths(first, leftBal - 1);
    rows.push([lastM, lastDayIso(lastM), 1, lastInst]);
    let cum = 0;
    return `<div class="sched-box">
      <div class="sched-h"><b>Jadual ansuran</b>${l.ref_no ? `<span class="small">No. akaun <b>${esc(l.ref_no)}</b></span>` : ''}</div>
      <div class="small">Baki semasa <b>${amt(bal)}</b> · ${leftBal} ansuran · tamat <b>${fmtDate(rows.at(-1)[1])}</b></div>
      ${rows.map(([a, b, n, m]) => { cum = round2(cum + n * m); return `<div class="sched-row">
        <div class="grow"><b>${n > 1 ? `${fmtDate(a)} – ${fmtDate(b)}` : fmtDate(a).replace(/^1 /, '') }</b><div class="small muted">${n} × ${amt(m)}</div></div>
        <div class="r"><div class="small muted">Jumlah patut bayar</div><b>${amt(cum)}</b></div></div>`; }).join('')}
    </div>`;
  }

  // dokumen pinjaman (cth surat tuntutan): disimpan dalam bucket peribadi 'receipts' di bawah loans/<id>/, tiada lajur DB
  const LOAN_DOC_DIR = (l) => `loans/${l.id}`;
  async function loadLoanDocs(l) {
    const box = $(`[data-docs="${l.id}"]`);
    if (!box) return;
    const { data, error } = await sb.storage.from('receipts').list(LOAN_DOC_DIR(l), { limit: 50, sortBy: { column: 'created_at', order: 'desc' } });
    if (error) { box.textContent = 'Gagal muat dokumen.'; return; }
    const files = (data || []).filter((f) => f.id && f.name !== '.emptyFolderPlaceholder');
    if (!files.length) { box.textContent = 'Tiada dokumen.'; return; }
    box.classList.remove('muted');
    box.innerHTML = files.map((f, i) => `<div class="doc-row"><div class="doc-name">📄 ${esc(f.name.replace(/^\d+_/, ''))}</div><div class="row">
      <button class="btn ghost sm" type="button" data-doc-open="${i}">Buka</button><button class="btn ghost sm" type="button" data-doc-dl="${i}">Muat turun</button><button class="btn ghost sm danger" type="button" data-doc-del="${i}">✕</button></div></div>`).join('');
    const path = (i) => `${LOAN_DOC_DIR(l)}/${files[i].name}`;
    const blob = async (i) => { const { data: b, error: e } = await sb.storage.from('receipts').download(path(i)); if (e) { toast('Gagal buka dokumen: ' + e.message, true); return null; } return b; };
    $$('[data-doc-open]', box).forEach((b) => (b.onclick = async () => {
      const w = window.open('', '_blank'); // buka tab dulu (elak pop-up disekat)
      const d = await blob(Number(b.dataset.docOpen)); if (!d) { w?.close(); return; }
      const url = URL.createObjectURL(d);
      if (w) w.location.href = url; else location.assign(url);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }));
    $$('[data-doc-dl]', box).forEach((b) => (b.onclick = async () => {
      const i = Number(b.dataset.docDl), d = await blob(i); if (!d) return;
      const url = URL.createObjectURL(d), a = document.createElement('a');
      a.href = url; a.download = files[i].name.replace(/^\d+_/, ''); document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }));
    $$('[data-doc-del]', box).forEach((b) => (b.onclick = async () => {
      const i = Number(b.dataset.docDel);
      if (!confirm(`Padam dokumen "${files[i].name.replace(/^\d+_/, '')}"?`)) return;
      const { error: e } = await sb.storage.from('receipts').remove([path(i)]);
      if (e) return toast('Gagal padam: ' + e.message, true);
      toast('Dokumen dipadam.'); loadLoanDocs(l);
    }));
  }

  function loanDocDialog(l) {
    dialog(`<h2>Dokumen ${esc(l.name)}</h2>
      <label>Fail (PDF / gambar, max 10MB)<input name="doc" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" required></label>
      <p class="small muted">Disimpan dalam Storage peribadi (hanya kau boleh buka). Tak masuk backup JSON.</p>`, async (fd) => {
      const file = fd.get('doc');
      if (!file || !file.size) throw new Error('Pilih fail dulu.');
      if (!RECEIPT_TYPES.includes(file.type)) throw new Error('Jenis fail tak disokong. Guna PDF, JPG, PNG atau WEBP.');
      if (file.size > 10 * 1024 * 1024) throw new Error('Fail melebihi 10MB.');
      const safe = file.name.replace(/[^\w.\-]+/g, '_').slice(-100);
      const { error } = await sb.storage.from('receipts').upload(`${LOAN_DOC_DIR(l)}/${Date.now()}_${safe}`, file, { contentType: file.type, upsert: false });
      if (error) throw new Error('Muat naik gagal: ' + error.message);
      toast('Dokumen disimpan.'); loadLoanDocs(l);
    });
  }

  function loanDialog(l) {
    const x = l || { name: '', provider: '', ref_no: '', original_amount: '', monthly: '', start_date: '', notes: '' };
    dialog(`<h2>${l ? 'Edit pinjaman' : 'Pinjaman baru'}</h2>
      <label>Nama<input name="name" value="${esc(x.name)}" required></label>
      <div class="grid g2"><label>Pemberi<input name="provider" value="${esc(x.provider || '')}"></label><label>No. rujukan<input name="ref_no" value="${esc(x.ref_no || '')}"></label></div>
      <div class="grid g2"><label>Jumlah asal (RM)<input name="original_amount" type="number" step="0.01" value="${x.original_amount ?? ''}"></label><label>Bayaran bulanan (RM)<input name="monthly" type="number" step="0.01" value="${x.monthly ?? ''}"></label></div>
      <div class="grid g2"><label>Tarikh mula bayar<input name="start_date" type="date" value="${x.start_date || ''}"></label><label>Tarikh tamat bayar<input name="end_date" type="date" value="${x.end_date || ''}"></label></div>
      <label>Nota<input name="notes" value="${esc(x.notes || '')}"></label>`, async (fd) => {
      const row = { name: fd.get('name'), provider: fd.get('provider') || null, ref_no: fd.get('ref_no') || null, original_amount: nOrNull(fd.get('original_amount')),
        monthly: nOrNull(fd.get('monthly')), start_date: fd.get('start_date') || null, end_date: fd.get('end_date') || null, notes: fd.get('notes') || null };
      if (l) await q(sb.from('loans').update(row).eq('id', l.id)); else await q(sb.from('loans').insert(row));
      await reload();
    });
  }

  function payDialog(l) {
    const today = todayIso(); // tarikh tempatan (toISOString = UTC, salah sebelum 8 pagi)
    dialog(`<h2>Bayaran ${esc(l.name)}</h2>
      <div class="grid g2"><label>Tarikh<input name="paid_on" type="date" value="${today}" required></label><label>Amaun (RM)<input name="amount" type="number" step="0.01" min="0" value="${l.monthly ?? ''}" required></label></div>
      <label>Baki selepas bayar (ikut penyata, pilihan)<input name="balance_after" type="number" step="0.01"></label>
      <label>Nota<input name="note"></label>`, async (fd) => {
      await q(sb.from('loan_payments').insert({ loan_id: l.id, paid_on: fd.get('paid_on'), amount: Number(fd.get('amount')), balance_after: nOrNull(fd.get('balance_after')), note: fd.get('note') || null }));
      await reload();
    });
  }

  // ================= GAJI =================
  const SLIP_EARN = [['basic', 'Basic'], ['allowance', 'Elaun'], ['overtime', 'OT'], ['holiday', 'Cuti umum'], ['commission', 'Komisen']];
  const SLIP_DED = [['epf', 'KWSP'], ['socso', 'PERKESO'], ['eis', 'EIS'], ['skbbk', 'SKBBK'], ['pcb', 'PCB'], ['staff_house', 'Staff house'], ['other_deduction', 'Lain']];
  const SLIP_ER = [['epf_employer', 'KWSP'], ['socso_employer', 'PERKESO'], ['eis_employer', 'EIS']];

  function renderPayslips(v) {
    const ps = S.payslips;
    const last = ps[0];
    const yr = last ? last.month.slice(0, 4) : '';
    const ytd = ps.filter((s) => s.month.startsWith(yr));
    const sum = (rows, k) => round2(rows.reduce((t, s) => t + num(s[k]), 0));
    const stat = last ? round2(num(last.epf) + num(last.socso) + num(last.eis) + num(last.skbbk) + num(last.pcb)) : 0;
    v.innerHTML = `<div class="row"><h2 class="grow">Slip gaji</h2><button class="btn sm" id="importSlip">Import PDF</button><button class="btn primary sm" id="addSlip">＋ Slip</button>
        <input type="file" id="slipFile" accept="application/pdf" multiple hidden></div>
      <div id="importBox"></div>
      ${last ? `<div class="grid g4">
        <div class="card kpi"><div class="lbl">Gaji kasar terkini</div><div class="val">${amt(last.gross)}</div><div class="sub">${monthLabel(last.month)} · basic ${rm(last.basic)}</div></div>
        <div class="card kpi"><div class="lbl">Gaji bersih terkini</div><div class="val good">${amt(last.net)}</div><div class="sub">Masuk bank · ${Math.round((num(last.net) / num(last.gross)) * 100)}% dari kasar</div></div>
        <div class="card kpi"><div class="lbl">Potongan bulanan</div><div class="val">${amt(round2(num(last.gross) - num(last.net)))}</div><div class="sub">Statutori ${rm(stat)} · rumah ${rm(last.staff_house)}</div></div>
        <div class="card kpi"><div class="lbl">KWSP ${yr} (anda + majikan)</div><div class="val">${amt(sum(ytd, 'epf') + sum(ytd, 'epf_employer'))}</div><div class="sub">${rm(sum(ytd, 'epf'))} + ${rm(sum(ytd, 'epf_employer'))}</div></div>
      </div>
      <div class="card"><div class="card-h"><h2>Jumlah ${yr} setakat ${monthLabel(last.month)}</h2></div>
        <div class="grid g3">
          <div class="kpi"><div class="lbl">Kasar</div><div class="val">${amt(sum(ytd, 'gross'))}</div></div>
          <div class="kpi"><div class="lbl">Bersih</div><div class="val">${amt(sum(ytd, 'net'))}</div></div>
          <div class="kpi"><div class="lbl">Purata bersih / bulan</div><div class="val">${amt(ytd.length ? sum(ytd, 'net') / ytd.length : 0)}</div><div class="sub">${ytd.length} bulan</div></div>
        </div></div>` : ''}
      <div class="card"><div class="tbl-wrap"><table><thead><tr><th>Bulan</th><th class="r">Kasar</th><th class="r">Bersih</th><th class="r">KWSP</th><th class="r">PERKESO+EIS</th><th class="r">SKBBK</th><th class="r">Rumah</th><th>Jawatan</th><th>Nota</th><th></th></tr></thead><tbody>
        ${ps.map((s) => `<tr><td>${monthLabel(s.month)}</td><td class="r">${amt(s.gross)}</td><td class="r"><b>${amt(s.net)}</b></td><td class="r">${amt(s.epf)}</td>
          <td class="r">${amt(round2(num(s.socso) + num(s.eis)))}</td><td class="r">${num(s.skbbk) ? amt(s.skbbk) : '—'}</td><td class="r">${num(s.staff_house) ? amt(s.staff_house) : '—'}</td>
          <td class="small">${esc(s.position || '')}</td><td class="small muted">${esc(s.note || '')}</td><td class="r nowrap"><button class="btn ghost sm" data-pvr-slip="${s.month}">Pelan</button> <button class="btn ghost sm" data-edit-slip="${s.id}">Edit</button></td></tr>`).join('') || '<tr><td colspan="10" class="muted">Belum ada slip.</td></tr>'}
      </tbody></table></div></div>
      ${ps.length ? '<div class="card row payday-bar"><span class="grow"><b>Anggaran cukai &amp; pelepasan</b> <span class="muted small">Pembantu e-BE kini dalam tab Cukai: penjejak had, resit, auto KWSP / PERKESO / Takaful.</span></span><button class="btn sm" data-goto="cukai">Buka Cukai</button></div>' : ''}`;
    $('#addSlip').onclick = () => slipDialog(null);
    $('#importSlip').onclick = () => $('#slipFile').click();
    $('#slipFile').onchange = (e) => { importSlips([...e.target.files]); e.target.value = ''; };
    $$('[data-edit-slip]', v).forEach((b) => (b.onclick = () => slipDialog(S.payslips.find((s) => s.id === b.dataset.editSlip))));
    $$('[data-pvr-slip]', v).forEach((b) => (b.onclick = () => pvrDialog(b.dataset.pvrSlip)));
  }

  const SLIP_KEYS = [...SLIP_EARN, ...SLIP_DED, ...SLIP_ER].map(([k]) => k);
  // slip sementara: gaji dah masuk bank tapi slip PDF belum dapat. Ditanda dengan nota, diganti bila PDF diimport.
  const PROV_TAG = '⏳ Sementara';
  function isProvSlip(s) { return !!s && String(s.note || '').startsWith(PROV_TAG); }
  function quickSlipDialog(monthIso) {
    const last = S.payslips[0];
    if (!last) { toast('Belum ada slip lama untuk dijadikan asas. Guna ＋ Slip di tab Gaji.'); return; }
    // angka tetap disalin dari slip terakhir; OT/cuti umum/komisen kosong
    const base = { ...Object.fromEntries(SLIP_KEYS.map((k) => [k, num(last[k])])), overtime: 0, holiday: 0, commission: 0 };
    const baseGross = round2(SLIP_EARN.reduce((t, [k]) => t + base[k], 0));
    const baseNet = round2(baseGross - SLIP_DED.reduce((t, [k]) => t + base[k], 0));
    dialog(`<h2>Gaji dah masuk, slip belum ada</h2>
      <p class="muted small" style="margin-top:0">Isi amaun yang masuk bank. App buat slip sementara ⏳ guna angka tetap slip ${monthLabel(last.month)} (bersih biasa ${rm(baseNet)}). Bila slip PDF sampai, Import PDF akan ganti angka sebenar.</p>
      <div class="grid g2"><label>Bulan<input name="month" type="month" value="${monthIso.slice(0, 7)}" required></label>
        <label>Amaun masuk bank (RM)<input name="net" type="number" step="0.01" min="0.01" required></label></div>
      <label>Nota<input name="note" maxlength="150" placeholder="Contoh: masuk 25 Dis, bukti screenshot bank"></label>
      <p class="muted small" id="quickCalc"></p>`, async (fd) => {
      const month = fd.get('month') + '-01';
      if (slipOf(month)) throw new Error('Slip bulan ini dah wujud. Edit di tab Gaji.');
      const net = round2(num(fd.get('net')));
      if (!(net > 0)) throw new Error('Isi amaun yang masuk bank.');
      const row = { ...base };
      const diff = round2(net - baseNet);
      // beza dengan gaji biasa: lebih → OT, kurang → potongan Lain (anggaran sahaja sampai slip sebenar)
      if (diff > 0) row.overtime = diff; else if (diff < 0) row.other_deduction = round2(num(row.other_deduction) - diff);
      row.gross = round2(SLIP_EARN.reduce((t, [k]) => t + num(row[k]), 0));
      row.net = round2(row.gross - SLIP_DED.reduce((t, [k]) => t + num(row[k]), 0));
      const extra = String(fd.get('note') || '').trim();
      Object.assign(row, { position: last.position || null, note: `${PROV_TAG}: slip belum dapat${diff ? ` (beza ${diff > 0 ? '+' : '−'}${rm(Math.abs(diff))} dianggar ${diff > 0 ? 'OT' : 'potongan Lain'})` : ''}${extra ? ' · ' + extra : ''}`.slice(0, 200) });
      await saveSlip(row, month, null);
      await reload(); toast('Slip sementara disimpan · bersih ' + rm(row.net));
      setTimeout(() => postSlipFlow(month), 0);
    });
    const form = $('#dlgForm');
    form.elements.net.focus();
    form.oninput = () => {
      const d = round2(num(form.elements.net.value) - baseNet);
      $('#quickCalc').innerHTML = !num(form.elements.net.value) ? '' : d === 0 ? 'Sama dengan gaji bersih biasa.'
        : `Beza ${d > 0 ? '+' : '−'}${rm(Math.abs(d))} berbanding biasa, dianggar sebagai ${d > 0 ? 'OT' : 'potongan Lain'} sampai slip sebenar diimport.`;
    };
  }

  async function saveSlip(row, month, existing) {
    if (existing) await q(sb.from('payslips').update(row).eq('id', existing.id));
    else await q(sb.from('payslips').insert({ ...row, month }));
    // pendapatan bulan tu = gaji bersih slip; slip terkini = pendapatan bulanan dalam tetapan
    const p = S.periods.find((pp) => pp.month === month);
    if (p && num(p.income) !== row.net) await q(sb.from('periods').update({ income: row.net }).eq('id', p.id));
    if (month >= (S.payslips[0]?.month || '')) await q(sb.from('settings').upsert({ key: 'income', value: row.net }));
  }

  // prefill: angka dari PDF (boleh untuk bulan baru atau ganti slip sedia ada)
  function slipDialog(sl, prefill) {
    // slip baru: salin angka tetap dari slip terakhir, OT/cuti/komisen kosong
    const last = S.payslips[0] || {};
    const base = sl || { ...Object.fromEntries(SLIP_KEYS.map((k) => [k, last[k] ?? 0])), overtime: 0, holiday: 0, commission: 0,
      position: last.position || '', note: '', month: last.month ? (() => { const d = new Date(last.month + 'T00:00:00'); d.setMonth(d.getMonth() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; })() : nextMonthIso() };
    const x = prefill ? { ...base, ...prefill } : base;
    const f = ([k, l]) => `<label>${l}<input name="${k}" type="number" step="0.01" min="0" value="${num(x[k])}"></label>`;
    dialog(`<h2>${sl ? 'Edit slip ' + monthLabel(sl.month) : 'Slip gaji baru'}</h2>
      <div class="grid g2"><label>Bulan<input name="month" type="month" value="${x.month.slice(0, 7)}" required ${sl ? 'disabled' : ''}></label><label>Jawatan<input name="position" value="${esc(x.position || '')}"></label></div>
      <h3>Pendapatan</h3><div class="grid g3">${SLIP_EARN.map(f).join('')}</div>
      <h3>Potongan</h3><div class="grid g3">${SLIP_DED.map(f).join('')}</div>
      <h3>Caruman majikan</h3><div class="grid g3">${SLIP_ER.map(f).join('')}</div>
      <label>Nota<input name="note" value="${esc(x.note || '')}" maxlength="200"></label>
      <p class="muted small" id="slipCalc"></p>
      ${sl ? '<button type="button" class="btn ghost danger sm" id="delSlip">Padam slip ini</button>' : ''}`, async (fd) => {
      const row = Object.fromEntries(SLIP_KEYS.map((k) => [k, num(fd.get(k))]));
      row.gross = round2(SLIP_EARN.reduce((t, [k]) => t + row[k], 0));
      row.net = round2(row.gross - SLIP_DED.reduce((t, [k]) => t + row[k], 0));
      Object.assign(row, { position: fd.get('position') || null, note: fd.get('note') || null });
      const month = sl ? sl.month : fd.get('month') + '-01';
      if (!sl && slipOf(month)) throw new Error('Slip bulan ini dah wujud.');
      await saveSlip(row, month, sl);
      await reload(); toast('Slip disimpan · bersih ' + rm(row.net));
      setTimeout(() => postSlipFlow(month), 0); // selepas dialog slip ditutup
    });
    const form = $('#dlgForm');
    const calc = () => {
      const g = SLIP_EARN.reduce((t, [k]) => t + num(form.elements[k].value), 0);
      const d = SLIP_DED.reduce((t, [k]) => t + num(form.elements[k].value), 0);
      $('#slipCalc').innerHTML = `Kasar <b>${rm(g)}</b> − potongan ${rm(d)} = bersih <b>${rm(g - d)}</b>. Pastikan sama dengan NETT INCOME pada slip.`;
    };
    form.oninput = calc; calc();
    if (sl) $('#delSlip').onclick = async () => {
      if (!confirm(`Padam slip ${monthLabel(sl.month)}?`)) return;
      await q(sb.from('payslips').delete().eq('id', sl.id)); $('#dlg').close(); await reload();
    };
  }

  // ---------- import PDF (dibaca dalam browser, fail tak dimuat naik) ----------
  let pdfLib;
  function loadPdfJs() {
    if (!pdfLib) pdfLib = new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = 'vendor/pdf.min.js';
      s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js'; res(window.pdfjsLib); };
      s.onerror = () => { pdfLib = null; rej(new Error('Gagal muat pembaca PDF.')); };
      document.head.appendChild(s);
    });
    return pdfLib;
  }

  async function importSlips(files) {
    const box = $('#importBox');
    if (!files.length) return;
    box.innerHTML = '<div class="card muted">Membaca PDF…</div>';
    let lib;
    try { lib = await loadPdfJs(); } catch (e) { box.innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; return; }
    const res = [];
    for (const f of files) {
      try { res.push({ file: f.name, ...(await window.ZF_SLIP.fromPdf(lib, new Uint8Array(await f.arrayBuffer()))) }); }
      catch (e) { res.push({ file: f.name, error: e.message }); }
    }
    res.sort((a, b) => (a.month || '').localeCompare(b.month || ''));
    const rowOf = (r) => {
      const ex = slipOf(r.month);
      return { ...Object.fromEntries(SLIP_KEYS.map((k) => [k, r[k]])), gross: r.gross, net: r.net, position: r.position || ex?.position || S.payslips[0]?.position || null,
        note: r.unknown.length ? r.unknown.join('; ') : (isProvSlip(ex) ? null : ex?.note ?? null) };
    };
    const state = (r) => {
      if (r.error || !r.month) return { cls: 'bad', txt: 'Tak dapat baca format slip ini', can: false };
      if (!r.ok) return { cls: 'bad', txt: `Tak sepadan dengan slip (kasar ${rm(r.slip_gross)}, bersih ${rm(r.slip_net)}). Buka & semak.`, can: false };
      const ex = slipOf(r.month);
      if (!ex) return { cls: 'good', txt: 'Baru', can: true, on: true };
      if (isProvSlip(ex)) return { cls: 'warn', txt: 'Ganti slip sementara ⏳', can: true, on: true };
      const same = SLIP_KEYS.concat('gross', 'net').every((k) => num(ex[k]) === num(r[k]));
      return same ? { cls: 'muted', txt: 'Dah ada, sama', can: false } : { cls: 'warn', txt: 'Dah ada, angka berbeza. Tick untuk ganti', can: true, on: false };
    };
    const st = res.map(state);
    box.innerHTML = `<div class="card"><div class="card-h"><h2>Import ${res.length} PDF</h2><span class="muted small">Dibaca dalam browser, PDF tak dimuat naik</span></div>
      <div class="tbl-wrap"><table><thead><tr><th></th><th>Bulan</th><th class="r">Kasar</th><th class="r">Bersih</th><th>Status</th><th></th></tr></thead><tbody>
        ${res.map((r, i) => `<tr><td><input type="checkbox" data-imp="${i}" ${st[i].on ? 'checked' : ''} ${st[i].can ? '' : 'disabled'} aria-label="Simpan"></td>
          <td>${r.month ? monthLabel(r.month) : esc(r.file)}</td><td class="r">${r.month ? amt(r.gross) : ''}</td><td class="r">${r.month ? `<b>${amt(r.net)}</b>` : ''}</td>
          <td class="small ${st[i].cls}">${esc(st[i].txt)}${r.unknown?.length ? `<div class="warn">${esc(r.unknown.join('; '))}</div>` : ''}</td>
          <td class="r">${r.month ? `<button class="btn ghost sm" data-imp-open="${i}">Buka</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="impSave">Simpan yang ditick</button><button class="btn ghost" id="impClose">Tutup</button></div></div>`;
    $('#impClose').onclick = () => { box.innerHTML = ''; };
    $$('[data-imp-open]', box).forEach((b) => (b.onclick = () => { const r = res[b.dataset.impOpen]; slipDialog(slipOf(r.month) || null, { ...rowOf(r), month: r.month }); }));
    $('#impSave').onclick = async () => {
      const pick = $$('[data-imp]:checked', box).map((c) => res[c.dataset.imp]);
      if (!pick.length) return toast('Tiada slip ditick.', true);
      for (const r of pick) await saveSlip(rowOf(r), r.month, slipOf(r.month));
      box.innerHTML = ''; await reload(); toast(`${pick.length} slip disimpan.`);
      postSlipFlow(pick.map((r) => r.month).sort().at(-1));
    };
  }

  // ---------- pembantu e-BE (anggaran, Borang EA tetap sumber rasmi) ----------
  // Kadar cukai pemastautin (jadual YA2025)
  const TAX_BANDS = [[5000, 0], [20000, 0.01], [35000, 0.03], [50000, 0.06], [70000, 0.11], [100000, 0.19], [400000, 0.25], [600000, 0.26], [2000000, 0.28], [Infinity, 0.30]];
  function taxOf(ci) {
    let t = 0, lo = 0;
    for (const [hi, r] of TAX_BANDS) { if (ci > lo) t += (Math.min(ci, hi) - lo) * r; lo = hi; }
    return round2(ci <= 35000 ? Math.max(0, t - 400) : t); // rebat individu RM400
  }

  // ================= CUKAI =================
  // Katalog pelepasan ikut tahun taksiran (maklumat awam LHDN). Tahun lama TAK diubah bila had dipinda — tambah tahun baru sahaja.
  // YA2025: hasil.gov.my + Borang BE 2025 (kod G rasmi). YA2026: Akta Kewangan 2025 (Akta 874); kod BE 2026 = jangkaan.
  const TAX_GROUPS = { individu: 'Individu & Keluarga', kesihatan: 'Kesihatan & Perubatan', gaya: 'Gaya Hidup & Sukan', insurans: 'Insurans & Caruman', anak: 'Anak' };
  const R25 = [
    { k: 'individual', g: 'individu', n: 'Individu & saudara tanggungan', lim: 9000, be: 'G1', fixed: true, note: 'Diberi automatik.' },
    { k: 'disabled_individual', g: 'individu', n: 'Individu kurang upaya', lim: 7000, be: 'G4' },
    { k: 'education_self', g: 'individu', n: 'Yuran pengajian (sendiri)', lim: 7000, be: 'G5', note: 'Bawah sarjana: undang-undang, perakaunan, kewangan Islam, teknikal, vokasional, industri, saintifik, teknologi. Sarjana / PhD: semua bidang.',
      sub: [{ k: 'upskill', n: 'Kursus peningkatan kemahiran', lim: 2000 }] },
    { k: 'spouse', g: 'individu', n: 'Suami / isteri / alimoni', lim: 4000, be: 'G14', note: 'Pasangan tiada pendapatan atau taksiran bersama.' },
    { k: 'disabled_spouse', g: 'individu', n: 'Suami / isteri kurang upaya', lim: 6000, be: 'G15' },
    { k: 'first_home', g: 'individu', n: 'Faedah pinjaman rumah pertama', lim: 7000, be: 'G22', note: 'SPA 1 Jan 2025 – 31 Dis 2027, satu unit, diduduki sendiri. Had RM7,000 (rumah ≤ RM500k) atau RM5,000 (RM500k–750k).' },
    { k: 'medical', g: 'kesihatan', n: 'Perbelanjaan perubatan (diri, pasangan, anak)', lim: 10000, be: 'G6', note: 'Penyakit serius & rawatan kesuburan masuk terus. Had kecil di bawah berkongsi had RM10,000 ini.',
      sub: [{ k: 'vaccine', n: 'Vaksinasi', lim: 1000 }, { k: 'dental', n: 'Pergigian', lim: 1000 },
        { k: 'medical_exam', n: 'Pemeriksaan penuh / kesihatan mental / ujian & kit kendiri', lim: 1000, be: 'G7' },
        { k: 'child_ld', n: 'Anak kurang upaya pembelajaran (≤ 18)', lim: 6000, be: 'G8' }] },
    { k: 'parents_medical', g: 'kesihatan', n: 'Perubatan ibu bapa / datuk nenek', lim: 8000, be: 'G2', note: 'Rawatan, pergigian, keperluan khas, penjaga (perlu pengesahan doktor).',
      sub: [{ k: 'parents_exam', n: 'Pemeriksaan penuh termasuk vaksin', lim: 1000 }] },
    { k: 'disability_equipment', g: 'kesihatan', n: 'Peralatan sokongan OKU', lim: 6000, be: 'G3', note: 'Untuk diri, pasangan, anak atau ibu bapa OKU.' },
    { k: 'lifestyle', g: 'gaya', n: 'Gaya hidup', lim: 2500, be: 'G9', auto: 'internet', note: 'Buku / majalah, komputer, telefon pintar, tablet, bil internet atas nama sendiri, kursus kemahiran.' },
    { k: 'sports', g: 'gaya', n: 'Gaya hidup – sukan', lim: 1000, be: 'G10', note: 'Peralatan sukan, sewa / fi masuk kemudahan, yuran pertandingan, keahlian gim.' },
    { k: 'ev', g: 'gaya', n: 'Pengecasan EV & mesin kompos', lim: 2500, be: 'G21', note: 'Bukan untuk perniagaan. Mesin kompos sekali dalam YA 2025–2027.' },
    { k: 'life_epf', g: 'insurans', n: 'Insurans hayat / takaful & KWSP', lim: 7000, be: 'G17', note: 'Had gabungan RM7,000.',
      sub: [{ k: 'epf', n: 'KWSP (potongan pekerja)', lim: 4000, auto: 'epf' }, { k: 'life', n: 'Insurans hayat / takaful keluarga', lim: 3000, auto: 'life', note: 'Diri & pasangan sahaja.' }] },
    { k: 'edu_med_ins', g: 'insurans', n: 'Insurans pendidikan & perubatan', lim: 4000, be: 'G19', auto: 'medins' },
    { k: 'prs', g: 'insurans', n: 'Skim Persaraan Swasta (PRS) / anuiti tertangguh', lim: 3000, be: 'G18' },
    { k: 'sspn', g: 'insurans', n: 'Simpanan bersih SSPN', lim: 8000, be: 'G13', note: 'Deposit tolak pengeluaran dalam tahun yang sama.' },
    { k: 'socso', g: 'insurans', n: 'PERKESO (SOCSO + EIS)', lim: 350, be: 'G20', auto: 'perkeso' },
    { k: 'child_u18', g: 'anak', n: 'Anak bawah 18 tahun', lim: 2000, be: 'G16a', perChild: true },
    { k: 'child_preu', g: 'anak', n: 'Anak 18+ (A-Level / matrikulasi / pra-U)', lim: 2000, be: 'G16b', perChild: true },
    { k: 'child_tertiary', g: 'anak', n: 'Anak 18+ (diploma ke atas)', lim: 8000, be: 'G16b', perChild: true },
    { k: 'disabled_child', g: 'anak', n: 'Anak kurang upaya', lim: 8000, be: 'G16c', perChild: true, note: 'Tambahan RM8,000 jika belajar diploma ke atas.' },
    { k: 'childcare', g: 'anak', n: 'Yuran taska / tadika', lim: 3000, be: 'G12', note: 'Anak ≤ 6 tahun. Suami atau isteri sahaja yang tuntut.' },
    { k: 'breastfeeding', g: 'anak', n: 'Alatan penyusuan ibu', lim: 1000, be: 'G11', note: 'Pembayar cukai wanita, anak ≤ 2 tahun, sekali setiap 2 YA.' },
  ];
  function reliefYear(base, patch, add) { // salin katalog tahun lepas + pindaan
    const L = JSON.parse(JSON.stringify(base));
    const find = (k) => { for (const r of L) { if (r.k === k) return r; const s = (r.sub || []).find((x) => x.k === k); if (s) return s; } return null; };
    for (const [k, p] of Object.entries(patch)) Object.assign(find(k), p);
    for (const [after, r] of add) L.splice(L.findIndex((x) => x.k === after) + 1, 0, r);
    return L;
  }
  const R26 = reliefYear(R25, {
    education_self: { note: R25[2].note + ' Had kecil kursus kemahiran RM2,000 untuk YA 2026 belum disahkan LHDN.' },
    vaccine: { note: 'Kini semua vaksin berdaftar NPRA.', isNew: true },
    child_ld: { lim: 10000, isNew: true, note: 'Had dinaikkan dari RM6,000, tapi masih berkongsi had perubatan RM10,000.' },
    parents_exam: { note: 'Vaksin mesti berdaftar NPRA.' },
    ev: { n: 'EV, mesin kompos, pengisar sisa makanan & CCTV', isNew: true, note: 'Bukan perniagaan. Pengecasan EV setiap tahun; mesin kompos sekali dalam YA 2025–2027; pengisar sisa makanan & CCTV rumah sekali dalam YA 2026–2027. CCTV langganan tak layak.' },
    life_epf: { isNew: true },
    life: { note: 'Kini termasuk anak (bawah 18, belajar sepenuh masa, atau OKU) selain diri & pasangan.' },
    childcare: { isNew: true, note: 'Taska / tadika: anak ≤ 6 tahun. Baharu: pusat jagaan berdaftar (Akta 506) untuk anak ≤ 12 tahun. Satu had RM3,000 setiap pembayar cukai; suami atau isteri sahaja.' },
  }, [['sports', { k: 'tourism', g: 'gaya', n: 'Fi masuk tarikan pelancongan / kebudayaan & kesenian', lim: 1000, isNew: true, note: 'YA 2026 sahaja (Tahun Melawat Malaysia). Fi masuk sahaja, perlu resit; kriteria ditetapkan MOTAC.' }]]);
  const RELIEFS = {
    2025: { list: R25, beOfficial: true, src: 'hasil.gov.my + Borang BE 2025', deadline: '30 Apr 2026 (e-Filing +15 hari: 15 Mei 2026)' },
    2026: { list: R26, beOfficial: false, src: 'Akta Kewangan 2025 (Akta 874). LHDN belum terbit jadual YA 2026', deadline: 'jangkaan 30 Apr 2027 (+15 hari e-Filing, belum disahkan)' },
  };
  const TELCO_RE = /celcom|digi|maxis|unifi|u ?mobile|yes ?4g|time fibre|internet/i;
  const TAKAFUL_RE = /takaful|insurans/i;
  const taxYears = () => Object.keys(RELIEFS).map(Number).sort((a, b) => b - a);
  function defaultYa() {
    const d = new Date(), y = d.getFullYear(), c = d.getMonth() < 4 ? y - 1 : y; // Jan-Apr = musim isi borang tahun lepas
    return RELIEFS[c] ? c : taxYears()[0];
  }
  const taxCfg = (ya) => ({ takaful: 'life', lifePart: 0, internet: true, ...(S.settings['tax_' + ya] || {}) });

  // nilai auto dari slip gaji + Rekod (entries 'done') untuk tahun itu
  function taxAuto(ya, proj) {
    const yr = String(ya), cfg = taxCfg(ya);
    const slips = S.payslips.filter((s) => s.month.startsWith(yr));
    const n = slips.length, last = slips[0];
    const doProj = !!proj && ya === new Date().getFullYear() && n > 0 && n < 12; // unjuran hanya utk tahun semasa
    const tot = (k) => round2(slips.reduce((t, s) => t + num(s[k]), 0) + (doProj ? (12 - n) * num(last[k]) : 0));
    const pers = S.periods.filter((p) => p.month.startsWith(yr));
    const paid = (re) => {
      const its = S.items.filter((i) => re.test(i.name) && i.paid_by !== 'company');
      let sum = 0, months = 0;
      for (const p of pers) {
        const done = S.entries.filter((e) => e.period_id === p.id && e.status === 'done' && its.some((i) => i.id === e.item_id));
        if (done.length) months++;
        sum += done.reduce((t, e) => t + num(e.amount ?? its.find((i) => i.id === e.item_id).amount), 0);
      }
      const missing = doProj ? Math.max(0, 12 - pers.length) : 0; // bulan belum dibuka = ikut amaun item aktif sekarang
      const extra = missing * its.filter((i) => i.active).reduce((t, i) => t + num(i.amount), 0);
      return { amt: round2(sum + extra), months, missing, names: its.filter((i) => i.active).map((i) => i.name) };
    };
    const tk = paid(TAKAFUL_RE), net = paid(TELCO_RE);
    let life = 0, medins = 0;
    if (cfg.takaful === 'life') life = tk.amt;
    else if (cfg.takaful === 'medins') medins = tk.amt;
    else if (cfg.takaful === 'split') { life = Math.min(tk.amt, num(cfg.lifePart)); medins = round2(tk.amt - life); }
    return { n, doProj, last, gross: tot('gross'), pcb: tot('pcb'), epf: tot('epf'), perkeso: round2(tot('socso') + tot('eis')),
      life, medins, internet: cfg.internet ? net.amt : 0, tk, net, cfg };
  }

  function taxCalc(ya, proj) {
    const cat = RELIEFS[ya], A = taxAuto(ya, proj);
    const claims = S.taxClaims.filter((c) => c.ya === ya);
    const sumK = (k) => round2(claims.filter((c) => c.relief_key === k).reduce((t, c) => t + num(c.amount), 0));
    const autoOf = (x) => (x.auto ? num(A[x.auto]) : 0);
    const rows = cat.list.map((r) => {
      const subs = (r.sub || []).map((s) => { const claimed = sumK(s.k), auto = autoOf(s), raw = round2(claimed + auto); return { ...s, claimed, auto, raw, used: round2(Math.min(raw, s.lim)) }; });
      const claimed = sumK(r.k), auto = autoOf(r);
      const direct = r.fixed ? r.lim : round2(claimed + auto);
      const capped = direct + subs.reduce((t, s) => t + s.used, 0);
      const used = round2(r.perChild ? capped : Math.min(capped, r.lim));
      return { ...r, subs, claimed, auto, raw: round2(direct + subs.reduce((t, s) => t + s.raw, 0)), used, room: r.perChild ? null : round2(r.lim - used) };
    });
    const relief = round2(rows.reduce((t, r) => t + r.used, 0));
    const ci = Math.max(0, round2(A.gross - relief));
    const tax = taxOf(ci);
    return { ya, cat, A, rows, claims, relief, ci, tax, bal: round2(tax - A.pcb), save1k: round2(tax - taxOf(Math.max(0, ci - 1000))) };
  }
  const reliefName = (ya, k) => { for (const r of RELIEFS[ya]?.list || []) { if (r.k === k) return r.n; const s = (r.sub || []).find((x) => x.k === k); if (s) return `${r.n} › ${s.n}`; } return k; };

  function yearEndRooms(T) { // baki had yang biasa dipakai, untuk peringatan hujung tahun
    const out = [];
    for (const r of T.rows) {
      if (['lifestyle', 'sports', 'tourism'].includes(r.k) && r.room > 0) out.push([r.n, r.room]);
      for (const s of r.subs) if (s.k === 'medical_exam' && s.lim - s.used > 0 && r.room > 0) out.push([s.n, round2(Math.min(s.lim - s.used, r.room))]);
    }
    return out;
  }

  function renderTax(v) {
    if (!S.taxYa || !RELIEFS[S.taxYa]) S.taxYa = defaultYa();
    const ya = S.taxYa, now = new Date(), curYear = now.getFullYear();
    const proj = S.taxProj !== false;
    const T = taxCalc(ya, proj), A = T.A, cat = T.cat;
    const rebateRoom = round2(35000 - T.ci);
    const showYearEnd = ya === curYear && now.getMonth() >= 9;
    const rooms = showYearEnd ? yearEndRooms(T) : [];
    const daysLeft = Math.ceil((new Date(curYear, 11, 31) - now) / 86400000);
    const be = (x) => (x.be ? `<span class="be">${x.be}${cat.beOfficial ? '' : '*'}</span>` : '');
    const badge = (x) => (x.isNew ? ' <span class="tag-new">BAHARU</span>' : '');
    const barRow = (x, lim, used, raw, sub) => {
      const pct = lim ? Math.min(100, Math.round(used / lim * 100)) : 0;
      const src = [x.claimed ? `tuntutan ${rm(x.claimed)}` : '', x.auto ? `auto ${rm(x.auto)}` : ''].filter(Boolean).join(' + ');
      return `<div class="relief${sub ? ' sub' : ''}">
        <div class="row"><b class="grow">${sub ? '› ' : ''}${esc(x.n)}${badge(x)} ${be(x)}</b>
          <span class="nowrap">${amt(used)} <span class="muted small">/ ${rm(lim)}${x.perChild ? ' setiap anak' : ''}</span></span>
          <button class="btn ghost sm" data-add-claim="${x.k}" title="Tambah tuntutan">+</button></div>
        ${x.perChild ? '' : `<div class="bar"><i class="${raw > lim ? 'warn' : ''}" style="width:${pct}%"></i></div>`}
        ${src || x.note ? `<div class="small muted">${src ? esc(src) + (raw > lim ? ` · lebih had ${rm(round2(raw - lim))}, tak dikira` : '') : ''}${src && x.note ? ' · ' : ''}${x.note ? esc(x.note) : ''}</div>` : ''}
      </div>`;
    };
    const groups = Object.entries(TAX_GROUPS).map(([g, label]) => {
      const rs = T.rows.filter((r) => r.g === g);
      const used = round2(rs.reduce((t, r) => t + r.used, 0));
      const open = rs.some((r) => r.used > 0 && !r.fixed) || g === 'gaya' || g === 'insurans';
      return `<details class="card tax-group" ${open ? 'open' : ''}><summary><b>${label}</b><span class="muted small">${rs.length} pelepasan · ${amt(used)}</span></summary>
        ${rs.map((r) => barRow(r, r.lim, r.used, r.raw) + r.subs.map((s) => barRow(s, s.lim, s.used, s.raw, true)).join('')).join('')}
      </details>`;
    }).join('');

    // panduan e-Filing: had kecil yg ada kod sendiri (cth G7, G8) diasingkan dari induk
    const guide = [['Pendapatan penggajian (ikut Borang EA)', A.gross, '']];
    for (const r of T.rows) {
      if (!r.used) continue;
      const own = r.subs.filter((s) => s.be && s.used);
      const ownSum = round2(own.reduce((t, s) => t + s.used, 0));
      if (round2(r.used - ownSum) > 0) guide.push([r.n, round2(r.used - ownSum), r.be]);
      own.forEach((s) => guide.push([s.n, s.used, s.be]));
    }
    guide.push(['Jumlah pelepasan', T.relief, ''], ['Pendapatan bercukai', T.ci, ''], ['PCB / potongan cukai bulanan', A.pcb, '']);

    const tk = A.tk, cfg = A.cfg;
    v.innerHTML = `
      <div class="card row tax-top"><div class="pills grow" style="margin:0">${taxYears().map((y) => `<button class="pill ${y === ya ? 'on' : ''}" data-ya="${y}">YA ${y}</button>`).join('')}</div>
        ${A.n && A.n < 12 && ya === curYear ? `<button class="btn ghost sm" id="taxProj">${proj ? `Tunjuk ${A.n} slip sebenar` : 'Anggaran 12 bulan'}</button>` : ''}
        <button class="btn primary sm" id="addClaim">+ Tuntutan / resit</button></div>
      <p class="muted small" style="margin:-4px 2px 0">Sumber had: ${esc(cat.src)}.${cat.beOfficial ? '' : ' * Kod medan BE ialah jangkaan; Borang BE ' + ya + ' biasanya keluar sekitar Mac ' + (ya + 1) + '.'} Tarikh akhir: ${esc(cat.deadline)}.</p>
      ${!A.n ? `<div class="alert warn">Tiada slip gaji untuk ${ya}. Anggaran cukai perlukan slip (tab Gaji).</div>` : ''}
      <div class="grid g4">
        <div class="card kpi"><div class="lbl">Pendapatan kasar ${ya}</div><div class="val">${amt(A.gross)}</div><div class="sub">${A.doProj ? `${A.n} slip + ${12 - A.n} bulan anggaran` : `${A.n} slip sebenar`}</div></div>
        <div class="card kpi"><div class="lbl">Jumlah pelepasan</div><div class="val good">${amt(T.relief)}</div><div class="sub">${T.claims.length} tuntutan + auto</div></div>
        <div class="card kpi"><div class="lbl">Pendapatan bercukai</div><div class="val">${amt(T.ci)}</div><div class="sub">Kasar − pelepasan</div></div>
        <div class="card kpi"><div class="lbl">Anggaran cukai</div><div class="val ${T.tax > 0 ? 'bad' : 'good'}">${amt(T.tax)}</div><div class="sub">${T.ci <= 35000 ? 'Selepas rebat RM400 · ' : ''}PCB ${rm(A.pcb)} · ${T.bal > 0 ? `perlu bayar ${rm(T.bal)}` : T.bal < 0 ? `refund ${rm(-T.bal)}` : 'tiada baki'}</div></div>
      </div>

      <div class="grid g2">
        <div class="card"><div class="card-h"><h2>Ruang rebat RM400</h2><span class="muted small">had pendapatan bercukai RM35,000</span></div>
          <div class="bar"><i class="${rebateRoom < 0 ? 'over' : rebateRoom < 3000 ? 'warn' : ''}" style="width:${Math.min(100, Math.round(T.ci / 35000 * 100))}%"></i></div>
          <p class="small">${rebateRoom >= 0
            ? `Pendapatan bercukai boleh naik <b>${amt(rebateRoom)}</b> lagi (≈ ${rm(rebateRoom / 12)} sebulan) sebelum rebat RM400 hilang.`
            : `Dah lepas RM35,000 sebanyak ${amt(-rebateRoom)}, jadi rebat RM400 tak dapat.`}</p>
          <p class="small ${T.save1k > 0 ? '' : 'muted'}">${T.save1k > 0
            ? `Setiap RM1,000 pelepasan tambahan sekarang jimat <b>${rm(T.save1k)}</b> cukai.`
            : `Cukai dah RM0, jadi pelepasan tambahan tak jimat duit tahun ini. Tetap simpan resit (audit LHDN 7 tahun), tapi jangan beli barang semata-mata untuk tuntut.`}</p></div>
        <div class="card"><div class="card-h"><h2>Auto dari data</h2><span class="muted small">disimpan ikut YA ${ya}</span></div>
          <ul class="small tight">
            <li>KWSP ${amt(A.epf)} &amp; PERKESO+EIS ${amt(A.perkeso)} dari ${A.n} slip${A.doProj ? ' + anggaran' : ''}.</li>
            <li>Takaful ${amt(tk.amt)} dari Rekod (${tk.months} bulan dah bayar${tk.missing ? ` + ${tk.missing} bulan anggaran` : ''})${tk.names.length ? `: ${tk.names.map(esc).join(', ')}` : ''}.</li>
            <li>Telco / internet ${amt(A.net.amt)}${cfg.internet ? '' : ' (tak dikira)'} (${A.net.names.map(esc).join(', ') || 'tiada item'}) → Gaya hidup. Bil internet atas nama sendiri sahaja; bayaran Device Contract telefon juga layak.</li>
          </ul>
          <form id="taxCfgForm" class="grid fit">
            <label>Takaful masuk ke<select name="takaful">
              ${[['life', 'Insurans hayat (had 3k)'], ['medins', 'Insurans perubatan (had 4k)'], ['split', 'Bahagi dua'], ['off', 'Jangan kira']].map(([k, l]) => `<option value="${k}" ${cfg.takaful === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
            <label>Bahagian hayat setahun (RM)<input name="lifePart" type="number" step="0.01" min="0" value="${num(cfg.lifePart) || ''}" placeholder="jika Bahagi dua"></label>
            <label class="row" style="align-self:end"><input type="checkbox" name="internet" ${cfg.internet ? 'checked' : ''} style="width:auto"> Kira telco</label>
            <button class="btn sm" type="submit">Simpan</button>
          </form>
          <p class="muted small">Semak sijil takaful: bahagian hayat masuk Insurans hayat; kad perubatan / hospital masuk Insurans perubatan.</p></div>
      </div>

      ${showYearEnd ? `<div class="card"><div class="card-h"><h2>Peringatan hujung tahun</h2><span class="muted small">${daysLeft} hari lagi ke 31 Dis ${curYear}</span></div>
        ${rooms.length ? rooms.map(([n, r]) => `<div class="relief"><div class="row"><span class="grow">${esc(n)}</span><span class="nowrap">baki ${amt(r)}</span></div></div>`).join('') : '<p class="muted small">Semua had biasa dah penuh.</p>'}
        <p class="small ${T.save1k > 0 ? '' : 'muted'}">${T.save1k > 0 ? 'Belian yang memang dirancang (gajet, buku, gim, pemeriksaan kesihatan) lebih baik dibuat sebelum 31 Dis supaya masuk YA ini.' : 'Cukai anggaran RM0, jadi baki ini tak perlu dihabiskan. Kalau memang nak beli, buat sebelum 31 Dis dan simpan resit.'}</p></div>` : ''}

      ${groups}

      <div class="card"><div class="card-h"><h2>Tuntutan &amp; resit YA ${ya}</h2><span class="muted small">${T.claims.length} rekod · ${T.claims.filter((c) => c.receipt_path).length} resit</span></div>
        <div class="tbl-wrap"><table><thead><tr><th>Tarikh</th><th>Kategori</th><th>Keterangan</th><th class="r">Amaun</th><th></th></tr></thead><tbody>
          ${T.claims.map((c) => `<tr><td class="nowrap">${fmtDate(c.claim_date)}</td><td class="small">${esc(reliefName(ya, c.relief_key))}</td><td class="small">${esc(c.description || '')}</td><td class="r">${amt(c.amount)}</td>
            <td class="r nowrap">${c.receipt_path ? `<button class="btn ghost sm" data-receipt="${c.id}">Resit</button> ` : '<span class="small bad">tiada resit</span> '}<button class="btn ghost sm" data-edit-claim="${c.id}">Edit</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Belum ada tuntutan. Tekan "+ Tuntutan / resit" atau "+" pada kategori.</td></tr>'}
        </tbody></table></div></div>

      <div class="card"><div class="card-h"><h2>Panduan isi e-Filing BE ${ya}</h2><span class="muted small">MyTax · mytax.hasil.gov.my</span></div>
        <div class="tbl-wrap"><table class="ebe"><tbody>
          ${guide.map(([l, val, code]) => `<tr><td>${code ? `<span class="be">${code}${cat.beOfficial ? '' : '*'}</span> ` : ''}${esc(l)}</td><td class="r nowrap">${amt(val)} <button class="btn ghost sm" data-copy="${num(val).toFixed(2)}">Salin</button></td></tr>`).join('')}
        </tbody></table></div>
        <ul class="muted small"><li>Angka pendapatan & PCB rasmi ikut Borang EA dari majikan (sebelum 28 Feb). Ganti anggaran ini dengan angka EA bila dapat.</li>
          <li>Isi hanya pelepasan yang ada resit / bukti. Simpan resit 7 tahun.</li></ul></div>`;

    $$('[data-ya]', v).forEach((b) => (b.onclick = () => { S.taxYa = Number(b.dataset.ya); render(); }));
    if ($('#taxProj')) $('#taxProj').onclick = () => { S.taxProj = !proj; render(); };
    $('#addClaim').onclick = () => claimDialog(null, ya);
    $$('[data-add-claim]', v).forEach((b) => (b.onclick = () => claimDialog(null, ya, b.dataset.addClaim)));
    $$('[data-edit-claim]', v).forEach((b) => (b.onclick = () => claimDialog(S.taxClaims.find((c) => c.id === b.dataset.editClaim), ya)));
    $$('[data-receipt]', v).forEach((b) => (b.onclick = () => viewReceipt(S.taxClaims.find((c) => c.id === b.dataset.receipt))));
    $$('[data-copy]', v).forEach((b) => (b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); toast('Disalin: ' + b.dataset.copy); } catch (_) { toast('Tak dapat salin.', true); } }));
    $('#taxCfgForm').onsubmit = async (e) => {
      e.preventDefault(); const fd = new FormData(e.target);
      await q(sb.from('settings').upsert({ key: 'tax_' + ya, value: { takaful: fd.get('takaful'), lifePart: num(fd.get('lifePart')), internet: fd.get('internet') === 'on' } }));
      await reload(); toast('Tetapan auto YA ' + ya + ' disimpan.');
    };
  }

  // ---------- tuntutan + resit ----------
  const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
  async function shrinkImage(file) { // gambar besar -> JPEG max 2000px (jimat storan free tier)
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 800 * 1024) return file;
    try {
      const bmp = await createImageBitmap(file);
      const sc = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
      return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
    } catch (_) { return file; }
  }

  function claimDialog(c, ya, presetKey) {
    const cat = RELIEFS[ya];
    const key = c?.relief_key || presetKey || 'lifestyle';
    const opts = Object.entries(TAX_GROUPS).map(([g, label]) => `<optgroup label="${label}">${cat.list.filter((r) => r.g === g && !r.fixed).map((r) =>
      `<option value="${r.k}" ${r.k === key ? 'selected' : ''}>${esc(r.n)} (${rm(r.lim)})</option>` + (r.sub || []).map((s) => `<option value="${s.k}" ${s.k === key ? 'selected' : ''}>  › ${esc(s.n)} (${rm(s.lim)})</option>`).join('')).join('')}</optgroup>`).join('');
    const today = todayIso();
    const defDate = c?.claim_date || (today.startsWith(String(ya)) ? today : `${ya}-12-31`);
    dialog(`<h2>${c ? 'Edit' : 'Tambah'} tuntutan YA ${ya}</h2>
      <label>Kategori<select name="relief_key" required>${opts}</select></label>
      <div class="grid g2"><label>Tarikh resit<input name="claim_date" type="date" min="${ya}-01-01" max="${ya}-12-31" value="${defDate}" required></label>
        <label>Amaun (RM)<input name="amount" type="number" step="0.01" min="0" value="${c?.amount ?? ''}" required></label></div>
      <label>Keterangan<input name="description" maxlength="200" value="${esc(c?.description || '')}" placeholder="cth Buku, kedai, no. invois"></label>
      <label>Resit (gambar / PDF, maks 10MB)<input name="receipt" type="file" accept="image/jpeg,image/png,image/webp,application/pdf,image/*"></label>
      ${c?.receipt_path ? `<p class="small">Resit sekarang: ${esc(c.receipt_name || 'fail')} <label class="row small" style="display:inline-flex"><input type="checkbox" name="dropReceipt" style="width:auto"> buang resit</label></p>` : ''}
      ${c ? '<button class="btn ghost sm bad" type="button" id="delClaim">Padam tuntutan ini</button>' : ''}`, async (fd) => {
      const row = { ya, relief_key: fd.get('relief_key'), claim_date: fd.get('claim_date'), amount: num(fd.get('amount')), description: (fd.get('description') || '').trim() || null };
      if (!row.claim_date.startsWith(String(ya))) throw new Error(`Tarikh mesti dalam tahun ${ya}.`);
      let file = fd.get('receipt');
      const oldPath = c?.receipt_path || null;
      if (file && file.size) {
        if (!RECEIPT_TYPES.includes(file.type)) throw new Error('Jenis fail tak disokong. Guna JPG, PNG, WEBP atau PDF (gambar HEIC: tukar ke JPG dulu).');
        file = await shrinkImage(file);
        if (file.size > 10 * 1024 * 1024) throw new Error('Fail melebihi 10MB.');
        const ext = file.type === 'application/pdf' ? 'pdf' : file.type.split('/')[1].replace('jpeg', 'jpg');
        const path = `${ya}/${crypto.randomUUID()}.${ext}`;
        const { error } = await sb.storage.from('receipts').upload(path, file, { contentType: file.type, upsert: false });
        if (error) throw new Error('Muat naik resit gagal: ' + error.message);
        Object.assign(row, { receipt_path: path, receipt_name: file.name.slice(0, 120), receipt_type: file.type });
      } else if (fd.get('dropReceipt') === 'on') Object.assign(row, { receipt_path: null, receipt_name: null, receipt_type: null });
      if (c) await q(sb.from('tax_claims').update(row).eq('id', c.id));
      else await q(sb.from('tax_claims').insert(row));
      if (oldPath && 'receipt_path' in row && row.receipt_path !== oldPath) await sb.storage.from('receipts').remove([oldPath]);
      await reload(); toast('Tuntutan disimpan.');
    });
    if (c) $('#delClaim').onclick = async () => {
      if (!confirm('Padam tuntutan ini' + (c.receipt_path ? ' berserta resitnya' : '') + '?')) return;
      if (c.receipt_path) await sb.storage.from('receipts').remove([c.receipt_path]);
      await q(sb.from('tax_claims').delete().eq('id', c.id));
      $('#dlg').close(); await reload(); toast('Tuntutan dipadam.');
    };
  }

  async function viewReceipt(c) {
    const { data, error } = await sb.storage.from('receipts').download(c.receipt_path);
    if (error) return toast('Gagal buka resit: ' + error.message, true);
    const url = URL.createObjectURL(data);
    const d = $('#dlg'), f = $('#dlgForm');
    f.oninput = null; f.onsubmit = (e) => e.preventDefault();
    f.innerHTML = `<h2>Resit · ${esc(c.description || reliefName(c.ya, c.relief_key))}</h2>
      ${/^image\//.test(c.receipt_type || data.type) ? `<img class="receipt-img" src="${url}" alt="Resit">` : `<p class="muted">Fail PDF: ${esc(c.receipt_name || '')}</p>`}
      <div class="dlg-actions"><a class="btn ghost" href="${url}" download="${esc(c.receipt_name || 'resit')}">Muat turun</a><button class="btn primary" type="button" id="dlgCancel">Tutup</button></div>`;
    $('#dlgCancel').onclick = () => d.close();
    d.addEventListener('close', () => URL.revokeObjectURL(url), { once: true });
    d.showModal();
  }

  // ================= TETAPAN =================
  const START_VIEWS = ['ringkasan', 'rekod', 'matlamat', 'item', 'pinjaman', 'gaji', 'cukai', 'whatif'];
  const segc = (key, cur, opts) => `<div class="segc" role="radiogroup">${opts.map(([val, l, sub]) => `<button type="button" role="radio" aria-checked="${val === cur}" class="${val === cur ? 'on' : ''}" data-pref="${key}" data-val="${val}">${l}${sub ? `<span>${sub}</span>` : ''}</button>`).join('')}</div>`;
  const prow = (label, hint, ctl) => `<div class="prow"><div class="prow-l"><b>${label}</b>${hint ? `<div class="muted small">${hint}</div>` : ''}</div>${ctl}</div>`;
  const toDate = (s) => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(String(s)) ? s : s + 'Z'); // auth.sessions.refreshed_at = timestamp tanpa zon (UTC)
  const ago = (s) => { if (!s) return '—'; const m = Math.round((Date.now() - toDate(s).getTime()) / 60000); return m < 1 ? 'baru tadi' : m < 60 ? `${m} min lalu` : m < 1440 ? `${Math.round(m / 60)} jam lalu` : `${Math.round(m / 1440)} hari lalu`; };
  const dtShort = (s) => toDate(s).toLocaleString('en-MY', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const daysSince = (s) => (s ? Math.floor((Date.now() - toDate(s).getTime()) / 86400000) : null);
  function uaLabel(ua) {
    ua = ua || '';
    const b = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Pelayar';
    const o = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'peranti lain';
    return `${b} · ${o}`;
  }
  const KA_SRC = { github: 'GitHub Actions', pc: 'Skrip PC' };

  function renderSettings(v) {
    const sp = split(), fs = fontScale();
    const lbDays = daysSince(S.settings.last_backup);
    const pdDay = num(S.settings.payday_day);
    const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    v.innerHTML = `
      <div class="card"><div class="card-h"><h2>Paparan</h2><span class="muted small">disimpan untuk peranti ini sahaja</span></div>
        <div class="stack">
          <div><b>Saiz teks</b> <span class="muted small">· ${FONT_SIZES.find(([s]) => s === fs)[1]} (${Math.round(fs * 100)}%)</span></div>
          <div class="fs-opts" role="radiogroup" aria-label="Saiz teks">
            ${FONT_SIZES.map(([s, l]) => `<button type="button" class="fs-opt ${s === fs ? 'on' : ''}" role="radio" aria-checked="${s === fs}" data-fs="${s}"><b style="font-size:${s * 1.15}rem">Aa</b><span>${l}</span></button>`).join('')}
          </div>
          <div class="fs-preview"><div class="kpi"><div class="lbl">Contoh · Pendapatan bulanan</div><div class="val">${amt(income())}</div><div class="sub">Begini rupa teks &amp; nombor dalam app.</div></div></div>
          ${prow('Tema', 'Auto = ikut tetapan telefon / komputer.', segc('theme', pref('theme', 'auto'), [['auto', 'Auto'], ['light', 'Terang'], ['dark', 'Gelap']]))}
          ${prow('Ketumpatan', 'Padat = kurang ruang kosong, lebih banyak baris nampak.', segc('density', pref('density', 'comfy'), [['comfy', 'Selesa'], ['compact', 'Padat']]))}
          ${prow('Animasi', 'Kurangkan = tiada peralihan sidebar / laci / bar.', segc('motion', pref('motion', 'auto'), [['auto', 'Ikut sistem'], ['reduce', 'Kurangkan'], ['full', 'Penuh']]))}
          ${prow('Format nombor', 'Format Ringkas / Tanpa sen: letak tetikus atas amaun untuk nilai penuh.', segc('num', numFmt, [['full', 'Penuh', rmAs(10034.75, 'full')], ['nosen', 'Tanpa sen', rmAs(10034.75, 'nosen')], ['short', 'Ringkas', rmAs(10034.75, 'short')]]))}
          ${prow('Bahasa menu', 'Label sidebar &amp; bar atas sahaja; isi kandungan kekal BM.', segc('lang', pref('lang', 'ms'), [['ms', 'BM'], ['en', 'English']]))}
          ${prow('Tab mula', 'Tab yang terbuka selepas log masuk.', `<select id="startSel" aria-label="Tab mula">${START_VIEWS.map((k) => `<option value="${k}" ${pref('start', 'ringkasan') === k ? 'selected' : ''}>${navName(k)}</option>`).join('')}</select>`)}
          ${prow('Rekod buka dalam', '', segc('rekod', pref('rekod', 'matrix'), [['matrix', 'Jadual penuh'], ['list', 'Senarai semak']]))}
          <div class="row"><button class="btn ghost sm" id="resetPrefs">Reset tetapan paparan</button><span class="muted small">Kembalikan semua tetapan peranti ini (termasuk sidebar &amp; privasi peranti) ke asal.</span></div>
        </div></div>

      <div class="grid g2">
        <div class="card"><div class="card-h"><h2>Privasi &amp; keselamatan</h2></div>
          <div class="stack">
            ${prow('Mula dengan Sorok RM', 'Amaun dikaburkan setiap kali app dibuka (peranti ini).', segc('private-start', pref('private-start', '0'), [['0', 'Tidak'], ['1', 'Ya']]))}
            ${prow('Kabur bila tukar app', 'Amaun dikaburkan bila tab / app tak aktif, cth app switcher iPhone (peranti ini).', segc('blur-away', pref('blur-away', '0'), [['0', 'Tidak'], ['1', 'Ya']]))}
            ${prow('Log keluar auto', 'Selepas tiada aktiviti. Untuk semua peranti.', `<select id="idleSel" aria-label="Log keluar auto">${[5, 15, 30, 60].map((m) => `<option value="${m}" ${m === idleMin() ? 'selected' : ''}>${m} minit</option>`).join('')}</select>`)}
            <p class="muted small">Data dalam Supabase (bukan repo GitHub). Akses: akaun anda + kod 2FA. Tutup tab = log keluar.</p>
          </div></div>
        <div class="card"><div class="card-h"><h2>Sesi &amp; peranti</h2><button class="btn ghost sm" id="loadSess">Muat semula</button></div>
          <div id="sessBox"><p class="muted small">Memuatkan…</p></div>
          <div class="row" style="margin-top:10px"><button class="btn sm" id="signOutOthers">Log keluar semua peranti lain</button><span class="muted small">Peranti ini kekal log masuk.</span></div></div>
      </div>

      <div class="grid g2">
        <div class="card"><div class="card-h"><h2>Pendapatan, peraturan &amp; hari gaji</h2></div>
          <form id="setForm" class="stack">
            <label>Pendapatan bulanan (RM)<input name="income" type="number" step="0.01" min="0" value="${income()}" required></label>
            <div class="grid fit">${Object.entries(BUCKETS).map(([k, l]) => `<label>${l} %<input name="${k}" type="number" min="0" max="100" value="${num(sp[k])}" required></label>`).join('')}</div>
            <label>Hari gaji (tarikh setiap bulan)<select name="payday_day"><option value="">Auto (ikut 3 bulan lepas: ${paydayDayOf(true)}hb)</option>${Array.from({ length: 31 }, (_, i) => i + 1).map((d) => `<option value="${d}" ${d === pdDay ? 'selected' : ''}>${d}hb</option>`).join('')}</select></label>
            <p class="muted small" style="margin:-4px 0 0">Untuk bar "Hari gaji" di Ringkasan &amp; tarikh gaji bulan baru. Tarikh tak wujud (cth 31 Feb) = hari terakhir bulan.</p>
            <button class="btn primary" type="submit">Simpan</button>
          </form></div>
        <div class="card"><div class="card-h"><h2>Data &amp; backup</h2></div>
          <div class="stack">
            <div class="alert ${lbDays == null || lbDays > 30 ? 'warn' : 'okay'}">Backup terakhir: <b>${lbDays == null ? 'belum pernah' : `${fmtDate(String(S.settings.last_backup).slice(0, 10))} (${lbDays} hari lalu)`}</b>. ${lbDays == null || lbDays > 30 ? 'Disyorkan backup sebulan sekali.' : 'Bagus.'}</div>
            <div class="row"><button class="btn primary" id="expJson">Eksport JSON (backup penuh)</button><button class="btn" id="expCsv">Eksport CSV rekod</button></div>
            <p class="muted small" style="margin:0">Backup JSON = semua jadual termasuk tuntutan cukai. Gambar resit tak termasuk (kekal dalam storan Supabase).</p>
            <div class="row"><button class="btn ghost" id="restoreBtn">Pulihkan dari backup JSON</button><input type="file" id="restoreFile" accept="application/json,.json" hidden></div>
            <button class="btn ghost" id="showAudit">Lihat audit log (50 terakhir)</button>
          </div></div>
      </div>

      <div class="grid g2">
        <div class="card"><div class="card-h"><h2>Pasang sebagai app</h2></div>
          ${standalone ? '<p><b class="good">✓ Dah dipasang.</b> <span class="muted small">Anda sedang guna versi app.</span></p>'
            : installEvt ? '<p class="small">Pasang Zak Financial macam app biasa: ikon sendiri, skrin penuh tanpa bar pelayar.</p><button class="btn primary" id="installBtn">Pasang Zak Financial</button>'
            : ios ? '<ol class="small tight"><li>Buka laman ini dalam <b>Safari</b>.</li><li>Tekan butang <b>Kongsi</b> (petak dengan anak panah ke atas).</li><li>Pilih <b>Add to Home Screen</b> / <b>Tambah ke Skrin Utama</b>.</li></ol>'
            : '<ol class="small tight"><li>Chrome / Edge: buka menu <b>⋮</b>.</li><li>Pilih <b>Install app</b> / <b>Cast, save and share › Install page as app</b>.</li></ol>'}
          <p class="muted small">Log masuk + 2FA tetap diperlukan. Tutup app = log keluar (sesi tak disimpan kekal).</p></div>
        <div class="card"><div class="card-h"><h2>Keep-alive Supabase</h2><button class="btn ghost sm" id="loadKa">Muat semula</button></div>
          <div id="kaBox"><p class="muted small">Memuatkan…</p></div></div>
      </div>

      <div class="card"><div class="card-h"><h2>Akaun bank / e-wallet</h2><button class="btn sm" id="addAcct">＋ Akaun</button></div>
        <div class="tbl-wrap"><table><thead><tr><th>Kod</th><th>Nama</th><th>No. Acc</th><th>Peranan</th><th class="r">Had simpanan</th><th></th></tr></thead><tbody>
          ${S.accounts.map((a, idx) => `<tr class="${a.active ? '' : 'inactive'}"><td><span class="dot" style="--acct:${esc(a.color)}"></span><b>${esc(a.code)}</b></td><td>${esc(a.name)}</td>
            <td>${a.account_no ? `<span class="amt acc-no">${esc(maskAcc(a.account_no))}</span> <button class="btn ghost sm" data-copy-acct="${a.id}" title="Salin nombor penuh">Salin</button>` : '<span class="muted">—</span>'}</td><td>${esc(a.role || '')}</td>
            <td class="r">${a.balance_cap ? amt(a.balance_cap) : '—'}</td>
            <td class="r nowrap"><button class="btn ghost sm" data-move-acct="${a.id}" data-dir="-1" title="Naik" aria-label="Naik ${esc(a.code)}" ${idx === 0 ? 'disabled' : ''}>↑</button><button class="btn ghost sm" data-move-acct="${a.id}" data-dir="1" title="Turun" aria-label="Turun ${esc(a.code)}" ${idx === S.accounts.length - 1 ? 'disabled' : ''}>↓</button>
              <button class="btn ghost sm" data-edit-acct="${a.id}">Edit</button></td></tr>`).join('')}
        </tbody></table></div></div>
      <div id="auditBox"></div>`;

    $$('[data-fs]', v).forEach((b) => (b.onclick = () => { setFontScale(Number(b.dataset.fs)); renderSettings(v); toast('Saiz teks: ' + b.querySelector('span').textContent); }));
    $$('[data-pref]', v).forEach((b) => (b.onclick = () => {
      const k = b.dataset.pref, val = b.dataset.val;
      setPref(k, val);
      if (k === 'num') numFmt = val;
      if (k === 'rekod') S.matrix = val !== 'list';
      if (k === 'private-start' && val === '1') setPrivate(true);
      applyPrefs(); renderSettings(v); toast('Disimpan untuk peranti ini.');
    }));
    $('#startSel').onchange = (e) => { setPref('start', e.target.value); toast('Tab mula: ' + navName(e.target.value)); };
    $('#idleSel').onchange = async (e) => {
      const m = Number(e.target.value);
      await q(sb.from('settings').upsert({ key: 'idle_min', value: m }));
      S.settings.idle_min = m; bumpIdle(); toast(`Log keluar auto selepas ${m} minit.`);
    };
    $('#resetPrefs').onclick = () => {
      if (!confirm('Reset semua tetapan paparan untuk peranti ini?')) return;
      try { PREF_KEYS.forEach((k) => localStorage.removeItem('zf-' + k)); } catch (_) {}
      location.reload();
    };
    $('#setForm').onsubmit = async (e) => {
      e.preventDefault(); const fd = new FormData(e.target);
      const s = Object.fromEntries(Object.keys(BUCKETS).map((k) => [k, Number(fd.get(k))]));
      if (Object.values(s).reduce((a, b) => a + b, 0) !== 100) return toast('Jumlah peratus mesti 100%.', true);
      const pd = fd.get('payday_day');
      await q(sb.from('settings').upsert([{ key: 'income', value: Number(fd.get('income')) }, { key: 'split', value: s }, { key: 'payday_day', value: pd ? Number(pd) : null }]));
      await reload(); toast('Tetapan disimpan.');
    };
    $('#addAcct').onclick = () => acctDialog(null);
    $$('[data-edit-acct]', v).forEach((b) => (b.onclick = () => acctDialog(S.accounts.find((a) => a.id === b.dataset.editAcct))));
    $$('[data-move-acct]', v).forEach((b) => (b.onclick = () => moveAcct(b.dataset.moveAcct, Number(b.dataset.dir))));
    $$('[data-copy-acct]', v).forEach((b) => (b.onclick = async () => {
      const a = S.accounts.find((x) => x.id === b.dataset.copyAcct);
      try { await navigator.clipboard.writeText(a.account_no.replace(/[\s-]/g, '')); toast(`No. akaun ${a.code} disalin.`); }
      catch (_) { toast('Tak dapat salin. Buka Edit untuk lihat nombor penuh.', true); }
    }));
    $('#expJson').onclick = async () => { await exportJson(); renderSettings(v); };
    $('#expCsv').onclick = exportCsv;
    $('#showAudit').onclick = showAudit;
    $('#restoreBtn').onclick = () => $('#restoreFile').click();
    $('#restoreFile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) restoreFlow(f); };
    if ($('#installBtn')) $('#installBtn').onclick = async () => { const ev = installEvt; installEvt = null; ev.prompt(); await ev.userChoice.catch(() => null); renderSettings(v); };
    $('#loadSess').onclick = loadSessions;
    $('#signOutOthers').onclick = async () => {
      if (!confirm('Log keluar semua peranti lain? Peranti ini kekal log masuk.')) return;
      const { error } = await sb.auth.signOut({ scope: 'others' });
      if (error) return toast(error.message, true);
      toast('Peranti lain dah dilog keluar.'); loadSessions();
    };
    $('#loadKa').onclick = loadKeepAlive;
    loadSessions(); loadKeepAlive();
  }

  async function loadSessions() {
    const box = $('#sessBox'); if (!box) return;
    const { data, error } = await sb.rpc('my_sessions');
    if (!$('#sessBox')) return;
    if (error) { box.innerHTML = `<p class="small bad">Gagal muat sesi: ${esc(error.message)}</p>`; return; }
    box.innerHTML = data.length ? `<div class="tbl-wrap"><table><thead><tr><th>Peranti</th><th>Aktif terakhir</th><th>Log masuk</th><th>IP</th></tr></thead><tbody>
      ${data.map((s) => `<tr><td>${esc(uaLabel(s.user_agent))}${s.is_current ? ' <span class="tag-new">INI</span>' : ''}</td><td>${esc(ago(s.refreshed_at || s.updated_at || s.created_at))}</td><td class="small">${esc(dtShort(s.created_at))}</td><td class="small muted">${esc(s.ip || '—')}</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted small">Tiada sesi.</p>';
  }

  async function loadKeepAlive() {
    const box = $('#kaBox'); if (!box) return;
    const { data, error } = await sb.from('keepalive_log').select('at,source').order('at', { ascending: false }).limit(60);
    if (!$('#kaBox')) return;
    if (error) { box.innerHTML = `<p class="small bad">Gagal muat log: ${esc(error.message)}</p>`; return; }
    const rows = (data || []).slice().sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const last = rows[0];
    const hrs = last ? (Date.now() - toDate(last.at).getTime()) / 3600000 : Infinity;
    const tone = hrs < 26 ? 'good' : hrs < 72 ? 'warn' : 'bad';
    const week = rows.filter((r) => Date.now() - toDate(r.at).getTime() < 7 * 86400000);
    const cnt = (s) => week.filter((r) => (KA_SRC[r.source] ? r.source : 'lain') === s).length;
    box.innerHTML = `
      <p><b class="${tone}">● ${tone === 'good' ? 'Sihat' : tone === 'warn' ? 'Lewat' : 'Bahaya'}</b> <span class="small">${last ? `Ping terakhir ${esc(ago(last.at))} (${esc(dtShort(last.at))}) dari ${esc(KA_SRC[last.source] || last.source)}.` : 'Belum ada rekod ping.'}</span></p>
      <p class="small">7 hari: GitHub Actions <b>${cnt('github')}</b> kali · Skrip PC <b>${cnt('pc')}</b> kali${cnt('lain') ? ` · lain ${cnt('lain')}` : ''}.</p>
      <p class="muted small">Jadual: GitHub Actions setiap hari ~09:17 &amp; ~21:17 (tak perlu PC hidup) · skrip PC pejabat 09:15 bila PC hidup. Supabase free tier pause selepas ~7 hari tanpa tulisan DB. Log bermula 2 Dis 2026, simpan 120 hari.</p>
      ${rows.length ? `<details><summary class="small">Lihat ${Math.min(rows.length, 20)} ping terakhir</summary><div class="tbl-wrap"><table><tbody>${rows.slice(0, 20).map((r) => `<tr><td class="small">${esc(dtShort(r.at))}</td><td class="small">${esc(KA_SRC[r.source] || r.source)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}`;
  }

  // ---------- pulih dari backup JSON: TAMBAH + KEMAS KINI sahaja, tiada padam ----------
  const RESTORE = [['settings', 'settings', (r) => r.key], ['accounts', 'accounts'], ['items', 'items'], ['loans', 'loans'], ['periods', 'periods', (r) => r.month],
    ['payslips', 'payslips', (r) => r.month], ['goals', 'goals'], ['entries', 'entries', (r) => r.period_id + '|' + r.item_id], ['transfers', 'transfers'],
    ['loan_payments', 'payments'], ['what_if_scenarios', 'whatIfScenarios'], ['tax_claims', 'taxClaims']];
  const settingsRows = (x) => (Array.isArray(x) ? x : Object.entries(x || {}).map(([key, value]) => ({ key, value })));
  const sameRow = (a, b) => Object.keys(a).every((k) => k === 'updated_at' || k === 'created_at' || JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null));
  async function restoreFlow(file) {
    let data;
    try { data = JSON.parse(await file.text()); } catch (_) { return toast('Fail bukan JSON yang sah.', true); }
    if (!data || !data.exported_at || !Array.isArray(data.items)) return toast('Ini bukan fail backup Zak Financial.', true);
    const plan = RESTORE.map(([t, sk, nk]) => {
      const rows = t === 'settings' ? settingsRows(data.settings) : Array.isArray(data[t]) ? data[t] : [];
      const cur = t === 'settings' ? settingsRows(S.settings) : S[sk] || [];
      const keyOf = nk || ((r) => r.id);
      const byKey = new Map(cur.map((r) => [keyOf(r), r]));
      const up = []; let nNew = 0, nChg = 0, nSame = 0;
      for (const r of rows) {
        const ex = byKey.get(keyOf(r)); const o = { ...r }; delete o.updated_at;
        if (!ex) { nNew++; up.push(o); } else if (!sameRow(r, ex)) { nChg++; if (t !== 'settings') o.id = ex.id; up.push(o); } else nSame++;
      }
      return { t, up, nNew, nChg, nSame, onlyDb: Math.max(0, cur.length - nChg - nSame), inFile: t === 'settings' ? !!data.settings : Array.isArray(data[t]) };
    });
    const total = plan.reduce((s, p) => s + p.up.length, 0);
    dialog(`<h2>Pulihkan dari backup</h2>
      <p class="small">Fail: <b>${esc(file.name)}</b> · dieksport ${esc(new Date(data.exported_at).toLocaleString('en-MY'))}</p>
      <div class="tbl-wrap"><table><thead><tr><th>Jadual</th><th class="r">Baru</th><th class="r">Berubah</th><th class="r">Sama</th><th class="r">Hanya dlm DB</th></tr></thead><tbody>
        ${plan.map((p) => `<tr class="${p.inFile ? '' : 'inactive'}"><td>${p.t}${p.inFile ? '' : ' <span class="small muted">(tiada dlm fail)</span>'}</td><td class="r">${p.nNew}</td><td class="r ${p.nChg ? 'warn' : ''}">${p.nChg}</td><td class="r muted">${p.nSame}</td><td class="r muted">${p.onlyDb}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="alert warn small">Pemulihan hanya <b>tambah</b> baris baru dan <b>tulis semula</b> baris yang berubah ikut fail. Tiada data dipadam ("Hanya dlm DB" kekal). Backup semasa dimuat turun dulu secara automatik.</div>
      ${total ? '<label class="check"><input type="checkbox" name="ok" required> Saya faham, teruskan pulih ' + total + ' baris.</label>' : '<p class="good small">Data dah sama dengan fail. Tiada apa perlu dipulihkan.</p>'}`, async (fd) => {
      if (!total) return true;
      if (fd.get('ok') !== 'on') throw new Error('Tandakan kotak pengesahan dulu.');
      await exportJson();
      for (const p of plan) {
        for (let i = 0; i < p.up.length; i += 200) {
          await q(sb.from(p.t).upsert(p.up.slice(i, i + 200), { onConflict: p.t === 'settings' ? 'key' : 'id' }));
        }
      }
      await reload(); toast(`Dipulihkan: ${total} baris.`);
    });
  }

  // tukar kedudukan akaun, kemudian nomborkan semula 1..n (betulkan susunan sama/berlubang)
  async function moveAcct(id, dir) {
    const list = S.accounts.slice();
    const i = list.findIndex((a) => a.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    const changed = list.map((a, k) => ({ a, sort: k + 1 })).filter(({ a, sort }) => a.sort !== sort);
    await Promise.all(changed.map(({ a, sort }) => q(sb.from('accounts').update({ sort }).eq('id', a.id))));
    await reload();
  }

  // tunjuk 4 digit terakhir sahaja (elak terdedah bila skrin dikongsi)
  const maskAcc = (n) => { const d = String(n).replace(/\D/g, ''); return d.length > 4 ? '•••• ' + d.slice(-4) : d; };

  function acctDialog(a) {
    const x = a || { code: '', name: '', role: '', color: '#888888', balance_cap: '', cap_note: '', sort: S.accounts.length + 1, active: true };
    dialog(`<h2>${a ? 'Edit akaun' : 'Akaun baru'}</h2>
      <div class="grid g2"><label>Kod<input name="code" value="${esc(x.code)}" required maxlength="10"></label><label>Warna<input name="color" type="color" value="${esc(x.color)}"></label></div>
      <label>Nama<input name="name" value="${esc(x.name)}" required></label>
      <label>No. akaun<input name="account_no" value="${esc(x.account_no || '')}" inputmode="numeric" autocomplete="off" maxlength="40" pattern="[0-9 \\-]*" title="Nombor, ruang atau sengkang sahaja" placeholder="cth 1234 5678 9012"></label>
      <label>Peranan<input name="role" value="${esc(x.role || '')}" placeholder="cth Daily, Masuk Gaji"></label>
      <div class="grid g2"><label>Had simpanan (RM)<input name="balance_cap" type="number" step="0.01" value="${x.balance_cap ?? ''}"></label><label>Susunan<input name="sort" type="number" value="${x.sort}"></label></div>
      <label>Nota had<input name="cap_note" value="${esc(x.cap_note || '')}"></label>
      <label class="check"><input type="checkbox" name="active" ${x.active ? 'checked' : ''}> Aktif</label>`, async (fd) => {
      const row = { code: fd.get('code').trim().toUpperCase(), name: fd.get('name'), account_no: fd.get('account_no').trim() || null, role: fd.get('role') || null, color: fd.get('color'), balance_cap: nOrNull(fd.get('balance_cap')),
        cap_note: fd.get('cap_note') || null, sort: Number(fd.get('sort')) || 0, active: fd.get('active') === 'on' };
      if (a) await q(sb.from('accounts').update(row).eq('id', a.id)); else await q(sb.from('accounts').insert(row));
      await reload();
    });
  }

  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const stamp = () => new Date().toISOString().slice(0, 10);
  async function exportJson() {
    const { settings, accounts, items, periods, entries, transfers, loans, payments, payslips, goals, whatIfScenarios, taxClaims } = S;
    download(`zak-financial-backup-${stamp()}.json`, JSON.stringify({ exported_at: new Date().toISOString(), settings, accounts, items, periods, entries, transfers, loans, loan_payments: payments, payslips, goals, what_if_scenarios: whatIfScenarios, tax_claims: taxClaims }, null, 2), 'application/json');
    const now = new Date().toISOString();
    try { await q(sb.from('settings').upsert({ key: 'last_backup', value: now })); S.settings.last_backup = now; toast('Backup dimuat turun.'); } catch (_) {}
  }
  function exportCsv() {
    const cell = (s) => { const t = String(s ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const lines = [['bulan', 'tarikh_gaji', 'item', 'kategori', 'akaun', 'status', 'amaun', 'nota'].join(',')];
    for (const p of S.periods.slice().reverse()) {
      for (const e of S.entries.filter((x) => x.period_id === p.id)) {
        const i = S.items.find((x) => x.id === e.item_id) || {};
        lines.push([p.month.slice(0, 7), p.payday, i.name, i.bucket, acct(i.account_id)?.code, e.status, e.amount ?? i.amount, e.note].map(cell).join(','));
      }
    }
    download(`zak-financial-rekod-${stamp()}.csv`, '﻿' + lines.join('\n'), 'text/csv');
  }
  async function showAudit() {
    const rows = await q(sb.from('audit_log').select('at,tbl,op,row_id').order('id', { ascending: false }).limit(50));
    $('#auditBox').innerHTML = `<div class="card"><div class="card-h"><h2>Audit log</h2></div><div class="tbl-wrap"><table><thead><tr><th>Masa</th><th>Jadual</th><th>Operasi</th><th>ID</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${esc(new Date(r.at).toLocaleString('en-MY'))}</td><td>${esc(r.tbl)}</td><td>${esc(r.op)}</td><td class="small muted">${esc(String(r.row_id || '').slice(0, 8))}</td></tr>`).join('')}
    </tbody></table></div></div>`;
  }

  // ---------- boot ----------
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (!C.url || !C.key) { document.body.innerHTML = '<p style="padding:20px">config.js belum diisi.</p>'; return; }
  sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') showLogin(); });
  route();
})();
