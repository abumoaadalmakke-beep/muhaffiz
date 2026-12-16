/* المحفّظ: النسخة التجريبية على الويب.
   نص المصحف يُحمَّل من quran.json (بيانات مجمع الملك فهد)، ولا يُكتب هنا نص قرآني. */
(function () {
  "use strict";
  var M = window.Muhaffiz, SURAS = window.SURAS || [];
  var THR = { soft: 0.6, mid: 0.72, hard: 0.86 };
  var settings = { strict: "mid", correct: "now", promptSec: 5, simSpeed: 650, master: 3, cue: "prev", tier: "auto", pron: false, voice: true, reciter: "Husary_64kbps", upd: 0 };
  var Q = null, SSTART = [];
  var S = null;      // الجلسة الجارية
  var R = null;      // جولة مراجعة الأخطاء
  var ENG = null, engState = "none", micH = null, micAccept = false, micGen = 0, wake = null;
  var sim = { timer: null, pos: 0, queue: [], wait: false };
  var EXAMPLES = {};

  /* ---------- أدوات ---------- */
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function ar(n) { return String(n).replace(/[0-9]/g, function (d) { return String.fromCharCode(0x660 + Number(d)); }); }
  function count(n, one, two, few, many) {
    if (n === 1) return one; if (n === 2) return two;
    var r = n % 100; return ar(n) + " " + (r >= 3 && r <= 10 ? few : many);
  }
  var cErr = function (n) { return count(n, "خطأ واحد", "خطآن", "أخطاء", "خطأً"); };
  var cWord = function (n) { return count(n, "كلمة واحدة", "كلمتان", "كلمات", "كلمة"); };
  var cAyah = function (n) { return count(n, "آية واحدة", "آيتان", "آيات", "آية"); };
  var cPlace = function (n) { return count(n, "موضع واحد", "موضعان", "مواضع", "موضعًا"); };
  var cWordG = function (n) { return count(n, "كلمة واحدة", "كلمتين", "كلمات", "كلمة"); };       // نصبًا وجرًّا
  var cPlaceA = function (n) { return count(n, "موضعًا واحدًا", "موضعين", "مواضع", "موضعًا"); };
  var cTime = function (n) { return count(n, "مرة واحدة", "مرتين", "مرات", "مرة"); };
  function radio(name) { var x = document.querySelector('input[name="' + name + '"]:checked'); return x ? x.value : null; }
  function setRadio(name, v) { var x = document.querySelector('input[name="' + name + '"][value="' + v + '"]'); if (x && !x.disabled) x.checked = true; }
  function clamp(v, a, b) { v = Math.round(Number(v)); if (!isFinite(v)) v = a; return Math.max(a, Math.min(b, v)); }
  function noop() {}
  function suraName(s) { return SURAS[s - 1] ? SURAS[s - 1][0] : ""; }
  function refText(s, a) { return "سورة " + suraName(s) + " · الآية " + ar(a); }
  function rec(s, a) { return SSTART[s] + a - 1; }
  function bare(d) { var k = d.lastIndexOf(String.fromCharCode(160)); return k < 0 ? d : d.slice(k + 1); }
  var toastT = null;
  function toast(msg) { $("toastText").textContent = msg; $("toast").hidden = false; clearTimeout(toastT); toastT = setTimeout(function () { $("toast").hidden = true; }, 3200); }
  function setStatus(msg, strong) {
    var s = $("status"); s.textContent = "";
    if (strong) { s.appendChild(document.createTextNode(msg + " ")); s.appendChild(el("b", null, strong)); } else s.textContent = msg;
  }
  function when(ts) {
    var d = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / 864e5);
    if (d <= 0) return "اليوم"; if (d === 1) return "أمس"; if (d === 2) return "قبل يومين";
    return "قبل " + count(d, "يوم", "يومين", "أيام", "يومًا");
  }

  /* ---------- التخزين: حساب المستخدم إن توفر، وإلا المتصفح، وإلا الذاكرة ---------- */
  var store = { items: {}, col: null, mode: "mem", chain: {} };
  var LSKEY = "muhaffiz.v1";
  function lsLoad() {
    try {
      var raw = JSON.parse(localStorage.getItem(LSKEY) || "null");
      localStorage.setItem(LSKEY + ".t", "1"); store.mode = "ls";
      if (raw) { if (raw.items) store.items = raw.items; if (raw.settings) Object.assign(settings, raw.settings); }
    } catch (e) { store.mode = "mem"; }
  }
  function lsSave() { try { localStorage.setItem(LSKEY, JSON.stringify({ items: store.items, settings: settings })); } catch (e) {} }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function remoteWrite(id) {
    if (!store.col) return;
    store.chain[id] = (store.chain[id] || Promise.resolve()).then(function () {
      var body = id === "settings" ? settings : store.items[id];
      return body ? store.col.doc(id).set(clone(body)) : store.col.doc(id).delete();
    }).catch(noop);
  }
  function saveItem(id) { lsSave(); remoteWrite(id); updateNav(); if (!$("v-mistakes").hidden) renderMistakes(); }
  function saveSettings() { settings.upd = Date.now(); lsSave(); remoteWrite("settings"); }
  function mergeItem(a, b) {            // يجمع أحداث نسختين من الموضع نفسه
    if (!a) return b; if (!b) return a;
    var seen = {}, ev = [];
    a.ev.concat(b.ev).forEach(function (e) { if (!seen[e.ts]) { seen[e.ts] = 1; ev.push(e); } });
    ev.sort(function (x, y) { return x.ts - y.ts; });
    var newer = (a.upd || 0) >= (b.upd || 0) ? a : b;
    return { s: newer.s, a: newer.a, ev: ev.slice(-40), clean: newer.clean || 0, upd: Math.max(a.upd || 0, b.upd || 0) };
  }
  function initRemote() {
    if (!window.claude || !window.claude.use) return;
    Promise.all([window.claude.use("db"), window.claude.use("user")]).then(function (r) {
      var db = r[0], user = r[1];
      if (!db || !user) return null;
      return user.id().then(function (uid) {
        if (!uid) return null;
        var col = db.collection("data/users/" + uid);
        var timer = new Promise(function (res) { setTimeout(function () { res(null); }, 10000); });
        return Promise.race([col.get(), timer]).then(function (snap) {
          if (!snap) return;
          var remote = {};
          snap.docs.forEach(function (d) {
            var data = d.data(); if (!data) return;
            if (d.id === "settings") { if ((data.upd || 0) > (settings.upd || 0)) { Object.assign(settings, clone(data)); bindSettings(); } }
            else if (d.id.indexOf("m-") === 0) remote[d.id] = clone(data);
          });
          store.col = col; store.mode = "db";
          Object.keys(remote).forEach(function (id) {
            var merged = mergeItem(store.items[id], remote[id]);
            var changed = JSON.stringify(merged) !== JSON.stringify(remote[id]);
            store.items[id] = merged; if (changed) remoteWrite(id);
          });
          Object.keys(store.items).forEach(function (id) { if (!remote[id]) remoteWrite(id); });
          lsSave(); storeNote(); updateNav(); if (!$("v-mistakes").hidden) renderMistakes();
        });
      });
    }).catch(noop);
  }
  function addEvent(s, a, ev) {
    var id = "m-" + s + "-" + a;
    var it = store.items[id] || (store.items[id] = { s: s, a: a, ev: [], clean: 0, upd: 0 });
    it.ev.push(ev); if (it.ev.length > 40) it.ev.splice(0, it.ev.length - 40);
    if (ev.t !== "h") it.clean = 0;
    it.upd = Date.now(); saveItem(id);
  }
  function removeEvent(s, a, ts) {
    var id = "m-" + s + "-" + a, it = store.items[id]; if (!it) return;
    it.ev = it.ev.filter(function (e) { return e.ts !== ts; }); it.upd = Date.now();
    if (!it.ev.length) delete store.items[id];
    saveItem(id);
  }
  function getItem(id) { return store.items[id] || EXAMPLES[id] || null; }
  function storeNote() {
    var t = { db: "السجل محفوظ في حسابك", ls: "السجل محفوظ في هذا المتصفح", mem: "السجل مؤقت لهذه الزيارة" }[store.mode];
    $("storeNote").textContent = t;
    $("storeLong").textContent = { db: "أخطاؤك محفوظة في حسابك على هذه الصفحة، فتجدها حيثما فتحتها، ولا يطّلع عليها غيرك.",
      ls: "أخطاؤك محفوظة في هذا المتصفح وحده، ولا تنتقل إلى جهاز آخر.",
      mem: "تعذر الحفظ الدائم في هذا العرض، فالسجل يبقى ما دامت الصفحة مفتوحة." }[store.mode];
  }

  /* ---------- تحميل المصحف ---------- */
  function loadData() {
    fetch("quran.json").then(function (r) { if (!r.ok) throw new Error("http"); return r.json(); }).then(function (d) {
      Q = d; var s = 0, i;
      for (i = 0; i < Q.length; i++) if (Q[i][0] !== s) { s = Q[i][0]; SSTART[s] = i; }
      buildExamples(); fillSetup(); $("start").disabled = false; updateNav();
      if (!$("v-mistakes").hidden) renderMistakes();
    }).catch(function () { $("scopeInfo").textContent = "تعذر تحميل نص المصحف. أعد فتح الصفحة."; });
  }
  function buildExamples() {
    function ex(s, a, evs) { var id = "x-" + s + "-" + a; EXAMPLES[id] = { s: s, a: a, ev: evs, clean: 0, upd: Date.now(), ex: true }; }
    var d = 864e5, now = Date.now();
    ex(67, 3, [{ w: 4, t: "w", h: "", n: 1, ts: now - 3 * d }, { w: 4, t: "w", h: "", n: 1, ts: now - d }, { w: 9, t: "p", n: 1, ts: now - d + 5 }]);
    ex(18, 10, [{ w: 6, t: "o", n: 1, ts: now - 2 * d }]);
    ex(93, 8, [{ w: 1, t: "p", n: 1, ts: now - 5 * d }]);
  }

  /* ---------- إعداد الجلسة ---------- */
  function fillSetup() {
    var sel = $("sura"), i, o;
    for (i = 0; i < SURAS.length; i++) { o = el("option", null, ar(i + 1) + ". " + SURAS[i][0]); o.value = i + 1; sel.appendChild(o); }
    sel.value = 93; onSura();
    [["الفاتحة", 1], ["الضحى", 93], ["الملك", 67], ["أول الكهف", 18, 1, 10], ["آية الكرسي", 2, 255, 255]].forEach(function (q) {
      var b = el("button", "chip", q[0]); b.type = "button";
      b.addEventListener("click", function () { setRadio("scope", "sura"); onScope(); sel.value = q[1]; onSura(); if (q[2]) { $("from").value = q[2]; $("to").value = q[3]; } scopeInfo(); });
      $("quick").appendChild(b);
    });
    scopeInfo();
  }
  function onSura() { var n = SURAS[$("sura").value - 1][1]; $("from").max = n; $("to").max = n; $("from").value = 1; $("to").value = n; scopeInfo(); }
  function onScope() { var t = radio("scope"); $("f-sura").hidden = t !== "sura"; $("f-page").hidden = t !== "page"; $("f-juz").hidden = t !== "juz"; scopeInfo(); }
  function readScope() {
    if (!Q) return null;
    var t = radio("scope"), idx = [], i, title;
    if (t === "sura") {
      var s = Number($("sura").value), n = SURAS[s - 1][1];
      var from = clamp($("from").value, 1, n), to = clamp($("to").value, from, n);
      for (i = rec(s, from); i <= rec(s, to); i++) idx.push(i);
      title = "سورة " + suraName(s) + (from === 1 && to === n ? "" : " · " + (from === to ? "الآية " + ar(from) : "الآيات " + ar(from) + "–" + ar(to)));
    } else if (t === "page") {
      var p = clamp($("page").value, 1, 604);
      for (i = 0; i < Q.length; i++) if (Q[i][2] === p) idx.push(i);
      title = "الصفحة " + ar(p);
    } else {
      var j = clamp($("juz").value, 1, 30);
      for (i = 0; i < Q.length; i++) if (Q[i][3] === j) idx.push(i);
      title = "الجزء " + ar(j);
    }
    return { idx: idx, title: title };
  }
  function scopeInfo() {
    var sc = readScope(); if (!sc) return;
    var w = 0; sc.idx.forEach(function (i) { w += Q[i][5].split(" ").length; });
    $("scopeInfo").textContent = cAyah(sc.idx.length) + " · " + cWord(w);
  }

  /* ---------- الجلسة ---------- */
  function startSession(o) {
    stopInputs();
    closeSheet();
    var mush = $("mushaf"); mush.textContent = ""; mush.className = "quran " + (o.hid ? "hid" : "vis");
    S = { title: o.title, input: o.input, hid: o.hid, words: [], K: [], ayat: [], mistakes: [], prompts: 0, repeats: 0, status: "running",
      lastAct: Date.now(), lastTok: Date.now(), review: o.review || null, skip: null, due: {}, cur: -1,
      notes: [], aidx: {}, segs: [], seg: null, chk: {}, lastOb: -1, pass: 0, sheetInc: null, lastVoice: 0, quiet: false, finishing: false, endT: null, speaking: false, fixing: false };
    o.idx.forEach(function (ri) {
      var r = Q[ri], disp = r[4].split(" "), keys = r[5].split(" ");
      if (r[1] === 1 && !o.review) {
        mush.appendChild(el("div", "sura-h", "سورة " + suraName(r[0])));
        if (r[0] !== 1 && r[0] !== 9) mush.appendChild(el("span", "basm", Q[0][4]));
      }
      var A = { s: r[0], a: r[1], start: S.words.length, ri: ri };
      disp.forEach(function (d, k) {
        var sp = el("span", "w", d); mush.appendChild(sp); mush.appendChild(document.createTextNode(" "));
        S.words.push({ el: sp, disp: d, s: r[0], a: r[1], w: k, ai: S.ayat.length }); S.K.push(keys[k]);
      });
      A.end = S.words.length - 1; S.ayat.push(A); S.aidx[r[0] + ":" + r[1]] = A;
      var g = S.segs[S.segs.length - 1];
      if (g && g.s === r[0] && g.toAyah === r[1] - 1) { g.toAyah = r[1]; g.end = A.end; }
      else S.segs.push({ s: r[0], fromAyah: r[1], toAyah: r[1], start: A.start, end: A.end });
      mush.appendChild(el("span", "ayn", ar(r[1]))); mush.appendChild(document.createTextNode(" "));
    });
    S.matcher = o.input === "mic"
      ? { pos: 0, pend: null, thr: 1, seek: function (i) { this.pos = Math.max(0, Math.min(S.K.length, i)); }, flush: function () { return []; }, feed: function () { return []; } }
      : new M.Matcher(S.K, { thr: THR[settings.strict] || 0.72 });
    $("setup").hidden = true; $("session").hidden = false; $("summary").hidden = true; $("panel").hidden = false;
    $("sTitle").textContent = o.title; $("bPause").hidden = false; $("bEnd").hidden = false; $("bPause").textContent = "إيقاف مؤقت";
    $("simbar").hidden = o.input !== "sim";
    $("cue").hidden = !o.review; if (o.review) renderCue(o.review);
    hud(); cursor();
    $("main").scrollTo(0, 0);
    if (o.input === "sim") { sim.pos = 0; sim.queue = []; sim.wait = false; simSchedule(); setStatus("المحاكاة تتلو…"); }
    else micStart();
  }
  function renderCue(it) {
    var c = $("cue"); c.textContent = "";
    c.appendChild(el("span", "small muted", refText(it.s, it.a)));
    if (it.a === 1) c.appendChild(el("b", null, "اتلُ أول سورة " + suraName(it.s) + "."));
    else if (settings.cue === "num") c.appendChild(el("b", null, "اتلُ الآية " + ar(it.a) + " من سورة " + suraName(it.s) + "."));
    else {
      c.appendChild(el("b", null, "اتلُ ما بعد قوله تعالى:"));
      var prev = Q[rec(it.s, it.a) - 1][4].split(" "), cut = prev.length > 9;
      c.appendChild(el("span", "q", (cut ? "… " : "") + prev.slice(-9).join(" ") + " " + ar(it.a - 1)));
    }
  }
  function paint(i) {
    var w = S.words[i], c = "w";
    if (w.ok || w.pr || w.err) c += " rv";
    if (w.err && !w.ok) c += w.err === "w" ? " e-w" : " e-o";
    if (w.pr && !w.ok && !w.err) c += " pr";
    if (w.ok && (w.err || w.pr)) c += " fx" + (w.pr && !w.err ? " pr" : "");
    if (w.add) c += " e-a";
    if (w.note) c += " nt";
    if (i === S.cur) c += " cur";
    w.el.className = c;
  }
  function cursor() {
    var old = S.cur, pos = S.status === "running" || S.status === "sheet" || S.status === "paused" ? S.matcher.pos : -1;
    if (pos >= S.words.length) pos = -1;
    S.cur = pos;
    if (old >= 0 && old < S.words.length) paint(old);
    if (pos >= 0) {
      paint(pos);
      var m = $("main"), r = S.words[pos].el.getBoundingClientRect(), mr = m.getBoundingClientRect();
      if (r.top < mr.top + 50 || r.bottom > mr.bottom - 170) m.scrollTo({ top: m.scrollTop + (r.top - mr.top) - mr.height * 0.33, behavior: "smooth" });
    }
  }
  function hud() {
    var done = 0, i; for (i = 0; i < S.words.length; i++) if (S.words[i].ok) done++;
    $("sProg").textContent = ar(done) + " من " + cWordG(S.words.length);
    $("sBar").style.width = (S.words.length ? 100 * done / S.words.length : 0) + "%";
    var e = $("sErr"); e.hidden = !S.mistakes.length; e.textContent = cErr(S.mistakes.length);
    var nt = $("sNote"); nt.hidden = !S.notes.length; nt.textContent = "ملاحظات نطق: " + ar(S.notes.length);
    var p = $("sPr"); p.hidden = !S.prompts; p.textContent = "فُتح عليك " + cTime(S.prompts);
    var r = $("sRev"); r.hidden = !S.repeats; r.textContent = "تكرار مقبول " + cTime(S.repeats);
  }
  function markOk(i) { S.words[i].ok = true; paint(i); }
  function rewindFrom(i) { for (var k = i; k < S.words.length; k++) if (S.words[k].ok) { S.words[k].ok = false; paint(k); } }

  /* البسملة والاستعاذة في أول السورة لا تُعدّان زيادة */
  var ISTI = ["اعوذ", "بالله", "من", "الشيطان", "الرجيم"];
  function skipSeq(ctx, tok) {
    if (ctx.skip) {
      if (M.sim(tok.n, ctx.skip.seq[ctx.skip.i]) >= 0.75) { ctx.skip.i++; if (ctx.skip.i >= ctx.skip.seq.length) ctx.skip = null; return true; }
      ctx.skip = null;
    }
    var m = ctx.matcher, pos = m.pos;
    if (m.pend || pos >= S.words.length) return false;
    if (!(pos === 0 || (S.words[pos].w === 0 && S.words[pos].a === 1))) return false;
    if (M.sim(tok.n, S.K[pos]) >= m.thr) return false;
    var seqs = [ISTI, Q[0][5].split(" ")], i;
    for (i = 0; i < seqs.length; i++) if (M.sim(tok.n, seqs[i][0]) >= 0.75) { ctx.skip = { seq: seqs[i], i: 1 }; return true; }
    return false;
  }
  function feedToken(tok) {
    if (!S || S.status !== "running") return;
    S.lastAct = S.lastTok = Date.now();
    if (skipSeq(S, tok)) return;
    handle(S.matcher.feed(tok), false);
  }
  /** يطبّق أحداث المطابقة: يعلّم الصحيح، ويسجّل الخطأ، ويوقف الحافظ بحسب الإعداد. */
  function handle(ev, quiet) {
    var now = settings.correct === "now" && !quiet, x, e, inc, n;
    for (x = 0; x < ev.length; x++) {
      e = ev[x]; inc = null;
      if (e.type === "ok") { markOk(e.i); continue; }
      if (e.type === "repeat") { S.repeats++; continue; }
      if (e.type === "wrong") inc = { t: "w", i: e.i, n: 1, heard: e.heard };
      else if (e.type === "added") inc = { t: "a", i: e.i, n: 1, heard: e.heard };
      else if (e.type === "omitted") { n = 1; while (x + 1 < ev.length && ev[x + 1].type === "omitted" && ev[x + 1].i === e.i + n) { n++; x++; } inc = { t: "o", i: e.i, n: n }; }
      else if (e.type === "jump") inc = { t: "o", i: e.from, n: e.to - e.from };
      if (!inc || inc.i >= S.words.length) continue;
      register(inc);
      if (now) { S.matcher.seek(inc.i); rewindFrom(inc.i); hud(); cursor(); openMistake(inc); return; }
    }
    if (!quiet) step();
  }
  function register(inc) {
    var w = S.words[inc.i], k;
    inc.ts = Date.now() + S.mistakes.length + S.notes.length; inc.q = S.input === "sim"; inc.pass = S.pass;
    if (inc.t === "h") { S.notes.push(inc); w.note = true; }
    else {
      S.mistakes.push(inc);
      if (inc.t === "a") w.add = true;
      else for (k = inc.i; k < inc.i + inc.n && k < S.words.length; k++) { S.words[k].err = inc.t; S.words[k].ok = false; S.words[k].errPass = S.pass; paint(k); }
      (S.due[w.ai] = S.due[w.ai] || []).push(inc);
    }
    paint(inc.i);
    if (!(S.review && S.review.ex)) addEvent(w.s, w.a, { w: w.w, t: inc.t, h: inc.heard || "", n: inc.n, c: inc.cls || "", ts: inc.ts });
  }
  function step() {
    hud(); cursor();
    if (checkDue()) return;
    if (S.input !== "mic" && S.matcher.pos >= S.K.length) finish(true);
  }
  function checkDue() {
    if (settings.correct !== "ayah" || S.quiet || S.sheetInc) return false;
    for (var ai = 0; ai < S.ayat.length; ai++) if (S.due[ai] && S.due[ai].length && S.matcher.pos > S.ayat[ai].end) { openAyah(ai); return true; }
    return false;
  }
  function doPrompt(i) {
    var w = S.words[i]; w.pr = true; S.prompts++; paint(i); S.lastAct = Date.now();
    var ts = Date.now();
    if (!(S.review && S.review.ex)) addEvent(w.s, w.a, { w: w.w, t: "p", h: "", n: 1, ts: ts });
    setStatus("سكتَّ، ففتح عليك المحفّظ بالكلمة التالية."); hud();
    if (settings.voice) voiceCorrect(i, i, false);
  }
  setInterval(function () {
    if (!S || S.status !== "running") return;
    var now = Date.now();
    if (S.matcher.pend && now - S.lastTok > 2000) { handle(S.matcher.flush(), false); if (!S || S.status !== "running") return; }
    var pos = S.matcher.pos;
    if (S.speaking) return;
    if (S.input === "mic" && (!micAccept || S.sheetInc || S.quiet)) return;
    if (pos < S.K.length && !S.matcher.pend && now - Math.max(S.lastAct, S.lastVoice) > settings.promptSec * 1000 && !S.words[pos].pr) doPrompt(pos);
  }, 400);

  /* ---------- ورقة التصحيح ---------- */
  function closeSheet() { $("sheet").hidden = true; $("sheetBody").textContent = ""; if (S) S.sheetInc = null; }
  function ctxLine(i, n, mark) {     // سياق الكلمة الصحيحة: كلمتان قبلها ثم هي مميَّزة
    var q = el("span", "q"), a = S.ayat[S.words[i].ai], from = Math.max(a.start, i - 2), k, sp;
    for (k = from; k < i + n && k < S.words.length; k++) {
      sp = el("span", k >= i ? "w rv " + mark : "w rv", bare(S.words[k].disp)); q.appendChild(sp); q.appendChild(document.createTextNode(" "));
    }
    return q;
  }
  function incTitle(inc) { if (inc.t === "h") return "ملاحظة نطق: " + (CLS_NAME[inc.cls] || "حرف"); return inc.t === "w" ? "أخطأت في كلمة" : inc.t === "a" ? "زدت كلمة" : inc.n > 1 ? "أسقطت " + cWordG(inc.n) : "أسقطت كلمة"; }
  function incBody(inc, dl) {
    var dd;
    if (inc.heard) { dl.appendChild(el("dt", null, "المسموع")); dd = el("dd", inc.q ? "q" : "heard", inc.heard); dl.appendChild(dd); }
    if (inc.t === "a") {
      dl.appendChild(el("dt", null, "موضع الزيادة")); dd = el("dd");
      dd.appendChild(ctxLine(inc.i, 1, "e-a")); dl.appendChild(dd);
      dl.appendChild(el("dt", null, "")); dl.appendChild(el("dd", "small muted", "الخط الأحمر يدل على موضع الكلمة الزائدة، والنص بعده هو الصواب."));
    } else {
      dl.appendChild(el("dt", null, "الصواب")); dd = el("dd"); dd.appendChild(ctxLine(inc.i, inc.n, inc.t === "w" ? "e-w" : "e-o")); dl.appendChild(dd);
    }
  }
  function openMistake(inc) {
    var live = S.input === "mic";       // في وضع الميكروفون يبقى المحفّظ مستمعًا لإعادتك
    if (live) S.sheetInc = inc; else { pauseInputs(); S.status = "sheet"; }
    var b = $("sheetBody"); b.textContent = "";
    var w = S.words[inc.i];
    var head = el("div", "row"); var h = el("h2", null, incTitle(inc)); h.id = "sheetTitle"; head.appendChild(h);
    head.appendChild(el("span", "small muted", refText(w.s, w.a))); b.appendChild(head);
    var dl = el("dl"); incBody(inc, dl); b.appendChild(dl);
    b.appendChild(el("p", "small muted", live ? "يُسمعك القارئ الصواب، ثم أعد من موضع الخطأ والمحفّظ يسمعك؛ وتُغلق هذه الورقة إذا أعدتها صحيحة." : "يُسمعك القارئ الصواب، ثم اضغط «أعد من هنا»."));
    var row = el("div", "row");
    var go = el("button", "btn primary", live ? "فهمت، أعيد" : "أعد من هنا"); go.style.flex = "1 1 160px";
    var no = el("button", "btn", "ليس خطأً");
    go.addEventListener("click", function () { if (live) { closeSheet(); setStatus("أستمع إليك. أعد من موضع الخطأ."); } else resume(); });
    var hear = el("button", "btn", "أسمعني ثانية");
    hear.addEventListener("click", function () { var x = correctionSpan(inc); stopVoice(); voiceCorrect(x[0], x[1], false); });
    no.addEventListener("click", function () { dismiss(inc); });
    row.appendChild(go); if (settings.voice) row.appendChild(hear); row.appendChild(no); b.appendChild(row);
    $("sheet").hidden = false; setStatus(live ? "أخطأت. استمع للصواب ثم أعد من موضع الخطأ." : "أوقفك المحفّظ عند خطأ."); go.focus();
    var sp = correctionSpan(inc); S.fixing = true;
    voiceCorrect(sp[0], sp[1], true);
  }
  function openAyah(ai) {
    var live = S.input === "mic";
    if (live) S.sheetInc = { t: "x", i: S.ayat[ai].start, ayah: ai, pass: S.pass }; else { pauseInputs(); S.status = "sheet"; }
    var A = S.ayat[ai], list = S.due[ai], b = $("sheetBody"); b.textContent = "";
    var head = el("div", "row"); var h = el("h2", null, "في هذه الآية " + cErr(list.length)); h.id = "sheetTitle"; head.appendChild(h);
    head.appendChild(el("span", "small muted", refText(A.s, A.a))); b.appendChild(head);
    list.forEach(function (inc) { var box = el("div", "inc"); box.appendChild(el("span", "pill " + (inc.t === "o" ? "warn" : "err"), incTitle(inc))); var dl = el("dl"); incBody(inc, dl); box.appendChild(dl); b.appendChild(box); });
    var row = el("div", "row");
    var again = el("button", "btn primary", "أعد الآية"); again.style.flex = "1 1 160px";
    var cont = el("button", "btn", "تابع");
    again.addEventListener("click", function () { S.due[ai] = []; if (live) { closeSheet(); setStatus("أستمع إليك. أعد الآية."); } else { S.matcher.seek(A.start); rewindFrom(A.start); resume(); } });
    cont.addEventListener("click", function () { S.due[ai] = []; if (live) closeSheet(); else resume(); });
    row.appendChild(again); row.appendChild(cont); b.appendChild(row);
    $("sheet").hidden = false; setStatus("انتهت الآية وفيها ما يُصحَّح."); again.focus(); beep();
  }
  function dismiss(inc) {
    var w = S.words[inc.i], k;
    var live = S.input === "mic";
    S.mistakes = S.mistakes.filter(function (m) { return m !== inc; });
    S.due[w.ai] = (S.due[w.ai] || []).filter(function (m) { return m !== inc; });
    if (!(S.review && S.review.ex)) removeEvent(w.s, w.a, inc.ts);
    if (inc.t === "a") { w.add = false; if (!live) S.matcher.seek(inc.i); }
    else { for (k = inc.i; k < inc.i + inc.n && k < S.words.length; k++) { S.words[k].err = null; S.words[k].ok = true; paint(k); } if (!live) S.matcher.seek(inc.i + inc.n); }
    paint(inc.i); toast("حُذف التنبيه من السجل.");
    if (live) { closeSheet(); hud(); } else resume();
  }
  function resume() {
    stopVoice(); closeSheet(); if (!S) return;
    S.status = "running"; S.lastAct = S.lastTok = Date.now(); S.skip = null;
    $("bPause").textContent = "إيقاف مؤقت";
    if (S.input === "sim") { sim.pos = S.matcher.pos; sim.wait = false; sim.queue = []; setStatus("المحاكاة تتلو…"); simSchedule(); }
    else micStart();
    step();
  }

  /* ---------- المحاكاة ---------- */
  function simSchedule() { clearTimeout(sim.timer); sim.timer = setTimeout(simTick, settings.simSpeed); }
  function foreign(i) {
    for (var t = 0; t < 80; t++) {
      var r = Q[Math.floor(Math.random() * Q.length)], ks = r[5].split(" "), k = Math.floor(Math.random() * ks.length), ok = ks[k].length >= 3, j;
      for (j = Math.max(0, i - 4); ok && j < Math.min(S.K.length, i + 5); j++) if (M.sim(ks[k], S.K[j]) >= 0.5) ok = false;
      if (ok) return { n: ks[k], r: bare(r[4].split(" ")[k]) };
    }
    return null;
  }
  function simSay(i) { feedToken({ n: S.K[i], r: bare(S.words[i].disp) }); }
  function simTick() {
    if (!S || S.status !== "running" || S.input !== "sim") return;
    if (sim.wait) { var p = S.matcher.pos; if (p >= S.words.length || S.words[p].pr) sim.wait = false; else { simSchedule(); return; } }
    var act = sim.queue.shift(), i = sim.pos, f;
    if (i >= S.K.length) { finish(true); return; }
    if (act === "sub" && (f = foreign(i))) { sim.pos = i + 1; feedToken(f); }
    else if (act === "add" && (f = foreign(i))) { feedToken(f); }
    else if (act === "omit" && i + 1 < S.K.length) { sim.pos = i + 2; simSay(i + 1); }
    else if (act === "repeat" && i >= 2) { var b = Math.max(S.ayat[S.words[i - 1].ai].start, i - 3); if (b >= i) b = i - 1; sim.pos = b + 1; simSay(b); }
    else if (act === "silence") { sim.wait = true; S.lastAct = Date.now(); setStatus("سكتت التلاوة المحاكاة…"); }
    else { sim.pos = i + 1; simSay(i); }
    if (S && S.status === "running") simSchedule();
  }


  /* ---------- صوت القارئ: التنبيه المسموع وإسماع الصواب ----------
     التسجيلات لا تُضمَّن في التطبيق؛ تُشغَّل آيةً آيةً من everyayah.com. وتوقيت الكلمات من مشروع quran-align (CC BY 4.0). */
  var RECITERS = { "Husary_64kbps": "الحصري (مرتل)", "Husary_Muallim_128kbps": "الحصري (المصحف المعلّم)", "Minshawy_Murattal_128kbps": "المنشاوي (مرتل)", "Alafasy_128kbps": "العفاسي" };
  var TIM = {}, player = null, playTok = 0, curFin = null, actx = null;
  function timings(folder) {
    if (!(folder in TIM)) TIM[folder] = fetch("timings/" + folder + ".json").then(function (r) { if (!r.ok) throw new Error("http"); return r.json(); }).catch(function () { delete TIM[folder]; return null; });
    return Promise.resolve(TIM[folder]);
  }
  function pad3(n) { return ("00" + n).slice(-3); }
  function ayahUrl(folder, s, a) { return "https://everyayah.com/data/" + folder + "/" + pad3(s) + pad3(a) + ".mp3"; }
  function beep() {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === "suspended") actx.resume();
      [0, 0.2].forEach(function (at) {
        var o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + at;
        o.type = "sine"; o.frequency.value = 660; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
        o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + 0.18);
      });
    } catch (e) {}
    try { if (navigator.vibrate) navigator.vibrate([180, 80, 180]); } catch (e) {}
  }
  function stopVoice() { playTok++; if (curFin) curFin(false); }
  /** كلماتي من k0 إلى k1 في الآية → [بداية، نهاية] بالميلي ثانية في تسجيل الآية، أو null إن لم يُعرف التوقيت. */
  function segRange(seg, key, k0, k1) {
    var m = (window.WORDMAP || {})[key], r0 = k0, r1 = k1, i, st = null, en = null;
    if (m) { r0 = m.indexOf(k0); r1 = m.lastIndexOf(k1); if (r0 < 0 || r1 < 0) return null; }
    for (i = 0; i + 3 < seg.length; i += 4) if (seg[i + 1] > r0 && seg[i] <= r1) { if (st === null) st = seg[i + 2]; en = seg[i + 3]; }
    return st === null ? null : [Math.max(0, st - 60), en + 140];
  }
  function playSeg(url, st, en, tok) {
    return new Promise(function (res) {
      player = player || new Audio(); player.preload = "auto";
      var done = false, timer = null, guard = setTimeout(function () { fin(false); }, 9000 + (en != null ? en - st : 25000));
      function fin(ok) {
        if (done) return; done = true; clearTimeout(timer); clearTimeout(guard); if (curFin === fin) curFin = null;
        player.onplaying = player.onerror = player.onended = player.onloadedmetadata = null;
        try { player.pause(); } catch (e) {}
        res(ok);
      }
      curFin = fin;
      player.onerror = function () { fin(false); }; player.onended = function () { fin(true); };
      player.onloadedmetadata = function () {
        if (tok !== playTok) return fin(false);
        try { player.currentTime = st / 1000; } catch (e) {}
        var p = player.play(); if (p && p.catch) p.catch(function () { fin(false); });
      };
      player.onplaying = function () { if (en != null && !timer) timer = setTimeout(function () { fin(true); }, Math.max(250, en - Math.round(player.currentTime * 1000))); };
      player.src = url; player.load();
    });
  }
  /** يُسمع بصوت القارئ كلمات المقدار من from إلى to (تُقصر على آية الكلمة الأولى). الوعد: true إن أُسمع. */
  function speak(from, to) {
    var tok = ++playTok, w = S.words[from], A = S.ayat[w.ai], folder = RECITERS[settings.reciter] ? settings.reciter : "Husary_64kbps", sess = S;
    to = Math.min(to, A.end);
    return timings(folder).then(function (T) {
      if (tok !== playTok || S !== sess) return false;
      var seg = T && T.ayat && T.ayat[A.ri], r = seg && seg.length ? segRange(seg, w.s + ":" + w.a, w.w, S.words[to].w) : null;
      if (!r && A.end - A.start > 11) return false;          // لا توقيت للكلمات والآية طويلة: لا تُشغَّل كلها
      return playSeg(ayahUrl(folder, w.s, w.a), r ? r[0] : 0, r ? r[1] : null, tok);
    });
  }
  /** عند الخطأ أو الفتح: يكتم الميكروفون، ينبّه، يُسمع الصواب، ثم يعيد الاستماع. */
  function voiceCorrect(from, to, withBeep) {
    var sess = S, h = micH;
    S.speaking = true;
    if (h) h.mute(true);
    if (withBeep) beep();
    return new Promise(function (r) { setTimeout(r, withBeep ? 480 : 60); })
      .then(function () { return S === sess && settings.voice ? speak(from, to) : null; })
      .then(function (ok) {
        if (h) h.mute(false);
        if (S !== sess) return;
        S.speaking = false; S.lastAct = S.lastVoice = Date.now();
        if (ok === false && S.status !== "done") toast(navigator.onLine === false ? "صوت القارئ يحتاج اتصالًا بالإنترنت في هذه النسخة." : "تعذر تشغيل صوت القارئ لهذا الموضع.");
      });
  }
  function correctionSpan(inc) {     // من كلمتين قبل الخطأ (في الآية نفسها) إلى كلمة الصواب
    var A = S.ayat[S.words[inc.i].ai];
    return [Math.max(A.start, inc.i - 2), inc.t === "a" ? inc.i : Math.min(inc.i + inc.n - 1, inc.i + 3)];
  }

  /* ---------- الميكروفون والمحرك القرآني (يعمل على الجهاز) ---------- */
  var CLS = { wrong_word: "w", omitted_word: "o", added_word: "a", skipped_passage: "o" };
  var CLS_NAME = { short_vowel: "حركة", missing_shadda: "شدّة", madd_natural: "مدّ", tafkheem: "تفخيم", ghunna: "غنّة", qalqalah: "قلقلة" };
  function micPossible() { return !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia); }
  function micUi() {
    var ok = !!ENG;
    $("in-mic").disabled = !ok; $("rin-mic").disabled = !ok;
    if (ok && !micUi.done) { micUi.done = true; setRadio("input", "mic"); setRadio("rinput", "mic"); }
    $("micNote").textContent = ok
      ? "الميكروفون يعمل بمحرك قرآني على جهازك، وصوتك لا يغادره. أول استعمال يحمّل المحرك مرة واحدة (نحو ٦٠ ميغابايت)، فليكن على شبكة Wi-Fi."
      : engState === "loading" ? "يجهّز المحرك القرآني…" : "الميكروفون غير متاح في هذا العرض، فجرّب بالمحاكاة.";
    engNote();
  }
  function engInit() {
    if (!micPossible()) { engState = "none"; micUi(); return; }
    engState = "loading"; micUi();
    import("./engine.js").then(function (m) { ENG = m; engState = "ready"; micUi(); }).catch(function () { engState = "none"; micUi(); });
  }
  function engNote(msg) {
    var n = $("engNote"); if (!n) return;
    if (msg) { n.textContent = msg; return; }
    if (!ENG) { n.textContent = "المحرك غير متاح في هذا العرض."; $("bEngLoad").disabled = true; return; }
    var i = ENG.info(); $("bEngLoad").disabled = false;
    n.textContent = i.id ? "المحرك محمَّل وجاهز: " + i.id + " (" + (i.tier === "full" ? "كامل" : "خفيف") + ")." : "المحرك لم يُحمَّل بعد في هذه الزيارة.";
  }
  function progressText(p) {
    if (p.stage === "warmup") return "يجهّز المحرك القرآني…";
    if (p.fromCache) return "يفتح المحرك المحفوظ في جهازك…";
    return "يحمّل المحرك القرآني (مرة واحدة): " + (p.stage === "model" ? "النموذج" : "مرجع المصحف") + " " + ar(Math.round(100 * p.fraction)) + "٪";
  }
  /** كتابة تقريبية للمسموع: رموز المحرك الصوتية إلى حروف وحركات. */
  function phon(p) {
    if (!p) return "";
    var sh = { a: 0x64E, i: 0x650, u: 0x64F }, lg = { A: 0x627, I: 0x64A, U: 0x648 }, out = "", i, c;
    for (i = 0; i < p.length; i++) {
      c = p.charAt(i);
      if (sh[c]) out += String.fromCharCode(sh[c]); else if (lg[c]) out += String.fromCharCode(lg[c]);
      else if (c === "|") out += " "; else if (c === "~") out += String.fromCharCode(0x651); else out += c;
    }
    return out;
  }
  /** موضع الكلمة في المقدار من مرجع المحرك: {surah, ayah, word} والعدّ يبدأ من 1. */
  function widx(ref) {
    if (!ref) return -1;
    var key = ref.surah + ":" + ref.ayah, A = S.aidx[key]; if (!A) return -1;
    var m = (window.WORDMAP || {})[key], k = m ? m[ref.word - 1] : ref.word - 1;
    if (k == null || k < 0) return -1;
    return Math.min(A.end, A.start + k);
  }
  function segOf(pos) { for (var i = 0; i < S.segs.length; i++) if (pos <= S.segs[i].end) return S.segs[i]; return S.segs[S.segs.length - 1]; }
  function micStart() {
    if (!ENG) { toast("الميكروفون غير متاح هنا."); return; }
    var sess = S, gen = ++micGen, pos = Math.min(S.matcher.pos, S.words.length - 1), seg = segOf(pos), w = S.words[pos], prepared = null;
    try { prepared = ENG.prepare(); } catch (e) { prepared = null; }
    micAccept = false; S.seg = seg; S.chk = {}; S.lastOb = pos - 1; S.quiet = false;
    setStatus("يجهّز المحرك القرآني…");
    var policy = { confirm: settings.correct === "now" ? { after: "next-word" } : { after: "delay", ms: 2500 },
      minConfidence: { soft: 0.75, mid: 0.6, hard: 0.45 }[settings.strict] || 0.6 };
    if (settings.pron) policy.pronunciation = true;
    var mine = function () { return S === sess && gen === micGen; };
    ENG.start({ surah: seg.s, fromAyah: w.a, toAyah: seg.toAyah, policy: policy, tier: settings.tier, prepared: prepared,
      onProgress: function (p) { if (mine() && !micAccept) setStatus(progressText(p)); },
      onEvent: function (e) { if (mine()) onEngine(e); },
      onLevel: function (db) { if (mine()) onLevel(db); },
      onError: function (err) { if (mine()) micFail(err); }
    }).then(function (h) {
      if (!mine() || S.status !== "running") { h.stop(); return; }
      micH = h; micAccept = true; S.lastAct = S.lastVoice = Date.now(); $("meter").hidden = false;
      setStatus("أستمع إليك. اتلُ."); engNote(); wakeOn();
    }, function (err) { if (mine()) micFail(err); });
  }
  function micFail(err) {
    var n = err && err.name, msg = "تعذر تشغيل الميكروفون.";
    if (n === "MicrophoneError" && err.reason === "denied") msg = "لم يُسمح باستعمال الميكروفون. اسمح به من إعدادات الموقع في المتصفح ثم اضغط «متابعة».";
    else if (n === "MicrophoneError") msg = "الميكروفون غير متاح في هذا المتصفح.";
    else if (n === "TilawaLoadError") msg = "تعذر تحميل المحرك القرآني. يلزم الاتصال في أول مرة؛ تحقق منه ثم اضغط «متابعة».";
    else if (err && err.message) msg = "تعذر تشغيل المحرك: " + String(err.message).slice(0, 140);
    micStop();
    if (S && S.status === "running") { S.status = "paused"; $("bPause").textContent = "متابعة"; }
    setStatus(msg);
  }
  function micStop() {
    micAccept = false; micGen++;
    if (S) clearTimeout(S.endT);
    var h = micH; micH = null; $("meter").hidden = true; wakeOff();
    return h ? h.stop() : Promise.resolve();
  }
  function wakeOn() { try { if (navigator.wakeLock && !wake) navigator.wakeLock.request("screen").then(function (l) { wake = l; l.addEventListener("release", function () { wake = null; }); }).catch(noop); } catch (e) {} }
  function wakeOff() { try { if (wake) wake.release().catch(noop); } catch (e) {} wake = null; }
  function onLevel(db) {
    $("meterBar").style.width = Math.max(0, Math.min(100, (db + 60) * 100 / 55)) + "%";
    if (db > -42) S.lastVoice = Date.now();
  }
  function onEngine(e) {
    if (!S || (!micAccept && !S.quiet)) return;
    if (S.speaking && e.type === "position") return;        // الميكروفون مكتوم أثناء صوت القارئ
    if (e.type === "position") onPosition(e);
    else if (e.type === "checker") onChecker(e);
  }
  function onPosition(e) {
    if (e.state === "lost") { if (!S.sheetInc) setStatus("لم أتبيّن موضعك. تابع التلاوة أو أعد من أول الآية."); return; }
    if (e.state !== "locked") return;
    var ob = e.observed && e.observed[0] ? widx(e.observed[0].word) : -1, ex = e.expected ? widx(e.expected) : -1, k, w;
    if (ob < 0 && ex < 0) return;
    S.lastAct = Date.now();
    if (ob >= 0) {
      if (ob < S.lastOb) { S.pass++; if (S.fixing) S.fixing = false; else S.repeats++; S.lastOb = ob - 1; }   // رجع: تكرار، أو إعادة بعد تصحيح
      for (k = Math.max(S.lastOb + 1, S.seg.start); k <= ob; k++) {
        w = S.words[k];
        if (!w.ok && (!w.err || w.errPass < S.pass)) markOk(k);            // كلمة خطأ لا تُعد صحيحة إلا إذا أُعيدت
      }
      S.lastOb = ob;
    }
    S.matcher.pos = ex >= 0 ? ex : Math.min(S.words.length, ob + 1);
    var sh = S.sheetInc;
    if (sh && sh.t !== "x" && S.pass > sh.pass && ob >= sh.i && (sh.t === "a" || S.words[sh.i].ok)) { closeSheet(); setStatus("صُحِّح الموضع. تابع."); }
    else if (!sh) setStatus("أستمع إليك…");
    hud(); cursor();
    if (checkDue()) return;
    if (ob === S.seg.end) {
      clearTimeout(S.endT); var sess = S;
      S.endT = setTimeout(function () { if (S === sess && S.status === "running" && S.lastOb === S.seg.end && !S.sheetInc) segDone(); }, 1600);
    }
  }
  function onChecker(e) {
    var i = widx(e.location); if (i < 0) return;
    var c = S.chk[e.id] || (S.chk[e.id] = {});
    if (e.state === "resolved") { if (!c.done) { c.done = true; S.repeats++; hud(); } return; }
    if (e.state !== "confirmed" || c.done) return;
    c.done = true;
    var t = CLS[e.errorClass] || "h";
    var inc = { t: t, i: i, n: 1, heard: phon(e.observed), cls: e.errorClass };
    if (e.errorClass === "skipped_passage") inc.n = Math.max(1, Math.min(S.words.length, S.matcher.pos) - i);
    register(inc); hud();
    if (t !== "h" && settings.correct === "now" && !S.quiet && !S.sheetInc && !S.speaking) openMistake(inc);
    else if (!S.quiet) checkDue();
  }
  /** تمّ مقطع (سورة) من المقدار: ينتقل إلى التالي أو يُنهي الجلسة. */
  function segDone() {
    var n = S.segs.indexOf(S.seg) + 1;
    if (n >= S.segs.length) { finish(true); return; }
    var sess = S;
    micStop().then(function () { if (S !== sess || S.status !== "running") return; S.matcher.pos = S.segs[n].start; cursor(); micStart(); });
  }
  function pauseInputs() { clearTimeout(sim.timer); stopVoice(); micStop(); }
  function stopInputs() { pauseInputs(); }

  /* ---------- نهاية الجلسة ---------- */
  function finish(completed) {
    if (!S || S.status === "done" || S.finishing) return;
    if (S.input === "mic" && micH) {
      S.finishing = true; S.quiet = true; clearTimeout(S.endT); closeSheet(); setStatus("يُنهي الجلسة ويحسم ما بقي…");
      var h = micH, sess = S; micH = null;
      h.stop().then(function () { if (S !== sess) return; S.finishing = false; finishNow(completed); });
      return;
    }
    if (!completed && S.input !== "mic") handle(S.matcher.flush(), true);
    finishNow(completed);
  }
  function finishNow(completed) {
    pauseInputs(); closeSheet(); S.status = "done"; hud(); cursor();
    $("bPause").hidden = true; $("bEnd").hidden = true; $("simbar").hidden = true;
    if (S.review) { reviewDone(completed); return; }
    $("mushaf").className = "quran vis";
    var done = S.words.filter(function (w) { return w.ok; }).length;
    setStatus(completed ? "تمّ المقدار." : "أُنهيت الجلسة.");
    var c = $("summary"); c.textContent = ""; c.hidden = false;
    c.appendChild(el("h2", null, S.mistakes.length || S.prompts ? "خلاصة الجلسة" : "تلاوة سليمة، بارك الله فيك"));
    var st = el("div", "stats");
    [[ar(done) + " / " + ar(S.words.length), "كلمات تُليت"], [ar(S.mistakes.length), "أخطاء"], [ar(S.prompts), "مرات الفتح"], [ar(S.repeats), "تكرار مقبول"]].concat(S.notes.length ? [[ar(S.notes.length), "ملاحظات نطق"]] : []).forEach(function (x) {
      var d = el("div", "stat"); d.appendChild(el("b", "num", x[0])); d.appendChild(el("span", "small muted", x[1])); st.appendChild(d);
    });
    c.appendChild(st);
    S.mistakes.concat(S.notes).forEach(function (inc) {
      var w = S.words[inc.i], box = el("div", "inc");
      box.appendChild(el("span", "pill " + (inc.t === "o" ? "warn" : inc.t === "h" ? "hint" : "err"), incTitle(inc)));
      box.appendChild(el("span", "small muted", refText(w.s, w.a)));
      box.appendChild(ctxLine(inc.i, inc.t === "a" ? 1 : inc.n, inc.t === "w" ? "e-w" : inc.t === "o" ? "e-o" : inc.t === "h" ? "nt" : ""));
      c.appendChild(box);
    });
    var row = el("div", "row");
    var a = el("button", "btn primary", S.mistakes.length || S.prompts ? "افتح أخطائي" : "سجل أخطائي");
    a.addEventListener("click", function () { location.hash = "mistakes"; });
    var n = el("button", "btn", "جلسة جديدة"); n.addEventListener("click", backToSetup);
    row.appendChild(a); row.appendChild(n); c.appendChild(row);
    c.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  function backToSetup() { stopInputs(); closeSheet(); S = null; R = null; $("session").hidden = true; $("setup").hidden = false; $("main").scrollTo(0, 0); }

  /* ---------- مراجعة مواضع الخطأ ---------- */
  function startReview(ids) {
    if (!Q || !ids.length) return;
    R = { ids: ids, k: 0, res: [], input: radio("rinput") || "sim" };
    if (R.input === "mic" && !ENG) R.input = "sim";
    showView("recite"); if (location.hash !== "#recite") history.replaceState(null, "", "#recite");
    reviewStep();
  }
  function reviewStep() {
    var it = getItem(R.ids[R.k]);
    if (!it) { reviewNext(); return; }
    startSession({ idx: [rec(it.s, it.a)], title: "مراجعة الأخطاء · " + ar(R.k + 1) + " من " + ar(R.ids.length), hid: true, input: R.input, review: it });
  }
  function reviewDone(completed) {
    var it = S.review, clean = completed && !S.mistakes.length && !S.prompts, id = R.ids[R.k];
    if (completed && !it.ex && store.items[id]) { var cur = store.items[id]; cur.clean = clean ? (cur.clean || 0) + 1 : 0; cur.upd = Date.now(); saveItem(id); }
    R.res.push({ id: id, clean: clean, skipped: !completed });
    $("mushaf").className = "quran vis";
    if (!completed) { reviewSummary(); return; }
    setStatus(clean ? "سليمة." : "فيها ما يحتاج إعادة.", R.k + 1 < R.ids.length ? "ننتقل إلى الموضع التالي." : "");
    if (R.input === "sim") setTimeout(function () { if (R) reviewNext(); }, 1500);
    else {
      var c = $("summary"); c.textContent = ""; c.hidden = false;
      var b = el("button", "btn primary block", R.k + 1 < R.ids.length ? "الموضع التالي" : "اعرض النتيجة");
      b.addEventListener("click", reviewNext); c.appendChild(b); b.focus();
    }
  }
  function reviewNext() { if (!R) return; R.k++; if (R.k < R.ids.length) reviewStep(); else reviewSummary(); }
  function reviewSummary() {
    pauseInputs(); $("cue").hidden = true; $("mushaf").textContent = ""; $("panel").hidden = true; $("bPause").hidden = true; $("bEnd").hidden = true; $("simbar").hidden = true;
    var res = R.res.filter(function (r) { return !r.skipped; }), good = res.filter(function (r) { return r.clean; }).length;
    $("sTitle").textContent = "نتيجة المراجعة"; setStatus("");
    $("sProg").textContent = ""; $("sErr").hidden = true; $("sPr").hidden = true; $("sRev").hidden = true; $("sBar").style.width = "100%";
    var c = $("summary"); c.textContent = ""; c.hidden = false;
    c.appendChild(el("h2", null, res.length ? "راجعت " + cPlaceA(res.length) : "لم يُراجَع شيء"));
    var st = el("div", "stats");
    [[ar(good), "سليمة"], [ar(res.length - good), "تحتاج إعادة"]].forEach(function (x) { var d = el("div", "stat"); d.appendChild(el("b", "num", x[0])); d.appendChild(el("span", "small muted", x[1])); st.appendChild(d); });
    c.appendChild(st);
    res.forEach(function (r) { var it = getItem(r.id); if (!it) return; var box = el("div", "inc"); box.appendChild(el("span", "pill " + (r.clean ? "ok" : "err"), r.clean ? "سليمة" : "فيها خطأ")); box.appendChild(el("span", null, refText(it.s, it.a))); c.appendChild(box); });
    var row = el("div", "row"), bad = res.filter(function (r) { return !r.clean; }).map(function (r) { return r.id; });
    if (bad.length) { var again = el("button", "btn primary", "أعد مراجعة المتعثر"); again.addEventListener("click", function () { startReview(bad); }); row.appendChild(again); }
    var back = el("button", "btn" + (bad.length ? "" : " primary"), "إلى أخطائي"); back.addEventListener("click", function () { backToSetup(); location.hash = "mistakes"; });
    row.appendChild(back); c.appendChild(row);
    S = null; $("main").scrollTo(0, 0);
  }

  /* ---------- صفحة «أخطائي» ---------- */
  function score(it) { var n = 0; it.ev.forEach(function (e) { n += e.t === "p" ? 0.5 : e.t === "h" ? 0.25 : 1; }); return n; }
  function last(it) { return it.ev.length ? it.ev[it.ev.length - 1].ts : 0; }
  function sorted(list) {
    var by = $("msort").value;
    return list.sort(function (a, b) {
      if (by === "new") return last(b[1]) - last(a[1]);
      if (by === "mushaf") return a[1].s - b[1].s || a[1].a - b[1].a;
      return score(b[1]) - score(a[1]) || last(b[1]) - last(a[1]);
    });
  }
  function entries() {
    var real = Object.keys(store.items).map(function (id) { return [id, store.items[id]]; });
    return real.length ? real : Object.keys(EXAMPLES).map(function (id) { return [id, EXAMPLES[id]]; });
  }
  function itemCard(id, it) {
    var done = !it.ex && (it.clean || 0) >= settings.master;
    var card = el("div", "item" + (done ? " done" : "")), top = el("div", "top2"), i, k;
    top.appendChild(el("span", "ref", refText(it.s, it.a)));
    if (it.ex) top.appendChild(el("span", "pill ex", "مثال توضيحي"));
    var cnt = { w: 0, o: 0, a: 0, p: 0, h: 0 }; it.ev.forEach(function (e) { cnt[e.t] = (cnt[e.t] || 0) + 1; });
    if (cnt.w) top.appendChild(el("span", "pill err", "إبدال " + ar(cnt.w)));
    if (cnt.o) top.appendChild(el("span", "pill warn", "إسقاط " + ar(cnt.o)));
    if (cnt.a) top.appendChild(el("span", "pill err", "زيادة " + ar(cnt.a)));
    if (cnt.p) top.appendChild(el("span", "pill hint", "فتح " + ar(cnt.p)));
    if (cnt.h) top.appendChild(el("span", "pill hint", "نطق " + ar(cnt.h)));
    var dots = el("span", "dots"); dots.title = "مرات تلاوتها سليمة في المراجعة";
    dots.setAttribute("aria-label", "سليمة " + ar(Math.min(it.clean || 0, settings.master)) + " من " + ar(settings.master));
    for (i = 0; i < settings.master; i++) dots.appendChild(el("i", i < (it.clean || 0) ? "on" : ""));
    top.appendChild(dots); card.appendChild(top);
    // نص الآية مع تمييز مواضع الخطأ، ويُختصر ما بعُد عنها
    var words = Q[rec(it.s, it.a)][4].split(" "), mark = {}, show = {};
    it.ev.forEach(function (e) {
      var n = e.t === "a" ? 1 : (e.n || 1);
      for (k = e.w; k < e.w + n && k < words.length; k++) { if (!mark[k] || (e.t !== "p" && e.t !== "h")) mark[k] = e.t; }
      for (k = Math.max(0, e.w - 4); k <= Math.min(words.length - 1, e.w + n + 3); k++) show[k] = 1;
    });
    var q = el("div", "q"), gap = false; q.lang = "ar";
    for (k = 0; k < words.length; k++) {
      if (!show[k] && words.length > 16) { if (!gap) { q.appendChild(el("span", "gap", "… ")); gap = true; } continue; }
      gap = false;
      q.appendChild(el("span", mark[k] ? "w rv " + ({ w: "e-w", o: "e-o", a: "e-a", p: "pr", h: "nt" })[mark[k]] : "w rv", words[k])); q.appendChild(document.createTextNode(" "));
    }
    q.appendChild(el("span", "ayn", ar(it.a))); card.appendChild(q);
    var acts = el("div", "acts"), b = el("button", "btn sm", "راجع هذه الآية");
    b.addEventListener("click", function () { startReview([id]); }); acts.appendChild(b);
    if (!it.ex) {
      var del = el("button", "btn sm", "احذف");
      del.addEventListener("click", function () { delete store.items[id]; saveItem(id); toast("حُذف الموضع من السجل."); }); acts.appendChild(del);
    }
    acts.appendChild(el("span", "small muted when", "آخر مرة: " + when(last(it)))); card.appendChild(acts);
    return card;
  }
  function activeIds() {
    return sorted(entries().filter(function (x) { return x[1].ex || (x[1].clean || 0) < settings.master; })).map(function (x) { return x[0]; });
  }
  function renderMistakes() {
    var list = $("mlist"), dn = $("mdone"); list.textContent = ""; dn.textContent = "";
    if (!Q) { $("msum").textContent = "يحمّل نص المصحف…"; return; }
    var all = entries(), isEx = all.length && all[0][1].ex;
    var act = sorted(all.filter(function (x) { return x[1].ex || (x[1].clean || 0) < settings.master; }));
    var done = sorted(all.filter(function (x) { return !x[1].ex && (x[1].clean || 0) >= settings.master; }));
    $("msum").textContent = isEx ? "لا أخطاء مسجّلة لك بعد. هذه أمثلة توضيحية تريك شكل السجل، وتزول عند أول خطأ يُسجَّل لك."
      : (act.length ? "المواضع التي تحتاج مراجعة: " + ar(act.length) : "لا مواضع تحتاج مراجعة") + (done.length ? " · المواضع المتقنة: " + ar(done.length) : "") + ".";
    act.forEach(function (x) { list.appendChild(itemCard(x[0], x[1])); });
    done.forEach(function (x) { dn.appendChild(itemCard(x[0], x[1])); });
    $("mdoneBox").hidden = !done.length; $("mdoneSum").textContent = "مواضع أُتقنت (" + ar(done.length) + ")";
    $("bReview").disabled = !act.length;
    $("bReview").textContent = act.length ? "راجع أخطائي (" + cPlace(Math.min(act.length, 20)) + ")" : "راجع أخطائي";
  }
  function updateNav() {
    var n = Object.keys(store.items).filter(function (id) { return (store.items[id].clean || 0) < settings.master; }).length;
    $("navCount").hidden = !n; $("navCount").textContent = ar(n);
  }

  /* ---------- الإعدادات ---------- */
  function bindSettings() {
    setRadio("strict", settings.strict); setRadio("correct", settings.correct); setRadio("cue", settings.cue); setRadio("tier", settings.tier);
    $("pron").checked = !!settings.pron; $("voice").checked = settings.voice !== false; $("reciter").value = RECITERS[settings.reciter] ? settings.reciter : "Husary_64kbps";
    $("promptSec").value = settings.promptSec; $("promptSecV").textContent = count(settings.promptSec, "ثانية", "ثانيتان", "ثوانٍ", "ثانية");
    $("master").value = settings.master; $("masterV").textContent = cTime(settings.master);
    var wpm = Math.round(60000 / settings.simSpeed / 10) * 10; $("simSpeed").value = wpm; $("simSpeedV").textContent = ar(wpm) + " كلمة في الدقيقة";
  }
  function readSettings() {
    settings.strict = radio("strict") || "mid"; settings.correct = radio("correct") || "now"; settings.cue = radio("cue") || "prev";
    settings.tier = radio("tier") || "auto"; settings.pron = $("pron").checked; settings.voice = $("voice").checked; settings.reciter = $("reciter").value;
    settings.promptSec = clamp($("promptSec").value, 2, 12); settings.master = clamp($("master").value, 1, 5); settings.simSpeed = Math.round(60000 / clamp($("simSpeed").value, 50, 240));
    bindSettings(); saveSettings(); updateNav();
  }

  /* ---------- التنقل ---------- */
  function showView(v) {
    ["recite", "mistakes", "options"].forEach(function (n) { $("v-" + n).hidden = n !== v; var t = $("t-" + n); if (n === v) t.setAttribute("aria-current", "page"); else t.removeAttribute("aria-current"); });
    if (v !== "recite" && S && S.status === "running") { pauseInputs(); S.status = "paused"; $("bPause").textContent = "متابعة"; setStatus("الجلسة موقوفة مؤقتًا."); }
    if (v !== "recite") closeSheet();
    else if (S && S.status === "sheet") { S.status = "paused"; $("bPause").textContent = "متابعة"; }
    if (v === "mistakes") renderMistakes();
    var m = $("main"); m.scrollTo({ top: 0, behavior: "instant" });
    requestAnimationFrame(function () { m.scrollTop = 0; });
  }
  function route() { var h = (location.hash || "#recite").slice(1); showView(["recite", "mistakes", "options"].indexOf(h) < 0 ? "recite" : h); }

  /* ---------- الربط ---------- */
  function init() {
    Object.keys(RECITERS).forEach(function (k) { var o = el("option", null, RECITERS[k]); o.value = k; $("reciter").appendChild(o); });
    lsLoad(); bindSettings(); storeNote();
    document.querySelectorAll('input[name="scope"]').forEach(function (r) { r.addEventListener("change", onScope); });
    $("sura").addEventListener("change", onSura);
    ["from", "to", "page", "juz"].forEach(function (id) { $(id).addEventListener("input", scopeInfo); });
    $("start").addEventListener("click", function () {
      var sc = readScope(); if (!sc || !sc.idx.length) return;
      R = null;
      startSession({ idx: sc.idx, title: sc.title, hid: radio("view") !== "vis", input: radio("input") === "mic" && ENG ? "mic" : "sim" });
    });
    $("bPause").addEventListener("click", function () {
      if (!S) return;
      if (S.status === "running") { pauseInputs(); S.status = "paused"; $("bPause").textContent = "متابعة"; setStatus("الجلسة موقوفة مؤقتًا."); }
      else if (S.status === "paused") resume();
    });
    $("bEnd").addEventListener("click", function () { if (S) finish(false); });
    $("simbar").addEventListener("click", function (e) {
      var b = e.target.closest("[data-act]"); if (!b || !S || S.status !== "running") return;
      sim.queue.push(b.getAttribute("data-act"));
      toast({ sub: "ستُبدَل الكلمة التالية.", omit: "ستُسقَط الكلمة التالية.", add: "ستُزاد كلمة.", repeat: "ستُعاد كلمات سبقت.", silence: "ستسكت التلاوة حتى يُفتح عليها." }[b.getAttribute("data-act")]);
    });
    $("msort").addEventListener("change", renderMistakes);
    $("bReview").addEventListener("click", function () { startReview(activeIds().slice(0, 20)); });
    $("reciter").addEventListener("change", readSettings);
    document.querySelectorAll("#v-options input").forEach(function (i) { i.addEventListener("change", readSettings); if (i.type === "range") i.addEventListener("input", function () { readSettings(); }); });
    $("bClear").addEventListener("click", function () { $("clearAsk").hidden = false; });
    $("bClearNo").addEventListener("click", function () { $("clearAsk").hidden = true; });
    $("bClearYes").addEventListener("click", function () {
      var ids = Object.keys(store.items); store.items = {}; lsSave(); ids.forEach(remoteWrite);
      $("clearAsk").hidden = true; updateNav(); toast("مُسح السجل.");
    });
    $("bEngLoad").addEventListener("click", function () {
      if (!ENG) return;
      $("bEngLoad").disabled = true; engNote("يبدأ التحميل…");
      ENG.load({ tier: settings.tier, onProgress: function (p) { engNote(progressText(p)); } })
        .then(function () { engNote(); }, function () { engNote("تعذر التحميل. تحقق من الاتصال ثم أعد المحاولة."); $("bEngLoad").disabled = false; });
    });
    var installEvt = null;
    window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); installEvt = e; $("bInstall").hidden = false; });
    $("bInstall").addEventListener("click", function () { if (installEvt) { installEvt.prompt(); installEvt = null; $("bInstall").hidden = true; } });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden && S && S.status === "running" && S.input === "mic") { pauseInputs(); S.status = "paused"; $("bPause").textContent = "متابعة"; setStatus("توقف الاستماع لأن الصفحة غابت عن الشاشة. اضغط «متابعة»."); }
    });
    $("buildV").textContent = "__BUILD__".indexOf("_") === 0 ? "نسخة تطوير" : "__BUILD__";
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(noop); } catch (e) {}
    try { if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("sw.js").catch(noop); } catch (e) {}
    window.addEventListener("hashchange", route);
    route(); loadData(); engInit(); initRemote();
  }
  init();
})();
