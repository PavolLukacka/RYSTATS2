# Propagácia na sociálnych sieťach

Štyrikrát týždenne o 15.30 UTC sa pripraví návrh z aktuálnych cien. V GitHub Actions otvorte Social posts a stiahnite si balík post do siedmich dní. Obsahuje obrázok, texty pre Facebook a Instagram, odkaz do príbehu a opis obrázka. Pred použitím skontrolujte ceny.

| Deň | Druh | Čo ukazuje |
|---|---|---|
| Pondelok | `top` | päť najlacnejších miest z Bratislavy |
| Streda | `warm` | jedno teplejšie miesto s fotkou |
| Piatok | `compare` | Bratislava alebo Viedeň |
| Nedeľa | `weekend` | päť víkendových ciest |

- Program: `tools/social/post.py`, rozvrh: `.github/workflows/social.yml`. Beží len v súkromnom repozitári `socialstrats-app`.
- Vyskúšať bez zverejnenia: `python tools/social/post.py --kind top`, výsledok je v `tools/social/out`.
- GitHub nič nezverejňuje. Lokálne spustenie s prepínačom --send vyžaduje BUFFER_API_KEY, SOCIALSTRATS_FACEBOOK_ID a SOCIALSTRATS_INSTAGRAM_ID. Oba účty musia mať názov SocialStrats.
- Zastaviť: GitHub, Actions, Social posts, Disable workflow.
- Ak chýbajú ceny, program skončí chybou a nezverejní nič.
- Obrázky na profily: `tools/social/brand`.

## Texty na profil
- **Názov:** SocialStrats
- **Krátky popis:** Kam sa dá letieť a za koľko. Ryanair a Wizz Air na jednej mape. Zadarmo.
- **Odkaz:** https://socialstrats.com/mapa-letov/
- **Kategória na Facebooku:** Webová stránka
