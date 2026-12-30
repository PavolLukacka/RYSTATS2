"""Writes the pages for search engines: cheap flights from the airports in SLUG in three languages, and sitemap.xml.
Run it again now and then (python tools/pages.py), commit and publish, so the prices and dates on them stay recent.
With --home it only writes the Slovak and German home pages from index.html, without asking anybody; publish-page.sh checks they are current.
It asks our own price server a few questions, one search per airline and airport, the same as one visitor does."""
import concurrent.futures as cf, datetime as dt, html, io, json, math, os, re, sys, unicodedata, urllib.request

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'SocialStrats', 'SocialStrats', 'wwwroot')
API = 'https://socialstrats-api.onrender.com/api/'
SITE = 'https://socialstrats.com/'
TODAY = dt.date.today()
START, END = TODAY + dt.timedelta(1), TODAY + dt.timedelta(91)
LANGS = ['sk', 'en', 'de']
HOME = {'sk': 'mapa-letov', 'en': '', 'de': 'flugkarte'}
SLUG = {
    'BTS': {'sk': 'lacne-letenky-z-bratislavy', 'en': 'cheap-flights-from-bratislava', 'de': 'billigfluege-ab-bratislava'},
    'VIE': {'sk': 'lacne-letenky-z-viedne', 'en': 'cheap-flights-from-vienna', 'de': 'billigfluege-ab-wien'},
    'BUD': {'sk': 'lacne-letenky-z-budapesti', 'en': 'cheap-flights-from-budapest', 'de': 'billigfluege-ab-budapest'},
    'KSC': {'sk': 'lacne-letenky-z-kosic', 'en': 'cheap-flights-from-kosice', 'de': 'billigfluege-ab-kosice'},
    'PRG': {'sk': 'lacne-letenky-z-prahy', 'en': 'cheap-flights-from-prague', 'de': 'billigfluege-ab-prag'},
    'KRK': {'sk': 'lacne-letenky-z-krakova', 'en': 'cheap-flights-from-krakow', 'de': 'billigfluege-ab-krakau'},
}
FROM = {'BTS': {'sk': 'z Bratislavy', 'en': 'from Bratislava', 'de': 'ab Bratislava'},
        'VIE': {'sk': 'z Viedne', 'en': 'from Vienna', 'de': 'ab Wien'},
        'BUD': {'sk': 'z Budapešti', 'en': 'from Budapest', 'de': 'ab Budapest'},
        'KSC': {'sk': 'z Košíc', 'en': 'from Košice', 'de': 'ab Košice'},
        'PRG': {'sk': 'z Prahy', 'en': 'from Prague', 'de': 'ab Prag'},
        'KRK': {'sk': 'z Krakova', 'en': 'from Krakow', 'de': 'ab Krakau'}}
