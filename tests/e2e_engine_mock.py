# اختبار ربط المحرك بواجهة «المحفّظ» بمحرك بديل يُصدر الأحداث نفسها (موضع، خطأ مشتبه، مؤكد، مصحَّح).
# لا يختبر دقة المحرك الحقيقي؛ يختبر تصرف الواجهة عند كل حدث.
import json, sys, subprocess, time, os
from playwright.sync_api import sync_playwright
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
srv=subprocess.Popen([sys.executable,'-m','http.server','8766','--directory',os.path.join(ROOT,'dist')],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
MOCK="""
export function prepare(){ return { release(){} }; }
export function load(){ return Promise.resolve({}); }
export function info(){ return { id:'mock', tier:'lite', sdk:'mock' }; }
export async function start(o){ window.__eng=o; window.__starts=(window.__starts||0)+1;
  return { stop(){ window.__stops=(window.__stops||0)+1; return Promise.resolve(); } }; }
"""
fails=[]; errs=[]
def check(name, cond, info=''):
    print(('  ✓ ' if cond else '  ✗ ')+name, info if not cond else '')
    if not cond: fails.append(name)
try:
  with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx=b.new_context(viewport={'width':412,'height':915}, service_workers='block')
    pg=ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.route('**/engine.js', lambda r: r.fulfill(body=MOCK, content_type='text/javascript'))
    pg.goto('http://localhost:8766/index.html'); pg.wait_for_selector('#start:not([disabled])')
    pg.wait_for_function("!document.getElementById('in-mic').disabled", timeout=8000)
    check('الميكروفون يصير الخيار الافتراضي عند توفر المحرك', pg.is_checked('#in-mic'))
    pg.click('text=الفاتحة'); pg.click('#start'); pg.wait_for_function("window.__eng && document.getElementById('status').textContent.indexOf('أستمع')>=0")
    eng=lambda js: pg.evaluate("(()=>{const E=window.__eng;"+js+"})()")
    pos=lambda s,a,w,es=None,ea=None,ew=None: eng(f"E.onEvent({{type:'position',v:1,state:'locked',observed:[{{word:{{surah:{s},ayah:{a},word:{w}}}}}],expected:{json.dumps({'surah':es,'ayah':ea,'word':ew}) if es else 'null'}}})")
    chk=lambda id,state,cls,s,a,w,obs='': eng(f"E.onEvent({{type:'checker',v:1,id:'{id}',state:'{state}',errorClass:'{cls}',location:{{surah:{s},ayah:{a},word:{w}}},observed:'{obs}',confidence:0.9}})")
    okc=lambda: pg.locator('#mushaf .w.rv').count()
    a=pg.evaluate("window.__eng"); check('المقدار المرسل للمحرك', (a['surah'],a['fromAyah'],a['toAyah'])==(1,1,7), a)
    check('سياسة التأكيد الفوري', a['policy']['confirm']=={'after':'next-word'}, a['policy'])
    for w in (1,2,3,4): pos(1,1,w,1,1,w+1 if w<4 else None)
    check('تظهر الكلمات مع التلاوة', okc()==4, okc())
    pos(1,2,1,1,2,2); pos(1,2,2,1,2,3)
    chk('c1','suspected','wrong_word',1,2,2); check('المشتبه لا يوقف', pg.is_hidden('#sheet'))
    pos(1,2,3,1,2,4); chk('c1','confirmed','wrong_word',1,2,2,'لiلAhi')
    check('الخطأ المؤكد يفتح ورقة التصحيح', pg.is_visible('#sheet') and 'أخطأت في كلمة' in pg.inner_text('#sheetTitle'))
    check('المسموع يُكتب بحروف وحركات', 'لِ' in pg.inner_text('#sheet'), pg.inner_text('#sheet')[:80])
    check('المحرك يبقى مستمعًا أثناء الورقة', pg.evaluate("window.__stops||0")==0)
    pos(1,2,1,1,2,2); pos(1,2,2,1,2,3); pg.wait_for_timeout(100)
    check('إعادة الكلمة صحيحة تغلق الورقة', pg.is_hidden('#sheet'))
    check('الكلمة المصحَّحة تُعلَّم', pg.locator('#mushaf .w.fx').count()==1)
    chk('c2','suspected','wrong_word',1,2,3); chk('c2','resolved','wrong_word',1,2,3)
    check('تصحيح الحافظ لنفسه لا يُعد خطأ', pg.is_hidden('#sheet') and pg.inner_text('#sErr')=='خطأ واحد', pg.inner_text('#sErr'))
    pos(1,2,3,1,2,4); pos(1,2,4,1,3,1); pos(1,3,2,1,4,1)
    chk('c3','confirmed','omitted_word',1,3,1)
    check('الإسقاط يفتح ورقة', pg.is_visible('#sheet') and 'أسقطت' in pg.inner_text('#sheetTitle'))
    pg.click('#sheet >> text=ليس خطأً'); check('«ليس خطأً» يحذف التنبيه', pg.is_hidden('#sheet') and pg.inner_text('#sErr')=='خطأ واحد')
    chk('c4','confirmed','short_vowel',1,3,2,'رaحIمu')
    check('ملاحظة النطق لا توقف', pg.is_hidden('#sheet') and pg.is_visible('#sNote'))
    n={4:3,5:4,6:3,7:9}
    for ay in (4,5,6,7):
        for w in range(1,n[ay]+1): pos(1,ay,w)
    pg.wait_for_selector('#summary:not([hidden])', timeout=6000)
    check('ينتهي المقدار تلقائيًا بعد آخر كلمة', 'خلاصة' in pg.inner_text('#summary'))
    check('يُوقَف الميكروفون عند النهاية', pg.evaluate("window.__stops||0")>=1)
    st=json.loads(pg.evaluate("localStorage.getItem('muhaffiz.v1')"))['items']
    check('الخطأ محفوظ في السجل والمحذوف ليس فيه', 'm-1-2' in st and [e['t'] for e in st.get('m-1-3',{'ev':[]})['ev']]==['h'], {k:[e['t'] for e in v['ev']] for k,v in st.items()})
    # مقدار يمتد على أكثر من سورة: ينتقل المحرك إلى السورة التالية
    pg.click('text=جلسة جديدة'); pg.click('#sc-page + label'); pg.fill('#page','604'); pg.click('#start')
    pg.wait_for_function("window.__eng && window.__eng.surah===112")
    s0=pg.evaluate("window.__starts")
    for ay,cnt in ((1,4),(2,2),(3,4),(4,5)):
        for w in range(1,cnt+1): pos(112,ay,w)
    pg.wait_for_function("window.__eng.surah===113", timeout=6000)
    check('ينتقل إلى السورة التالية', pg.evaluate("window.__starts")==s0+1 and pg.evaluate("window.__eng.fromAyah")==1)
    pg.click('#bPause'); check('الإيقاف المؤقت يوقف الميكروفون', pg.inner_text('#bPause')=='متابعة')
    pg.click('#bPause'); pg.wait_for_function("document.getElementById('status').textContent.indexOf('أستمع')>=0"); check('المتابعة تفتح جلسة جديدة من موضعها', pg.evaluate("window.__eng.surah")==113)
    pg.click('#bEnd'); pg.wait_for_selector('#summary:not([hidden])')
    b.close()
finally:
    srv.terminate()
print('أخطاء الصفحة:', errs or 'لا شيء')
print('فشل: '+'، '.join(fails) if fails else 'نجحت اختبارات ربط المحرك كلها')
sys.exit(1 if fails or errs else 0)
