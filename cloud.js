/* =====================================================================
   NYANSATEK business apps: cloud layer (shared by Accounts, Hotel & Lodge,
   Church & Association, Clinic, Gym, Pharmacy and Transport).

   The apps keep all their data in memory as tables of rows (S.t). This file
   signs people in, loads their business's rows from Supabase, and sends every
   change back, row by row. It keeps a copy on the device, so the app opens and
   keeps working without internet; changes wait in an outbox and go up when the
   connection returns. Other devices' changes are fetched every few seconds.

   Opening the page with #demo runs the old sample edition instead (data stays
   in this browser), which is what marketers show customers.

   Branches: an app that can work with several branches lists its per-branch tables in
   APP_CONFIG.branchTables and reads them with NTC.branchRows(tbl). See "branches" below.

   window.NT_CLOUD = { app, product, buyUrl, price } is set by each app before
   this file loads. The engine calls NTC.boot(api) from K.start.
   ===================================================================== */
(function () {
  'use strict';
  const CFG = window.NT_CLOUD || null;
  const SB_URL = 'https://uhjqhclfjqjbnaqqeutt.supabase.co';
  const SB_KEY = 'sb_publishable_Qdy6DDmex9k62up4G-PoOw_HJox3e6p';
  const BILLING_API = 'https://nyansatek.systems/.netlify/functions';
  const PAYSTACK_KEY = 'pk_live_f06348c9521967084c78419c709c740c7d3b51d2';
  const SUPPORT_PHONE = '0536 340 578';
  const STAFF_DOMAIN = app => '@' + app + '.staff.nyansatek.systems';
  const LOCAL_ONLY = { sms: 1 };          // never leaves the device
  const SEP = '\u0001';
  const PLANS = { standard: { label: 'Monthly', per: 'month' }, yearly: { label: 'Yearly', per: 'year' } };
  /* ---------------- country and currency ----------------
     Each business keeps its own country and currency (biz_orgs.country / currency). Money in the
     app is shown in that currency (the kernel's money() reads window.NT_LOC). NYANSATEK's own plan
     price is always billed in cedis, so the plan card keeps GH\u20B5. Texts go through Hubtel,
     which is Ghana only, so SMS is switched off for businesses outside Ghana. */
  const CURRENCIES = { GHS: ['GH\u20B5', 2, 'Ghana cedi'], NGN: ['\u20A6', 2, 'Nigerian naira'], XOF: ['CFA ', 0, 'West African CFA franc'], XAF: ['FCFA ', 0, 'Central African CFA franc'], LRD: ['L$', 2, 'Liberian dollar'], USD: ['$', 2, 'US dollar'] };
  const COUNTRIES = { GH: ['Ghana', 'GHS', '233'], NG: ['Nigeria', 'NGN', '234'], TG: ['Togo', 'XOF', '228'], CI: ['C\u00F4te d\u2019Ivoire', 'XOF', '225'], CM: ['Cameroon', 'XAF', '237'], LR: ['Liberia', 'USD', '231'] };
  function applyLoc(o) {
    const cc = (o && COUNTRIES[o.country]) ? o.country : 'GH';
    const cur = (o && CURRENCIES[o.currency]) ? o.currency : COUNTRIES[cc][1];
    window.NT_LOC = { country: cc, currency: cur, s: CURRENCIES[cur][0], d: CURRENCIES[cur][1], dial: COUNTRIES[cc][2] };
    if (window.NTI18N) window.NTI18N.auto(cc);   // French for Togo, Côte d'Ivoire and Cameroon, unless the person chose
  }

  const demo = /(^|[#&?])demo\b/i.test(location.hash + location.search);
  const NTC = (window.NTC = {});
  NTC.loc = () => window.NT_LOC || { country: 'GH', currency: 'GHS', s: 'GH\u20B5', d: 2, dial: '233' };
  let on = false, sb = null, A = null, C = null, K = null;
  let authUser = null, org = null, me = null, orgs = [];
  let snap = new Map(), outbox = {}, lastRev = 0, flushing = false, pulling = false, pulledRows = 0;
  let netState = 'ok';                    // ok | offline | error
  let diffTimer = null, pollTimer = null;

  NTC.on = () => on;
  NTC.active = () => !demo && !!CFG && !!window.supabase;
  NTC.rid = () => Date.now().toString(36).slice(-6) + Math.random().toString(36).slice(2, 7);
  /* ---------------- text messages (SMS) ----------------
     Texts are queued on this device (the Messages outbox) and sent by the biz-send-sms function
     through NYANSATEK's Hubtel account; if there is no internet they wait and go when it returns. */
  const AUTO_TEXTS = {   // the automatic texts each app sends; owners can switch each one off in Settings
    hotel: [['Booking', 'Booking confirmations', 'Sent to the guest when a booking is made.']],
    pharmacy: [['Receipt', 'Sale receipts', 'Sent after a sale when the customer\u2019s phone number is entered.']],
    clinic: [['Reminder', 'Appointment reminders', 'Sent when you tap Remind on an appointment, or remind everyone booked for tomorrow.']],
    gym: [['Renewal', 'Renewal confirmations', 'Sent to the member when a membership is paid for or renewed.']],
    church: [['Receipt', 'Giving receipts', 'Sent to the member when their tithe, offering, dues or pledge payment is recorded.']],
    transport: [['Ticket', 'Tickets', 'Sent to the passenger when a seat is sold and a phone number is entered.']],
    diagnostics: [['Results', 'Results-ready notices', 'Sent to the patient (and, if you tick it, the referring doctor) when results are released. They never contain the results.']]
  };
  let smsBusy = false, smsTimer = null, smsStatus = null;
  NTC.smsOn = () => !!(CFG && AUTO_TEXTS[CFG.app]) && NTC.loc().country === 'GH';
  NTC.smsSender = () => (smsStatus && smsStatus.sender) || 'NYANSATEK';
  NTC.canBulk = () => !!(me && (me.isOwner || me.role === ownerRole()));
  NTC.sms = (to, msg, kind, name) => {
    if (!NTC.smsOn()) return true;
    const st = A.getS().settings || {};
    if (kind !== 'Broadcast' && st.smsOff && st.smsOff[kind]) return true;   // the owner switched this text off
    K.T('sms').unshift({ id: K.uid('m'), to: String(to), name: name || '', msg, kind: kind || 'General', status: 'queued', at: new Date().toISOString(), credits: smsSegs(msg) });
    K.save();
    clearTimeout(smsTimer); smsTimer = setTimeout(NTC.smsFlush, 400);   // a bulk message goes out as one batch
    return true;
  };
  function smsSegs(m) { const gsm = /^[\x0A\x0D\x20-\x7E]*$/.test(m); return m.length <= (gsm ? 160 : 70) ? 1 : Math.ceil(m.length / (gsm ? 153 : 67)); }
  NTC.smsFlush = async () => {
    if (smsBusy || !org || !NTC.smsOn()) return;
    const q = K.T('sms').filter(m => m.status === 'queued').reverse().slice(0, 200);
    if (!q.length) return;
    smsBusy = true;
    try {
      const { data, error } = await sb.functions.invoke('biz-send-sms', { body: { action: 'send', orgId: org.id, messages: q.map(m => ({ to: m.to, msg: m.msg, kind: m.kind })) } });
      if (error) {
        if (isNetErr(error)) return;                     // no internet: they stay queued
        let msg = error.message; try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch (e) {}
        q.forEach(m => { m.status = 'failed'; m.err = msg; });
        if (K.toast) K.toast(msg, 'bad');
      } else {
        q.forEach((m, i) => { const r = (data.results || [])[i] || {}; m.status = r.ok ? 'sent' : 'failed'; if (r.demo) m.demo = true; if (r.error) m.err = r.error; m.sentAt = new Date().toISOString(); });
      }
      K.save(); if (A.cur && A.cur() === 'sms') A.go('sms');
    } catch (e) { /* stays queued */ }
    finally { smsBusy = false; if (K.T('sms').some(m => m.status === 'queued') && netState === 'ok') smsTimer = setTimeout(NTC.smsFlush, 3000); }
  };
  async function loadSmsStatus() {
    if (!org || !NTC.smsOn()) return null;
    const { data, error } = await sb.rpc('biz_sms_status', { p_org: org.id });
    if (!error) smsStatus = data;
    return error ? null : data;
  }
  NTC.refresh = () => (org ? Promise.all([flush(), pull()]) : Promise.resolve());   // catch up now (e.g. before selling a seat)                  // SMS from the cloud editions comes later

  /* ---------------- branches (docs/PLAN-branches.md in nyansatek-systems, Stage B) ----------------
     Every business has a Main branch; extra ones are bought in Settings > Branches. Staff work at their own
     branch, owners pick one at the top (remembered on this device). New rows of the app's per-branch tables
     (APP_CONFIG.branchTables) carry branch_id; a row without one belongs to Main. Nothing changes for a
     business with one branch: no picker, and rows aren't tagged. */
  let branchId = null, pollN = 0;
  const brs = () => (org && Array.isArray(org.branches) ? org.branches : []);
  const mainBranch = () => brs().find(b => b.is_main) || null;
  const mainId = () => (mainBranch() || {}).id || null;
  const perBranch = tbl => !!(C && C.branchTables && C.branchTables.includes(tbl));
  NTC.multi = () => on && !!(C && C.branchTables) && brs().length > 1;
  NTC.isOwner = () => !!(me && me.isOwner);
  // the owner, or a staff member the owner gave every branch (an accountant): all records, the totals, and any branch to work at
  NTC.seesAll = () => !!(me && (me.isOwner || me.all));
  NTC.branches = () => brs().slice();                                  // Main first, then in the order they were added
  NTC.branch = () => brs().find(b => b.id === branchId) || mainBranch();
  NTC.branchId = () => (NTC.branch() || {}).id || null;
  NTC.branchName = id => (brs().find(b => b.id === id) || {}).name || '';
  NTC.branchOf = row => (row && row.branch_id) || mainId();
  // rows made since the last save belong to the branch being worked in
  function stampNew(tbl) {
    const id = NTC.branchId(); if (!id) return;
    ((A.getS().t || {})[tbl] || []).forEach(row => { if (row && typeof row === 'object' && !row.branch_id && !(row.id != null && snap.has(tbl + SEP + row.id))) row.branch_id = id; });
  }
  // tag everything entered so far; call it before reading per-branch tables directly (branchRows does it itself)
  NTC.stamp = () => { if (NTC.multi()) C.branchTables.forEach(stampNew); };
  // the app's K.add calls this, so a receipt or text made straight away names the right branch
  NTC.tag = (tbl, row) => { if (NTC.multi() && perBranch(tbl) && !row.branch_id) row.branch_id = NTC.branchId(); };
  // the rows of one branch (the current one unless another is given); shared tables come back whole
  NTC.branchRows = (tbl, id) => {
    const rows = (K || window.K).T(tbl);
    if (!NTC.multi() || !perBranch(tbl)) return rows;
    stampNew(tbl); const want = id || NTC.branchId();
    return rows.filter(x => NTC.branchOf(x) === want);
  };
  // numbers people read out or scan must differ between branches: DX-0001 at Main, DX2-0001 at the next branch
  NTC.prefix = (p, id) => { const i = NTC.multi() ? brs().findIndex(b => b.id === (id || NTC.branchId())) : 0; return i > 0 ? p.replace(/-$/, '') + (i + 1) + '-' : p; };
  // reports: each branch on its own, then the total (owners with more than one branch).
  // cols: [{ k, l, m: money }], row(branch) -> { k: number }
  NTC.branchTable = (title, cols, row, note) => {
    if (!NTC.multi() || !NTC.seesAll()) return '';
    const here = NTC.branchId(), rows = brs().map(b => Object.assign({ n: b.name, here: b.id === here }, row(b))), tot = { tot: 1 };
    cols.forEach(c => { tot[c.k] = rows.reduce((t, x) => t + (Number(x[c.k]) || 0), 0); });
    return '<div class="card tc" style="margin-bottom:16px"><h3 style="padding:14px 16px 0">' + esc(title) + '</h3>' +
      K.table([{ l: 'Branch', f: x => x.tot ? '<b>All branches</b>' : '<b data-no-translate>' + esc(x.n) + '</b>' + (x.here ? ' ' + K.badge('Working here', 'info') : '') }]
        .concat(cols.map(c => ({ l: c.l, cls: 'num', f: x => { const v = c.m ? K.money(x[c.k]) : x[c.k]; return x.tot ? '<b>' + v + '</b>' : v; } }))), rows.concat([tot])) +
      (note ? '<p class="small muted" style="padding:10px 16px 14px">' + esc(note) + '</p>' : '') + '</div>';
  };
  // The server only gives staff the records of their own branch (and what branches share). This says which records this
  // device should hold; when it changes (moved to another branch, a second branch added, another person signs in on this device),
  // everything is loaded again and what no longer belongs here is removed from the device.
  let scope = null;
  const scopeKey = () => (!NTC.multi() || NTC.seesAll() ? 'all' : JSON.stringify([org.branch_id || mainId(), me.role, (A.getS().settings || {}).ownLab || 0]));
  async function syncScope() {
    if (!org || scopeKey() === scope) return;
    diffNow(); await flush(); await pull(true);
  }
  function prune(seen) {
    const S = A.getS(); let gone = false;
    (C.branchTables || []).forEach(tbl => {
      const rows = S.t[tbl] || [];
      for (let i = rows.length - 1; i >= 0; i--) {
        const k = tbl + SEP + rows[i].id;
        if (!seen.has(k) && !outbox[k] && snap.has(k)) { rows.splice(i, 1); snap.delete(k); gone = true; }   // off this device; not a deletion
      }
    });
    if (gone && C.onData) { try { C.onData(); } catch (e) { console.error(e); } }
    return gone;
  }
  const branchLapsed = b => !!(b && !b.is_main && b.paid_through_date && daysLeft(b.paid_through_date) < -7);
  const branchKey = () => 'nt-biz-branch-' + org.id;
  function settleBranch() {
    const saved = NTC.seesAll() ? lsGet(branchKey()) : org.branch_id;
    branchId = (brs().find(b => b.id === saved) || mainBranch() || {}).id || null;
  }
  function switchBranch(id) {
    diffNow();                                                       // what was just entered stays with the branch it was entered at
    branchId = id; lsSet(branchKey(), id); A.go(A.cur());
  }
  // pick up new, renamed or renewed branches, and a staff member moved to another branch, without signing in again
  async function refreshBranches() {
    const o = org; if (!o || !C.branchTables) return;
    const { data, error } = await sb.rpc('biz_my_orgs', { p_app: CFG.app }).then(r => r, e => ({ error: e }));
    const f = !error && (data || []).find(x => x.id === o.id);
    if (!f || org !== o) return;
    const was = JSON.stringify([o.branches, o.branch_id, !!o.all_branches]);
    if (JSON.stringify([f.branches, f.branch_id, !!f.all_branches]) === was) { if (!checkPaused()) syncScope(); return; }
    diffNow();
    o.branches = f.branches; o.branch_id = f.branch_id; o.all_branches = me.all = !!f.all_branches; settleBranch();
    lsSet('nt-biz-last-' + CFG.app + '-' + authUser.id, o);
    if (!checkPaused()) { rerender(); syncScope(); }
  }
  function checkPaused() {
    if (!NTC.multi() || NTC.seesAll() || !branchLapsed(NTC.branch())) return false;
    diffNow(); flush(); clearInterval(pollTimer); screenPaused(); return true;
  }
  function screenPaused() {
    screenMessage(NTC.branch().name + ' is paused', 'This branch\u2019s subscription has ended. Ask the owner to renew it in Settings \u203A Branches. Its records are safe.',
      [{ l: 'Try again', cls: 'pri', fn: () => afterSignIn(authUser, true) }, { l: 'Sign out', fn: NTC.signOut }]);
  }

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const ghs = n => 'GH\u20B5' + Number(n).toLocaleString('en-GH');
  const fmtD = d => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const daysLeft = d => Math.round((new Date(d + 'T00:00:00') - new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00')) / 864e5);
  const isNetErr = e => !navigator.onLine || /fetch|network|load failed|timeout/i.test(String(e && (e.message || e)));
  const lsGet = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

  /* ---------------- start ---------------- */
  NTC.boot = api => {
    if (!NTC.active()) return false;
    A = api; C = api.C; K = api.K; on = true;
    // older app engines lack these styles; harmless where they already exist
    const css = document.createElement('style');
    css.textContent = '.pwwrap{position:relative;display:flex}.pwwrap input{flex:1;padding-right:56px}.pwtoggle{position:absolute;right:4px;top:4px;bottom:4px;border:0;background:#eceff3;color:#455266;font-size:12px;font-weight:650;border-radius:6px;padding:0 10px;cursor:pointer}.pwtoggle:hover{background:#dfe4ea}';
    document.head.appendChild(css);
    sb = window.supabase.createClient(SB_URL, SB_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'nt-biz-auth' },
    });
    sb.auth.onAuthStateChange(ev => { if (ev === 'PASSWORD_RECOVERY') screenSetPassword(true); });
    window.addEventListener('online', () => { flush(); pull(); NTC.smsFlush(); });
    window.addEventListener('focus', () => pull());
    window.addEventListener('pagehide', () => { diffNow(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') diffNow(); });
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    if (/type=recovery/.test(location.hash)) return true;     // the PASSWORD_RECOVERY event takes over
    sb.auth.getSession().then(({ data }) => data && data.session ? afterSignIn(data.session.user) : screenLogin()).catch(() => screenLogin());
    return true;
  };

  /* ---------------- sign-in screens ---------------- */
  const logo = '<svg class="nt-logo" viewBox="0 0 64 64" aria-hidden="true" focusable="false" style="width:22px;height:22px;vertical-align:-5px;margin-right:6px"><g fill="none" stroke="#D9A833" stroke-width="6.2" stroke-linecap="round" stroke-linejoin="round"><path d="M32 32C32 21 24 15 18 20C12 25 15 34 24 34C29 34 32 31 32 32C32 40 40 47 46 43"/><path d="M32 32C32 21 40 15 46 20C52 25 49 34 40 34C36.4 34 33.6 32.6 32.4 30.8M30.2 33.6C27 39 20 45 18 43"/></g></svg>';
  function frame(cardHtml) {
    document.getElementById('app').hidden = true;
    const l = document.getElementById('login'); l.hidden = false;
    const points = (C.cloudPoints || ['Your data is kept safely online and on this device', 'Works without internet and catches up when you reconnect', 'Every staff member gets their own login']);
    l.innerHTML = '<div class="login-l"><div><div class="mono nt-knot" style="background:rgba(0,0,0,.28);border:1px solid rgba(217,168,51,.35)">' + logo.replace('width:22px;height:22px;vertical-align:-5px;margin-right:6px', 'width:74%;height:74%') + '</div>' +
      '<h1>' + esc(C.product) + '</h1><p class="tag">' + esc(C.cloudTagline || C.tagline || '') + '</p></div>' +
      '<ul>' + points.map(p => '<li><i></i><span>' + esc(p) + '</span></li>').join('') + '</ul>' +
      '<p class="nt-line" style="margin-top:22px;color:rgba(238,241,248,.75)">' + logo + 'by NYANSATEK</p></div>' +
      '<div class="login-r"><div class="login-card">' + cardHtml + '</div></div>';
    if (window.ntMountReel) window.ntMountReel();
    return l;
  }
  const errBox = '<div id="nterr" class="small" style="display:none;color:var(--bad);background:var(--bad-bg);padding:9px 12px;border-radius:8px;margin:12px 0"></div>';
  function showErr(msg) { const e = document.getElementById('nterr'); if (e) { e.textContent = msg; e.style.display = msg ? 'block' : 'none'; } }
  function busy(btn, yes, label) { if (!btn) return; btn.disabled = yes; if (label) btn.textContent = label; }

  function screenLogin(msg) {
    const l = frame('<form id="ntlf"><h2>Sign in</h2><p class="sub">Owners use their email. Staff use the username the owner gave them.</p>' +
      '<label class="fld" style="margin-bottom:12px"><span>Email or username</span><input id="ntu" type="text" autocomplete="username" autocapitalize="off" spellcheck="false" required></label>' +
      '<label class="fld"><span>Password</span><div class="pwwrap"><input id="ntp" type="password" autocomplete="current-password" required><button type="button" class="pwtoggle" data-pw>Show</button></div></label>' +
      errBox + '<button class="btn pri" id="ntgo" style="width:100%;margin-top:16px;justify-content:center">Sign in</button>' +
      '<p class="small" style="margin-top:16px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><a href="#" id="ntforgot">Forgot password?</a><a href="#demo" id="ntdemo">Try the demo</a></p>' +
      '<p class="small muted" style="margin-top:18px">New to ' + esc(C.product) + '? <a href="' + esc(CFG.buyUrl) + '" target="_blank" rel="noopener">See plans and get started</a></p></form>');
    if (msg) showErr(msg);
    l.querySelector('[data-pw]').onclick = e => { const i = document.getElementById('ntp'); const s = i.type === 'password'; i.type = s ? 'text' : 'password'; e.target.textContent = s ? 'Hide' : 'Show'; };
    l.querySelector('#ntdemo').onclick = e => { e.preventDefault(); location.hash = 'demo'; location.reload(); };
    l.querySelector('#ntforgot').onclick = e => { e.preventDefault(); screenForgot(); };
    l.querySelector('#ntlf').onsubmit = async e => {
      e.preventDefault(); showErr('');
      let id = document.getElementById('ntu').value.trim(); const pw = document.getElementById('ntp').value;
      const email = id.includes('@') ? id : id.toLowerCase() + STAFF_DOMAIN(CFG.app);
      const b = document.getElementById('ntgo'); busy(b, true, 'Signing in\u2026');
      const { data, error } = await sb.auth.signInWithPassword({ email, password: pw }).catch(err => ({ error: err }));
      busy(b, false, 'Sign in');
      if (error) { showErr(isNetErr(error) ? 'No internet connection. Connect once to sign in on this device.' : 'Incorrect email/username or password.'); return; }
      afterSignIn(data.user);
    };
  }

  function screenForgot() {
    const l = frame('<form id="ntff"><h2>Reset your password</h2><p class="sub">Enter the owner email for this business. We\u2019ll email you a link to set a new password.</p>' +
      '<label class="fld"><span>Email</span><input id="nte" type="email" autocomplete="email" required></label>' + errBox +
      '<button class="btn pri" id="ntgo" style="width:100%;margin-top:16px;justify-content:center">Send reset link</button>' +
      '<p class="small muted" style="margin-top:14px">Staff: ask the owner to reset your password in Settings \u203A Users.</p>' +
      '<p class="small" style="margin-top:14px"><a href="#" id="ntback">Back to sign in</a></p></form>');
    l.querySelector('#ntback').onclick = e => { e.preventDefault(); screenLogin(); };
    l.querySelector('#ntff').onsubmit = async e => {
      e.preventDefault(); const b = document.getElementById('ntgo'); busy(b, true, 'Sending\u2026');
      const { error } = await sb.auth.resetPasswordForEmail(document.getElementById('nte').value.trim(), { redirectTo: location.origin + location.pathname });
      busy(b, false, 'Send reset link');
      if (error) { showErr(error.message); return; }
      frame('<h2>Check your email</h2><p class="sub">If that email owns a ' + esc(C.product) + ' business, a reset link is on its way. Open it on this device.</p><p class="small"><a href="#" id="ntback">Back to sign in</a></p>')
        .querySelector('#ntback').onclick = ev => { ev.preventDefault(); screenLogin(); };
    };
  }

  function screenSetPassword(recovery) {
    const l = frame('<form id="ntsp"><h2>' + (recovery ? 'Set a new password' : 'Choose your own password') + '</h2><p class="sub">' +
      (recovery ? 'Type a new password for your account.' : 'You signed in with a temporary password. Choose one only you know.') + '</p>' +
      '<label class="fld" style="margin-bottom:12px"><span>New password</span><input id="ntn1" type="password" minlength="8" autocomplete="new-password" required></label>' +
      '<label class="fld"><span>Type it again</span><input id="ntn2" type="password" minlength="8" autocomplete="new-password" required></label>' + errBox +
      '<button class="btn pri" id="ntgo" style="width:100%;margin-top:16px;justify-content:center">Save password</button></form>');
    l.querySelector('#ntsp').onsubmit = async e => {
      e.preventDefault();
      const a = document.getElementById('ntn1').value, b2 = document.getElementById('ntn2').value;
      if (a.length < 8) return showErr('Use at least 8 characters.');
      if (a !== b2) return showErr('The two passwords are different.');
      const b = document.getElementById('ntgo'); busy(b, true, 'Saving\u2026');
      const { data, error } = await sb.auth.updateUser({ password: a, data: { must_change_password: false } });
      if (error) { busy(b, false, 'Save password'); return showErr(error.message); }
      await sb.rpc('biz_password_changed').then(() => {}, () => {});
      if (recovery) history.replaceState(null, '', location.pathname);
      afterSignIn(data.user, true);
    };
  }

  function screenMessage(title, html, buttons) {
    const l = frame('<h2>' + esc(title) + '</h2><div class="sub" style="margin-bottom:18px">' + html + '</div><div class="bar" style="display:flex;gap:10px;flex-wrap:wrap">' +
      buttons.map((b, i) => '<button class="btn ' + (b.cls || '') + '" data-i="' + i + '">' + esc(b.l) + '</button>').join('') + '</div>');
    l.querySelectorAll('[data-i]').forEach(el => { el.onclick = () => buttons[+el.dataset.i].fn(); });
  }

  /* ---------------- choosing the business ---------------- */
  async function afterSignIn(user, pwJustSet) {
    authUser = user;
    const lastKey = 'nt-biz-last-' + CFG.app + '-' + user.id;
    const { data, error } = await sb.rpc('biz_my_orgs', { p_app: CFG.app }).then(r => r, e => ({ error: e }));
    if (error) {
      const last = lsGet(lastKey);
      if (isNetErr(error) && last) { netState = 'offline'; orgs = [last]; return openOrg(last); }
      return screenMessage('Could not reach NYANSATEK', esc(isNetErr(error) ? 'Connect to the internet and try again.' : error.message),
        [{ l: 'Try again', cls: 'pri', fn: () => afterSignIn(user) }, { l: 'Sign out', fn: NTC.signOut }]);
    }
    orgs = data || [];
    if (!orgs.length) {
      return screenMessage('No ' + C.product + ' business on this login',
        'You are signed in as <b>' + esc(user.email && !user.email.endsWith(STAFF_DOMAIN(CFG.app)) ? user.email : (user.user_metadata && user.user_metadata.full_name) || 'this user') + '</b>, but it isn\u2019t part of a ' + esc(C.product) + ' business. Businesses are set up when they buy ' + esc(C.product) + '.',
        [{ l: 'See plans and buy', cls: 'pri', fn: () => window.open(CFG.buyUrl, '_blank') }, { l: 'Sign out', fn: NTC.signOut }]);
    }
    const must = !pwJustSet && ((user.user_metadata && user.user_metadata.must_change_password) || orgs.some(o => o.must_change_password));
    if (must) return screenSetPassword(false);
    const last = lsGet(lastKey);
    const pick = orgs.length === 1 ? orgs[0] : orgs.find(o => last && o.id === last.id);
    if (pick) return openOrg(pick);
    screenMessage('Choose a business', 'This login belongs to more than one business.',
      orgs.map(o => ({ l: o.name, cls: 'pri', fn: () => openOrg(o) })).concat([{ l: 'Sign out', fn: NTC.signOut }]));
  }

  function ownerRole() {
    if (C.ownerRole) return C.ownerRole;
    const roles = [...new Set((C.users || []).map(u => u.role))];
    const defs = A.navDefs();
    const full = roles.filter(r => defs.every(n => !n.roles || n.roles.includes(r)));
    return full.find(r => /owner|admin|director|proprietor|manager|pastor/i.test(r)) || full[0] || roles[roles.length - 1] || 'Owner';
  }
  NTC.roles = () => [...new Set((C.users || []).map(u => u.role))];

  function openOrg(o) {
    org = o; applyLoc(o); lsSet('nt-biz-last-' + CFG.app + '-' + authUser.id, o);
    const name = o.display_name || (authUser.user_metadata && authUser.user_metadata.full_name) || authUser.email;
    me = { name, role: o.is_owner ? ownerRole() : o.role, isOwner: o.is_owner, all: !!o.all_branches, email: authUser.email };
    if (o.usable === false) return screenLocked();
    settleBranch();
    if (NTC.multi() && !NTC.seesAll() && branchLapsed(NTC.branch())) return screenPaused();
    const cache = lsGet(cacheKey());
    let S;
    if (cache && cache.S) { S = cache.S; outbox = cache.outbox || {}; lastRev = cache.rev || 0; scope = cache.scope || 'all'; }
    else { S = blankState(); outbox = {}; lastRev = 0; scope = null; }
    A.setS(S); A.setUser(me);
    snap = collect(true);
    Object.keys(outbox).forEach(k => { const v = outbox[k]; if (v.deleted) snap.delete(k); });
    const first = !cache; pulledRows = 0;
    if (first) {
      const l = frame('<h2>Opening ' + esc(o.name) + '\u2026</h2><p class="sub">Loading your records.</p>');
      void l;
      pull(true).then(ok => {
        if (!ok && netState !== 'ok') return screenMessage('Could not load your records', 'Connect to the internet and try again.', [{ l: 'Try again', cls: 'pri', fn: () => openOrg(o) }, { l: 'Sign out', fn: NTC.signOut }]);
        if (!pulledRows && !NTC.multi()) seedNew();          // nothing on the server yet: a brand-new business
        enterApp();
      });
    } else if (scopeKey() !== scope && navigator.onLine !== false) {
      // this device holds someone else's branch: sort that out before showing anything
      frame('<h2>Opening ' + esc(o.name) + '\u2026</h2><p class="sub">Loading your records.</p>');
      syncScope().then(enterApp);
    } else { enterApp(); pull(); flush(); }
  }
  function blankState() {
    return { v: C.version, seq: 1000, online: true, sms: { balance: 0 }, t: {},
      settings: Object.assign({ org: org.name, sender: C.sender || '', phone: '', location: '' }, C.cloudSettings || {}) };
  }
  // a brand-new business: start with the app's starter data (no sample records).
  // A demo business (for training) starts with the full sample business instead.
  function seedNew() {
    const S = A.getS();
    S.settings.org = org.name;
    S.t = org.is_demo ? (C.seed(K) || {}) : (C.cloudSeed ? (C.cloudSeed(K) || {}) : {});
    (S.t.sms = []);
    NTC.changed(true);
  }
  const isDemoLogin = () => /\.demo$/i.test(String((authUser && authUser.email) || ''));
  function enterApp() {
    A.enter();
    clearInterval(pollTimer);
    pollTimer = setInterval(() => { flush(); if (scopeKey() === scope) pull(); else syncScope(); NTC.smsFlush(); if (++pollN % 15 === 0) refreshBranches(); }, 20000);
    loadSmsStatus(); setTimeout(NTC.smsFlush, 1500);
  }
  function screenLocked() {
    const plan = PLANS[org.plan_key];
    const lapsed = org.paid_through_date && daysLeft(org.paid_through_date) < -7;
    const why = lapsed ? 'The ' + (plan ? plan.label.toLowerCase() + ' ' : '') + 'plan for ' + esc(org.name) + ' ran out on ' + fmtD(org.paid_through_date) + '.'
      : esc(org.name) + ' is ' + esc(org.status) + '.';
    const btns = [];
    if (lapsed && me.isOwner) btns.push({ l: 'Renew now \u00B7 ' + ghs(planPrice()), cls: 'pri', fn: renewPlan });
    if (orgs.length > 1) btns.push({ l: 'Switch business', fn: () => afterSignIn(authUser, true) });
    btns.push({ l: 'Sign out', fn: NTC.signOut });
    screenMessage(org.name + ' is locked', why + ' Your records are safe and come back as soon as the plan is active. ' +
      (lapsed && !me.isOwner ? 'Ask the owner to renew. ' : '') + 'Call or WhatsApp NYANSATEK on <a href="tel:' + SUPPORT_PHONE.replace(/\s/g, '') + '">' + SUPPORT_PHONE + '</a>.', btns);
  }

  NTC.signOut = async () => {
    diffNow(); clearInterval(pollTimer);
    if (Object.keys(outbox).length && !confirm('Some changes have not reached the internet yet. They stay on this device and go up next time you sign in here. Sign out anyway?')) return;
    await sb.auth.signOut().catch(() => {});
    on = true; org = null; me = null; A.setUser(null);
    screenLogin();
  };

  /* ---------------- sync ---------------- */
  // Two people can work on the same record at once (a centre takes the payment while the lab types the results).
  // For the tables an app lists in APP_CONFIG.mergeTables, both sets of changes are kept: each change waiting to go up
  // remembers the version it started from (base), and is merged with what other devices saved since.
  // For everything else the last change wins, as always.
  const merges = tbl => !!(C && C.mergeTables && C.mergeTables.includes(tbl));
  const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const idOf = x => (isObj(x) ? (x.id != null ? x.id : x.tid) : undefined);
  function merge3(base, ours, theirs) {
    if (same(ours, theirs) || same(theirs, base)) return ours;
    if (same(ours, base)) return theirs;
    if (isObj(ours) && isObj(theirs)) {
      const b = isObj(base) ? base : {}, out = {};
      new Set(Object.keys(theirs).concat(Object.keys(ours))).forEach(k => { const v = merge3(b[k], ours[k], theirs[k]); if (v !== undefined) out[k] = v; });
      return out;
    }
    if (Array.isArray(ours) && Array.isArray(theirs)) {
      const b = Array.isArray(base) ? base : [], n = b.length;
      // lists are merged only when both still start with the same entries; otherwise one side replaced the list
      if (ours.length < n || theirs.length < n || b.some((x, i) => !isObj(x) || idOf(ours[i]) !== idOf(x) || idOf(theirs[i]) !== idOf(x))) return ours;
      const tail = theirs.slice(n), seen = new Set(tail.map(x => JSON.stringify(x))), ids = new Set(tail.map(idOf).filter(x => x != null));
      return b.map((x, i) => merge3(x, ours[i], theirs[i])).concat(tail, ours.slice(n).filter(x => !seen.has(JSON.stringify(x)) && !ids.has(idOf(x))));
    }
    return ours;
  }
  // keep the same object when a record changes, so an open window goes on working with the live record
  function setRow(row, data) { Object.keys(row).forEach(k => { delete row[k]; }); return Object.assign(row, data); }
  // a change reached the server; if the record was changed again meanwhile, that newer change now starts from this version
  function sentOk(k, v) { if (outbox[k] === v) delete outbox[k]; else if (outbox[k] && merges(v.tbl)) outbox[k].base = JSON.stringify(v.data); }
  const cacheKey = () => 'nt-biz-cache-' + org.id;
  function collect(opening) {
    const S = A.getS(), m = new Map();
    if (!opening) NTC.stamp();
    m.set('_settings' + SEP + 'org', JSON.stringify(S.settings || {}));
    Object.keys(S.t || {}).forEach(tbl => {
      if (LOCAL_ONLY[tbl] || !Array.isArray(S.t[tbl])) return;
      S.t[tbl].forEach(row => {
        if (!row || typeof row !== 'object') return;
        if (row.id == null || row.id === '') row.id = tbl[0] + NTC.rid();
        m.set(tbl + SEP + row.id, JSON.stringify(row));
      });
    });
    return m;
  }
  function saveCache() {
    if (!org) return;
    lsSet(cacheKey(), { S: A.getS(), outbox, rev: lastRev, scope });
  }
  function diffNow() {
    clearTimeout(diffTimer); diffTimer = null;
    if (!org || !A.getS()) return;
    const cur = collect();
    cur.forEach((json, k) => {
      if (snap.get(k) !== json) { const [tbl, id] = k.split(SEP); const was = outbox[k]; outbox[k] = { tbl, id, data: JSON.parse(json), deleted: false }; if (merges(tbl)) outbox[k].base = was ? was.base : snap.get(k); }
    });
    snap.forEach((json, k) => {
      if (!cur.has(k)) { const [tbl, id] = k.split(SEP); const at = (/"branch_id":"([^"]+)"/.exec(json) || [])[1]; outbox[k] = { tbl, id, data: at ? { branch_id: at } : {}, deleted: true }; }   // the server needs to know whose it was
    });
    snap = cur;
    saveCache();
  }
  NTC.changed = now => {
    if (!org) return;
    if (now) { diffNow(); flush(); return; }
    clearTimeout(diffTimer);
    diffTimer = setTimeout(() => { diffNow(); flush(); }, 350);
  };

  async function flush() {
    if (flushing || !org || !Object.keys(outbox).length) { paintStatus(); return; }
    flushing = true; paintStatus();
    try {
      if (Object.keys(outbox).some(k => merges(outbox[k].tbl))) await pull();      // merge with other devices' changes before sending ours
      while (Object.keys(outbox).length) {
        const keys = Object.keys(outbox).slice(0, 200);
        const sent = keys.map(k => outbox[k]);
        const rows = sent.map(v => ({ org_id: org.id, tbl: v.tbl, id: v.id, data: v.data, deleted: v.deleted }));
        const { error } = await sb.from('biz_records').upsert(rows, { onConflict: 'org_id,tbl,id' });
        if (error) {
          if (isNetErr(error)) { netState = 'offline'; break; }
          // a row the server refuses (for example, an unbalanced journal): send the rest one by one
          for (let i = 0; i < rows.length; i++) {
            const r = await sb.from('biz_records').upsert([rows[i]], { onConflict: 'org_id,tbl,id' });
            if (r.error && isNetErr(r.error)) { netState = 'offline'; break; }
            if (r.error) { K.toast(/biz_ticket_seat/.test(r.error.message) ? 'That seat was already sold on another device. The ticket was cancelled: choose another seat or give the money back.' : 'Could not save a change: ' + r.error.message, 'bad'); await restore(keys[i]); }
            if (r.error) { if (outbox[keys[i]] === sent[i]) delete outbox[keys[i]]; } else sentOk(keys[i], sent[i]);
          }
          if (netState === 'offline') break;
        } else {
          keys.forEach((k, i) => sentOk(k, sent[i]));
        }
        netState = 'ok';
      }
    } catch (e) { netState = isNetErr(e) ? 'offline' : 'error'; }
    flushing = false; saveCache(); paintStatus();
  }
  // put one record back the way the server has it
  async function restore(k) {
    const [tbl, id] = k.split(SEP);
    const { data } = await sb.from('biz_records').select('data,deleted').eq('org_id', org.id).eq('tbl', tbl).eq('id', id).maybeSingle();
    apply([{ tbl, id, data: data ? data.data : {}, deleted: !data || data.deleted }], true);
  }

  async function pull(full) {
    if (pulling || !org) return true;
    pulling = true;
    let changed = false, ok = true;
    const seen = new Set(), key = full ? scopeKey() : null;
    try {
      let from = full ? 0 : Math.max(0, lastRev - 500);    // a little overlap, in case a write committed late
      for (;;) {
        const { data, error } = await sb.from('biz_records').select('tbl,id,data,deleted,rev')
          .eq('org_id', org.id).gt('rev', from).order('rev', { ascending: true }).limit(1000);
        if (error) { ok = false; netState = isNetErr(error) ? 'offline' : 'error'; break; }
        pulledRows += data.length;
        if (data.length && diffTimer) diffNow();           // something was entered a moment ago: note it before it can be replaced
        if (apply(data)) changed = true;
        if (full) data.forEach(r => { if (!r.deleted) seen.add(r.tbl + SEP + r.id); });
        data.forEach(r => { if (r.rev > lastRev) lastRev = r.rev; });
        if (data.length < 1000) break;
        from = data[data.length - 1].rev;
      }
      if (ok) netState = 'ok';
      if (ok && full) { if (scope !== null && prune(seen)) changed = true; scope = key; }
    } catch (e) { ok = false; netState = isNetErr(e) ? 'offline' : 'error'; }
    pulling = false;
    if (changed) { saveCache(); rerender(); } else if (ok) saveCache();
    paintStatus();
    return ok;
  }
  function apply(rows, force) {
    const S = A.getS(); let changed = false;
    const idx = {};
    const indexOf = tbl => {
      if (!idx[tbl]) { idx[tbl] = new Map(); (S.t[tbl] || []).forEach((r, i) => idx[tbl].set(String(r.id), i)); }
      return idx[tbl];
    };
    rows.forEach(r => {
      const k = r.tbl + SEP + r.id;
      if (outbox[k] && !force) {                         // our own newer change wins until it is sent...
        const ob = outbox[k], theirs = JSON.stringify(r.data);
        if (!merges(r.tbl) || ob.deleted || r.deleted || !ob.base || theirs === ob.base) return;
        const i0 = indexOf(r.tbl).get(String(r.id)); if (i0 === undefined) return;
        const merged = merge3(JSON.parse(ob.base), ob.data, r.data);      // ...or is merged with theirs
        if (C.onMerge) C.onMerge(r.tbl, merged);
        setRow(S.t[r.tbl][i0], JSON.parse(JSON.stringify(merged)));
        const now = JSON.stringify(S.t[r.tbl][i0]); snap.set(k, now); changed = true;
        if (now === theirs) delete outbox[k]; else outbox[k] = { tbl: r.tbl, id: r.id, data: JSON.parse(now), deleted: false, base: theirs };
        return;
      }
      if (r.tbl === '_settings') {
        if (r.deleted) return;
        const json = JSON.stringify(r.data);
        if (snap.get(k) !== json) { S.settings = r.data; snap.set(k, json); changed = true; }
        return;
      }
      if (LOCAL_ONLY[r.tbl]) return;
      if (!S.t[r.tbl]) S.t[r.tbl] = [];
      const m = indexOf(r.tbl), i = m.get(String(r.id));
      if (r.deleted) {
        if (i !== undefined) { S.t[r.tbl].splice(i, 1); idx[r.tbl] = null; changed = true; }
        snap.delete(k);
        return;
      }
      const json = JSON.stringify(r.data);
      if (snap.get(k) === json && i !== undefined) return;
      if (i !== undefined) setRow(S.t[r.tbl][i], r.data); else { S.t[r.tbl].push(r.data); m.set(String(r.id), S.t[r.tbl].length - 1); }
      snap.set(k, json); changed = true;
    });
    if (changed && C.onData) { try { C.onData(); } catch (e) { console.error(e); } }   // the app's own worked-out figures (e.g. stock)
    return changed;
  }
  // redraw with other devices' changes, unless someone is typing or a window is open
  function rerender() {
    const a = document.activeElement;
    if (document.getElementById('app').hidden) return;
    if (document.getElementById('modal-root').children.length) return;
    if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
    if (K.hold && K.hold()) return;                      // a half-finished sale or form would be lost
    const y = window.scrollY;
    A.go(A.cur()); window.scrollTo(0, y);
  }

  /* ---------------- top bar: sync status ---------------- */
  function paintStatus() {
    const el = document.getElementById('ntsync'); if (!el) return;
    const n = Object.keys(outbox).length;
    let cls = 'on', txt = 'Saved online';
    if (netState === 'offline') { cls = ''; txt = n ? 'Offline \u2014 ' + n + ' change' + (n > 1 ? 's' : '') + ' waiting' : 'Offline \u2014 working on this device'; }
    else if (netState === 'error') { cls = ''; txt = 'Not syncing \u2014 tap to retry'; }
    else if (n || flushing) { txt = 'Saving\u2026'; }
    el.className = 'net ' + cls; el.querySelector('.t').textContent = txt;
  }
  function chip_demo(t) { const r = t.querySelector('.r'); if (r && !r.querySelector('.nt-demo')) r.insertAdjacentHTML('afterbegin', '<span class="badge b-warn nt-demo" title="A shared demo business for training">DEMO</span>'); }
  NTC.top = t => {
    const net = t.querySelector('.net');
    const chip = '<button type="button" class="net" id="ntsync" title="Your changes are saved online automatically"><span class="dot"></span><span class="t"></span></button>';
    if (org && org.is_demo) chip_demo(t);
    if (net) net.outerHTML = chip; else t.querySelector('.r') && t.querySelector('.r').insertAdjacentHTML('afterbegin', chip);
    const r = t.querySelector('.r');   // the demo's SMS credit counter does not apply here
    if (r) [...r.children].forEach(c => { if (c.id !== 'ntsync' && /SMS/i.test(c.textContent)) c.remove(); });
    if (org && NTC.multi()) {
      const cb = NTC.branch();
      if (r) r.insertAdjacentHTML('afterbegin', NTC.seesAll()
        ? '<label style="display:flex;align-items:center;gap:7px;font-size:13.5px"><span class="muted">Branch</span><select id="ntbranch" data-no-translate aria-label="Branch" style="width:auto;max-width:200px;padding:5px 8px">' + brs().map(x => '<option value="' + x.id + '"' + (x.id === cb.id ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select></label>'
        : '<span class="chip"><span>Branch</span> <b data-no-translate>' + esc(cb.name) + '</b></span>');
      const pick = document.getElementById('ntbranch'); if (pick) pick.onchange = () => switchBranch(pick.value);
      if (me.isOwner && branchLapsed(cb)) t.insertAdjacentHTML('beforeend', '<div class="small" style="flex-basis:100%;color:var(--bad);background:var(--bad-bg);padding:8px 12px;border-radius:8px">This branch\u2019s subscription has ended and its staff are paused. Renew it in Settings \u203A Branches.</div>');
    }
    const b = document.getElementById('ntsync'); if (b) b.onclick = e => { e.stopPropagation(); flush(); pull(); };
    paintStatus();
  };

  /* ---------------- settings (cloud edition) ---------------- */
  NTC.settings = el => {
    const S = A.getS(), st = S.settings;
    const plan = PLANS[org.plan_key] || PLANS.standard;
    const left = org.paid_through_date ? daysLeft(org.paid_through_date) : null;
    const planLine = (org.paid_through_date ? (left < 0 ? K.badge('Ran out ' + fmtD(org.paid_through_date), 'bad') : left <= 7 ? K.badge('Runs out in ' + left + ' day' + (left === 1 ? '' : 's'), 'warn') : 'Paid through <b>' + fmtD(org.paid_through_date) + '</b>') : 'Active');
    el.innerHTML = '<div class="grid2"><div class="stack">' +
      '<div class="card"><h3>Business details</h3><div class="fgrid">' +
      '<label class="fld full"><span>Name shown on screens and printouts</span><input id="s_org" value="' + esc(st.org) + '"' + (me.isOwner ? '' : ' readonly') + '></label>' +
      '<label class="fld"><span>Contact phone</span><input id="s_phone" value="' + esc(st.phone || '') + '"' + (me.isOwner ? '' : ' readonly') + '></label>' +
      '<label class="fld"><span>Location</span><input id="s_loc" value="' + esc(st.location || '') + '"' + (me.isOwner ? '' : ' readonly') + '></label></div>' +
      (me.isOwner ? '<div style="margin-top:14px"><button class="btn pri" id="ntsave">Save changes</button></div>' : '<p class="small muted" style="margin-top:10px">Only the owner can change these.</p>') + '</div>' +
      logoCard(st) + (me.isOwner ? '<div class="card"><div class="card-h"><span>Users</span><button class="btn sm pri" id="ntadd">Add user</button></div><div id="ntusers">' + K.empty('Loading users\u2026') + '</div></div>' : '') +
      '</div><div class="stack">' +
      '<div class="card"><h3>Your plan</h3><p>' + esc(C.product) + ' \u00B7 ' + esc(plan.label) + ' \u00B7 ' + ghs(planPrice()) + ' per ' + plan.per + '</p><p style="margin-top:6px">' + planLine + '</p>' +
      (org.is_demo ? '<p class="small muted" style="margin-top:8px">This is a demo business for training. It never needs renewing.</p>' : '') +
      (me.isOwner && org.paid_through_date ? '<div style="margin-top:12px"><button class="btn pri" id="ntrenew">Renew now \u00B7 ' + ghs(planPrice()) + '</button></div><p class="small muted" style="margin-top:8px">Paying early adds a full ' + plan.per + ' to your current date.</p>' : '') + '</div>' +
      (C.branchTables && me.isOwner ? '<div class="card" id="ntbranches"></div>' : '') + locCard() + langCard() +
      (NTC.smsOn() ? '<div class="card" id="ntsms"><h3>Text messages (SMS)</h3>' + K.empty('Loading\u2026') + '</div>' : (AUTO_TEXTS[CFG.app] ? '<div class="card"><h3>Text messages (SMS)</h3><p class="muted">Texts to your customers are available for businesses in Ghana for now. We\u2019ll switch them on for ' + esc(COUNTRIES[NTC.loc().country][0]) + ' as soon as they\u2019re ready.</p></div>' : '')) +
      '<div class="card"><h3>Your account</h3>' + K.table([{ l: '', k: 'a' }, { l: '', f: r => r.b }], [
        { a: 'Signed in as', b: esc(me.name) }, { a: 'Role', b: esc(me.isOwner ? 'Owner' : me.role) },
        { a: 'Login', b: esc(String(me.email || '').endsWith(STAFF_DOMAIN(CFG.app)) ? me.email.split('@')[0] : me.email) }]).replace(/<thead>.*?<\/thead>/, '') +
      '<div class="bar" style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap">' + (isDemoLogin() ? '<span class="small muted">Demo logins are shared, so their password cannot be changed here.</span>' : '<button class="btn" id="ntpw">Change my password</button>') + (orgs.length > 1 ? '<button class="btn" id="ntswitch">Switch business</button>' : '') + '</div></div>' +
      (org.is_demo && me.isOwner ? '<div class="card"><h3>Demo business</h3><p class="muted" style="margin-bottom:12px">Shared by everyone training on this app. Before a session, put back the original sample business.</p><button class="btn bad" id="ntreset">Reset demo data</button></div>' : '') +
      '<div class="card"><h3>Your data</h3><p class="muted" style="margin-bottom:12px">Saved online automatically, and kept on this device so you can work without internet. Download a copy whenever you like.</p><button class="btn" id="ntbackup">Download a copy</button></div>' +
      (K.installApp ? '<div class="card"><h3>Install on this device</h3><p class="muted" style="margin-bottom:12px">Add an icon so ' + esc(C.product) + ' opens like a regular app.</p><button class="btn" id="ntinstall">Add to desktop</button></div>' : '') +
      '</div></div>';
    const $ = s => el.querySelector(s);
    if ($('#ntsave')) $('#ntsave').onclick = () => { st.org = $('#s_org').value.trim() || org.name; st.phone = $('#s_phone').value.trim(); st.location = $('#s_loc').value.trim(); K.save(); A.chromeAll(); K.toast('Saved', 'ok'); };
    if ($('#ntrenew')) $('#ntrenew').onclick = renewPlan;
    if ($('#ntpw')) $('#ntpw').onclick = changeMyPassword;
    if ($('#ntreset')) $('#ntreset').onclick = () => K.confirm('Put back the original sample business? Everything entered in this demo by anyone will be replaced.', 'Reset demo data', () => {
      const S2 = A.getS(); S2.t = C.seed(K) || {}; S2.t.sms = []; S2.settings.org = org.name; const at = branchId; branchId = mainId(); NTC.changed(true); branchId = at; A.chromeAll(); A.go('dashboard'); K.toast('Demo data reset', 'ok'); }, 'bad');
    if ($('#ntswitch')) $('#ntswitch').onclick = () => { diffNow(); afterSignIn(authUser, true); };
    $('#ntbackup').onclick = () => { const b = new Blob([JSON.stringify({ app: CFG.app, org: org.name, at: new Date().toISOString(), data: S }, null, 1)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = CFG.app + '-' + new Date().toISOString().slice(0, 10) + '.json'; document.body.appendChild(a); a.click(); a.remove(); };
    if ($('#ntinstall')) $('#ntinstall').onclick = () => K.installApp();
    if (me.isOwner) { $('#ntadd').onclick = addUser; loadUsers(el); }
    bindLogo(el); bindLoc(el); paintBranches(el);
    if (NTC.smsOn()) paintSms(el);
  };
  /* ---------------- settings: branches ----------------
     An extra branch costs 80% of the app's price. The server (add-branch.js) quotes it, the owner pays with
     Paystack, and the server checks the payment before it opens or renews the branch. */
  const fmtLocal = l => { const c = CURRENCIES[l.currency] || [l.currency + ' ', 0]; return c[0] + Number(l.amount).toLocaleString('en-US'); };
  let quotes = {};
  async function branchApi(body) {
    const res = await fetch(BILLING_API + '/add-branch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ product: CFG.app, tenantId: org.id }, body)) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || 'Something went wrong');
    return j;
  }
  function paintBranches(el) {
    const box = el.querySelector('#ntbranches'); if (!box) return;
    const cb = NTC.branch() || {};
    box.innerHTML = '<h3>Branches</h3><p class="small muted" style="margin-bottom:10px">Run more than one location from one account. Each branch keeps its own records and staff, and you see every branch and the total.</p>' +
      K.table([
        { l: 'Branch', f: b => '<b data-no-translate>' + esc(b.name) + '</b>' + (NTC.multi() && b.id === cb.id ? ' ' + K.badge('Working here', 'info') : '') +
          '<span class="sub2">' + (b.is_main ? 'Included in your plan' : b.paid_through_date ? 'Paid until ' + fmtD(b.paid_through_date) : '') + '</span>' +
          (b.is_main || !b.paid_through_date ? '' : branchLapsed(b) ? K.badge('Ended', 'bad') : daysLeft(b.paid_through_date) <= 3 ? K.badge('Due', 'warn') : '') },
        { l: '', cls: 'acts', f: b => '<button class="btn sm" data-br="' + b.id + '" data-a="name">Rename</button>' + (b.is_main || org.is_demo ? '' : ' <button class="btn sm" data-br="' + b.id + '" data-a="renew">Renew</button>') }
      ], brs(), { empty: 'Connect to the internet to see your branches' }) +
      (org.is_demo ? '<p class="small muted" style="margin-top:10px">Branches can\u2019t be bought in a demo business.</p>'
        : '<p class="small" id="ntbprice" style="margin:12px 0">Loading the price\u2026</p><button class="btn pri" id="ntbadd" disabled>Add a branch</button>');
    box.onclick = e => {
      const b = e.target.closest('[data-br]'); if (!b) return;
      const br = brs().find(x => x.id === b.dataset.br); if (!br) return;
      if (b.dataset.a === 'name') renameBranch(br); else renewBranch(br);
    };
    const add = box.querySelector('#ntbadd'); if (!add) return;
    add.onclick = addBranch;
    Promise.all([branchApi({ mode: 'quote', cycle: 'monthly' }), branchApi({ mode: 'quote', cycle: 'yearly' })]).then(([m, y]) => {
      quotes = { monthly: m, yearly: y }; add.disabled = false;
      const p = box.querySelector('#ntbprice'); if (p) p.innerHTML = '<span>Each extra branch:</span> <b>' + esc(fmtLocal(m.local)) + ' per month</b> <span>or</span> <b>' + esc(fmtLocal(y.local)) + ' per year</b>';
    }).catch(() => { const p = box.querySelector('#ntbprice'); if (p) p.textContent = 'Could not load the branch price. Check your internet connection.'; });
  }
  const cycleOpts = () => [{ v: 'monthly', l: fmtLocal(quotes.monthly.local) + ' per month' }, { v: 'yearly', l: fmtLocal(quotes.yearly.local) + ' per year' }];
  function addBranch() {
    K.formModal({ title: 'Add a branch', fields: [
      { k: 'name', l: 'Branch name', req: 1, w: 'full', ph: 'e.g. Airport, Adum, Tema Comm. 1' },
      { k: 'cycle', l: 'Pay', t: 'select', opts: cycleOpts(), blank: false, w: 'full' }
    ], saveLabel: 'Pay and add branch', onSave: v => {
      const name = v.name.replace(/\s+/g, ' ').trim();
      if (name.length < 2 || name.length > 60) { K.toast('Branch names must be 2 to 60 characters', 'bad'); return false; }
      if (brs().some(b => b.name.toLowerCase() === name.toLowerCase())) { K.toast('You already have a branch with that name', 'bad'); return false; }
      payBranch({ cycle: v.cycle, branchName: name }, 'The new branch is ready. Choose it at the top to work there, and put its staff there under Users.');
    } });
  }
  function renewBranch(b) {
    if (!quotes.monthly) return K.toast('Connect to the internet to renew', 'bad');
    K.formModal({ title: 'Renew ' + b.name, values: { cycle: b.plan_cycle || 'monthly' }, fields: [{ k: 'cycle', l: 'Pay', t: 'select', opts: cycleOpts(), blank: false, w: 'full' }],
      saveLabel: 'Pay and renew', onSave: v => { payBranch({ cycle: v.cycle, branchId: b.id }, 'The branch has been renewed.'); } });
  }
  async function payBranch(body, done) {
    try { await loadPaystack(); } catch (e) { return K.toast(e.message, 'bad'); }
    window.PaystackPop.setup({
      key: PAYSTACK_KEY, email: authUser.email, amount: quotes[body.cycle].amountPesewas, currency: 'GHS', channels: ['mobile_money', 'card'],
      ref: 'MAN-BR-' + CFG.app + '-' + org.id + '-' + Date.now(), metadata: { product: CFG.app, tenantId: org.id, branch: body.branchName || body.branchId },
      callback: res => { confirmBranch(Object.assign({ mode: 'pay', reference: res.reference }, body), done); },
      onClose: () => {}
    }).openIframe();
  }
  async function confirmBranch(body, done) {
    for (let i = 0; i < 4; i++) {                                      // the money is paid: a dropped connection shouldn't lose the branch
      try {
        await branchApi(body); await refreshBranches(); A.go('settings');
        return K.modal({ title: 'Payment received', body: '<p>' + esc(done) + '</p>', buttons: [{ l: 'Done', cls: 'pri' }] });
      } catch (e) { if (i < 3) await new Promise(ok => setTimeout(ok, 2500)); }
    }
    K.modal({ title: 'We could not confirm that payment', body: '<p>If you were charged, call NYANSATEK on ' + SUPPORT_PHONE + ' and quote:</p><p style="margin-top:8px" data-no-translate><b>' + esc(body.reference) + '</b></p>', buttons: [{ l: 'Close', cls: 'pri' }] });
  }
  function renameBranch(b) {
    K.formModal({ title: 'Rename branch', values: { name: b.name }, fields: [{ k: 'name', l: 'Branch name', req: 1, w: 'full' }], onSave: (v, w) => {
      sb.rpc('biz_rename_branch', { p_branch: b.id, p_name: v.name }).then(r => r, e => ({ error: e })).then(async ({ error }) => {
        if (error) return K.toast(isNetErr(error) ? 'No internet connection' : error.message, 'bad');
        w.remove(); await refreshBranches(); A.go('settings'); K.toast('Saved', 'ok');
      });
      return false;
    } });
  }
  const branchField = () => (NTC.multi() ? [{ k: 'branch', l: 'Branch', t: 'select', opts: brs().map(b => ({ v: b.id, l: b.name })).concat([{ v: '*', l: 'All branches' }]), blank: false, hint: 'All branches: for an accountant or supervisor. They see every branch and the totals, but can\u2019t change users, branches or payment.' }] : []);
  async function setStaffBranch(userId, id) {
    if (!NTC.multi() || !id) return;
    const { error } = await sb.rpc('biz_set_member_branch', Object.assign({ p_org: org.id, p_user: userId, p_branch: id === mainId() || id === '*' ? null : id }, id === '*' ? { p_all: true } : {}));
    if (error) throw new Error(isNetErr(error) ? 'No internet connection' : error.message);
  }

  function locCard() {
    const L = NTC.loc();
    if (!me.isOwner) return '<div class="card"><h3>Country and currency</h3><p>' + esc(COUNTRIES[L.country][0]) + ' \u00B7 ' + esc(CURRENCIES[L.currency][2]) + ' (' + esc(L.s.trim()) + ')</p><p class="small muted" style="margin-top:6px">Only the owner can change these.</p></div>';
    const opt = (obj, sel, lab) => Object.keys(obj).map(k => '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + esc(lab(k)) + '</option>').join('');
    return '<div class="card"><h3>Country and currency</h3><p class="small muted" style="margin-bottom:10px">Prices, payments and reports in the app are shown in this currency.</p><div class="fgrid">' +
      '<label class="fld"><span>Country</span><select id="s_cc">' + opt(COUNTRIES, L.country, k => COUNTRIES[k][0]) + '</select></label>' +
      '<label class="fld"><span>Currency</span><select id="s_cur">' + opt(CURRENCIES, L.currency, k => CURRENCIES[k][2] + ' (' + CURRENCIES[k][0].trim() + ')') + '</select></label></div>' +
      '<p class="small muted" style="margin-top:8px">Changing the currency doesn\u2019t convert amounts you have already entered.</p>' +
      '<div style="margin-top:12px"><button class="btn pri" id="ntloc">Save country and currency</button></div></div>';
  }
  function langCard() {
    const cur = window.NTI18N ? window.NTI18N.get() : 'en';
    return '<div class="card" data-no-translate><h3>Language \u00B7 Langue</h3><p class="small muted" style="margin-bottom:10px">For this device only. \u00B7 Pour cet appareil uniquement.</p>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn' + (cur === 'en' ? ' pri' : '') + '" data-lang="en">English</button><button class="btn' + (cur === 'fr' ? ' pri' : '') + '" data-lang="fr">Fran\u00E7ais</button></div></div>';
  }
  function bindLoc(el) {
    el.querySelectorAll('[data-lang]').forEach(b => { b.onclick = () => { if (window.NTI18N) { window.NTI18N.set(b.dataset.lang); A.go('settings'); } }; });
    const cc = el.querySelector('#s_cc'), cu = el.querySelector('#s_cur'), b = el.querySelector('#ntloc');
    if (!cc || !b) return;
    cc.onchange = () => { cu.value = COUNTRIES[cc.value][1]; };
    b.onclick = async () => {
      const next = { country: cc.value, currency: cu.value };
      if (org.is_demo) { Object.assign(org, next); applyLoc(org); A.chromeAll(); A.go('settings'); return K.toast('Changed for this device only (demo business)', 'ok'); }
      b.disabled = true;
      const { error } = await sb.rpc('biz_set_locale', { p_org: org.id, p_country: next.country, p_currency: next.currency }).then(r => r, e => ({ error: e }));
      b.disabled = false;
      if (error) return K.toast(isNetErr(error) ? 'Connect to the internet to change this' : error.message, 'bad');
      Object.assign(org, next); applyLoc(org); lsSet('nt-biz-last-' + CFG.app + '-' + authUser.id, org);
      A.chromeAll(); A.go('settings'); K.toast('Saved', 'ok');
    };
  }

  /* ---------------- logo (receipts, printouts, cards, sidebar) ---------------- */
  NTC.logo = () => { const l = (A && A.getS().settings || {}).logo; return typeof l === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(l) ? l : ''; };
  function logoCard(st) {
    const l = NTC.logo();
    return '<div class="card"><h3>Logo</h3><div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">' +
      '<div style="width:84px;height:84px;border:1px solid var(--line);border-radius:14px;display:grid;place-items:center;background:#fff;overflow:hidden;flex:none">' +
      (l ? '<img src="' + l + '" alt="Your logo" style="max-width:92%;max-height:92%;object-fit:contain">' : '<span class="small muted">No logo</span>') + '</div>' +
      '<div style="flex:1;min-width:200px"><p class="muted" style="margin-bottom:10px">Appears on receipts, printouts' + (CFG.app === 'gym' ? ', membership cards' : '') + ' and in the menu. A square logo on a white or clear background looks best (PNG or JPG).</p>' +
      (me.isOwner ? '<label class="btn"><input type="file" id="ntlogo" accept="image/png,image/jpeg,image/webp" hidden>' + (l ? 'Change logo' : 'Upload logo') + '</label>' + (l ? ' <button class="btn" id="ntlogox">Remove</button>' : '') : '<p class="small muted">Only the owner can change the logo.</p>') +
      '</div></div></div>';
  }
  NTC.shrinkImage = (file, max, cb) => {   // resize a picked photo or logo so it stays small enough to sync
    const r = new FileReader();
    r.onload = () => { const img = new Image(); img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height)), w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
      const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h);
      let out = c.toDataURL('image/png'); if (out.length > 140000) out = c.toDataURL('image/jpeg', 0.86);
      cb(out);
    }; img.onerror = () => K.toast('That file is not a picture we can read', 'bad'); img.src = r.result; };
    r.readAsDataURL(file);
  };
  function bindLogo(el) {
    const f = el.querySelector('#ntlogo'), x = el.querySelector('#ntlogox'), st = A.getS().settings;
    if (f) f.onchange = () => { const file = f.files && f.files[0]; if (!file) return;
      NTC.shrinkImage(file, 320, data => { st.logo = data; K.save(); A.chromeAll(); A.go('settings'); K.toast('Logo saved', 'ok'); }); };
    if (x) x.onclick = () => { delete st.logo; K.save(); A.chromeAll(); A.go('settings'); };
  }

  /* ---------------- SMS settings: allowance, automatic texts, sender name ---------------- */
  const SMS_WHO = { hotel: ['guests', 'booking confirmations and check-in and check-out notices'], pharmacy: ['customers', 'sale receipts and refill reminders'],
    clinic: ['patients', 'appointment reminders and follow-up notices'], gym: ['members', 'membership renewals and expiry reminders'],
    church: ['members', 'giving receipts and service and event notices'], transport: ['passengers', 'tickets and trip notices'],
    diagnostics: ['patients and referring doctors', 'results-ready notices'] };
  async function paintSms(el) {
    const box = el.querySelector('#ntsms'); if (!box) return;
    const S0 = await loadSmsStatus();
    if (!el.isConnected) return;
    if (!S0) { box.innerHTML = '<h3>Text messages (SMS)</h3>' + K.empty('Could not load', 'Connect to the internet to see your SMS settings.'); return; }
    const st = A.getS().settings, off = st.smsOff || {}, auto = AUTO_TEXTS[CFG.app] || [];
    const used = S0.used || 0, allow = S0.allowance || 0, pct = allow ? Math.min(100, Math.round(used / allow * 100)) : 0;
    const pending = S0.requested && S0.requested !== S0.sender;
    box.innerHTML = '<h3>Text messages (SMS)</h3>' +
      '<p><b>' + used.toLocaleString() + '</b> of ' + allow.toLocaleString() + ' texts used this month</p>' +
      '<div style="height:8px;background:var(--line);border-radius:99px;margin:8px 0 6px;overflow:hidden"><div style="height:100%;width:' + pct + '%;background:' + (pct >= 100 ? 'var(--bad)' : 'var(--accent)') + '"></div></div>' +
      '<p class="small muted">A long message counts as 2 or more texts. Texts over your monthly allowance are billed at GH\u20B5' + Number(S0.rate).toFixed(2) + ' each.' + (org.is_demo ? ' This demo business never sends real texts.' : '') + '</p>' +
      (auto.length ? '<h4 style="margin:16px 0 6px">Automatic texts</h4>' + auto.map(([k, l, d]) => '<label style="display:flex;gap:10px;align-items:flex-start;justify-content:flex-start;margin:8px 0;text-align:left;cursor:pointer"><input type="checkbox" data-sms="' + k + '"' + (off[k] ? '' : ' checked') + (me.isOwner ? '' : ' disabled') + ' style="width:18px;height:18px;flex:none;margin:2px 0 0;accent-color:var(--ink)"><span><b>' + esc(l) + '</b><br><span class="small muted">' + esc(d) + '</span></span></label>').join('') : '') +
      '<h4 style="margin:16px 0 6px">Sender name</h4>' +
      '<p class="small">The name people see as the sender of your texts. Today your texts come from <b>' + esc(S0.sender || 'NYANSATEK') + '</b>.</p>' +
      (S0.sender ? '<p class="small" style="color:var(--ok);margin-top:4px">Your own sender name <b>' + esc(S0.sender) + '</b> is approved and in use.</p>' : '') +
      (pending ? '<p class="small" style="margin-top:4px">' + K.badge('Waiting for approval', 'warn') + ' You asked for <b>' + esc(S0.requested) + '</b>. Texts keep coming from the current name until the networks approve it, usually within a few working days.</p>' : '') +
      (me.isOwner ? '<p class="small muted" style="margin-top:8px">' + (S0.sender ? 'To change it, request a new name below.' : 'To send texts under your business name, request it below.') + ' Sender names are 3 to 11 letters or numbers (for example <b>' + esc(sampleSender()) + '</b>).</p>' +
        '<label class="fld" style="max-width:300px;margin-top:8px"><span>Requested sender name</span><input id="ntsender" maxlength="11" value="' + esc(S0.requested || '') + '" placeholder="e.g. ' + esc(sampleSender()) + '"></label>' +
        '<div class="small" style="margin-top:12px;padding:12px 14px;border:1px solid var(--line);border-radius:10px"><b>What you\u2019ll need to provide</b><p class="muted" style="margin:4px 0 6px">The networks only approve a sender name when it clearly belongs to you. After you request a name, send scans of these to NYANSATEK on WhatsApp <b>' + SUPPORT_PHONE + '</b>:</p>' +
        '<ol style="margin:0 0 0 18px;line-height:1.55"><li>An <b>authorisation letter</b> on your letterhead, signed and stamped. Use <b>Print authorisation letter</b> below; it is filled in for you.</li><li><b>Proof your ' + (CFG.app === 'church' ? 'church or association' : 'business') + ' is registered</b> (Registrar-General certificate' + (CFG.app === 'church' ? ' or your registration as a religious body or association' : '') + ').</li><li>A copy of the <b>Ghana Card</b> of the person who signs the letter.</li></ol>' +
        '<p class="muted" style="margin-top:6px">Choose a name that clearly points to you. A plain common word on its own is usually rejected.</p></div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="btn pri" id="ntsreq">Request this sender name</button><button class="btn" id="ntsletter">Print authorisation letter</button></div>' : '<p class="small muted" style="margin-top:6px">Only the owner can request a sender name.</p>');
    const inp = box.querySelector('#ntsender');
    if (inp) inp.oninput = () => { inp.value = inp.value.replace(/[^A-Za-z0-9 ]/g, '').toUpperCase(); };
    box.querySelectorAll('[data-sms]').forEach(c => c.onchange = () => { st.smsOff = Object.assign({}, st.smsOff || {}); if (c.checked) delete st.smsOff[c.dataset.sms]; else st.smsOff[c.dataset.sms] = true; K.save(); K.toast('Saved', 'ok'); });
    if (box.querySelector('#ntsletter')) box.querySelector('#ntsletter').onclick = () => printSenderLetter((inp && inp.value) || '');
    if (box.querySelector('#ntsreq')) box.querySelector('#ntsreq').onclick = async e => {
      const v = (inp.value || '').trim().toUpperCase();
      if (!/^[A-Z0-9 ]{3,11}$/.test(v)) { K.toast('Sender names are 3 to 11 letters or numbers', 'bad'); return; }
      e.target.disabled = true;
      const { data, error } = await sb.functions.invoke('biz-send-sms', { body: { action: 'request_sender', orgId: org.id, name: v } });
      let msg = error && error.message; if (error) { try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch (x) {} }
      e.target.disabled = false;
      if (error || (data && data.error)) { K.toast(isNetErr(error) ? 'No internet connection' : (msg || data.error), 'bad'); return; }
      K.modal({ title: 'Request sent', body: '<p>NYANSATEK will register <b>' + esc(v) + '</b> with the mobile networks. Send us the documents listed, on WhatsApp ' + SUPPORT_PHONE + '.</p><p style="margin-top:8px">Your texts keep coming from <b>' + esc(S0.sender || 'NYANSATEK') + '</b> until the new name is approved.</p>', buttons: [{ l: 'Done', cls: 'pri' }] });
      paintSms(el);
    };
  }
  function sampleSender() { const w = String(A.getS().settings.org || org.name).toUpperCase().replace(/[^A-Z0-9 ]/g, '').split(/\s+/).filter(Boolean); let n = ''; for (const x of w) { if (n.length >= 6) break; n += x; } return (n || 'MYBUSINESS').slice(0, 11); }
  function printSenderLetter(v) {
    const st = A.getS().settings, who = SMS_WHO[CFG.app] || ['customers', 'receipts and notices'];
    const sid = /^[A-Za-z0-9 ]{3,11}$/.test(v) ? v.toUpperCase() : '[SENDER NAME]', name = esc(st.org || org.name), lg = NTC.logo();
    const contact = [st.location, st.phone ? 'Tel: ' + st.phone : ''].filter(Boolean).map(esc).join(' &nbsp;|&nbsp; ');
    K.print('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Sender ID authorisation letter</title><style>@page{size:A4;margin:15mm 20mm}body{font-family:"Segoe UI",Arial,sans-serif;font-size:10.5pt;line-height:1.42;color:#111}' +
      '.lh{display:flex;align-items:center;gap:14px;border-bottom:2px solid #17264a;padding-bottom:8px;margin-bottom:16px}.lh img{width:22mm;height:22mm;object-fit:contain}.lh h1{font-size:16pt;margin:0;color:#17264a;text-transform:uppercase}.lh p{margin:2px 0 0;font-size:9.5pt;color:#333}' +
      'p{margin:0 0 9px}ul{margin:0 0 9px 18px;padding:0}.blank{color:#b45309}.sig{margin-top:34px}.sig .line{border-top:1px solid #111;width:70mm;margin-bottom:4px}.stamp{margin-top:12px;width:38mm;height:24mm;border:1px dashed #999;display:flex;align-items:center;justify-content:center;font-size:8.5pt;color:#888}</style></head><body>' +
      '<div class="lh">' + (lg ? '<img src="' + lg + '" alt="">' : '') + '<div><h1>' + name + '</h1>' + (contact ? '<p>' + contact + '</p>' : '') + '</div></div>' +
      '<p>' + new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) + '</p>' +
      '<p>The Messaging Compliance Team<br>Hubtel Limited<br>65 Hotel Road, Kokomlemle<br>Accra</p><p>Dear Sir/Madam,</p>' +
      '<p><b>RE: AUTHORISATION TO USE THE SMS SENDER ID "' + esc(sid) + '"</b></p>' +
      '<p>' + name + ' hereby authorises <b>NYANSATEK</b> to register and use the SMS Sender ID <b>' + esc(sid) + '</b> on our behalf through its Hubtel account.</p>' +
      '<p>NYANSATEK is our appointed provider for the NYANSATEK ' + esc(C.product) + ', which we use to run our ' + (CFG.app === 'church' ? 'organisation' : 'business') + '. The Sender ID will be used only to send messages from ' + name + ' to our own ' + who[0] + ', namely ' + who[1] + '.</p>' +
      '<p>The Sender ID <b>' + esc(sid) + '</b> stands for ' + name + ' and will not be used for any other organisation, for promotional messages, or by any other party. We take responsibility for the content of messages sent in our name, and we will inform Hubtel in writing if we withdraw this authorisation.</p>' +
      '<p>We are registered with <span class="blank">[registration body]</span>, registration number <span class="blank">[registration number]</span>. A copy of our registration certificate is attached.</p>' +
      '<p>For verification, please contact the undersigned on <span class="blank">[phone number]</span>' + (st.phone ? ' or our office on ' + esc(st.phone) : '') + '.</p><p>Yours faithfully,</p>' +
      '<div class="sig"><div class="line"></div><span class="blank">[Full name]</span><br><span class="blank">[Owner / Managing Director]</span><br>' + name + '</div><div class="stamp">Stamp</div></body></html>');
  }

  async function loadUsers(el) {
    const box = el.querySelector('#ntusers'); if (!box) return;
    const { data, error } = await sb.from('biz_members').select('*').eq('org_id', org.id).order('created_at');
    if (error) { box.innerHTML = K.empty('Could not load users', isNetErr(error) ? 'Connect to the internet to manage users.' : error.message); return; }
    box.innerHTML = K.table([
      { l: 'Name', f: u => esc(u.display_name || '') + '<span class="sub2">' + esc(u.username || u.email || '') + '</span>' },
      { l: 'Role', f: u => esc(u.is_owner ? 'Owner' : u.role) },
    ].concat(NTC.multi() ? [{ l: 'Branch', f: u => (u.is_owner || u.all_branches ? 'All branches' : '<span data-no-translate>' + esc(NTC.branchName(u.branch_id || mainId())) + '</span>') }] : [], [
      { l: 'Status', f: u => u.active ? K.badge('Active', 'ok') : K.badge('Switched off', 'mute') },
      { l: '', cls: 'n', f: u => u.is_owner ? '' : '<button class="btn sm" data-u="' + u.user_id + '" data-a="edit">Edit</button> <button class="btn sm" data-u="' + u.user_id + '" data-a="reset">Reset password</button>' }
    ]), data);
    box.onclick = e => {
      const b = e.target.closest('[data-u]'); if (!b) return;
      const u = data.find(x => x.user_id === b.dataset.u);
      if (b.dataset.a === 'edit') editUser(u); else resetUser(u);
    };
  }
  async function staffCall(body) {
    const { data, error } = await sb.functions.invoke('biz-staff', { body: Object.assign({ orgId: org.id }, body) });
    if (error) {
      let msg = error.message;
      try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch (e) {}
      throw new Error(isNetErr(error) ? 'No internet connection' : msg);
    }
    if (data && data.error) throw new Error(data.error);
    return data;
  }
  const roleOpts = () => NTC.roles().map(r => ({ v: r, l: r }));
  function addUser() {
    K.formModal({ title: 'Add a user', fields: [
      { k: 'name', l: 'Full name', req: 1, w: 'full' },
      { k: 'username', l: 'Username', req: 1, hint: 'They sign in with this, e.g. ama.' + (A.getS().settings.org || '').toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9]/g, '') },
      { k: 'role', l: 'Role', t: 'select', opts: roleOpts(), req: 1 },
    ].concat(branchField(), [
      { k: 'password', l: 'Temporary password', t: 'password', req: 1, hint: 'At least 8 characters. They choose their own the first time they sign in.', w: 'full' }
    ]), values: { branch: NTC.branchId() }, saveLabel: 'Add user', onSave: (v, w) => {
      const btn = w.querySelector('.pri:last-child'); if (btn) btn.disabled = true;
      staffCall({ action: 'create', name: v.name, username: v.username, role: v.role, password: v.password })
        .then(async r => { await setStaffBranch(r.userId, v.branch).catch(e => K.toast('The user was added at the Main branch: ' + e.message, 'bad')); return r; })
        .then(r => { w.remove(); K.modal({ title: 'User added', body: '<p><b>' + esc(v.name) + '</b> can now sign in at this page with:</p><p style="margin-top:10px">Username: <b>' + esc(r.username) + '</b><br>Password: the temporary password you typed</p>', buttons: [{ l: 'Done', cls: 'pri' }] }); A.go('settings'); })
        .catch(err => { if (btn) btn.disabled = false; K.toast(err.message, 'bad'); });
      return false;
    } });
  }
  function editUser(u) {
    K.formModal({ title: 'Edit ' + (u.display_name || u.username), values: { name: u.display_name, role: u.role, active: u.active ? 'yes' : 'no', branch: u.all_branches ? '*' : u.branch_id || mainId() }, fields: [
      { k: 'name', l: 'Full name', req: 1, w: 'full' },
      { k: 'role', l: 'Role', t: 'select', opts: roleOpts(), req: 1, blank: false },
      { k: 'active', l: 'Can sign in', t: 'select', opts: [{ v: 'yes', l: 'Yes' }, { v: 'no', l: 'No, switch off' }], blank: false }
    ].concat(branchField()), onSave: (v, w) => {
      staffCall({ action: 'update', userId: u.user_id, name: v.name, role: v.role, active: v.active === 'yes' })
        .then(() => setStaffBranch(u.user_id, v.branch))
        .then(() => { w.remove(); K.toast('Saved', 'ok'); A.go('settings'); }).catch(err => K.toast(err.message, 'bad'));
      return false;
    } });
  }
  function resetUser(u) {
    K.formModal({ title: 'Reset password for ' + (u.display_name || u.username), fields: [
      { k: 'password', l: 'New temporary password', t: 'password', req: 1, w: 'full', hint: 'They choose their own the next time they sign in.' }
    ], saveLabel: 'Reset password', onSave: (v, w) => {
      staffCall({ action: 'reset', userId: u.user_id, password: v.password })
        .then(() => { w.remove(); K.toast('Password reset. Give them the new temporary password.', 'ok'); }).catch(err => K.toast(err.message, 'bad'));
      return false;
    } });
  }
  function changeMyPassword() {
    K.formModal({ title: 'Change my password', fields: [
      { k: 'a', l: 'New password', t: 'password', req: 1, w: 'full' }, { k: 'b', l: 'Type it again', t: 'password', req: 1, w: 'full' }
    ], onSave: (v, w) => {
      if (v.a.length < 8) { K.toast('Use at least 8 characters', 'bad'); return false; }
      if (v.a !== v.b) { K.toast('The two passwords are different', 'bad'); return false; }
      sb.auth.updateUser({ password: v.a }).then(({ error }) => { if (error) K.toast(error.message, 'bad'); else { w.remove(); K.toast('Password changed', 'ok'); } });
      return false;
    } });
  }

  /* ---------------- renewing the plan (same flow as HRMS) ---------------- */
  function planPrice() { const p = CFG.price || { standard: 199, yearly: 1990 }; return p[org.plan_key] || p.standard; }
  let psLoading = null;
  function loadPaystack() {
    if (window.PaystackPop) return Promise.resolve();
    if (!psLoading) psLoading = new Promise((ok, fail) => {
      const s = document.createElement('script'); s.src = 'https://js.paystack.co/v2/inline.js';
      s.onload = ok; s.onerror = () => { psLoading = null; fail(new Error('The payment window could not load. Check your internet connection.')); };
      document.head.appendChild(s);
    });
    return psLoading;
  }
  async function renewPlan() {
    try { await loadPaystack(); } catch (e) { return K.toast ? K.toast(e.message, 'bad') : alert(e.message); }
    window.PaystackPop.setup({
      key: PAYSTACK_KEY, email: authUser.email, amount: planPrice() * 100, currency: 'GHS',
      channels: ['mobile_money', 'card'], ref: 'MAN-' + CFG.app + '-' + org.id + '-' + Date.now(),
      metadata: { product: CFG.app, tenantId: org.id, plan: org.plan_key },
      callback: res => {
        fetch(BILLING_API + '/renew-subscription', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reference: res.reference, tenantProduct: CFG.app, tenantId: org.id }) })
          .then(r => r.json().then(j => ({ ok: r.ok && j.ok })))
          .then(r => {
            if (!r.ok) throw new Error();
            alert('Payment received. Thank you!');
            afterSignIn(authUser, true);
          })
          .catch(() => alert('We could not confirm that payment. If you were charged, call NYANSATEK on ' + SUPPORT_PHONE + ' and quote ' + res.reference + '.'));
      },
      onClose: () => {}
    }).openIframe();
  }
})();
