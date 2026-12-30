"""Makes one post for social networks from today's prices, a picture (1080 x 1350) and a Slovak text, and sends it through Buffer.

python tools/social/post.py                    today's kind, saved to tools/social/out, sent nowhere
python tools/social/post.py --kind top         top, warm, compare or weekend
python tools/social/post.py --send             also sends it to the two configured SocialStrats channels only

.github/workflows/social.yml only creates drafts. If prices are missing it stops with an error and nothing is posted.
Outlines: Natural Earth (public domain). Font: Figtree (OFL). Photos: Wikimedia, only licences that allow cropping without sharing alike."""
import base64, concurrent.futures as cf, datetime as dt, io, json, math, os, random, re, sys, urllib.error, urllib.request, urllib.parse
from PIL import Image, ImageDraw, ImageFont, ImageOps
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
import pages

W, H = 1080, 1350
DUSK, LAND, EDGE, SOFT, WHITE, INK = '#25224f', '#37336b', '#4d488a', '#cfcdf0', '#ffffff', '#1d1b3a'
STEPS = [(35, '#6fcf97'), (50, '#b9d977'), (75, '#f7d566'), (110, '#f8ac68'), (9e9, '#f08a7e')]
BADGE = {'FR': ('R', '#073590', '#f1c933'), 'W6': ('W', '#c6007e', '#ffffff')}
TODAY = dt.date.today()
KINDS = {0: 'top', 2: 'warm', 4: 'compare', 6: 'weekend'}     # Monday, Wednesday, Friday, Sunday
IN_MONTH = 'januári februári marci apríli máji júni júli auguste septembri októbri novembri decembri'.split()
ADVERT = 'Ceny sa rýchlo menia. Konečnú cenu uvidíte pri rezervácii u dopravcu.'

def font(size, weight=700):
    f = ImageFont.truetype(os.path.join(HERE, 'Figtree.ttf'), size); f.set_variation_by_axes([weight]); return f
def day(iso): d = dt.date.fromisoformat(iso[:10]); return f'{d.day}. {d.month}.'
def dates(f): return f"{day(f['out']['departs'])} – {day(f['back']['departs'])}"
def nights(n): return f'{n} noc' if n == 1 else f'{n} noci' if n < 5 else f'{n} nocí'
def euro(v): return f'{v:.2f} €'.replace('.', ',')
def short(v): return f'{math.ceil(v)} €'
def tone(v): return next(c for top, c in STEPS if v < top)

# ---------- Prices ----------
def names():
    own = io.open(os.path.join(pages.ROOT, 'i18n.js'), encoding='utf-8').read()
    ports = {a['code']: a for a in pages.get('airports?lang=en')}
    return ports, {c: a['name'].strip() for c, a in ports.items()} | dict(re.findall(r"\b([A-Z]{3}): '([^']+)'", own))
def fares(home, start, end, low=2, high=7):
    """The cheapest return trip to each place, both airlines."""
    q = f'start={start}&end={end}&nightsMin={low}&nightsMax={high}&trip=return&currency=EUR&lang=en'
    both = pages.get(f'fares?from={home}&{q}&airlines=FR')
    try: both = both + pages.get(f'wizz/places?from={home}&{q}&airlines=W6')['fares']
    except Exception as e: print('Without Wizz Air:', e)
    best = {}
    for f in both:
        if f.get('home', home) == home and f['back'] and 10 < f['price'] < 1500 and (f['to'] not in best or f['price'] < best[f['to']]['price']): best[f['to']] = f
    if len(best) < 8: sys.exit(f'Only {len(best)} places from {home}. Nothing made.')
    return best

# ---------- Drawing ----------
def merc(lng, lat): return math.radians(lng), math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))
def fit(d, text, x, y, size, weight, fill, width, anchor='la'):
    while font(size, weight).getlength(text) > width: size -= 2
    d.text((x, y), text, font=font(size, weight), fill=fill, anchor=anchor); return size
def pill(d, x, y, text, size=34, anchor='m', value=None):
    f = font(size, 800); w = f.getlength(text) + size * 1.1; h = size * 1.75
    x0 = x - w / 2 if anchor == 'm' else x - w
    d.rounded_rectangle((x0, y - h / 2, x0 + w, y + h / 2), h * .32, fill=tone(value if value is not None else float(text.split()[0].replace(',', '.'))))
    d.text((x0 + w / 2, y), text, font=f, fill=INK, anchor='mm'); return x0
