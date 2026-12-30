"""Real app screens for the store pictures. Needs the app on this computer (dotnet run, http://localhost:5295).
python tools/store/shots.py sk     one language: sk, en or de. Saved to tools/store/raw (not in git)."""
import datetime as dt, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chrome import Chrome
HERE = os.path.dirname(os.path.abspath(__file__)); RAW = os.path.join(HERE, 'raw'); os.makedirs(RAW, exist_ok=True)
LANG = sys.argv[1]
HOME = {'sk': ('BTS,VIE', 'EUR'), 'en': ('STN,LTN', 'GBP'), 'de': ('CGN,DTM', 'EUR')}[LANG]
BASE = 'http://localhost:5295/'
q = f'?from={HOME[0]}&lang={LANG}&currency={HOME[1]}&trip=return&when=3&app=android'   # as inside the Play app, which does not sell Premium
c = Chrome({'sk': 9331, 'en': 9332, 'de': 9333}[LANG]); c.size(400, 760, 3, True)
def keep(name):
    time.sleep(1.2)
    if not c.until("[...document.images].filter(i => { const b = i.getBoundingClientRect(); return b.bottom > 0 && b.top < innerHeight && b.width; }).every(i => i.complete)", 40): print('PICTURES MISSING', name)
    time.sleep(1); c.shot(os.path.join(RAW, f'{LANG}-{name}.png')); print(LANG, name, flush=True)
def to(sel, gap=78): c.js(f"scrollTo(0, scrollY + document.querySelector('{sel}').getBoundingClientRect().top - {gap}); 1")
def ready(wait=100):
    ok = c.until("status === 'ready' && places.length > 5 && !!map", wait); c.until("$('progress').hidden", 60); time.sleep(3)
    print(LANG, 'ready', ok, c.js("places.length + ' places, ' + status"), flush=True)
c.go(BASE + 'privacy.html'); c.js("localStorage.clear(); localStorage.setItem('ss9-welcomed','true'); localStorage.setItem('ss6-consent', JSON.stringify('no')); localStorage.setItem('ss10-install','1')")
print(c.js("Object.entries(localStorage).join(' | ')"))
try:
    c.go(BASE + q + '&nights=2-5'); ready()
    c.js("$('offer').hidden = true; $('cookies').hidden = true; 1")
    keep('list')
    c.js("document.body.classList.add('wide'); map.invalidateSize(); map.setView([42.5, 13], 5, {animate:false}); 1"); time.sleep(5); keep('map5')
    c.js("document.body.classList.remove('wide'); map.invalidateSize(); 1")
    c.js("[...document.querySelectorAll('#themes button')][0].click(); 1"); time.sleep(3); to('#list li', 74); keep('tips2')
    c.go(BASE + q + '&nights=2-2&outDays=5&backDays=7'); ready(); to('#list li', 66); c.js("$('viewSwitch').style.display='none'; 1"); keep('weekend')
    c.js("openDetail(places.filter(p => p.fares[0].back)[2].fares[0]); 1"); time.sleep(9); keep('trip'); c.js("document.querySelectorAll('#detail .year').forEach(e => e.remove()); 1"); c.js("const g=[...document.querySelectorAll('#detail *')].find(e => /^(BTS|VIE|STN|LTN|CGN|DTM) →/.test(e.textContent.trim()) && e.tagName==='BUTTON'); scrollTo(0, scrollY + g.getBoundingClientRect().top - 84); 1"); keep('trip2')
finally: c.close()
