/* خوارزمية المطابقة: تقابل الكلمات المسموعة بكلمات المقدار المطلوب،
   وتكشف الإبدال والإسقاط والزيادة وتجاوز المواضع، ولا تعدّ التكرار خطأً.
   تعمل في المتصفح (window.Muhaffiz) وفي Node (module.exports). */
(function (root) {
  "use strict";

  /** حروف مجردة موحّدة: بلا تشكيل، والهمزات والألف المقصورة والتاء المربوطة موحّدة.
   *  تُكتب الرموز بأرقامها حتى لا يتأثر الملف بأي تحويل للترميز. */
  function normalize(s) {
    s = String(s || "");
    var out = "", i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      if (c === 0x623 || c === 0x625 || c === 0x622 || c === 0x671) c = 0x627; // أ إ آ ٱ ← ا
      else if (c === 0x649 || c === 0x626 || c === 0x6CC) c = 0x64A;           // ى ئ ی ← ي
      else if (c === 0x629) c = 0x647;                                         // ة ← ه
      else if (c === 0x624) c = 0x648;                                         // ؤ ← و
      else if (c === 0x6A9) c = 0x643;                                         // ک ← ك
      if ((c >= 0x622 && c <= 0x63A) || (c >= 0x641 && c <= 0x64A)) out += String.fromCharCode(c);
    }
    return out;
  }

  /** يقسم نصًّا مسموعًا إلى كلمات، كلٌّ منها {n: المجرد، r: كما سُمع}. */
  function tokenize(text) {
    text = String(text || "");
    var out = [], cur = "", i, c;
    function push() { var n = normalize(cur); if (n) out.push({ n: n, r: cur }); cur = ""; }
    for (i = 0; i < text.length; i++) {
      c = text.charCodeAt(i);
      if (c >= 0x600 && c <= 0x6FF && c !== 0x60C && c !== 0x61B && c !== 0x61F && c !== 0x6D4) cur += text.charAt(i);
      else if (cur) push();
    }
    if (cur) push();
    return out;
  }

  function lev(a, b) {
    if (a === b) return 0;
    var m = a.length, n = b.length, i, j;
    if (!m) return n;
    if (!n) return m;
    var prev = new Array(n + 1), cur = new Array(n + 1);
    for (j = 0; j <= n; j++) prev[j] = j;
    for (i = 1; i <= m; i++) {
      cur[0] = i;
      for (j = 1; j <= n; j++) {
        var c = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c);
      }
      var t = prev; prev = cur; cur = t;
    }
    return prev[n];
  }

  function sim(a, b) {
    var m = Math.max(a.length, b.length);
    return m ? 1 - lev(a, b) / m : 1;
  }

  /**
   * keys: مفاتيح الكلمات المطلوبة بالترتيب.
   * thr: حد التشابه لعدّ الكلمة صحيحة (درجة الصرامة).
   * back: مدى قبول تكرار كلمة مفردة عند الحسم. ahead: أقصى إسقاط متصل يُعد كلمات ساقطة لا تجاوزًا.
   * wide: مدى البحث عن الموضع إذا رجع الحافظ أو تجاوز.
   */
  function Matcher(keys, opts) {
    opts = opts || {};
    this.K = keys;
    this.thr = opts.thr == null ? 0.72 : opts.thr;
    this.back = opts.back == null ? 12 : opts.back;
    this.ahead = opts.ahead == null ? 6 : opts.ahead;
    this.wide = opts.wide == null ? 40 : opts.wide;
    this.pos = 0;
    this.pend = null;   // كلمات مسموعة لم يُحسم أمرها بعد (واحدة إلى اثنتين)
    this.streak = 0;    // أخطاء إبدال متتالية
  }

  Matcher.prototype.clone = function () {
    var m = new Matcher(this.K, { thr: this.thr, back: this.back, ahead: this.ahead, wide: this.wide });
    m.pos = this.pos; m.pend = this.pend ? this.pend.slice() : null; m.streak = this.streak;
    return m;
  };

  Matcher.prototype.seek = function (i) {
    this.pos = Math.max(0, Math.min(this.K.length, i));
    this.pend = null; this.streak = 0;
  };

  Matcher.prototype.done = function () { return this.pos >= this.K.length && !this.pend; };

  Matcher.prototype._m = function (tok, i) {
    return i >= 0 && i < this.K.length && sim(tok.n, this.K[i]) >= this.thr;
  };

  /** يُدخل كلمة مسموعة ويعيد الأحداث الناتجة:
   *  ok(i) | wrong(i, heard) | omitted(i) | added(i, heard) | repeat(to) | jump(from, to) */
  Matcher.prototype.feed = function (tok) {
    var ev = [];
    this._feed(tok, ev);
    return ev;
  };

  Matcher.prototype._ok = function (i, ev) { ev.push({ type: "ok", i: i }); this.streak = 0; };

  Matcher.prototype._feed = function (t, ev) {
    var K = this.K, pos = this.pos;
    if (!this.pend) {
      if (pos < K.length) {
        var s1 = sim(t.n, K[pos]);
        var s2 = pos + 1 < K.length ? sim(t.n, K[pos] + K[pos + 1]) : 0;
        // كلمتان مطلوبتان سُمعتا كلمة واحدة
        if (s2 > s1 && s2 >= 0.92) { this._ok(pos, ev); this._ok(pos + 1, ev); this.pos = pos + 2; return; }
        if (s1 >= this.thr) { this._ok(pos, ev); this.pos = pos + 1; return; }
      }
      this.pend = [t]; return;
    }
    var buf = this.pend.concat([t]);
    this.pend = null;
    this._decide(buf, ev, false);
  };

  /** يبحث عن المواضع التي تطابق فيها كلمتان متتاليتان مسموعتان كلمتين متتاليتين مطلوبتين. */
  Matcher.prototype._cands = function (buf) {
    var K = this.K, pos = this.pos, out = [], c, s0, s1, s2, sc;
    var lo = Math.max(0, pos - this.wide), hi = Math.min(K.length - 2, pos + this.wide);
    for (c = lo; c <= hi; c++) {
      s0 = sim(buf[0].n, K[c]); if (s0 < this.thr) continue;
      s1 = sim(buf[1].n, K[c + 1]); if (s1 < this.thr) continue;
      sc = s0 + s1;
      if (buf[2]) { s2 = c + 2 < K.length ? sim(buf[2].n, K[c + 2]) : 0; if (s2 >= this.thr) sc += s2; }
      out.push({ c: c, score: sc, d: Math.abs(c - pos) });
    }
    out.sort(function (a, b) { return b.score - a.score || a.d - b.d; });
    return out;
  };

  Matcher.prototype._decide = function (buf, ev, force) {
    var K = this.K, pos = this.pos, p = buf[0], t = buf[1], j, c, best, tied;
    if (pos >= K.length) {
      // بعد تمام المقدار: يُقبل الرجوع تكرارًا فقط
      best = this._cands(buf)[0];
      if (best) { ev.push({ type: "repeat", to: best.c }); this.pos = best.c + 2; if (buf[2]) this._feed(buf[2], ev); }
      else this.pend = [buf[buf.length - 1]];
      return;
    }
    // كلمة مطلوبة واحدة سُمعت كلمتين
    if (buf.length === 2 && sim(p.n + t.n, K[pos]) >= 0.92) { this._ok(pos, ev); this.pos = pos + 1; return; }

    var cands = this._cands(buf);
    if (cands.length) {
      best = cands[0];
      tied = cands.filter(function (x) { return best.score - x.score < 0.15; });
      if (tied.length > 1) {
        // موضعان محتملان (عبارة تتكرر): يُنتظر سماع كلمة ثالثة قبل الحسم
        if (buf.length < 3 && !force) { this.pend = buf; return; }
        tied.sort(function (a, b) { return a.d - b.d || a.c - b.c; });
        best = tied[0];
      }
      c = best.c;
      if (c < pos) {                      // رجع إلى موضع سابق وتابع منه (تكرار أو تصحيح لنفسه)
        ev.push({ type: "repeat", to: c });
        if (c + 1 >= pos) this._ok(pos, ev);
      } else {                            // تقدّم: أسقط كلمات أو تجاوز مقطعًا
        if (c - pos <= this.ahead) for (j = pos; j < c; j++) ev.push({ type: "omitted", i: j });
        else ev.push({ type: "jump", from: pos, to: c });
        this._ok(c, ev); this._ok(c + 1, ev);
      }
      this.pos = c + 2; this.streak = 0;
      if (buf[2]) this._feed(buf[2], ev);
      return;
    }
    // إبدال: الكلمة التالية صحيحة في موضعها التالي
    if (this._m(t, pos + 1)) {
      ev.push({ type: "wrong", i: pos, heard: p.r });
      this._ok(pos + 1, ev); this.pos = pos + 2; return;
    }
    // زيادة: الكلمة التالية هي المطلوبة
    if (this._m(t, pos)) {
      ev.push({ type: "added", i: pos, heard: p.r });
      this._ok(pos, ev); this.pos = pos + 1; return;
    }
    // إسقاط الكلمة قبل الأخيرة
    if (this._m(p, pos + 1) && pos + 2 >= K.length) {
      ev.push({ type: "omitted", i: pos }); this._ok(pos + 1, ev); this.pos = pos + 2; this.pend = [t]; return;
    }
    // لا شيء مما سبق: الكلمة الأولى خطأ في موضعها، وتُعالج التالية من جديد
    ev.push({ type: "wrong", i: pos, heard: p.r });
    this.pos = pos + 1; this.streak++;
    this._feed(t, ev);
  };

  /** يحسم الكلمات المعلّقة عند السكوت أو نهاية الجلسة. */
  Matcher.prototype.flush = function () {
    var ev = [], buf = this.pend, K = this.K, pos, p, j;
    if (!buf) return ev;
    this.pend = null;
    if (buf.length >= 2) { this._decide(buf, ev, true); if (this.pend) { var more = this.flush(); ev = ev.concat(more); } return ev; }
    p = buf[0]; pos = this.pos;
    if (pos >= K.length) return ev;
    for (j = pos - 1; j >= Math.max(0, pos - this.back); j--) {
      if (this._m(p, j)) { ev.push({ type: "repeat", to: j }); return ev; }
    }
    if (this._m(p, pos + 1)) {
      ev.push({ type: "omitted", i: pos }); this._ok(pos + 1, ev); this.pos = pos + 2; return ev;
    }
    ev.push({ type: "wrong", i: pos, heard: p.r });
    this.pos = pos + 1;
    return ev;
  };

  var api = { normalize: normalize, tokenize: tokenize, lev: lev, sim: sim, Matcher: Matcher };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Muhaffiz = api;
})(typeof window !== "undefined" ? window : globalThis);