def badges(d, x, y, f, s=40):
    for a in pages.used(f):
        letter, back, ink = BADGE[a]
        d.rounded_rectangle((x, y - s / 2, x + s, y + s / 2), s * .28, fill=back); d.text((x + s / 2, y), letter, font=font(int(s * .62), 800), fill=ink, anchor='mm'); x += s + 6
    return x
def logo(img, d, light=True):
    y = H - 62; d.rounded_rectangle((60, y - 24, 108, y + 24), 14, fill=LAND)
    p = [(71, y + 14), (84, y + 14)]
    s = Image.new('RGBA', (256, 256)); q = ImageDraw.Draw(s)                       # the logo of the site, drawn at 4 x and made smaller
    q.line([(60, 200), (140, 200)], fill=WHITE, width=28); q.arc((102, 110, 192, 214), -90, 90, fill=WHITE, width=28); q.line([(108, 124), (147, 124)], fill=WHITE, width=28)
    q.arc((56, 34, 160, 138), 90, 270, fill=WHITE, width=28); q.line([(108, 48), (124, 48)], fill=WHITE, width=28)
    q.ellipse((142, 20, 226, 104), fill='#6fcf97'); q.polygon([(150, 84), (218, 84), (184, 130)], fill='#6fcf97'); q.ellipse((169, 47, 199, 77), fill=DUSK)
    s = s.resize((48, 48), Image.LANCZOS); img.paste(s, (60, y - 24), s)
    d.text((124, y), 'socialstrats.com', font=font(34, 800), fill=WHITE, anchor='lm')
    d.text((W - 60, y), f'Ceny z {TODAY.day}. {TODAY.month}. {TODAY.year}', font=font(27, 500), fill=SOFT, anchor='rm')
def chart(img, box, home, trips, city):
    """Europe with an arc to each place and its name in the colour of the price. The view fits the trips."""
    x0, y0, x1, y1 = box; k = 2; big = Image.new('RGB', ((x1 - x0) * k, (y1 - y0) * k), DUSK); d = ImageDraw.Draw(big)
    pts = [merc(t['lng'], t['lat']) for t in trips] + [merc(home['lng'], home['lat'])]
    cx, cy = (min(p[0] for p in pts) + max(p[0] for p in pts)) / 2, (min(p[1] for p in pts) + max(p[1] for p in pts)) / 2
    z = min(big.width * .74 / max(.18, max(p[0] for p in pts) - min(p[0] for p in pts)), big.height * .62 / max(.12, max(p[1] for p in pts) - min(p[1] for p in pts)))
    at = lambda lng, lat: (lambda m: (big.width / 2 + (m[0] - cx) * z, big.height / 2 - (m[1] - cy) * z))(merc(lng, lat))
    for ring in json.load(open(os.path.join(HERE, 'europe.json'))): d.polygon([at(*p) for p in ring], fill=LAND, outline=EDGE)
    hx, hy = at(home['lng'], home['lat']); tags = []
    for t in trips:
        tx, ty = at(t['lng'], t['lat']); mx, my = (hx + tx) / 2, (hy + ty) / 2 - math.hypot(tx - hx, ty - hy) * .22
        d.line([((1-s)**2*hx + 2*s*(1-s)*mx + s*s*tx, (1-s)**2*hy + 2*s*(1-s)*my + s*s*ty) for s in (i / 40 for i in range(41))], fill=SOFT, width=5, joint='curve')
        d.ellipse((tx - 9, ty - 9, tx + 9, ty + 9), fill=WHITE); name = city[t['to']].split(' ')[0] if len(city[t['to']]) > 11 else city[t['to']]; tags.append([tx / k, ty / k + 34, name, t['price'], font(27, 800).getlength(name) + 34])
    d.ellipse((hx - 20, hy - 20, hx + 20, hy + 20), fill=WHITE); d.ellipse((hx - 9, hy - 9, hx + 9, hy + 9), fill=DUSK)
    img.paste(big.resize((x1 - x0, y1 - y0), Image.LANCZOS), (x0, y0)); d = ImageDraw.Draw(img)
    fixed = [hx / k, hy / k + 10]
    for _ in range(200):                                     # prices close to each other step aside
        for i, a in enumerate(tags):
            for b in tags[i + 1:]:
                if abs(a[0] - b[0]) < (a[4] + b[4]) / 2 + 6 and abs(a[1] - b[1]) < 54:
                    s = 1 if a[1] <= b[1] else -1; a[1] -= 2 * s; b[1] += 2 * s
            if abs(a[0] - fixed[0]) < a[4] / 2 + 24 and abs(a[1] - fixed[1]) < 48: a[1] += 3 if a[1] >= fixed[1] else -3
            a[0] = min(max(a[0], a[4] / 2 + 10), x1 - x0 - a[4] / 2 - 10); a[1] = min(max(a[1], 32), y1 - y0 - 32)
    for x, y, text, value, _ in tags: pill(d, x0 + x, y0 + y, text, 27, value=value)
