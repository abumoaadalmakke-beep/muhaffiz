// يبني ملفات توقيت الكلمات لتسجيلات القراء (آيةً آيةً) من بيانات مشروع quran-align (رخصتها CC BY 4.0).
// البيانات تُنزَّل من إصدار المشروع على GitHub عند البناء الآلي، وتُحوَّل إلى ملف مضغوط الصيغة لكل قارئ:
//   dist/timings/<مجلد القارئ في everyayah>.json = { v, folder, source, ayat: [[بداية_كلمة، نهاية_كلمة، بداية_مث، نهاية_مث، ...], ...] }
// ترتيب الآيات كترتيب المصحف (6236)، وأرقام الكلمات تبدأ من 0 بحسب تقسيم نص تنزيل (وهو مرجع المحرك أيضًا).
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

export const RECITERS = ["Husary_64kbps", "Husary_Muallim_128kbps", "Minshawy_Murattal_128kbps", "Alafasy_128kbps"];
const RELEASE = "https://api.github.com/repos/cpfair/quran-align/releases/tags/release-2016-11-24";

async function walk(dir, out = []) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) await walk(p, out); else out.push(p);
  }
  return out;
}

export async function buildTimings(root, outDir) {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "muhaffiz-build" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const rel = await (await fetch(RELEASE, { headers })).json();
  if (!rel.assets) throw new Error("تعذر قراءة إصدار quran-align: " + JSON.stringify(rel).slice(0, 200));
  console.log("ملفات إصدار quran-align:", rel.assets.map((a) => `${a.name} (${(a.size / 1e6).toFixed(1)} م.ب)`).join("، "));
  const tmp = await mkdtemp(join(tmpdir(), "qalign-"));
  for (const a of rel.assets) {
    const res = await fetch(a.browser_download_url, { headers: { "User-Agent": "muhaffiz-build" } });
    if (!res.ok) throw new Error(`${res.status} عند تنزيل ${a.name}`);
    const file = join(tmp, a.name);
    await writeFile(file, new Uint8Array(await res.arrayBuffer()));
    if (/\.zip$/i.test(a.name)) execFileSync("unzip", ["-o", "-q", file, "-d", join(tmp, "x-" + a.name)]);
    else if (/\.(tar\.gz|tgz|tar\.xz|tar\.bz2|tar)$/i.test(a.name)) { await mkdir(join(tmp, "x-" + a.name)); execFileSync("tar", ["-xf", file, "-C", join(tmp, "x-" + a.name)]); }
    else if (/\.(gz|xz)$/i.test(a.name)) execFileSync(/\.gz$/i.test(a.name) ? "gunzip" : "unxz", ["-k", file]);
  }
  const files = (await walk(tmp)).filter((f) => /\.json$/i.test(f));
  console.log("ملفات التوقيت الموجودة:", files.map((f) => basename(f)).join("، ") || "لا شيء");

  const ref = JSON.parse(await readFile(join(root, "node_modules/@tilawa/core/assets/ref-v3.json"), "utf8")).ayahs;
  await mkdir(outDir, { recursive: true });
  const built = [];
  for (const folder of RECITERS) {
    const file = files.find((f) => basename(f).replace(/\.json$/i, "") === folder);
    if (!file) { console.log(`تنبيه: لا ملف توقيت للقارئ ${folder}`); continue; }
    const data = JSON.parse(await readFile(file, "utf8"));
    const by = new Map(data.map((d) => [`${d.surah}:${d.ayah}`, d.segments || []]));
    let have = 0, wordsCovered = 0, wordsTotal = 0, shifted = 0, odd = 0;
    const ayat = ref.map((r) => {
      let segs = (by.get(`${r.s}:${r.a}`) || []).filter((g) => Array.isArray(g) && g.length >= 4).map((g) => g.slice(0, 4).map(Number));
      const n = r.w.length;
      wordsTotal += n;
      if (!segs.length) return [];
      // إن عُدّت البسملة ضمن كلمات أول السورة في المصدر، تُزاح الأرقام لتطابق مرجعنا
      const maxWe = Math.max(...segs.map((g) => g[1]));
      if (r.a === 1 && r.s !== 1 && r.s !== 9 && maxWe === n + 4) { segs = segs.map((g) => [g[0] - 4, g[1] - 4, g[2], g[3]]).filter((g) => g[1] > 0).map((g) => [Math.max(0, g[0]), g[1], g[2], g[3]]); shifted++; }
      else if (maxWe > n) odd++;
      segs = segs.filter((g) => g[0] < n && g[1] > g[0] && g[3] > g[2]).map((g) => [g[0], Math.min(g[1], n), g[2], g[3]]);
      const seen = new Set(); for (const g of segs) for (let k = g[0]; k < g[1]; k++) seen.add(k);
      wordsCovered += seen.size; have++;
      return segs.flat();
    });
    await writeFile(join(outDir, folder + ".json"), JSON.stringify({ v: 1, folder, source: "quran-align release-2016-11-24 (CC BY 4.0)", ayat }));
    const size = (await stat(join(outDir, folder + ".json"))).size;
    console.log(`${folder}: آيات لها توقيت ${have}/${ref.length} · كلمات مغطاة ${(100 * wordsCovered / wordsTotal).toFixed(1)}% · أوائل سور أُزيحت للبسملة ${shifted} · آيات تجاوز ترقيمها المرجع ${odd} · ${(size / 1e6).toFixed(2)} م.ب`);
    built.push({ folder, ayat: have, coverage: +(wordsCovered / wordsTotal).toFixed(4) });
  }
  return built;
}
