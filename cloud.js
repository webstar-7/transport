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

  const demo = /(^|[#&?])demo\b/i.test(location.hash + location.search);
  const NTC = (window.NTC = {});
  let on = false, sb = null, A = null, C = null, K = null;
  let authUser = null, org = null, me = null, orgs = [];
  let snap = new Map(), outbox = {}, lastRev = 0, flushing = false, pulling = false, pulledRows = 0;
  let netState = 'ok';                    // ok | offline | error
  let diffTimer = null, pollTimer = null;

  NTC.on = () => on;
  NTC.active = () => !demo && !!CFG && !!window.supabase;
  NTC.rid = () => Date.now().toString(36).slice(-6) + Math.random().toString(36).slice(2, 7);
  NTC.sms = () => false;
  NTC.refresh = () => (org ? Promise.all([flush(), pull()]) : Promise.resolve());   // catch up now (e.g. before selling a seat)                  // SMS from the cloud editions comes later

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
    window.addEventListener('online', () => { flush(); pull(); });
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
    org = o; lsSet('nt-biz-last-' + CFG.app + '-' + authUser.id, o);
    const name = o.display_name || (authUser.user_metadata && authUser.user_metadata.full_name) || authUser.email;
    me = { name, role: o.is_owner ? ownerRole() : o.role, isOwner: o.is_owner, email: authUser.email };
    if (o.usable === false) return screenLocked();
    const cache = lsGet(cacheKey());
    let S;
    if (cache && cache.S) { S = cache.S; outbox = cache.outbox || {}; lastRev = cache.rev || 0; }
    else { S = blankState(); outbox = {}; lastRev = 0; }
    A.setS(S); A.setUser(me);
    snap = collect();
    Object.keys(outbox).forEach(k => { const v = outbox[k]; if (v.deleted) snap.delete(k); });
    const first = !cache; pulledRows = 0;
    if (first) {
      const l = frame('<h2>Opening ' + esc(o.name) + '\u2026</h2><p class="sub">Loading your records.</p>');
      void l;
      pull(true).then(ok => {
        if (!ok && netState !== 'ok') return screenMessage('Could not load your records', 'Connect to the internet and try again.', [{ l: 'Try again', cls: 'pri', fn: () => openOrg(o) }, { l: 'Sign out', fn: NTC.signOut }]);
        if (!pulledRows) seedNew();          // nothing on the server yet: a brand-new business
        enterApp();
      });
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
    pollTimer = setInterval(() => { flush(); pull(); }, 20000);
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
  const cacheKey = () => 'nt-biz-cache-' + org.id;
  function collect() {
    const S = A.getS(), m = new Map();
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
    lsSet(cacheKey(), { S: A.getS(), outbox, rev: lastRev });
  }
  function diffNow() {
    clearTimeout(diffTimer); diffTimer = null;
    if (!org || !A.getS()) return;
    const cur = collect();
    cur.forEach((json, k) => {
      if (snap.get(k) !== json) { const [tbl, id] = k.split(SEP); outbox[k] = { tbl, id, data: JSON.parse(json), deleted: false }; }
    });
    snap.forEach((json, k) => {
      if (!cur.has(k)) { const [tbl, id] = k.split(SEP); outbox[k] = { tbl, id, data: {}, deleted: true }; }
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
            if (outbox[keys[i]] === sent[i]) delete outbox[keys[i]];
          }
          if (netState === 'offline') break;
        } else {
          keys.forEach((k, i) => { if (outbox[k] === sent[i]) delete outbox[k]; });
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
    try {
      let from = full ? 0 : Math.max(0, lastRev - 500);    // a little overlap, in case a write committed late
      for (;;) {
        const { data, error } = await sb.from('biz_records').select('tbl,id,data,deleted,rev')
          .eq('org_id', org.id).gt('rev', from).order('rev', { ascending: true }).limit(1000);
        if (error) { ok = false; netState = isNetErr(error) ? 'offline' : 'error'; break; }
        pulledRows += data.length;
        if (apply(data)) changed = true;
        data.forEach(r => { if (r.rev > lastRev) lastRev = r.rev; });
        if (data.length < 1000) break;
        from = data[data.length - 1].rev;
      }
      if (ok) netState = 'ok';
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
      if (outbox[k] && !force) return;                   // our own newer change wins until it is sent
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
      if (i !== undefined) S.t[r.tbl][i] = r.data; else { S.t[r.tbl].push(r.data); m.set(String(r.id), S.t[r.tbl].length - 1); }
      snap.set(k, json); changed = true;
    });
    return changed;
  }
  // redraw with other devices' changes, unless someone is typing or a window is open
  function rerender() {
    const a = document.activeElement;
    if (document.getElementById('app').hidden) return;
    if (document.getElementById('modal-root').children.length) return;
    if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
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
      (me.isOwner ? '<div class="card"><div class="card-h"><span>Users</span><button class="btn sm pri" id="ntadd">Add user</button></div><div id="ntusers">' + K.empty('Loading users\u2026') + '</div></div>' : '') +
      '</div><div class="stack">' +
      '<div class="card"><h3>Your plan</h3><p>' + esc(C.product) + ' \u00B7 ' + esc(plan.label) + ' \u00B7 ' + ghs(planPrice()) + ' per ' + plan.per + '</p><p style="margin-top:6px">' + planLine + '</p>' +
      (org.is_demo ? '<p class="small muted" style="margin-top:8px">This is a demo business for training. It never needs renewing.</p>' : '') +
      (me.isOwner && org.paid_through_date ? '<div style="margin-top:12px"><button class="btn pri" id="ntrenew">Renew now \u00B7 ' + ghs(planPrice()) + '</button></div><p class="small muted" style="margin-top:8px">Paying early adds a full ' + plan.per + ' to your current date.</p>' : '') + '</div>' +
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
      const S2 = A.getS(); S2.t = C.seed(K) || {}; S2.t.sms = []; S2.settings.org = org.name; NTC.changed(true); A.chromeAll(); A.go('dashboard'); K.toast('Demo data reset', 'ok'); }, 'bad');
    if ($('#ntswitch')) $('#ntswitch').onclick = () => { diffNow(); afterSignIn(authUser, true); };
    $('#ntbackup').onclick = () => { const b = new Blob([JSON.stringify({ app: CFG.app, org: org.name, at: new Date().toISOString(), data: S }, null, 1)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = CFG.app + '-' + new Date().toISOString().slice(0, 10) + '.json'; document.body.appendChild(a); a.click(); a.remove(); };
    if ($('#ntinstall')) $('#ntinstall').onclick = () => K.installApp();
    if (me.isOwner) { $('#ntadd').onclick = addUser; loadUsers(el); }
  };

  async function loadUsers(el) {
    const box = el.querySelector('#ntusers'); if (!box) return;
    const { data, error } = await sb.from('biz_members').select('user_id,display_name,username,email,role,is_owner,active').eq('org_id', org.id).order('created_at');
    if (error) { box.innerHTML = K.empty('Could not load users', isNetErr(error) ? 'Connect to the internet to manage users.' : error.message); return; }
    box.innerHTML = K.table([
      { l: 'Name', f: u => esc(u.display_name || '') + '<span class="sub2">' + esc(u.username || u.email || '') + '</span>' },
      { l: 'Role', f: u => esc(u.is_owner ? 'Owner' : u.role) },
      { l: 'Status', f: u => u.active ? K.badge('Active', 'ok') : K.badge('Switched off', 'mute') },
      { l: '', cls: 'n', f: u => u.is_owner ? '' : '<button class="btn sm" data-u="' + u.user_id + '" data-a="edit">Edit</button> <button class="btn sm" data-u="' + u.user_id + '" data-a="reset">Reset password</button>' }
    ], data);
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
      { k: 'password', l: 'Temporary password', t: 'password', req: 1, hint: 'At least 8 characters. They choose their own the first time they sign in.', w: 'full' }
    ], saveLabel: 'Add user', onSave: (v, w) => {
      const btn = w.querySelector('.pri:last-child'); if (btn) btn.disabled = true;
      staffCall({ action: 'create', name: v.name, username: v.username, role: v.role, password: v.password })
        .then(r => { w.remove(); K.modal({ title: 'User added', body: '<p><b>' + esc(v.name) + '</b> can now sign in at this page with:</p><p style="margin-top:10px">Username: <b>' + esc(r.username) + '</b><br>Password: the temporary password you typed</p>', buttons: [{ l: 'Done', cls: 'pri' }] }); A.go('settings'); })
        .catch(err => { if (btn) btn.disabled = false; K.toast(err.message, 'bad'); });
      return false;
    } });
  }
  function editUser(u) {
    K.formModal({ title: 'Edit ' + (u.display_name || u.username), values: { name: u.display_name, role: u.role, active: u.active ? 'yes' : 'no' }, fields: [
      { k: 'name', l: 'Full name', req: 1, w: 'full' },
      { k: 'role', l: 'Role', t: 'select', opts: roleOpts(), req: 1, blank: false },
      { k: 'active', l: 'Can sign in', t: 'select', opts: [{ v: 'yes', l: 'Yes' }, { v: 'no', l: 'No, switch off' }], blank: false }
    ], onSave: (v, w) => {
      staffCall({ action: 'update', userId: u.user_id, name: v.name, role: v.role, active: v.active === 'yes' })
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
  function planPrice() { const p = CFG.price || { standard: 500, yearly: 5000 }; return p[org.plan_key] || p.standard; }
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