def heading(d, lines, sub):
    size = min(next(s for s in range(92, 30, -2) if font(s, 800).getlength(l) <= W - 120) for l in lines); y = 60
    for l in lines: d.text((56, y), l, font=font(size, 800), fill=WHITE); y += int(size * 1.08)
    fit(d, sub, 60, y + 14, 36, 500, SOFT, W - 120); return y + 72
def rows(d, y, trips, city, step=82):
    for t in trips:
        d.line((60, y, W - 60, y), fill=LAND, width=2); m = y + step / 2
        x = badges(d, 60, m, t)
        left = pill(d, W - 60, m, euro(t['price']), 36, 'r')
        when = dates(t); w = font(30, 500).getlength(when); d.text((left - 28, m), when, font=font(30, 500), fill=SOFT, anchor='rm')
        fit(d, city[t['to']], x + 14, m, 40, 700, WHITE, left - 56 - w - x - 14, 'lm'); y += step
def list_card(lines, sub, home, trips, city):
    img = Image.new('RGB', (W, H), DUSK); d = ImageDraw.Draw(img); y = heading(d, lines, sub)
    foot = H - 128 - 82 * len(trips); chart(img, (0, y + 6, W, foot - 14), home, trips, city); rows(ImageDraw.Draw(img), foot, trips, city); logo(img, ImageDraw.Draw(img)); return img
def photo_card(place, trip, city, land, lines, sub):
    src = place['photo'].replace('/960px-', '/1280px-')
    for u in (src, place['photo']):
        try: raw = urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'SocialStrats-posts/1.0'}), timeout=60).read(); break
        except urllib.error.HTTPError: raw = None
    if not raw: sys.exit('No photo. Nothing made.')
    img = Image.new('RGB', (W, H), DUSK); top = 860
    img.paste(ImageOps.fit(Image.open(io.BytesIO(raw)).convert('RGB'), (W, top), Image.LANCZOS, centering=(.5, .45)), (0, 0)); d = ImageDraw.Draw(img)
    credit = 'Foto: ' + place['by'] + ', orezané'; f = font(20, 500); w = min(f.getlength(credit), W - 80)
    d.rounded_rectangle((W - w - 44, top - 48, W - 16, top - 14), 8, fill=DUSK); fit(d, credit, W - 30, top - 31, 20, 500, WHITE, W - 80, 'rm')
    size = min(next(s for s in range(92, 30, -2) if font(s, 800).getlength(l) <= W - 120) for l in lines); y = top + 34
    for l in lines: d.text((56, y), l, font=font(size, 800), fill=WHITE); y += int(size * 1.08)
    fit(d, sub, 60, y + 10, 36, 500, SOFT, W - 120); m = 1204
    x = badges(d, 60, m, trip, 52); left = pill(d, W - 60, m, euro(trip['price']), 50, 'r')
    fit(d, f"{dates(trip)}, {nights(trip['nights'])}", x + 14, m, 38, 700, WHITE, left - x - 40, 'lm'); logo(img, d); return img

# ---------- The four posts: picture, text, text for screen readers ----------
def lines_of(trips, city): return '\n'.join(f"✈️ {city[t['to']]}: {euro(t['price'])} ({dates(t)}, {pages.AIRLINE[t['out']['airline']]})" for t in trips)
def go(kind, start, end, **filters):
    q = {'from': 'BTS', 'lang': 'sk', 'currency': 'EUR', 'trip': 'return', 'when': f'{start}_{end}',
         'nights': '2-7', 'utm_medium': 'organic_social', 'utm_campaign': kind, 'utm_content': TODAY, **filters}
    return pages.SITE + 'mapa-letov/?' + urllib.parse.urlencode(q, safe=',')
def featured(f):
    a, b = [f[k]['departs'][:16] for k in ('out', 'back')]
    n = f['nights']
    air = f['out']['airline']
    return go('warm', a[:10], b[:10], to=f['to'], nights=f'{n}-{n}', airlines=air,
              tFrom='BTS', tHome='BTS', tOut=a, tBack=b, tAir=air)
