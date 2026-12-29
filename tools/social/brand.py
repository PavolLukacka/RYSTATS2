"""Makes the profile picture and the cover for social networks: python tools/social/brand.py, saved to tools/social/brand."""
import math, os, sys
from PIL import Image, ImageDraw
import post
from post import DUSK, SOFT, WHITE, font

OUT = os.path.join(post.HERE, 'brand'); os.makedirs(OUT, exist_ok=True)
def mark(size):
    """The shape of wwwroot/logo.svg without its square."""
    k = size * 4 / 64; s = Image.new('RGBA', (size * 4, size * 4)); d = ImageDraw.Draw(s)
    def dabs(pts, r, c):
        for (x, y), (u, v) in zip(pts, pts[1:]):
            n = max(1, int(math.hypot(u - x, v - y) * k / 2))
            for i in range(n + 1): q, w = (x + (u - x) * i / n) * k, (y + (v - y) * i / n) * k; d.ellipse((q - r * k, w - r * k, q + r * k, w + r * k), fill=c)
    turn = lambda cx, cy, r, a, b: [(cx + r * math.cos(math.radians(a + (b - a) * i / 60)), cy + r * math.sin(math.radians(a + (b - a) * i / 60))) for i in range(61)]
    curve = lambda p: [tuple((1-t)**3 * p[0][j] + 3*t*(1-t)**2 * p[1][j] + 3*t*t*(1-t) * p[2][j] + t**3 * p[3][j] for j in (0, 1)) for t in (i / 60 for i in range(61))]
    dabs([(15, 50), (35, 50)] + turn(35, 40.5, 9.5, 90, -90) + [(27, 31)] + turn(27, 21.5, 9.5, 90, 270) + [(31, 12)], 3.5, WHITE)
    pin = turn(46, 15.5, 10.5, 180, 360) + curve([(56.5, 15.5), (56.5, 23), (46, 32), (46, 32)]) + curve([(46, 32), (46, 32), (35.5, 23), (35.5, 15.5)])
    d.polygon([(x * k, y * k) for x, y in pin], fill='#6fcf97'); dabs(pin, 1.5, DUSK); d.ellipse((42.2 * k, 11.7 * k, 49.8 * k, 19.3 * k), fill=DUSK)
    return s.resize((size, size), Image.LANCZOS)
def icon(size, share):
    a = Image.new('RGB', (size, size), DUSK); n = int(size * share); m = mark(n); a.paste(m, ((size - n) // 2, (size - n) // 2), m); return a
icon(1080, .72).save(os.path.join(OUT, 'profile.png'))
if '--icons' in sys.argv:
    for n in (192, 512): icon(n, .9).save(os.path.join(post.pages.ROOT, f'android-chrome-{n}x{n}.png'))
    icon(512, .68).save(os.path.join(post.pages.ROOT, 'icon-maskable-512.png'))

ports, city = post.names(); post.W, best = 1640, post.fares('BTS', post.TODAY + post.dt.timedelta(3), post.TODAY + post.dt.timedelta(75))
c = Image.new('RGB', (1640, 624), DUSK)
trips = sorted(best.values(), key=lambda f: f['price']); far = [next((t for t in trips if t['to'] == x), None) for x in ('STN', 'FCO', 'ATH', 'BCN', 'ALC', 'SOF', 'TIA', 'MLA', 'CRL')]
post.chart(c, (640, 0, 1640, 624), ports['BTS'], [t for t in far if t][:7], city); d = ImageDraw.Draw(c)
d.text((250, 190), 'Kam sa dá', font=font(76, 800), fill=WHITE); d.text((250, 272), 'letieť a za koľko', font=font(76, 800), fill=WHITE)
d.text((253, 380), 'Ryanair a Wizz Air na jednej mape', font=font(34, 500), fill=SOFT); c.save(os.path.join(OUT, 'cover.png'))
