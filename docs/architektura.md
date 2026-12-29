# Architektúra

```
prehliadač ── stránka (HTML, CSS, JS) ──> GitHub Pages, socialstrats.com
     │
     └─────── ceny (JSON) ─────────────> server na Renderi ──> Ryanair, Wizz Air
```

Stránka a server sú oddelené. Stránka sa preto otvorí hneď, aj keď bezplatný server ešte spí.

## Server (`SocialStrats/SocialStrats`)

| Súbor | Úloha |
|---|---|
| `Program.cs` | Nastavenie, API endpointy, kontrola vstupov, limit požiadaviek |
| `Planner.cs` | Spája obe spoločnosti, hľadá kombinácie letísk |
| `Ryanair.cs`, `Wizz.cs` | Ceny, letiská a trvanie letov jednotlivých spoločností |
| `Courier.cs` | Posiela požiadavky slušným tempom, po odmietnutí si dá prestávku |
| `Members.cs` | Prihlásenie cez Google a kto môže používať všetko |
| `Premium.cs` | Kto má zaplatené Premium. Pýta sa Stripe, vlastný zoznam nevedie |
| `Shared.cs` | Rovnaké otázky viacerých ľudí spojí do jednej a odpoveď si zapamätá |

Databáza nie je. Všetko zapamätané je v pamäti servera a po jeho uspaní zmizne.

## Stránka (`wwwroot`)

Bez frameworku a bez build kroku. Po zmene súboru stačí obnoviť stránku.

| Súbor | Úloha |
|---|---|
| `index.html`, `app.css` | Kostra a vzhľad |
| `app.js` | Hľadanie, zoznam, detail cesty, mapa |
| `account.js` | Súhlas s cookies a prihlásenie cez Google |
| `i18n.js` | Všetky texty po anglicky, slovensky a nemecky |
| `mapstyle.js` | Farby mapy |
| `places.json` | Fotky, počasie a druhy ciest. Obnoví ich `python tools/places.py` |
| `airports/*.json` | Kópia zoznamu letísk, aby sa dalo vyberať skôr, než server odpovie |
| `cover.jpg` | Obrázok, ktorý ukáže Messenger alebo WhatsApp pri zdieľaní odkazu |

## Vzhľad

- **Farba patrí cenám.** Päť stupňov od zelenej (lacné) po červenú (drahé): premenné `--p0` až `--p4` v `app.css`. Stupeň počíta `priceScale` v `app.js`. Rovnaké farby má mapa, zoznam, graf rozpočtu aj kalendár. Kalendár a tabuľka letísk majú vlastnú stupnicu, podľa cien, ktoré práve ukazujú.
- **Značka spoločnosti pri každom mieste:** `R` je Ryanair, `W` je Wizz Air. Cesta s oboma má obe značky.
- **Mobil** má vlastné rozloženie do šírky 760 px: hore jeden riadok, potom mapa a zoznam cez ňu. Hľadanie sa otvorí na celú obrazovku. Tlačidlo Späť v telefóne zavrie detail alebo hľadanie, neopustí stránku.

## Súkromie

Hľadanie a uložené cesty zostávajú v prehliadači. Prihlásenie cez Google je hotové, ale vypnuté, kým nie je v `app.js` vyplnené `GOOGLE_ID`. Prihlásený návštevník si môže zvoliť aj ukladanie ciest do vlastného Google Disku. Z Googlu sa nič nenačíta pred súhlasom.