def weekend(f):
    return (f.get('back') and f.get('home', 'BTS') == 'BTS' and 2 <= f['nights'] <= 4
            and dt.date.fromisoformat(f['out']['departs'][:10]).weekday() in (3, 4, 5)
            and dt.date.fromisoformat(f['back']['departs'][:10]).weekday() in (6, 0))
def cheapest(best, n, rng, pool=None):
    """The cheapest places, at most two in one country. Equal prices take turns from week to week."""
    order = sorted(best.values(), key=lambda f: (round(f['price']), rng.random())); out = []
    for f in order:
        if sum(o['country'] == f['country'] for o in out) < 2: out.append(f)
        if len(out) == n: break
    return sorted(out, key=lambda f: (f['price'], f['out']['departs']))
def make(kind):
    ports, city = names(); rng = random.Random(f'{TODAY.isocalendar()[:2]}{kind}'); start = TODAY + dt.timedelta(3)
    if kind == 'top':
        trips = cheapest(fares('BTS', start, TODAY + dt.timedelta(75)), 5, rng); limit = math.ceil(trips[-1]['price'] / 5) * 5
        img = list_card(['Kam z Bratislavy', f'do {limit} €?'], 'Tam aj späť, priamy let, 2 až 7 nocí', ports['BTS'], trips, city)
        text = f'Kam sa dá letieť z Bratislavy do {limit} € tam aj späť? Dnes sme našli:\n\n{lines_of(trips, city)}\n\nKam by ste išli vy?'
        return img, text, go('top', start, TODAY + dt.timedelta(75), max=limit), ['letenky', 'bratislava', 'cestovanie', 'lacneletenky'], f'Mapa Európy s cenami letov z Bratislavy do {limit} eur'
    if kind == 'weekend':
        found = fares('BTS', start, TODAY + dt.timedelta(60), 2, 3)
        ok = {c: f for c, f in found.items() if dt.date.fromisoformat(f['out']['departs'][:10]).weekday() in (3, 4, 5) and dt.date.fromisoformat(f['back']['departs'][:10]).weekday() in (6, 0)}
        # the cheapest trip is often in the middle of the week, so ask about each of the next weekends as well
        fri = start + dt.timedelta((4 - start.weekday()) % 7)
        for i in range(6):
            a = fri + dt.timedelta(7 * i)
            for f in pages.get(f'fares?from=BTS&start={a - dt.timedelta(1)}&end={a + dt.timedelta(3)}&nightsMin=2&nightsMax=4&trip=return&currency=EUR&lang=en&airlines=FR'):
                if weekend(f) and (f['to'] not in ok or f['price'] < ok[f['to']]['price']): ok[f['to']] = f
        trips = cheapest(ok, 5, rng)
        if len(trips) < 5: sys.exit('Too few weekend trips. Nothing made.')
        img = list_card(['Víkend za', f'menej než {math.floor(trips[-1]["price"]) + 1} €'], 'Z Bratislavy tam aj späť, najbližšie dva mesiace', ports['BTS'], trips, city)
        text = f'Päť víkendových výletov z Bratislavy, ktoré stoja menej než {math.floor(trips[-1]["price"]) + 1} € tam aj späť:\n\n{lines_of(trips, city)}\n\nS kým by ste leteli?'
        return img, text, go('weekend', start, TODAY + dt.timedelta(60), nights='2-4', outDays='456', backDays='71', max=math.ceil(trips[-1]['price'])), ['vikend', 'letenky', 'bratislava', 'cestovanie'], 'Mapa Európy s cenami víkendových letov z Bratislavy'
    if kind == 'compare':
        with cf.ThreadPoolExecutor(2) as ex: a, b = ex.map(lambda h: fares(h, start, TODAY + dt.timedelta(75)), ['BTS', 'VIE'])
        both = sorted((c for c in a if c in b), key=lambda c: -abs(a[c]['price'] - b[c]['price']))[:5]
        if len(both) < 4: sys.exit('Too few places to compare. Nothing made.')
        less = [sum(a[c]['price'] < b[c]['price'] for c in a if c in b), sum(b[c]['price'] < a[c]['price'] for c in a if c in b)]
        img = Image.new('RGB', (W, H), DUSK); d = ImageDraw.Draw(img); y = heading(d, ['Bratislava', 'alebo Viedeň?'], 'Najlacnejšia cesta tam aj späť, 2 až 7 nocí') + 40
        cols = (690, 930)
        for x, h in zip(cols, ('Bratislava', 'Viedeň')): d.text((x, y), h, font=font(34, 700), fill=SOFT, anchor='mm')
        y += 40; step = (H - 270 - y) // len(both)
        for c in both:
            d.line((60, y, W - 60, y), fill=LAND, width=2); m = y + step / 2; fit(d, city[c], 60, m, 46, 700, WHITE, 480, 'lm')
            for x, f, o in zip(cols, (a[c], b[c]), (b[c], a[c])):
                if f['price'] <= o['price']: pill(d, x, m, short(f['price']), 46)
                else: d.text((x, m), short(f['price']), font=font(42, 500), fill=SOFT, anchor='mm')
            y += step
        d.line((60, y, W - 60, y), fill=LAND, width=2)
        fit(d, f'Zo spoločných miest je lacnejšia Bratislava {less[0]}×, Viedeň {less[1]}×.', 60, y + 32, 36, 600, WHITE, W - 120); logo(img, d)
        text = 'Oplatí sa ísť na letisko do Viedne? Niekedy veľmi, niekedy vôbec. Najväčšie rozdiely dnes:\n\n' + '\n'.join(f"✈️ {city[c]}: Bratislava {euro(a[c]['price'])}, Viedeň {euro(b[c]['price'])}" for c in both) + '\n\nTermíny sa môžu líšiť. Pripočítajte si aj cestu na letisko. Na mape zadáte obe letiská naraz. Odkiaľ lietate najradšej?'
        return img, text, go('compare', start, TODAY + dt.timedelta(75), **{'from': 'BTS,VIE', 'home': 'same'}), ['letenky', 'bratislava', 'vieden', 'cestovanie'], 'Porovnanie cien letov z Bratislavy a z Viedne'
    weather = json.load(io.open(os.path.join(pages.ROOT, 'places.json'), encoding='utf-8'))
    month = (TODAY + dt.timedelta(21)); first = month.replace(day=1); last = (first + dt.timedelta(32)).replace(day=1) - dt.timedelta(1); m = month.month - 1
    best = fares('BTS', max(start, first), last, 4, 8) if last - max(start, first) > dt.timedelta(9) else fares('BTS', start, start + dt.timedelta(30), 4, 8)
    free = lambda c: weather.get(c, {}).get('photo') and '/960px-' in weather[c]['photo'] and re.search(r'(CC0|Public domain|CC BY \d\.\d)$', weather[c].get('by') or '')
    warm = sorted((c for c in best if free(c)), key=lambda c: -weather[c]['high'][m] + best[c]['price'] / 12)[:4]
    if not warm: sys.exit('No warm place with a photo we may use. Nothing made.')
    c = warm[TODAY.isocalendar()[1] % len(warm)]; f = best[c]; t = weather[c]['high'][m]; land = pages.LAND.get(f['country'], '').split('|')[0]
    img = photo_card(weather[c], f, city, land, [city[c]], f'{land}. V {IN_MONTH[m]} tam cez deň býva okolo {t} °C.')
    text = f"{city[c]} za {euro(f['price'])} tam aj späť{' ☀️' if t >= 18 else ''}\n\n{dates(f)}, {nights(f['nights'])}, z Bratislavy, {pages.AIRLINE[f['out']['airline']]}. V {IN_MONTH[m]} tam cez deň býva okolo {t} °C.\n\nBoli ste tam? Napíšte nám tip."
    return img, text + f"\n\nFoto: {weather[c]['by']}, orezané. {weather[c]['source']}", featured(f), ['letenky', 'bratislava', 'cestovanie', 'dovolenka'], f'Fotka: {city[c]}, {land}'