LAND = {  # code: sk, en, de
    'AE': 'Spojené arabské emiráty|United Arab Emirates|Vereinigte Arabische Emirate', 'AL': 'Albánsko|Albania|Albanien', 'AM': 'Arménsko|Armenia|Armenien',
    'AT': 'Rakúsko|Austria|Österreich', 'AZ': 'Azerbajdžan|Azerbaijan|Aserbaidschan', 'BA': 'Bosna a Hercegovina|Bosnia and Herzegovina|Bosnien und Herzegowina',
    'BE': 'Belgicko|Belgium|Belgien', 'BG': 'Bulharsko|Bulgaria|Bulgarien', 'CH': 'Švajčiarsko|Switzerland|Schweiz', 'CY': 'Cyprus|Cyprus|Zypern',
    'CZ': 'Česko|Czechia|Tschechien', 'DE': 'Nemecko|Germany|Deutschland', 'DK': 'Dánsko|Denmark|Dänemark', 'EE': 'Estónsko|Estonia|Estland',
    'EG': 'Egypt|Egypt|Ägypten', 'ES': 'Španielsko|Spain|Spanien', 'FI': 'Fínsko|Finland|Finnland', 'FR': 'Francúzsko|France|Frankreich',
    'GB': 'Spojené kráľovstvo|United Kingdom|Vereinigtes Königreich', 'GE': 'Gruzínsko|Georgia|Georgien', 'GR': 'Grécko|Greece|Griechenland',
    'HR': 'Chorvátsko|Croatia|Kroatien', 'HU': 'Maďarsko|Hungary|Ungarn', 'IE': 'Írsko|Ireland|Irland', 'IL': 'Izrael|Israel|Israel', 'IS': 'Island|Iceland|Island',
    'IT': 'Taliansko|Italy|Italien', 'JO': 'Jordánsko|Jordan|Jordanien', 'LT': 'Litva|Lithuania|Litauen', 'LU': 'Luxembursko|Luxembourg|Luxemburg',
    'LV': 'Lotyšsko|Latvia|Lettland', 'MA': 'Maroko|Morocco|Marokko', 'MD': 'Moldavsko|Moldova|Moldau', 'ME': 'Čierna Hora|Montenegro|Montenegro',
    'MK': 'Severné Macedónsko|North Macedonia|Nordmazedonien', 'MT': 'Malta|Malta|Malta', 'NL': 'Holandsko|Netherlands|Niederlande', 'NO': 'Nórsko|Norway|Norwegen',
    'PL': 'Poľsko|Poland|Polen', 'PT': 'Portugalsko|Portugal|Portugal', 'RO': 'Rumunsko|Romania|Rumänien', 'RS': 'Srbsko|Serbia|Serbien',
    'SA': 'Saudská Arábia|Saudi Arabia|Saudi-Arabien', 'SE': 'Švédsko|Sweden|Schweden', 'SI': 'Slovinsko|Slovenia|Slowenien', 'SK': 'Slovensko|Slovakia|Slowakei',
    'TR': 'Turecko|Turkey|Türkei', 'XK': 'Kosovo|Kosovo|Kosovo'}
MONTHS = {'sk': 'januára februára marca apríla mája júna júla augusta septembra októbra novembra decembra'.split(),
          'en': 'January February March April May June July August September October November December'.split(),
          'de': 'Januar Februar März April Mai Juni Juli August September Oktober November Dezember'.split()}
