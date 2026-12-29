"""Makes the profile picture and the cover for social networks: python tools/social/brand.py, saved to tools/social/brand."""
import os
from PIL import Image, ImageDraw
import post
from post import DUSK, SOFT, WHITE, font

OUT = os.path.join(post.HERE, 'brand'); os.makedirs(OUT, exist_ok=True)
a = Image.new('RGB', (1080, 1080), DUSK); m = Image.open(os.path.join(post.pages.ROOT, 'android-chrome-512x512.png')).convert('RGBA').resize((760, 760), Image.LANCZOS)
a.paste(m, (160, 160), m); a.save(os.path.join(OUT, 'profile.png'))

ports, city = post.names(); post.W, best = 1640, post.fares('BTS', post.TODAY + post.dt.timedelta(3), post.TODAY + post.dt.timedelta(75))
c = Image.new('RGB', (1640, 624), DUSK)
trips = sorted(best.values(), key=lambda f: f['price']); far = [next((t for t in trips if t['to'] == x), None) for x in ('STN', 'FCO', 'ATH', 'BCN', 'ALC', 'SOF', 'TIA', 'MLA', 'CRL')]
post.chart(c, (640, 0, 1640, 624), ports['BTS'], [t for t in far if t][:7], city); d = ImageDraw.Draw(c)
d.text((250, 190), 'Kam sa dá', font=font(76, 800), fill=WHITE); d.text((250, 272), 'letieť a za koľko', font=font(76, 800), fill=WHITE)
d.text((253, 380), 'Ryanair a Wizz Air na jednej mape', font=font(34, 500), fill=SOFT); c.save(os.path.join(OUT, 'cover.png'))
