# Propagácia na sociálnych sieťach

Štyrikrát týždenne vznikne príspevok z cien toho dňa a sám sa zverejní cez Buffer (bezplatný plán, najviac 3 siete).

| Deň | Druh | Čo ukazuje |
|---|---|---|
| Pondelok | `top` | päť najlacnejších miest z Bratislavy |
| Streda | `warm` | jedno teplejšie miesto s fotkou |
| Piatok | `compare` | Bratislava alebo Viedeň |
| Nedeľa | `weekend` | päť víkendových ciest |

- Program: `tools/social/post.py`, rozvrh: `.github/workflows/social.yml`. Beží len v súkromnom repozitári `socialstrats-app`.
- Vyskúšať bez zverejnenia: `python tools/social/post.py --kind top`, výsledok je v `tools/social/out`.
- Kľúč: tajomstvo `BUFFER_API_KEY` v nastaveniach súkromného repozitára. Bez neho sa nič nezverejní. V Bufferi mu treba dať práva na príspevky, účet a súbory (assets).
- Zastaviť: GitHub, Actions, Social posts, Disable workflow.
- Ak chýbajú ceny, program skončí chybou a nezverejní nič.
- Obrázky na profily: `tools/social/brand`.

## Texty na profil
- **Názov:** SocialStrats
- **Krátky popis:** Kam sa dá letieť a za koľko. Ryanair a Wizz Air na jednej mape. Zadarmo.
- **Odkaz:** https://socialstrats.com/mapa-letov/
- **Kategória na Facebooku:** Webová stránka