AIRLINE = {'FR': 'Ryanair', 'W6': 'Wizz Air'}
T = {
    'sk': dict(
        title='Lacné letenky {f} od {p} | SocialStrats', h1='Lacné letenky {f}',
        desc='Spiatočné letenky {f} už od {p}. {n} miest, {a}. Pozrite si ceny a termíny a nájdite najlacnejší let na mape.',
        intro='Na obdobie od {s} do {e} sme {f} našli priame spiatočné lety na {n} miest. Lieta tam {a}. Najlacnejšia letenka stála {t} <b>{p}</b>: {c}, {d}, {air}.',
        cta='Zobraziť dnešné ceny na mape', best='Najlacnejšie spiatočné letenky', bestText='Ceny za jedného dospelého tam aj späť, na 2 až 7 nocí, zistené {t}. Kliknutím na miesto otvoríte aktuálnu cenu.',
        head=['Kam', 'Kedy', 'Dopravca', 'Cena'], warm='Kde je v zime teplo', warmText='Zvyčajná denná teplota vo februári, od najteplejšieho miesta.',
        all='Všetky miesta podľa krajín', allText='Priame lety {f}. Niektoré miesta majú lety len časť roka.',
        near='Oplatí sa letieť odinakiaľ?', nearText='Letiská sú od seba vzdušnou čiarou {km} km. Z {both} miest, na ktoré sme našli cenu z oboch letísk, je odtiaľ lacnejších {less}.', nearBest='Najväčší rozdiel: {c}, {p1} namiesto {p2}.',
        nearLink='Porovnať obe letiská na mape', nearPage='Letenky {f}', tips='Ako zaplatiť menej',
        tipsText=['Skúste viac termínov. Tá istá trasa môže v iný deň stáť niekoľkonásobne menej.', 'Na mape zadajte až štyri letiská naraz. Vrátiť sa môžete aj na iné, než z ktorého odletíte.', 'V cene je len malá batožina. Väčší kufor, výber sedadla a prednostný nástup si dopravcovia účtujú zvlášť.'],
        foot='SocialStrats nepatrí Ryanairu ani Wizz Airu. Ceny sú z ich verejných stránok a menia sa. Konečnú cenu uvidíte pri rezervácii.', privacy='Súkromie', other='V iných jazykoch', and_=' a ', deg='{n} °C'),
    'en': dict(
        title='Cheap flights {f} from {p} | SocialStrats', h1='Cheap flights {f}',
        desc='Return flights {f} for as little as {p}. {n} places with {a}. See prices and dates, and find the cheapest flight on a map.',
        intro='We found direct return flights {f} to {n} places between {s} and {e}, with {a}. On {t} the cheapest one cost <b>{p}</b>: {c}, {d}, {air}.',
        cta='See today’s prices on the map', best='Cheapest return flights', bestText='Prices for one adult, there and back, staying 2 to 7 nights, found on {t}. Select a place to open its current price.',
        head=['Where', 'When', 'Airline', 'Price'], warm='Where it is warm in winter', warmText='The usual daytime temperature in February, warmest first.',
        all='All places by country', allText='Direct flights {f}. Some places have flights only part of the year.',
        near='Is another airport cheaper?', nearText='The airports are {km} km apart in a straight line. We found prices from both airports for {both} places, and {less} of them are cheaper from there.', nearBest='Biggest difference: {c}, {p1} instead of {p2}.',
        nearLink='Compare both airports on the map', nearPage='Flights {f}', tips='How to pay less',
        tipsText=['Try more dates. The same route can cost several times less on another day.', 'Enter up to four airports on the map. You can also land at a different one than you left from.', 'The price includes only a small bag. Airlines charge extra for a larger suitcase, choosing a seat and priority boarding.'],
        foot='SocialStrats is not connected with Ryanair or Wizz Air. Prices come from their public websites and change. You see the final price when you book.', privacy='Privacy', other='In other languages', and_=' and ', deg='{n} °C'),
    'de': dict(
        title='Billigflüge {f} schon für {p} | SocialStrats', h1='Billigflüge {f}',
        desc='Hin- und Rückflüge {f} schon für {p}. {n} Ziele mit {a}. Preise und Termine ansehen und den günstigsten Flug auf der Karte finden.',
        intro='Für die Zeit vom {s} bis zum {e} haben wir {f} direkte Hin- und Rückflüge zu {n} Zielen mit {a} gefunden. Der günstigste kostete am {t} <b>{p}</b>: {c}, {d}, {air}.',
        cta='Heutige Preise auf der Karte ansehen', best='Die günstigsten Hin- und Rückflüge', bestText='Preise für einen Erwachsenen, hin und zurück, für 2 bis 7 Nächte, gefunden am {t}. Wähle ein Ziel, um den aktuellen Preis zu öffnen.',
        head=['Wohin', 'Wann', 'Airline', 'Preis'], warm='Wo es im Winter warm ist', warmText='Die übliche Tagestemperatur im Februar, das wärmste Ziel zuerst.',
        all='Alle Ziele nach Ländern', allText='Direktflüge {f}. Manche Ziele werden nur einen Teil des Jahres angeflogen.',
        near='Ist ein anderer Flughafen günstiger?', nearText='Die Flughäfen liegen {km} km Luftlinie auseinander. Für {both} Ziele haben wir Preise ab beiden Flughäfen gefunden, {less} davon sind von dort günstiger.', nearBest='Größter Unterschied: {c}, {p1} statt {p2}.',
        nearLink='Beide Flughäfen auf der Karte vergleichen', nearPage='Flüge {f}', tips='So zahlst du weniger',
        tipsText=['Probiere mehrere Termine. Dieselbe Strecke kann an einem anderen Tag ein Vielfaches weniger kosten.', 'Gib auf der Karte bis zu vier Flughäfen ein. Du kannst auch woanders landen, als du abgeflogen bist.', 'Im Preis ist nur kleines Gepäck enthalten. Für einen größeren Koffer, die Sitzplatzwahl und bevorzugtes Einsteigen verlangen die Airlines extra.'],
        foot='SocialStrats ist nicht mit Ryanair oder Wizz Air verbunden. Die Preise stammen von ihren öffentlichen Websites und ändern sich. Den endgültigen Preis siehst du bei der Buchung.', privacy='Datenschutz', other='In anderen Sprachen', and_=' und ', deg='{n} °C'),
}
MONTH = {'sk': 'január február marec apríl máj jún júl august september október november december'.split(), 'en': MONTHS['en'], 'de': MONTHS['de']}
WHEN = {
    'sk': dict(h='Kedy sú letenky najlacnejšie', p='Spiatočné lety Ryanairu {f} na 2 až 7 nocí podľa mesiaca odletu, zistené {t}.', head=['Mesiac', 'Miest do 50 €', 'Najlacnejšie']),
    'en': dict(h='When flights are cheapest', p='Ryanair return flights {f} for 2 to 7 nights by month of departure, found on {t}.', head=['Month', 'Places under €50', 'Cheapest']),
    'de': dict(h='Wann Flüge am günstigsten sind', p='Hin- und Rückflüge mit Ryanair {f} für 2 bis 7 Nächte nach Abflugmonat, gefunden am {t}.', head=['Monat', 'Ziele unter 50 €', 'Am günstigsten']),
}
MAP = {'sk': 'Mapa letov', 'en': 'Flight map', 'de': 'Flugkarte'}
esc = html.escape

