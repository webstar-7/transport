/* ============================================================
   NYANSATEK business apps: English or French (Phase 5).
   Identical in all 8 business apps; each app has its own fr.js
   (window.NT_FR: the shared words plus that app's own).

   Which language:
     1. the person's own choice on this device (Settings > Language,
        or ?lang=fr / ?lang=en in the address), kept in localStorage
     2. otherwise the business's country: Togo, Côte d'Ivoire and
        Cameroon read in French (cloud.js calls NTI18N.auto(country))
     3. otherwise English

   How: the app is written in English. In French every text on screen
   whose English is in fr.js is swapped for its French, including
   screens drawn later, alert/confirm boxes and printouts. Anything
   missing from fr.js simply stays in English. To translate a new
   sentence, add it to fr.js.
   ============================================================ */
(function () {

  // The page is already in French: stop the browser's own translator (Chrome's "always translate French")
  // from turning it back into rough English on top of ours.
  function noBrowserTranslate() {
    document.documentElement.setAttribute("translate", "no");
    if (!document.querySelector('meta[name="google"][content="notranslate"]')) {
      var m = document.createElement("meta"); m.name = "google"; m.content = "notranslate"; document.head.appendChild(m);
    }
  }
  var KEY = 'nt_lang', FR_COUNTRIES = { TG: 1, CI: 1, CM: 1 };
  var q = /[?&#]lang=(en|fr)\b/.exec(location.search + location.hash);
  try { if (q) localStorage.setItem(KEY, q[1]); } catch (e) { /* private mode */ }
  var chosen = null; try { chosen = localStorage.getItem(KEY); } catch (e) { /* ignore */ }
  var lang = 'en', dict = null, obs = null, busy = false;
  var ATTRS = ['placeholder', 'title', 'aria-label'];
  var norm = function (s) { return String(s).replace(/\s+/g, ' ').trim(); };
  var PATTERNS = [];   // [regex, function(match) -> French], added by fr.js (window.NT_FR_PATTERNS)

  function tr(text) {
    var k = norm(text);
    if (!k || !/[A-Za-z]/.test(k)) return null;
    if (dict[k] != null) return dict[k];
    var i, m;
    for (i = 0; i < PATTERNS.length; i++) { m = k.match(PATTERNS[i][0]); if (m) { var r = PATTERNS[i][1](m, tr); if (r != null) return r; } }
    // "Label:" and "Label …"
    m = k.match(/^(.*?)(\s*[:…])$/); if (m && dict[m[1]] != null) return dict[m[1]] + (m[2] === ':' ? ' :' : m[2]);
    // "Label (" with the currency in the next element, and "Label (5)"
    m = k.match(/^(.+?) \(((\d+)\))?$/); if (m) { var b = tr(m[1]); if (b != null) return b + ' (' + (m[2] || ''); }
    // "Part · part · part", "Heading — detail" and "+ Add …": translate each piece on its own
    var seps = [' \u00B7 ', ' \u2014 ', ', '];
    for (i = 0; i < seps.length; i++) {
      if (k.indexOf(seps[i]) > 0) {
        // the pieces left in English may only be names, codes or numbers, never ordinary words
        var any = false, all = true, parts = k.split(seps[i]).map(function (p) { var x = tr(p); if (x != null) any = true; else if (/(^|\s)[a-z]{3,}/.test(p)) all = false; return x != null ? x : p; });
        if (any && all) return parts.join(seps[i]);
      }
    }
    m = k.match(/^\+ (.+)$/); if (m) { var a = tr(m[1]); if (a != null) return '+ ' + a; }
    return null;
  }
  window.NTt = function (s) { if (lang !== 'fr' || !dict) return s; var t = tr(s); return t != null ? t : s; };

  function textNode(n) {
    var p = n.parentElement;
    if (!p || /^(SCRIPT|STYLE|TEXTAREA|CODE)$/.test(p.tagName) || p.isContentEditable || p.closest('[data-no-translate]')) return;
    var t = tr(n.nodeValue);
    if (t == null && window.NT_I18N_MISSING) window.NT_I18N_MISSING.add(norm(n.nodeValue));
    if (t != null && t !== norm(n.nodeValue)) {
      var lead = n.nodeValue.match(/^\s*/)[0], trail = n.nodeValue.match(/\s*$/)[0];
      n.nodeValue = lead + t + trail;
    }
  }
  function element(el) {
    if (el.closest && el.closest('[data-no-translate]')) return;
    for (var i = 0; i < ATTRS.length; i++) { var v = el.getAttribute(ATTRS[i]); var t = v && tr(v); if (t != null) el.setAttribute(ATTRS[i], t); }
    if (el.tagName === 'INPUT' && /^(submit|button)$/.test(el.type)) { var tv = tr(el.value); if (tv != null) el.value = tv; }
    if (el.tagName === 'OPTION') { var to = tr(el.textContent); if (to != null) el.textContent = to; }
  }
  // A sentence with bold words or links inside it is translated whole when fr.js has it
  // (window.NT_FR_HTML, keyed by its English HTML), so the French word order stays right.
  var RICH = /^(P|LI|H1|H2|H3|H4|TD|LABEL|SPAN|DIV|SMALL)$/, INLINE = /^(B|I|STRONG|EM|A|BR|CODE|U|SMALL|KBD)$/;
  function rich(el) {
    if (!RICH.test(el.tagName) || !el.firstElementChild || el.closest('[data-no-translate]')) return;
    var c, bt = [];
    for (c = el.firstElementChild; c; c = c.nextElementSibling) { if (c.tagName === 'BUTTON') bt.push(c.outerHTML); else if (!INLINE.test(c.tagName)) return; }
    // buttons inside the sentence stay as they are: the key and the French mark each one as {btn}
    var k = el.innerHTML;
    if (bt.length) { var cl = el.cloneNode(true), bs = cl.querySelectorAll(':scope > button'); for (var j = 0; j < bs.length; j++) bs[j].replaceWith('{btn}'); k = cl.innerHTML; }
    k = norm(k); var H = window.NT_FR_HTML || {};
    if (H[k] != null) { var i = 0; el.innerHTML = H[k].replace(/\{btn\}/g, function () { return bt[i++] || ''; }); }
    else if (window.NT_I18N_MISSING_HTML && /[a-z]{3}/.test(el.textContent)) window.NT_I18N_MISSING_HTML.add(k);
  }
  function walk(root) {
    if (root.nodeType === 3) return textNode(root);
    if (root.nodeType !== 1) return;
    if (window.NT_FR_HTML || window.NT_I18N_MISSING_HTML) { rich(root); var rs = root.getElementsByTagName('*'); for (var r = 0; r < rs.length; r++) rich(rs[r]); }
    element(root);
    var els = root.getElementsByTagName('*');
    for (var i = 0; i < els.length; i++) element(els[i]);
    var w = (root.ownerDocument || document).createTreeWalker(root, NodeFilter.SHOW_TEXT), n;
    while ((n = w.nextNode())) textNode(n);
  }
  function run() {
    document.documentElement.lang = 'fr'; noBrowserTranslate();
    var tt = tr(document.title); if (tt != null) document.title = tt;
    walk(document.body);
    if (obs) return;
    obs = new MutationObserver(function (list) {
      if (busy) return; busy = true; obs.disconnect();
      for (var i = 0; i < list.length; i++) {
        var m = list[i];
        if (m.type === 'characterData') textNode(m.target);
        else if (m.type === 'attributes') element(m.target);
        else for (var j = 0; j < m.addedNodes.length; j++) walk(m.addedNodes[j]);
      }
      obs.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
      busy = false;
    });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    // printouts (receipts, reports) are separate documents: translate their HTML before printing
    if (window.K && typeof window.K.print === 'function' && !window.K.print.fr) {
      var pr = window.K.print;
      window.K.print = function (h) { return pr.apply(window.K, [htmlFr(h)].concat([].slice.call(arguments, 1))); };
      window.K.print.fr = true;
    }
    // alert / confirm / prompt messages too
    var A = window.alert, C = window.confirm, P = window.prompt;
    window.alert = function (m) { return A.call(window, window.NTt(String(m))); };
    window.confirm = function (m) { return C.call(window, window.NTt(String(m))); };
    window.prompt = function (m, d) { return P.call(window, window.NTt(String(m)), d); };
  }
  function htmlFr(h) {
    if (typeof h !== 'string') return h;
    try {
      var d = new DOMParser().parseFromString(h, 'text/html');
      d.documentElement.lang = 'fr';
      var tt = d.querySelector('title'); if (tt) { var x = tr(tt.textContent); if (x != null) tt.textContent = x; }
      walk(d.body);
      return '<!DOCTYPE html>' + d.documentElement.outerHTML;
    } catch (e) { return h; }
  }
  function french() {
    if (lang === 'fr') return;
    lang = 'fr'; dict = window.NT_FR || {}; PATTERNS = window.NT_FR_PATTERNS || [];
    if (document.body) run(); else document.addEventListener('DOMContentLoaded', run);
  }

  window.NTI18N = {
    get: function () { return lang; },
    chosen: function () { return chosen; },
    // a person's own choice on this device; going back to English reloads, to put every English word back
    set: function (l) { try { localStorage.setItem(KEY, l); } catch (e) { /* ignore */ } chosen = l; if (l === 'fr') french(); else if (lang === 'fr') location.reload(); },
    // the business's country, used when the person hasn't chosen
    auto: function (country) { if (!chosen && FR_COUNTRIES[country]) french(); },
    t: function (s) { return window.NTt(s); },
    // a whole printout (receipt, report) as an HTML string
    html: function (h) { return lang === 'fr' && dict ? htmlFr(h) : h; }
  };
  if (chosen === 'fr') french();
})();
