#!/usr/bin/env python3
"""يبني ملف بيانات المصحف للنسخة التجريبية من مصدر موثق ويختبر سلامته.

المصدر: بيانات مجمع الملك فهد لطباعة المصحف الشريف، حفص، الإصدار 18
(hafsData_v18.json). لا يُكتب أي نص قرآني يدويًا في هذا الملف.

المخرجات (في مجلد app):
  quran.json : مصفوفة، سجل لكل آية في سطر:
               [سورة، آية، صفحة، جزء، "كلمات الرسم العثماني", "مفاتيح المطابقة"]
  suras.js   : أسماء السور وعدد آياتها
"""
import json, re, sys, unicodedata, hashlib, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "data/source/hafsData_v18.json"
REF = ROOT / "node_modules/@tilawa/core/assets/ref-v3.json"
OUT = ROOT / "web"
OUT.mkdir(exist_ok=True)

LETTER = re.compile("[ء-يٱ-ۓ]")
DIGITS = re.compile("[٠-٩]+")


def norm(s: str) -> str:
    """مفتاح المطابقة: حروف مجردة موحّدة (يطابق normalize في matcher.js)."""
    s = s.replace("ٰ", "")            # الألف الخنجرية
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = s.replace("ـ", "")            # التطويل
    s = re.sub("[أإآٱ]", "ا", s)   # أ إ آ ٱ -> ا
    s = s.replace("ى", "ي")      # ى -> ي
    s = s.replace("ة", "ه")      # ة -> ه
    s = s.replace("ؤ", "و")      # ؤ -> و
    s = s.replace("ئ", "ي")      # ئ -> ي
    s = s.replace("ء", "")            # ء
    return "".join(c for c in s if "ء" <= c <= "ي")


def skel_uth(w: str) -> str:
    """هيكل الكلمة العثمانية للمحاذاة فقط (الألف الخنجرية تُعد ألفًا)."""
    w = w.replace(chr(0x640), "")   # التطويل
    w = w.replace("ٰ", "ا")
    w = "".join(c for c in w if not unicodedata.combining(c))
    w = re.sub("[أإآٱ]", "ا", w)
    w = w.replace("ى", "ي").replace("ة", "ه")
    w = w.replace("ؤ", "و").replace("ئ", "ي").replace("ء", "")
    return "".join(c for c in w if "ء" <= c <= "ي")


def lev(a, b):
    if a == b:
        return 0
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def sim(a, b):
    m = max(len(a), len(b))
    return 1.0 if m == 0 else 1 - lev(a, b) / m


def align(uth, em):
    """يقابل كل كلمة عثمانية بكلمة إملائية أو كلمتين (مثل: هَٰٓأَنتُمۡ ↔ ها أنتم)."""
    n, m = len(uth), len(em)
    if n == m:
        return [[e] for e in em]
    INF = 1e9
    su = [skel_uth(w) for w in uth]
    ne = [norm(e) for e in em]
    dp = [[INF] * (m + 1) for _ in range(n + 1)]
    bk = [[0] * (m + 1) for _ in range(n + 1)]
    dp[0][0] = 0
    for i in range(n):
        for j in range(m + 1):
            if dp[i][j] >= INF:
                continue
            for k in (1, 2, 3):
                if j + k > m:
                    break
                c = dp[i][j] + (1 - sim(su[i], "".join(ne[j:j + k]))) + 0.01 * (k - 1)
                if c < dp[i + 1][j + k]:
                    dp[i + 1][j + k] = c
                    bk[i + 1][j + k] = k
    if dp[n][m] >= INF:
        raise ValueError("تعذرت المحاذاة")
    res, j = [], m
    for i in range(n, 0, -1):
        k = bk[i][j]
        res.append(em[j - k:j])
        j -= k
    return res[::-1]