def homes():
    """The home page under a Slovak and a German address, with its texts in that language before any script runs."""
    base = io.open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read()
    own = io.open(os.path.join(ROOT, 'i18n.js'), encoding='utf-8').read()
    text = {l: dict(re.findall(r"\b(mapTitle|mapDescription|howTitle|howText): '([^']+)'", own[own.index(f'\n  {l}: {{'):])[:4]) for l in LANGS}
    for l in ('sk', 'de'):
        page = base
        for k, v in text['en'].items():
            assert esc(v, False) in page, k
            page = page.replace(esc(v, False), esc(text[l][k], False))
        city = {x: re.findall(r"\['([\w-]+)', '([^']+)'\]", re.search(rf'\n  {x}: \[\[(.*)\]\],', own).group(0)) for x in ('en', l)}
        for (s1, t1), (s2, t2) in zip(city['en'], city[l]):
            page = page.replace(f'<a href="{s1}/">{t1}</a>', f'<a href="{s2}/">{t2}</a>')
        for a, b in (('<html lang="en">', f'<html lang="{l}" data-lang="{l}">'), ('<meta charset="utf-8">', '<meta charset="utf-8">\n<!-- Written by tools/pages.py from index.html. Change that one. -->'),
                     ("base-uri 'none'", "base-uri 'self'"), ('<meta name="viewport"', '<base href="../">\n<meta name="viewport"'),
                     (f'<link rel="canonical" href="{SITE}">', f'<link rel="canonical" href="{SITE}{HOME[l]}/">'), (f'<meta property="og:url" content="{SITE}">', f'<meta property="og:url" content="{SITE}{HOME[l]}/">')):
            assert page.count(a) == 1, a
            page = page.replace(a, b)
        os.makedirs(os.path.join(ROOT, HOME[l]), exist_ok=True)
        io.open(os.path.join(ROOT, HOME[l], 'index.html'), 'w', encoding='utf-8', newline='\n').write(page)

def get(path):
    for again in (True, False):
        try: return json.loads(urllib.request.urlopen(API + path, timeout=90).read())
        except Exception:
            if not again: raise

