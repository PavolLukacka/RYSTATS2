"""Builds wwwroot/places.json: a photo, usual weather and themes for every Ryanair and Wizz Air airport.

Build everything again:      python tools/places.py
Add only new airports:       python tools/places.py --missing
The app has to be running (dotnet run), because the Wizz Air airports come from it.
Sources: Ryanair (themes), NASA POWER (daily weather 2020 to 2024), Wikipedia and Wikimedia Commons (photos).
It needs no keys and nothing outside the Python standard library.
"""
import calendar, collections, concurrent.futures as cf, html, json, math, os, pathlib, re, sys, time, urllib.parse, urllib.request

OUT = pathlib.Path(__file__).parent.parent / 'SocialStrats/SocialStrats/wwwroot/places.json'
AGENT = 'SocialStrats-build/1.0'
APP = os.environ.get('SOCIALSTRATS', 'http://localhost:5295')
THEMES = {'SEA': 'beach', 'CTY': 'city', 'CUL': 'culture', 'OUT': 'nature', 'NIT': 'party', 'SKI': 'ski'}

# Airports whose name is not the title of the city's Wikipedia article.
TITLES = {
    'LEI': 'Almería', 'AMM': 'Amman', 'GRO': 'Girona', 'REU': 'Reus', 'BFS': 'Belfast', 'BEM': 'Beni Mellal', 'BER': 'Berlin', 'BZR': 'Béziers',
    'FRL': 'Forlì', 'BVE': 'Brive-la-Gaillarde', 'CRL': 'Charleroi', 'BBU': 'Bucharest', 'OTP': 'Bucharest', 'CDT': 'Castellón de la Plana',
    'CLJ': 'Cluj-Napoca', 'CFU': 'Corfu', 'ORK': 'Cork (city)', 'CUF': 'Cuneo', 'VIL': 'Dakhla, Western Sahara', 'DLE': 'Dole, Jura', 'NRN': 'Weeze',
    'EMA': 'Nottingham', 'FEZ': 'Fez, Morocco', 'FSC': 'Bonifacio, Corse-du-Sud', 'HHN': 'Cochem', 'GOT': 'Gothenburg', 'PIK': 'Ayr', 'HER': 'Heraklion', 'FKB': 'Baden-Baden',
    'KSF': 'Kassel', 'KIR': 'Killarney', 'NOC': 'Knock, County Mayo', 'KGS': 'Kos', 'SUF': 'Tropea', 'RVN': 'Rovaniemi', 'LBA': 'Leeds', 'LXS': 'Lemnos',
    'LGW': 'London', 'LTN': 'London', 'STN': 'London', 'LDE': 'Lourdes', 'LBC': 'Lübeck', 'LCJ': 'Łódź', 'FNC': 'Funchal', 'AGP': 'Málaga', 'MMX': 'Malmö',
    'MLA': 'Valletta', 'BGY': 'Bergamo', 'MXP': 'Milan', 'RMU': 'Murcia', 'NQY': 'Newquay', 'NWI': 'Norwich', 'SZY': 'Olsztyn', 'TRF': 'Sandefjord',
    'PMI': 'Palma de Mallorca', 'BVA': 'Paris', 'XCR': 'Reims', 'PGF': 'Perpignan', 'PVK': 'Preveza', 'PUY': 'Pula', 'REG': 'Reggio Calabria', 'RHO': 'Rhodes (city)',
    'CIA': 'Rome', 'FCO': 'Rome', 'QSR': 'Salerno', 'SDR': 'Santander, Spain', 'SCQ': 'Santiago de Compostela', 'SNN': 'Limerick', 'SFT': 'Skellefteå', 'SPU': 'Split, Croatia',
    'ARN': 'Stockholm', 'NYO': 'Nyköping', 'VST': 'Västerås', 'MME': 'Middlesbrough', 'TFS': 'Los Cristianos', 'TUF': 'Tours', 'TPS': 'Trapani', 'VLC': 'Valencia', 'VXO': 'Växjö',
    'VCE': 'Venice', 'TSF': 'Treviso', 'VIT': 'Vitoria-Gasteiz', 'VOL': 'Volos', 'WAW': 'Warsaw', 'WMI': 'Warsaw', 'ZTH': 'Zakynthos', 'JTR': 'Oia, Greece', 'BRS': 'Bristol',
    'BHX': 'Birmingham', 'ACE': 'Arrecife', 'MAH': 'Mahón', 'EFL': 'Cephalonia', 'BDS': 'Brindisi', 'LDY': 'Derry', 'CHQ': 'Chania', 'AOK': 'Karpathos', 'PMF': 'Parma', 'EGC': 'Bergerac, Dordogne',
    'FUE': 'Corralejo', 'LPA': 'Las Palmas', 'LUX': 'Luxembourg City', 'JMK': 'Mykonos (town)', 'FDH': 'Meersburg', 'AHO': 'Capo Caccia', 'PSR': 'Pescara',
    'EVN': 'Yerevan', 'SPX': 'Giza', 'RMF': 'Marsa Alam', 'MLH': 'Mulhouse', 'ORY': 'Paris', 'KEF': 'Reykjavík', 'TLV': 'Tel Aviv', 'CIY': 'Ragusa, Sicily', 'PRN': 'Pristina', 'RMO': 'Chișinău',
    'AES': 'Ålesund', 'TOS': 'Tromsø (city)', 'RDO': 'Radom', 'BCM': 'Bacău', 'GHV': 'Brașov', 'CND': 'Constanța', 'TGM': 'Târgu Mureș', 'TSR': 'Timișoara', 'TAT': 'Poprad', 'OVD': 'Oviedo', 'GRX': 'Granada',
    'XRY': 'Jerez de la Frontera', 'TFN': 'San Cristóbal de La Laguna', 'BJV': 'Bodrum', 'DLM': 'Dalaman', 'DXB': 'Dubai', 'LMP': 'Lampedusa', 'BOD': 'Bordeaux', 'LYS': 'Lyon', 'SVG': 'Stavanger',
    'FAO': 'Faro, Portugal', 'IBZ': 'Ibiza Town', 'NCL': 'Newcastle upon Tyne', 'VAR': 'Varna, Bulgaria',
    'ESU': 'Essaouira', 'TTU': 'Tétouan', 'NDR': 'Nador', 'DUB': 'Dublin', 'BLQ': 'Bologna', 'ERH': 'Errachidia', 'LIL': 'Lille', 'PIS': 'Poitiers', 'KLU': 'Klagenfurt',
}

