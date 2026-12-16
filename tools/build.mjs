// يبني الموقع في dist/: الواجهة، وحزمة المحرك، وملفات المحرك مخدومةً من موقعنا نفسه.
// الاستعمال: node tools/build.mjs [--models]
//   --models  : ينزّل نموذجَي المحرك من tilawa.dev ويتحقق من بصمتهما (يُستعمل في البناء الآلي).
//   --timings : ينزّل توقيت كلمات القراء من مشروع quran-align ويحوّله.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, writeFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist");
const withModels = process.argv.includes("--models");
const withTimings = process.argv.includes("--timings");
const readJson = async (p) => JSON.parse(await readFile(p, "utf8"));
const ortVersion = (await readJson(join(root, "node_modules/onnxruntime-web/package.json"))).version;
const sdkVersion = (await readJson(join(root, "node_modules/@tilawa/core/package.json"))).version;
const appVersion = (await readJson(join(root, "package.json"))).version;
const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
const buildId = `${appVersion}-${stamp}${process.env.GITHUB_SHA ? "-" + process.env.GITHUB_SHA.slice(0, 7) : ""}`;

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(join(root, "web"), out, { recursive: true });

// 1) حزمة المحرك
await build({
  entryPoints: [join(root, "src/engine.js")],
  bundle: true, format: "esm", platform: "browser", target: "es2022", minify: true,
  outfile: join(out, "engine.js"), logLevel: "warning",
});

// 2) ملفات المحرك على هيئة tilawa.dev/v3/
const assets = join(out, "tilawa/v3");
await mkdir(join(assets, "reference"), { recursive: true });
await cp(join(root, "node_modules/@tilawa/core/assets/ref-v3.json"), join(assets, "reference/ref-v3.json"));
const ortDir = join(assets, "runtime/ort", ortVersion);
await mkdir(ortDir, { recursive: true });
const ortDist = join(root, "node_modules/onnxruntime-web/dist");
for (const f of await readdir(ortDist)) {
  if (/^ort-wasm-simd-threaded.*\.(wasm|mjs)$/.test(f)) await cp(join(ortDist, f), join(ortDir, f));
}

// 3) النموذجان (في البناء الآلي فقط): يُنزَّلان ويُتحقق من الحجم والبصمة المسجَّلين في حزمة المحرك
const registry = await readJson(join(root, "node_modules/@tilawa/core/dist/models-v3.json"));
const models = [];
for (const tier of registry.tiers) {
  const rel = tier.base + (tier.manifest.file || "model.onnx");
  const dest = join(assets, rel);
  if (withModels) {
    const url = "https://tilawa.dev/v3/" + rel;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} عند تنزيل ${url}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const sha = createHash("sha256").update(bytes).digest("hex");
    if (bytes.length !== tier.bytes || sha !== tier.sha256) throw new Error(`بصمة النموذج لا تطابق السجل: ${rel}`);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, bytes);
  }
  models.push({ tier: tier.tier, id: tier.id, bytes: tier.bytes, present: existsSync(dest) });
}

// 3ب) توقيت كلمات القراء (في البناء الآلي فقط)
let timings = [];
if (withTimings) {
  const { buildTimings } = await import("./build_timings.mjs");
  try { timings = await buildTimings(root, join(out, "timings")); }
  catch (e) { console.log("تنبيه: تعذر بناء ملفات التوقيت، وسيعمل التنبيه المسموع دون صوت القارئ للكلمات:", e.message); }
}

// 4) ختم الإصدار في الملفات التي تذكره
for (const f of ["index.html", "app.js", "sw.js"]) {
  const p = join(out, f);
  await writeFile(p, (await readFile(p, "utf8")).replaceAll("__BUILD__", buildId));
}
await writeFile(join(out, "build.json"), JSON.stringify({ build: buildId, app: appVersion, sdk: sdkVersion, ort: ortVersion, models, timings }, null, 1));
await writeFile(join(out, ".nojekyll"), "");

let total = 0;
async function size(dir) { for (const e of await readdir(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) await size(p); else total += (await stat(p)).size; } }
await size(out);
console.log(`بُني الإصدار ${buildId} · المحرك ${sdkVersion} · ONNX Runtime ${ortVersion} · النماذج: ${models.map((m) => m.tier + (m.present ? " ✓" : " ✗")).join("، ")} · الحجم ${(total / 1e6).toFixed(1)} م.ب`);