def price(v, lang): return f'€{v:.2f}' if lang == 'en' else f'{v:.2f} €'.replace('.', ',')
def long_date(d, lang): return f'{d.day} {MONTHS[lang][d.month-1]} {d.year}' if lang == 'en' else f'{d.day}. {MONTHS[lang][d.month-1]} {d.year}'
def dates(f, lang):
    a, b = (dt.date.fromisoformat(f[k]['departs'][:10]) for k in ('out', 'back'))
    if lang == 'en': return f'{a.day} {MONTHS[lang][a.month-1][:3]} – {b.day} {MONTHS[lang][b.month-1][:3]} {b.year}'
    return f'{a.day}. {a.month}. – {b.day}. {b.month}. {b.year}'
def km(a, b):
    p, q = math.radians(a['lat']), math.radians(b['lat'])
    h = math.sin((q-p)/2)**2 + math.cos(p)*math.cos(q)*math.sin(math.radians(b['lng']-a['lng'])/2)**2
    return round(12742*math.asin(math.sqrt(h)))
def used(f): return list(dict.fromkeys(f[k]['airline'] for k in ('out', 'back')))

def main():
    q = f'start={START}&end={END}&nightsMin=2&nightsMax=7&trip=return&currency=EUR&lang=en'
    with cf.ThreadPoolExecutor(4) as ex:
        names = dict(zip(['en', 'de'], ex.map(lambda l: get('airports?lang=' + l), ['en', 'de'])))
        fr = dict(zip(SLUG, ex.map(lambda a: get(f'fares?from={a}&{q}&airlines=FR'), SLUG)))
        w6 = dict(zip(SLUG, ex.map(lambda a: get(f'wizz/places?from={a}&{q}&airlines=W6'), SLUG)))
        months = [(TODAY.year + (TODAY.month + i) // 12, (TODAY.month + i) % 12 + 1) for i in range(6)]
        month_q = lambda y, m: f'start={dt.date(y, m, 1)}&end={dt.date(y + m // 12, m % 12 + 1, 1) - dt.timedelta(1)}&nightsMin=2&nightsMax=7&trip=return&currency=EUR&lang=en&airlines=FR'
        by_month = {a: list(ex.map(lambda ym: get(f'fares?from={a}&{month_q(*ym)}'), months)) for a in SLUG}
    ports = {a['code']: a for a in names['en']}
    city = {l: {a['code']: a['name'].strip() for a in names[l]} for l in names}
    own = io.open(os.path.join(ROOT, 'i18n.js'), encoding='utf-8').read()
    city['sk'] = city['en'] | dict(re.findall(r"\b([A-Z]{3}): '([^']+)'", own))
    weather = json.load(io.open(os.path.join(ROOT, 'places.json'), encoding='utf-8'))

    data = {}
    for a in SLUG:
        few = a == 'KSC'     # a small airport
        if len(fr[a]) < (2 if few else 10) or (len(w6[a]['fares']) + len(w6[a]['places']) < (2 if few else 5) and 'W6' in ports[a]['airlines']): sys.exit(f'Too few places from {a}. Nothing written.')
        best = {}
        for f in fr[a] + w6[a]['fares']:
            if f['to'] in ports and (f['to'] not in best or f['price'] < best[f['to']]['price']): best[f['to']] = f
        flies = {}
        for code in [f['to'] for f in fr[a]]: flies.setdefault(code, set()).add('FR')
        for code in [f['to'] for f in w6[a]['fares']] + w6[a]['places']: flies.setdefault(code, set()).add('W6')
        data[a] = best, {c: s for c, s in flies.items() if c in ports}

    for a in SLUG:
        best, flies = data[a]
        top = sorted(best.values(), key=lambda f: (f['price'], f['to']))
        for l in LANGS:
            t, name = T[l], city[l]
            airlines = t['and_'].join(AIRLINE[x] for x in ('FR', 'W6') if any(x in s for s in flies.values()))
            land = lambda code: LAND[ports[code]['country']].split('|')[LANGS.index(l)]
            go = lambda origin, to='': esc(f'../?from={origin}&trip=return&when=3&currency=EUR&nights=2-7&lang={l}' + (f'&to={to}' if to else ''))
            f0, today = top[0], long_date(TODAY, l)
            v = dict(f=FROM[a][l], p=price(f0['price'], l), n=len(best), a=airlines, s=long_date(START, l), e=long_date(END, l), t=today, c=esc(name[f0['to']]), d=dates(f0, l), air=t['and_'].join(AIRLINE[x] for x in used(f0)))
            url = lambda code, lang: f'{SITE}{SLUG[code][lang]}/'
            rows = ''.join(f'<tr><td><a rel="nofollow" href="{go(a, f["to"])}">{esc(name[f["to"]])}</a><small>{esc(land(f["to"]))}</small></td><td>{dates(f, l)}</td>'
                           f'<td>{"".join(f"""<span class="badge {x}">{AIRLINE[x]}</span> """ for x in used(f)).strip()}</td><td><b>{price(f["price"], l)}</b></td></tr>\n' for f in top[:20])
            warm = sorted((c for c in flies if weather.get(c, {}).get('high') and weather[c]['high'][1] >= 15), key=lambda c: (-weather[c]['high'][1], name[c]))[:10]
            warm_html = f'<h2>{t["warm"]}</h2>\n<p>{t["warmText"]}</p>\n<ul>' + ''.join(
                f'<li>{esc(name[c])}, {esc(land(c))}: {t["deg"].format(n=weather[c]["high"][1])}' + (f', {price(best[c]["price"], l)}' if c in best else '') + '</li>' for c in warm) + '</ul>\n' if len(warm) > 2 else ''
            w = WHEN[l]
            when = ''.join(f'<tr><td>{MONTH[l][m-1]} {y}</td><td>{sum(f["price"] < 50 for f in fares)}</td><td>{esc(name[c["to"]])}, <b>{price(c["price"], l)}</b></td></tr>\n'
                           for (y, m), fares in zip(months, by_month[a]) if fares for c in [min(fares, key=lambda f: f['price'])])
            when_html = f'<h2>{w["h"]}</h2>\n<p>{w["p"].format(**v)}</p>\n<table>\n<thead><tr>{"".join("<th scope=col>" + h + "</th>" for h in w["head"])}</tr></thead>\n<tbody>\n{when}</tbody>\n</table>\n'
            home = SITE + (HOME[l] + '/' if HOME[l] else '')
            crumbs = json.dumps({'@context': 'https://schema.org', '@graph': [
                {'@type': 'WebPage', 'name': t['h1'].format(**v), 'url': url(a, l), 'inLanguage': l, 'dateModified': str(TODAY), 'isPartOf': {'@id': SITE + '#site'}},
                {'@type': 'BreadcrumbList', 'itemListElement': [{'@type': 'ListItem', 'position': 1, 'name': MAP[l], 'item': home}, {'@type': 'ListItem', 'position': 2, 'name': t['h1'].format(**v)}]}]}, ensure_ascii=False)
            lands = {}
            for c in flies: lands.setdefault(land(c), []).append(name[c])
            key = lambda s: unicodedata.normalize('NFD', s).encode('ascii', 'ignore').lower()
            all_html = ''.join(f'<li><b>{esc(k)}</b>: {esc("; ".join(sorted(lands[k], key=key)))}</li>\n' for k in sorted(lands, key=key))
            near = ''
            for o in sorted((o for o in SLUG if o != a), key=lambda o: km(ports[a], ports[o]))[:2]:
                both = [c for c in best if c in data[o][0]]
                less = [c for c in both if data[o][0][c]['price'] < best[c]['price']]
                near += f'<h3>{esc(name[o])}</h3>\n<p>' + t['nearText'].format(km=km(ports[a], ports[o]), both=len(both), less=len(less))
                if less:
                    c = max(less, key=lambda c: best[c]['price'] - data[o][0][c]['price'])
                    near += ' ' + t['nearBest'].format(c=esc(name[c]), p1=price(data[o][0][c]['price'], l), p2=price(best[c]['price'], l))
                near += f'</p>\n<p><a rel="nofollow" href="{go(a + "," + o)}">{t["nearLink"]}</a>, <a href="../{SLUG[o][l]}/">{t["nearPage"].format(f=FROM[o][l])}</a></p>\n'
            title, desc = t['title'].format(**v), t['desc'].format(**v)
            page = f'''<!DOCTYPE html>
<html lang="{l}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}">
<link rel="canonical" href="{url(a, l)}">
{"".join(f"""<link rel="alternate" hreflang="{x}" href="{url(a, x)}">{chr(10)}""" for x in LANGS)}<link rel="alternate" hreflang="x-default" href="{url(a, 'en')}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="SocialStrats">
<meta property="og:url" content="{url(a, l)}">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(desc)}">
<meta property="og:image" content="{SITE}cover.jpg?1">
<link rel="icon" href="../favicon.ico?2" sizes="16x16 32x32 48x48 96x96">
<link rel="icon" href="../android-chrome-192x192.png?2" sizes="192x192" type="image/png">
<link rel="icon" href="../logo.svg" type="image/svg+xml">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Figtree:wght@400..800&amp;display=swap">
<link rel="stylesheet" href="../app.css">
<script type="application/ld+json">{crumbs}</script>
</head>
<body class="page fares">
<main>
<nav class="home"><a href="../{HOME[l] + "/" if HOME[l] else ""}"><img src="../logo.svg" alt="" width="32" height="32">SocialStrats</a><a href="../{HOME[l] + "/" if HOME[l] else ""}">{MAP[l]}</a></nav>
<h1>{t['h1'].format(**v)}</h1>
<p>{t['intro'].format(**v)}</p>
<p><a class="button" rel="nofollow" href="{go(a)}">{t['cta']}</a></p>
<h2>{t['best']}</h2>
<p>{t['bestText'].format(**v)}</p>
<table>
<thead><tr>{''.join(f'<th scope="col">{h}</th>' for h in t['head'])}</tr></thead>
<tbody>
{rows}</tbody>
</table>
{when_html}{warm_html}<h2>{t['near']}</h2>
{near}<h2>{t['tips']}</h2>
<ul>{''.join(f'<li>{x}</li>' for x in t['tipsText'])}</ul>
<h2>{t['all']}</h2>
<p>{t['allText'].format(**v)}</p>
<ul>
{all_html}</ul>
<p class="legalMeta">{t['foot']}</p>
<p class="legalMeta">{t['other']}: {', '.join(f'<a lang="{x}" hreflang="{x}" href="../{SLUG[a][x]}/">{ {"sk": "Slovenčina", "en": "English", "de": "Deutsch"}[x] }</a>' for x in LANGS if x != l)}. <a href="../privacy.html#{l}">{t['privacy']}</a></p>
</main>
</body>
</html>
'''
            os.makedirs(os.path.join(ROOT, SLUG[a][l]), exist_ok=True)
            io.open(os.path.join(ROOT, SLUG[a][l], 'index.html'), 'w', encoding='utf-8', newline='\n').write(page)
        print(a, len(flies), 'places,', len(best), 'prices, cheapest', top[0]['to'], top[0]['price'])

    path = os.path.join(ROOT, 'sitemap.xml')
    keep = [u for u in re.findall(r'<url>.*?</url>', io.open(path, encoding='utf-8').read(), re.S) if 'terms' in u]
    new = [f'<url><loc>{SITE}{HOME[l] + "/" if HOME[l] else ""}</loc></url>' for l in ('en', 'sk', 'de')] + [f'<url><loc>{SITE}{SLUG[a][l]}/</loc><lastmod>{TODAY}</lastmod></url>' for a in SLUG for l in LANGS]
    io.open(path, 'w', encoding='utf-8', newline='\n').write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + ''.join(f'  {u}\n' for u in new + keep) + '</urlset>\n')

if __name__ == '__main__':
    homes()
    if '--home' not in sys.argv: main()