def caption(service, text, link, tags):
    where = ('Otvorte socialstrats.com a vyberte si odletové letisko.' if service == 'instagram'
             else f'Pozrite si lety na mape → {link}&utm_source=facebook')
    return f'{text}\n\n{where}\nCeny z {TODAY:%d.%m.%Y} za osobu bez doplnkov. {ADVERT}\n\n' + ' '.join('#' + t for t in tags)

# ---------- Buffer ----------
def ask(query, variables=None):
    r = urllib.request.Request('https://api.buffer.com', json.dumps({'query': query, 'variables': variables or {}}).encode(), {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + KEY, 'User-Agent': 'SocialStrats-posts/1.0'})
    try: d = json.load(urllib.request.urlopen(r, timeout=60))
    except urllib.error.HTTPError as e: sys.exit(f'Buffer answered {e.code}: {e.read()[:300]}')
    if d.get('errors'): sys.exit('Buffer: ' + '; '.join(e['message'] for e in d['errors']))
    return d['data']
def upload(org, jpg, name):
    b = lambda s: base64.b64encode(s.encode()).decode()
    r = urllib.request.Request('https://uploads.buffer.com/uploads', jpg, {'Authorization': 'Bearer ' + KEY, 'Tus-Resumable': '1.0.0', 'Content-Type': 'application/offset+octet-stream', 'User-Agent': 'SocialStrats-posts/1.0',
        'Upload-Length': str(len(jpg)), 'Upload-Metadata': f'filename {b(name)},organizationId {b(org)}'}, method='POST')
    try: return json.load(urllib.request.urlopen(r, timeout=120))['id']
    except urllib.error.HTTPError as e: sys.exit(f'Buffer did not take the picture, {e.code}: {e.read()[:300]}')
