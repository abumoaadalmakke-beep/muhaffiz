// وصلة المحرك القرآني (tilawa): يعمل على الجهاز، والصوت لا يغادره.
// تُحزَّم هذه الوحدة في web/engine.js وتُحمَّل عند الحاجة من app.js.
import { createTilawa, prepareMicrophone } from "@tilawa/core/web";
import { SDK_VERSION } from "@tilawa/core";

// ملفات المحرك (النموذج والمرجع وملفات التشغيل) تُخدَم من موقعنا نفسه، لا من موقع أصحابه.
const ASSET_BASE = new URL("tilawa/v3/", document.baseURI).href;

let tilawa = null;
let loading = null;
let loadedTier = null;

/** يحمّل المحرك مرة واحدة (النموذج يُحفظ في المتصفح بعد أول تحميل). */
export function load(opts = {}) {
  const tier = opts.tier || "auto";
  if (tilawa && loadedTier === tier) return Promise.resolve(tilawa);
  if (loading) return loading;
  const old = tilawa;
  tilawa = null;
  loading = (old ? old.dispose().catch(() => {}) : Promise.resolve())
    .then(() => createTilawa({ assetBase: ASSET_BASE, tier, telemetry: false, onProgress: opts.onProgress }))
    .then((t) => { tilawa = t; loadedTier = tier; return t; })
    .finally(() => { loading = null; });
  return loading;
}

/** يُستدعى مباشرة داخل معالج الضغط قبل أي انتظار، لتهيئة الميكروفون. */
export function prepare() {
  return prepareMicrophone();
}

/**
 * يبدأ جلسة تسميع لمقدار محدد من سورة واحدة ويفتح الميكروفون.
 * o: { surah, fromAyah, toAyah, policy, tier, prepared, onProgress, onEvent, onLevel, onError }
 */
export async function start(o) {
  let t;
  try {
    t = await load({ tier: o.tier, onProgress: o.onProgress });
  } catch (e) {
    if (o.prepared) o.prepared.release();
    throw e;
  }
  const session = t.startMemorization({ surah: o.surah, fromAyah: o.fromAyah, toAyah: o.toAyah }, o.policy);
  const off = session.subscribe((e) => { try { o.onEvent(e); } catch (err) { console.error(err); } });
  let mic;
  try {
    mic = await t.listen(session, { prepared: o.prepared, onLevel: o.onLevel, onError: o.onError });
  } catch (e) {
    try { off && off(); session.dispose(); } catch (_) {}
    throw e;
  }
  let stopped = null;
  return {
    sampleRate: mic.sampleRate,
    /** يكتم دخل الميكروفون (يصل المحركَ صمتٌ) دون إنهاء الجلسة؛ يُستعمل أثناء إسماع صوت القارئ. */
    canMute: !!o.prepared,
    mute(on) {
      if (!o.prepared) return Promise.resolve(false);
      return o.prepared.stream.then((st) => { st.getAudioTracks().forEach((t) => { t.enabled = !on; }); return true; }, () => false);
    },
    /** يوقف الميكروفون وينهي الجلسة؛ تصل قبل تمامه أحكام الأخطاء المعلّقة. */
    stop() {
      if (!stopped) stopped = mic.stop().catch(() => {}).then(() => { try { session.dispose(); } catch (_) {} });
      return stopped;
    },
  };
}

export function info() {
  return tilawa ? { ...tilawa.model, sdk: SDK_VERSION } : { sdk: SDK_VERSION };
}
