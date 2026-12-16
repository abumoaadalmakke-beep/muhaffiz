// اختبارات آلية لخوارزمية المطابقة بأخطاء مصطنعة من كل نوع، على نص المصحف نفسه.
// التشغيل: node tests/test_matcher.js
const path = require("path");
const M = require(path.join(__dirname, "../web/matcher.js"));
const Q = require(path.join(__dirname, "../web/quran.json"));

let seed = 20261216;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
function ri(n) { return Math.floor(rnd() * n); }

function passage(s, from, to) {
  const keys = [];
  for (const r of Q) if (r[0] === s && r[1] >= from && r[1] <= to) keys.push(...r[5].split(" "));
  return keys;
}
function randomPassage(minW, maxW) {
  const start = ri(Q.length - 30);
  const keys = [];
  let i = start;
  const want = minW + ri(maxW - minW);
  while (keys.length < want && i < Q.length) keys.push(...Q[i++][5].split(" "));
  return keys;
}
const tok = (k) => ({ n: k, r: k });
function run(keys, heard, opts) {
  const m = new M.Matcher(keys, opts);
  const ev = [];
  for (const h of heard) ev.push(...m.feed(typeof h === "string" ? tok(h) : h));
  ev.push(...m.flush());
  return { ev, m };
}
const mistakes = (ev) => ev.filter((e) => e.type !== "ok" && e.type !== "repeat");
function foreign(keys, i) {            // كلمة لا تشبه ما حول الموضع
  for (let tries = 0; tries < 200; tries++) {
    const w = Q[ri(Q.length)][5].split(" ")[0];
    let clash = false;
    for (let j = Math.max(0, i - 45); j < Math.min(keys.length, i + 45); j++) if (M.sim(w, keys[j]) >= 0.5) { clash = true; break; }
    if (!clash && w.length >= 3) return w;
  }
  return "قققققق";
}

let pass = 0, fail = 0;
function check(name, cond, info) {
  if (cond) pass++; else { fail++; console.log("  فشل:", name, info === undefined ? "" : JSON.stringify(info)); }
}

// 1) تلاوة سليمة
for (const [s, a, b] of [[1, 1, 7], [93, 1, 11], [67, 1, 30], [18, 1, 10], [2, 255, 257], [36, 1, 12]]) {
  const k = passage(s, a, b);
  const { ev, m } = run(k, k);
  check(`سليمة ${s}:${a}-${b}`, mistakes(ev).length === 0 && m.pos === k.length, mistakes(ev));
}