def send(jpg, name, text, link, tags, alt):
    org = ask('query { account { organizations { id } } }')['account']['organizations'][0]['id']
    channels = ask('query($o: OrganizationId!) { channels(input: {organizationId: $o}) { id service type displayName } }', {'o': org})['channels']
    targets = {s: os.environ.get('SOCIALSTRATS_' + s.upper() + '_ID') for s in ('facebook', 'instagram')}
    channels = [c for c in channels if c['service'] in targets and c['id'] and c['id'] == targets[c['service']]
                and c['displayName'].strip().lower().lstrip('@') == 'socialstrats'
                and (c['service'] != 'facebook' or c['type'] == 'page')]
    if len(channels) != 2 or {c['service'] for c in channels} != set(targets):
        sys.exit('Expected both configured SocialStrats channels. Nothing uploaded.')
    asset, failed = upload(org, jpg, name), 0; due = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=10)).strftime('%Y-%m-%dT%H:%M:%S.000Z')
    for c in channels:
        s = c['service']; meta = {'facebook': {'facebook': {'type': 'post'}}, 'instagram': {'instagram': {'type': 'post', 'shouldShareToFeed': True}}}.get(s)
        by_hand = (s, c['type']) in (('instagram', 'profile'), ('facebook', 'group'))
        data = {'text': caption(s, text, link, tags), 'channelId': c['id'], 'schedulingType': 'notification' if by_hand else 'automatic', 'mode': 'customScheduled', 'dueAt': due, 'assets': [{'image': {'id': asset, 'metadata': {'altText': alt}}}]}
        if meta: data['metadata'] = meta
        r = ask('mutation($i: CreatePostInput!) { createPost(input: $i) { ... on PostActionSuccess { post { id dueAt } } ... on MutationError { message } } }', {'i': data})['createPost']
        print(s, c['displayName'], r); failed += 'message' in r
    if failed: sys.exit(f'{failed} of {len(channels)} channels refused the post.')

if __name__ == '__main__':
    arg = lambda n: sys.argv[sys.argv.index(n) + 1] if n in sys.argv else None
    kind = arg('--kind') or KINDS.get(TODAY.weekday()) or 'top'; KEY = os.environ.get('BUFFER_API_KEY', '')
    if '--send' in sys.argv and not KEY: sys.exit('BUFFER_API_KEY is missing.')
    img, text, link, tags, alt = make(kind); out = os.path.join(HERE, 'out'); os.makedirs(out, exist_ok=True); name = f'{TODAY}-{kind}'
    img.save(os.path.join(out, name + '.jpg'), quality=92)
    io.open(os.path.join(out, name + '.txt'), 'w', encoding='utf-8').write(caption('facebook', text, link, tags) + '\n\n===== Instagram =====\n\n' + caption('instagram', text, link, tags) + '\n')
    for service in ('facebook', 'instagram'):
        with io.open(os.path.join(out, name + '-' + service + '.txt'), 'w', encoding='utf-8') as file:
            file.write(caption(service, text, link, tags))
    with io.open(os.path.join(out, name + '-story.txt'), 'w', encoding='utf-8') as file:
        file.write(link + '&utm_source=instagram')
    with io.open(os.path.join(out, name + '-alt.txt'), 'w', encoding='utf-8') as file:
        file.write(alt + '. ' + text.split('\n\nFoto:')[0].replace('✈️ ', ''))
    print('Made', name)
    if '--send' in sys.argv: send(open(os.path.join(out, name + '.jpg'), 'rb').read(), name + '.jpg', text, link, tags, alt)
