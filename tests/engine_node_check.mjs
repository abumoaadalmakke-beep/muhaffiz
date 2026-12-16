// فحص المحرك الحقيقي على تلاوة مسجَّلة (يس 1–5) في البناء الآلي: هل يتابع إلى آخر المقدار، وكم خطأ يؤكد؟
// التشغيل: node tests/engine_node_check.mjs clip.wav   (يحتاج onnxruntime-node واتصالًا لتنزيل النموذج)
import { createTilawa, readWav } from "@tilawa/core/node";

const file = process.argv[2];
const tilawa = await createTilawa({ tier: "lite", telemetry: false });
console.log("المحرك:", tilawa.model.id, tilawa.model.backend);
const session = tilawa.startMemorization({ surah: 36, fromAyah: 1, toAyah: 5 }, { confirm: { after: "next-word" } });
let last = null, locked = 0;
const confirmed = [], resolved = [];
session.subscribe((e) => {
  if (e.type === "position" && e.state === "locked" && e.observed[0]) { last = e.observed[0].word; locked++; }
  if (e.type === "checker" && e.state === "confirmed") confirmed.push(`${e.errorClass}@${e.location.surah}:${e.location.ayah}:${e.location.word}`);
  if (e.type === "checker" && e.state === "resolved") resolved.push(e.errorClass);
});
const { samples, sampleRate } = await readWav(file);
const chunk = Math.round(sampleRate * 0.3);
const t0 = Date.now();
for (let i = 0; i < samples.length; i += chunk) await session.pushAudio(samples.subarray(i, i + chunk), sampleRate);
await session.end();
const audioS = samples.length / sampleRate, cpuS = (Date.now() - t0) / 1000;
console.log(`طول المقطع ${audioS.toFixed(1)} ث · زمن المعالجة ${cpuS.toFixed(1)} ث · مواضع مثبتة ${locked}`);
console.log("آخر كلمة وصل إليها:", last ? `${last.surah}:${last.ayah}:${last.word}` : "لا شيء");
console.log("أخطاء مؤكدة:", confirmed.length ? confirmed.join("، ") : "لا شيء", "· مصحَّحة:", resolved.length);

// تجربة ثانية (للإخبار لا للحكم): يُقتطع من التسجيل نحو ثانية وربع في وسطه ليصير فيه إسقاط،
// ويُسجَّل متى أكّد المحرك الخطأ قياسًا إلى موضع القطع.
{
  const cutFrom = Math.round(sampleRate * 9.0), cutLen = Math.round(sampleRate * 1.25);
  const cut = new Float32Array(samples.length - cutLen);
  cut.set(samples.subarray(0, cutFrom)); cut.set(samples.subarray(cutFrom + cutLen), cutFrom);
  const s2 = tilawa.startMemorization({ surah: 36, fromAyah: 1, toAyah: 5 }, { confirm: { after: "next-word" } });
  let pushed = 0; const log = [];
  s2.subscribe((e) => {
    const at = (pushed / sampleRate).toFixed(1);
    if (e.type === "checker") log.push(`عند ${at} ث: ${e.state} ${e.errorClass} @${e.location.surah}:${e.location.ayah}:${e.location.word}`);
  });
  const step = Math.round(sampleRate * 0.1);
  for (let i = 0; i < cut.length; i += step) { pushed = Math.min(cut.length, i + step); await s2.pushAudio(cut.subarray(i, i + step), sampleRate); }
  pushed = cut.length; await s2.end();
  console.log(`تجربة الإسقاط: قُطع من الثانية 9.0 مقدار 1.25 ث (طول المقطع بعد القطع ${(cut.length / sampleRate).toFixed(1)} ث). أحداث المدقق:`);
  console.log(log.length ? log.map((l) => "   " + l).join("\n") : "   لا أحداث");
}
await tilawa.dispose();
const ok = last && last.surah === 36 && last.ayah === 5 && confirmed.length <= 1;
console.log(ok ? "نجح الفحص: المحرك تابع التلاوة إلى الآية الخامسة" : "لم ينجح الفحص: راجع الأرقام أعلاه");
process.exit(ok ? 0 : 1);