# The coordinates in these articles are wrong or missing, but the articles are the right ones.
TRUSTED = {'BEM', 'ERH', 'TFS'}

# Ryanair gives no themes for these.
EXTRA_THEMES = '''
ABZ city nature
AMM city culture
AMS city culture party
AOK beach nature
ARN city culture
BBU city party
BEM nature
BER city culture party
BFS city culture
BIO city culture
BNX nature
BZG city nature
CLJ city culture
DBV city culture beach
ERH nature
EXT city nature
FDH nature
FMO city
FNC nature city
FRL city culture
HEL city culture
HER beach culture
IAS city culture
JMK beach party
JSI beach nature
KIR nature
KLU nature ski
KSC city culture
KSF city culture
LBC city culture
LCA beach city
LUX city culture
LXS beach
MME city
MMX city
MXP city culture
NAP city culture beach
NQY beach nature
NWI city culture
OLB beach nature
OSL city culture nature
OZZ culture nature
PAD city
PLQ beach
PVK beach
QSR beach culture
REG beach culture
RMI beach party
RMU beach city
RVN nature ski
SCN city
SJJ city culture ski
SNN nature
SOF city culture ski
SPU beach city culture
SZY nature
TIA city culture
TLS city culture
TTU beach culture
VAR beach party
VCE city culture
VIL beach
VIT city culture
VOL beach nature
WAW city culture
ZAG city culture
AES city nature
ALY beach city culture
AUH beach city culture
AYT beach culture
BCM city
BEG city culture party
BGO city culture nature
BJV beach party
BLL city nature
BOD city culture
CIY beach culture
CND beach city
CRA city
DEB city culture
DLM beach nature
DTM city
DXB beach city party
ESB city culture
EVN city culture
GHV culture nature ski
GRX city culture ski
GYD city culture
HAU nature
HRG beach nature
INI city culture
IST city culture
JED city culture
KEF city nature
KLX beach nature
KUT culture nature
LJU city culture nature
LMP beach nature
LWN city culture
LYS city culture
MLH city culture
MST city culture
OHD beach culture nature
OMR city culture
ORY city culture
OVD city culture nature
PRN city culture
RDO city
RMF beach nature
RMO city culture
SBZ city culture nature
SCV culture nature
SKP city culture
SPX city culture
SSH beach nature
STR city culture
SUJ city
SVG city nature
TAT nature ski
TFN city nature
TGM city culture
TKU city culture
TLV beach city party
TOS city nature ski
TRD city culture nature
TSR city culture
TZL city
XRY city culture
'''
EXTRA_THEMES = {line.split()[0]: line.split()[1:] for line in EXTRA_THEMES.split('\n') if line}
NO_SKI = {'ATH'}


def wizz_airports():
    """Airports only Wizz Air serves, from the app itself, in the shape of Ryanair's list. Start the app first."""
    return [{'iataCode': a['code'], 'name': a['name'], 'categories': [], 'coordinates': {'latitude': a['lat'], 'longitude': a['lng']}}
            for a in get(APP + '/api/airports?lang=en') if a['airlines'] == ['W6']]


def themes(a):
    own = [THEMES[c] for c in a['categories'] if c in THEMES] or EXTRA_THEMES.get(a['iataCode'], [])
    return [x for x in own if not (x == 'ski' and a['iataCode'] in NO_SKI)]