def main():
    raw = SRC.read_bytes()
    data = json.loads(raw.decode("utf-8-sig"))
    records, suras = [], {}
    low = []
    total_words = 0
    for r in data:
        toks = r["aya_text"].replace(" ", " ").split()
        assert DIGITS.fullmatch(toks[-1]), ("آية بلا رقم ختامي", r["id"])
        toks = toks[:-1]
        words, prefix = [], ""
        for t in toks:
            if LETTER.search(t):
                words.append(prefix + t)
                prefix = ""
            else:                       # علامة ربع الحزب ۞ تُلحق بالكلمة التالية
                prefix += t + " "
        assert not prefix
        em = r["aya_text_emlaey"].split()
        groups = align([w.split(" ")[-1] for w in words], em)
        keys = [norm("".join(g)) for g in groups]
        assert len(keys) == len(words) and all(keys), (r["sora"], r["aya_no"])
        for w, k in zip(words, keys):
            s_ = sim(skel_uth(w.split(" ")[-1]), k)
            if s_ < 0.5:
                low.append((round(s_, 2), r["sora"], r["aya_no"], w, k))
        total_words += len(words)
        records.append([r["sora"], r["aya_no"], r["page"], r["jozz"], " ".join(words), " ".join(keys)])
        name = unicodedata.normalize("NFC", r["sora_name_ar"])
        suras.setdefault(r["sora"], [name, 0])
        suras[r["sora"]][1] += 1

    # ---------- اختبار السلامة ----------
    errors = []
    if len(records) != 6236:
        errors.append(f"عدد الآيات {len(records)} وليس 6236")
    if len(suras) != 114:
        errors.append(f"عدد السور {len(suras)} وليس 114")
    if max(r[2] for r in records) != 604:
        errors.append("عدد الصفحات ليس 604")
    if max(r[3] for r in records) != 30:
        errors.append("عدد الأجزاء ليس 30")
    for s in range(1, 115):
        ay = [r[1] for r in records if r[0] == s]
        if ay != list(range(1, len(ay) + 1)):
            errors.append(f"ترقيم آيات السورة {s} غير متصل")
    # مقابلة بمصدر ثانٍ مستقل (نص تنزيل العثماني، كما في مرجع tilawa)
    ref_note = "لم يُجرَ"
    wordmap = {}
    if REF.exists():
        ref = json.loads(REF.read_text(encoding="utf-8"))["ayahs"]
        if len(ref) != len(records):
            errors.append(f"المصدر الثاني فيه {len(ref)} آية")
        else:
            cnt_diff, key_diff = 0, 0
            for a, b in zip(records, ref):
                if (a[0], a[1]) != (b["s"], b["a"]):
                    errors.append(f"اختلاف ترتيب عند {a[0]}:{a[1]}")
                    break
                if len(a[4].split(" ")) != len(b["w"]):
                    cnt_diff += 1
                    # خريطة: رقم الكلمة في مرجع المحرك -> رقمها في نص المجمع
                    groups = align([w.split(chr(160))[-1] for w in a[4].split(" ")], b["w"])
                    m = []
                    for k, g in enumerate(groups):
                        m += [k] * len(g)
                    assert len(m) == len(b["w"])
                    wordmap[f"{a[0]}:{a[1]}"] = m
                if sim(skel_uth(a[4].replace("۞ ", "")), skel_uth(" ".join(b["w"]))) < 0.9:
                    key_diff += 1
            ref_note = (f"طابق ترتيب السور والآيات كلها؛ آيات يختلف فيها تقسيم الكلمات: {cnt_diff}؛ "
                        f"آيات يقل تشابه هيكلها عن 90%: {key_diff}")
            if key_diff:
                errors.append(f"{key_diff} آية يخالف هيكلها المصدر الثاني")

    with open(OUT / "quran.json", "w", encoding="utf-8") as f:
        f.write("[\n")
        f.write(",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in records))
        f.write("\n]\n")
    with open(OUT / "suras.js", "w", encoding="utf-8") as f:
        f.write("// أسماء السور وعدد آياتها، مولَّدة من بيانات مجمع الملك فهد (حفص، الإصدار 18)\n")
        f.write("window.SURAS=" + json.dumps([suras[s] for s in range(1, 115)], ensure_ascii=False, separators=(",", ":")) + ";\n")
        f.write("// الآيات التي يختلف فيها تقسيم الكلمات بين مرجع محرك التلاوة ونص المجمع\n")
        f.write("window.WORDMAP=" + json.dumps(wordmap, separators=(",", ":")) + ";\n")

    print("المصدر:", SRC.name, "sha256", hashlib.sha256(raw).hexdigest()[:16])
    print("الآيات:", len(records), "| السور:", len(suras), "| الكلمات (بحسب المصدر):", total_words)
    print("المقابلة بالمصدر الثاني:", ref_note)
    print("كلمات ضعيفة التشابه بين الرسمين (للمراجعة):", len(low))
    for x in sorted(low)[:12]:
        print("   ", x)
    if errors:
        print("فشل اختبار السلامة:")
        for e in errors:
            print("  -", e)
        sys.exit(1)
    print("نجح اختبار السلامة")


if __name__ == "__main__":
    main()
