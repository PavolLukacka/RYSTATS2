"""Store pictures from the real screens that shots.py saved: six per language (1080 x 1920) and the banner (1024 x 500).
python tools/store/store.py     writes android/store/<lang>-1.png ... and feature-<lang>.png"""
import base64, io, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chrome import Chrome
HERE = os.path.dirname(os.path.abspath(__file__)); RAW = os.path.join(HERE, 'raw'); OUT = os.path.join(HERE, '..', '..', 'android', 'store')
DUSK, MINT, LILAC, INDIGO, SAND = ('#25224f', '#fff', '#cfcdf0'), ('#a5eccb', '#1d1b3a', '#1d4a3b'), ('#dedbfb', '#1d1b3a', '#4b4777'), ('#4337b4', '#fff', '#dcd9ff'), ('#ffdd86', '#1d1b3a', '#57461a')
# screen, colours, how far the screen is moved up (px of the screen, so its dull top is not shown)
SLIDES = [('map5', DUSK, 0), ('weekend', MINT, 0), ('tips2', LILAC, 0), ('trip2', INDIGO, 0), ('trip', SAND, 0), ('list', DUSK, 0)]
TEXT = {
    'sk': [('Kam sa dá letieť a za koľko', 'Ryanair a Wizz Air na jednej mape'), ('V piatok tam, v nedeľu späť', 'Víkendy podľa ceny'), ('Neviete kam? Tu sú tri tipy', 'Podľa ceny, počasia a časov letov'),
           ('Ktorý deň je najlacnejší', 'Kalendár cien po bezplatnom prihlásení'), ('Koľko času vám ostane na mieste', 'Lety, počasie aj hodiny v cieli'), ('Dve letiská, jedno hľadanie', 'Z Bratislavy aj z Viedne naraz')],
    'en': [('Where you can fly, and for how much', 'Ryanair and Wizz Air on one map'), ('Out on Friday, home on Sunday', 'Weekends sorted by price'), ('Can’t decide? Here are three ideas', 'Picked by price, weather and flight times'),
           ('See which day is cheapest', 'Fare calendar with a free sign-in'), ('How long you’ll have there', 'Flights, weather and hours in town'), ('Two airports, one search', 'Stansted and Luton at the same time')],
    'de': [('Wohin geht’s und für wie viel?', 'Ryanair und Wizz Air auf einer Karte'), ('Freitag hin, Sonntag zurück', 'Wochenenden nach Preis'), ('Kein Ziel? Hier sind drei Ideen', 'Nach Preis, Wetter und Flugzeiten'),
           ('Welcher Tag am günstigsten ist', 'Preiskalender nach kostenloser Anmeldung'), ('Wie viel Zeit dir vor Ort bleibt', 'Flüge, Wetter und Stunden am Ziel'), ('Zwei Flughäfen, eine Suche', 'Ab Köln und Dortmund gleichzeitig')]}
data = lambda p, kind: f'data:{kind};base64,' + base64.b64encode(open(p, 'rb').read()).decode()
FONT = data(os.path.join(HERE, '..', 'social', 'Figtree.ttf'), 'font/ttf'); LOGO = data(os.path.join(HERE, '..', '..', 'SocialStrats', 'SocialStrats', 'wwwroot', 'logo.svg'), 'image/svg+xml')
CSS = f'<!DOCTYPE html><meta charset="utf-8"><style>@font-face{{font-family:F;src:url({FONT});font-weight:300 900}}*{{margin:0;box-sizing:border-box}}body{{font-family:F;overflow:hidden;position:relative}}h1{{font-weight:800;letter-spacing:-.035em;line-height:1.02;text-wrap:balance}}</style>'
def slide(lang, i):
    name, (back, ink, soft), up = SLIDES[i]; head, sub = TEXT[lang][i]
    return CSS + f'''<body style="width:1080px;height:1920px;background:{back};color:{ink};padding:84px 64px 0">
<h1 style="font-size:112px">{head}</h1><p style="font-size:42px;font-weight:500;color:{soft};margin-top:26px;letter-spacing:-.01em">{sub}</p>
<div style="position:absolute;left:52px;right:52px;top:478px;bottom:-60px;border-radius:64px;overflow:hidden;border:12px solid #1d1b3a;background:#fff"><img src="{data(os.path.join(RAW, f'{lang}-{name}.png'), 'image/png')}" style="width:100%;display:block;margin-top:-{up}px"></div>'''
def banner(lang):
    head = TEXT[lang][0][0]
    return CSS + f'''<body style="width:1024px;height:500px;background:#25224f;color:#fff"><div style="position:absolute;left:52px;top:0;bottom:0;width:480px;display:flex;flex-direction:column;justify-content:center;gap:26px"><img src="{LOGO}" width="72"><h1 style="font-size:60px">{head}</h1></div>
<div style="position:absolute;right:0;top:0;bottom:0;width:440px;overflow:hidden"><img src="{data(os.path.join(RAW, f'{lang}-map5.png'), 'image/png')}" style="width:560px;position:absolute;left:-60px;top:-96px"></div>'''
if __name__ == '__main__':
    c = Chrome(9350)
    try:
        for lang in sys.argv[1:] or TEXT:
            for i in range(len(SLIDES) + 1):
                last = i == len(SLIDES); w, h = (1024, 500) if last else (1080, 1920); page = os.path.join(RAW, 'page.html')
                io.open(page, 'w', encoding='utf-8').write(banner(lang) if last else slide(lang, i)); c.size(w, h); c.go('file:///' + os.path.abspath(page).replace('\\', '/')); c.js('Promise.all([document.fonts.load("800 50px F"),...[...document.images].map(i=>i.decode())]).then(()=>1)')
                if not last and c.js("document.querySelector('p').getBoundingClientRect().bottom") > 462: print('Text too long:', lang, i + 1)
                c.shot(os.path.join(OUT, f'feature-{lang}.png' if last else f'{lang}-{i + 1}.png'))
            print(lang)
    finally: c.close()