// 2) أنواع الأخطاء، كلٌّ منها 400 تجربة على مقاطع عشوائية
const N = 400;
const stat = { wrong: 0, omit1: 0, omitN: 0, added: 0, repeat: 0, restart: 0, jump: 0, merge: 0, split: 0, lastWrong: 0, clean: 0 };
const fa = { clean: 0 };
for (let t = 0; t < N; t++) {
  const k = randomPassage(25, 90);
  const i = 3 + ri(k.length - 8);

  // إبدال
  let h = k.slice(); h[i] = foreign(k, i);
  let r = mistakes(run(k, h).ev);
  if (r.length === 1 && r[0].type === "wrong" && r[0].i === i) stat.wrong++;

  // إسقاط كلمة
  h = k.slice(); h.splice(i, 1);
  r = mistakes(run(k, h).ev);
  if (r.length === 1 && r[0].type === "omitted" && (r[0].i === i || k[r[0].i] === k[i])) stat.omit1++;

  // إسقاط كلمتين أو ثلاث
  const n = 2 + ri(2);
  h = k.slice(); h.splice(i, n);
  r = mistakes(run(k, h).ev);
  if (r.length === n && r.every((e) => e.type === "omitted")) stat.omitN++;

  // زيادة
  h = k.slice(); h.splice(i, 0, foreign(k, i));
  r = mistakes(run(k, h).ev);
  if (r.length === 1 && r[0].type === "added" && r[0].i === i) stat.added++;

  // تكرار: رجع من كلمة إلى خمس وأعاد
  const b = 1 + ri(5);
  h = k.slice(0, i).concat(k.slice(i - b));
  r = mistakes(run(k, h).ev);
  if (r.length === 0) stat.repeat++;

  // إعادة من أول المقطع القريب (حتى 12 كلمة)
  const b2 = Math.min(i, 6 + ri(7));
  h = k.slice(0, i).concat(k.slice(i - b2));
  r = mistakes(run(k, h).ev);
  if (r.length === 0) stat.restart++;

  // تجاوز مقطع (10–20 كلمة)
  if (k.length > 45) {
    const j0 = 3 + ri(8), skip = 10 + ri(10);
    h = k.slice(0, j0).concat(k.slice(j0 + skip));
    const all = run(k, h).ev;
    r = mistakes(all);
    if (r.length >= 1 && r.every((e) => e.type === "jump" || e.type === "omitted")) stat.jump++;
  } else stat.jump++;

  // دمج كلمتين في المسموع، وتقسيم كلمة
  h = k.slice(); h.splice(i, 2, k[i] + k[i + 1]);
  if (mistakes(run(k, h).ev).length === 0) stat.merge++;
  if (k[i].length >= 4) {
    h = k.slice(); h.splice(i, 1, k[i].slice(0, 2), k[i].slice(2));
    if (mistakes(run(k, h).ev).length === 0) stat.split++;
  } else stat.split++;

  // خطأ في آخر كلمة
  h = k.slice(); h[k.length - 1] = foreign(k, k.length - 1);
  r = mistakes(run(k, h).ev);
  if (r.length === 1 && r[0].type === "wrong" && r[0].i === k.length - 1) stat.lastWrong++;

  // سليمة: لا تنبيه كاذب
  r = mistakes(run(k, k).ev);
  if (r.length === 0) stat.clean++; else fa.clean++;
}
const label = {
  wrong: "إبدال كلمة", omit1: "إسقاط كلمة", omitN: "إسقاط كلمتين أو ثلاث", added: "زيادة كلمة",
  repeat: "تكرار (لا يُعد خطأ)", restart: "إعادة من قريب (لا تُعد خطأ)", jump: "تجاوز مقطع",
  merge: "دمج كلمتين في المسموع", split: "تقسيم كلمة في المسموع", lastWrong: "خطأ في آخر كلمة", clean: "تلاوة سليمة بلا تنبيه كاذب",
};
console.log("نتائج", N, "تجربة لكل نوع:");
for (const key of Object.keys(stat)) {
  const pct = (100 * stat[key] / N).toFixed(1);
  console.log("  ", label[key].padEnd(30), stat[key] + "/" + N, pct + "%");
  check(label[key], stat[key] / N >= 0.95, pct);
}

// 3) درجة الصرامة: حرف واحد مختلف في كلمة من ستة أحرف
{
  const k = passage(2, 255, 255);
  const i = k.findIndex((w) => w.length === 6);
  const h = k.slice(); h[i] = "ت" + k[i].slice(1) === k[i] ? "ن" + k[i].slice(1) : "ت" + k[i].slice(1);
  check("متوسط يتسامح في حرف", mistakes(run(k, h, { thr: 0.72 }).ev).length === 0);
  check("صارم يكشف الحرف", mistakes(run(k, h, { thr: 0.86 }).ev).length === 1);
}

// 4) التطبيع: همزات وتاء مربوطة وتشكيل
check("تطبيع", M.normalize("أَإِآٱ") === "اااا" && M.normalize("الصَّلَاةُ") === "الصلاه" && M.normalize("مُوسَىٰ") === "موسي");
check("تقطيع", M.tokenize("قل هو الله أحد، الله الصمد").length === 6);

console.log(fail ? `\nفشل ${fail} من ${pass + fail}` : `\nنجحت الاختبارات كلها (${pass})`);
process.exit(fail ? 1 : 0);
