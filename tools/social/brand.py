"""Makes the profile picture and the cover for social networks: python tools/social/brand.py, saved to tools/social/brand."""
import math, os
from PIL import Image, ImageDraw
import post
from post import DUSK, SOFT, WHITE, font

OUT = os.path.join(post.HERE, 'brand'); os.makedirs(OUT, exist_ok=True)
def mark(size):
    k = size * 4 / 64; s = Image.new('RGBA', (size * 4, size * 4)); d = ImageDraw.Draw(s); w = 7 * k
    def stroke(pts):
        for (x, y), (u, v) in zip(pts, pts[1:]):            # round dabs close together, so the bends stay smooth
            n = max(2, int(math.hypot(u - x, v - y) * k / 2))
            for i in range(n + 1): q, r = (x + (u - x) * i / n) * k, (y + (v - y) * i / n) * k; d.ellipse((q - w / 2, r - w / 2, q + w / 2, r + w / 2), fill=WHITE)
    turn = lambda cx, cy, a, b: [(cx + 9.5 * math.cos(math.radians(a + (b - a) * i / 40)), cy + 9.5 * math.sin(math.radians(a + (b - a) * i / 40))) for i in range(41)]
    stroke([(15, 50), (35, 50)] + turn(35, 40.5, 90, -90) + [(27, 31)] + turn(27, 21.5, 90, 270) + [(31, 12)])
    pin = lambda r, c: (d.ellipse(((46 - r) * k, (15.5 - r) * k, (46 + r) * k, (15.5 + r) * k), fill=c), d.polygon([((46 - r * .93) * k, 19.5 * k), ((46 + r * .93) * k, 19.5 * k), (46 * k, (32 + (r - 10.5) * 1.3) * k)], fill=c))
    pin(12, DUSK); pin(10.5, '#6fcf97'); d.ellipse((42.2 * k, 11.7 * k, 49.8 * k, 19.3 * k), fill=DUSK)
    return s.resize((size, size), Image.LANCZOS)
a = Image.new('RGB', (1080, 1080), DUSK); m = mark(700); a.paste(m, (190 + 2, 190 + 12), m); a.save(os.path.join(OUT, 'profile.png'))

ports, city = post.names(); post.W, best = 1640, post.fares('BTS', post.TODAY + post.dt.timedelta(3), post.TODAY + post.dt.timedelta(75))
c = Image.new('RGB', (1640, 624), DUSK)
trips = sorted(best.values(), key=lambda f: f['price']); far = [next((t for t in trips if t['to'] == x), None) for x in ('STN', 'FCO', 'ATH', 'BCN', 'ALC', 'SOF', 'TIA', 'MLA', 'CRL')]
post.chart(c, (640, 0, 1640, 624), ports['BTS'], [t for t in far if t][:7], city); d = ImageDraw.Draw(c)
d.text((250, 190), 'Kam sa dá', font=font(76, 800), fill=WHITE); d.text((250, 272), 'letieť a za koľko', font=font(76, 800), fill=WHITE)
d.text((253, 380), 'Ryanair a Wizz Air na jednej mape', font=font(34, 500), fill=SOFT); c.save(os.path.join(OUT, 'cover.png'))