def get(url, tries=4):
    for n in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': AGENT}), timeout=60) as r:
                return json.load(r)
        except Exception as e:
            if n == tries - 1:
                raise
            wait = getattr(e, 'headers', None) and e.headers.get('Retry-After') or ''
            time.sleep(min(int(wait), 90) if wait.isdigit() else 3 * (n + 1))


def wiki(**query):
    time.sleep(1.5)                                        # Wikipedia asks for unhurried requests
    return get('https://en.wikipedia.org/w/api.php?' + urllib.parse.urlencode({'action': 'query', 'format': 'json', 'formatversion': 2, **query}))['query']


def km(a, b, c, d):
    r = math.radians
    return 12742 * math.asin(math.sqrt(math.sin(r(c - a) / 2) ** 2 + math.cos(r(a)) * math.cos(r(c)) * math.sin(r(d - b) / 2) ** 2))


def weather(a):
    """Usual afternoon high and number of rainy days for each month."""
    c = a['coordinates']
    p = get(f"https://power.larc.nasa.gov/api/temporal/daily/point?parameters=T2M_MAX,PRECTOTCORR&community=RE&longitude={c['longitude']}&latitude={c['latitude']}&start=20200101&end=20241231&format=JSON")['properties']['parameter']
    high, rain = collections.defaultdict(list), collections.Counter()
    for day, t in p['T2M_MAX'].items():
        if t > -90:
            high[int(day[4:6])].append(t)
            rain[int(day[4:6])] += p['PRECTOTCORR'][day] >= 1
    return [round(sum(high[m]) / len(high[m])) for m in range(1, 13)], [round(rain[m] / len(high[m]) * calendar.monthrange(2023, m)[1]) for m in range(1, 13)]


def photos(airports):
    titles = {a['iataCode']: TITLES.get(a['iataCode'], a['name'].strip()) for a in airports}
    pages, files = {}, {}
    names = sorted(set(titles.values()))
    for i in range(0, len(names), 40):
        q = wiki(redirects=1, prop='coordinates|pageimages', piprop='name', pilimit=50, colimit=50, titles='|'.join(names[i:i + 40]))
        step = {x['from']: x['to'] for x in q.get('normalized', []) + q.get('redirects', [])}
        found = {p['title']: p for p in q['pages']}
        for n in names[i:i + 40]:
            t = n
            while t in step:
                t = step[t]
            pages[n] = found.get(t, {})
    images = sorted({p['pageimage'] for p in pages.values() if p.get('pageimage')})
    for i in range(0, len(images), 40):
        q = wiki(prop='imageinfo', iiprop='url|extmetadata', iiurlwidth=640, iiextmetadatafilter='Artist|LicenseShortName', titles='|'.join('File:' + x for x in images[i:i + 40]))
        for p in q['pages']:
            if p.get('imageinfo'):
                files[p['title'][5:].replace(' ', '_')] = p['imageinfo'][0]
    result = {}
    for a in airports:
        code, page = a['iataCode'], pages[titles[a['iataCode']]]
        at, info = (page.get('coordinates') or [None])[0], files.get(page.get('pageimage', '').replace(' ', '_'))
        far = km(at['lat'], at['lon'], a['coordinates']['latitude'], a['coordinates']['longitude']) if at else None
        if not info or '.svg' in info['thumburl'] or (code not in TRUSTED and (far is None or far > 110)):
            print('no photo:', code, titles[code], 'distance', far and round(far), page.get('pageimage'))
            continue
        meta = info.get('extmetadata', {})
        artist = html.unescape(re.sub(r'<[^>]+>', '', meta.get('Artist', {}).get('value', ''))).strip().split('\n')[0][:60]
        result[code] = {'photo': info['thumburl'].split('?')[0], 'by': ', '.join(x for x in (artist, meta.get('LicenseShortName', {}).get('value', '')) if x), 'source': info['descriptionurl']}
    return result


if __name__ == '__main__':
    airports = get('https://www.ryanair.com/api/views/locate/3/airports/en/active')
    airports += wizz_airports()
    known = json.loads(OUT.read_text(encoding='utf8')) if '--missing' in sys.argv else {}
    airports = [a for a in airports if a['iataCode'] not in known]
    pictures = photos(airports)
    print('photos', len(pictures), 'of', len(airports), flush=True)
    if '--photos' in sys.argv:
        json.dump(pictures, open('photos.json', 'w', encoding='utf8'), ensure_ascii=False); sys.exit()
    with cf.ThreadPoolExecutor(5) as pool:
        climate = list(pool.map(weather, airports))
    places = known | {a['iataCode']: {'themes': themes(a), 'high': h, 'rain': r, **pictures.get(a['iataCode'], {})}
              for a, (h, r) in zip(airports, climate)}
    OUT.write_text(json.dumps(places, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    print('wrote', OUT.name, OUT.stat().st_size, 'bytes')
