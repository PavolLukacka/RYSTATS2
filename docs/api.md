# API

Server vracia JSON. Kód je v `SocialStrats/SocialStrats/Program.cs`.

Limit je 600 požiadaviek za minútu na jedno pripojenie. Keď je zapnuté prihlásenie, hosť má 80 za 10 minút a prihlásený 400 za minútu. Prihlásenie potom potrebujú `mixed`, `combinations`, `calendar`, `flights` a každé hľadanie s časmi; server inak vráti 401. Preukaz sa posiela v hlavičke `Authorization: Bearer`, vydáva ho `POST /api/session`.

| Endpoint | Parametre |
|---|---|
| `GET /api/airports` | `lang` |
| `GET /api/fares` | `from` (1 až 4 kódy, napr. `BTS,VIE`), `start`, `end`, `trip` (`return` alebo `oneway`), `nightsMin`, `nightsMax`, `outDays`, `backDays` (napr. `FRIDAY,SATURDAY`), `backBy` (návrat najneskôr), `outTakeOff`, `outLand`, `backTakeOff`, `backLand` (miestny čas, napr. `0600-1200`), `currency`, `lang` |
| `GET /api/wizz/places` | rovnaké ako `/api/fares` (jedno letisko). Rýchla prvá odpoveď Wizz Airu: `fares` sú nájdené cesty, `places` miesta na ďalšie overenie, `complete` či je odpoveď úplná |
| `GET /api/wizz/fares` | rovnaké ako `/api/fares` (jedno letisko) a `to` (najviac 10 miest) |
| `GET /api/mixed` | rovnaké ako `/api/fares` a `to`. V `trip` je najlacnejšia cesta s návratom na iné z letísk vo `from`, alebo `null` |
| `GET /api/combinations` | rovnaké ako `/api/mixed`. Najlacnejšia cesta pre každú dvojicu letísk |
| `GET /api/calendar` | `from`, `to`, `month` (`2027-02`), `back` (`true` pre cestu späť), `takeOff`, `land`, `currency` |
| `GET /api/flights` | `from`, `to`, `date` (`2027-02-14`), `back`, `currency` |

Všetky okrem `airports` berú aj `airlines` (`FR` je Ryanair, `W6` je Wizz Air, bez neho obe). `/api/fares` vracia len Ryanair.

Len s Premium (bez prihlásenia 401, bez zaplatenia 402), najviac jeden mesiac naraz:

| Endpoint | Parametre |
|---|---|
| `GET /api/premium/meet` | rovnaké ako `/api/fares` a `friend` (1 až 3 letiská, napr. `BER,DUB`). Miesta, kde všetci pristanú aj odletia v ten istý deň, najviac 8 pre dvoch a 4 pre štyroch ľudí |
| `GET /api/premium/tours` | rovnaké ako `/api/fares`. Dve mestá v jednej ceste, `nightsMin` a `nightsMax` platia pre každé. Len Ryanair, najviac 8 ciest |
| `GET /api/premium/stays` | rovnaké ako `/api/fares` a `to`. Najlacnejšia cesta pre každú dĺžku od 1 do 14 nocí |
| `GET /api/premium/year` | rovnaké ako `/api/fares` a `to`. Najlacnejšia cesta v danom období |

Platby: `GET /api/premium` (ponuka, cena, či je zapnuté), `POST /api/premium/checkout` a `/portal` (vrátia adresu stránky Stripe), `POST /api/premium/confirm` (`session` z návratovej adresy).

`GET /api/awake` len odpovie `yes`. Stránka ním zisťuje, či je server hore.

## Ako dlho si server pamätá odpovede

| Čo | Ako dlho |
|---|---|
| Letiská | 12 hodín |
| Letový poriadok Ryanairu | 3 hodiny |
| Ceny Ryanairu | 30 minút |
| Ceny Wizz Airu | 2 hodiny |

Tú istú otázku od viacerých ľudí naraz pošle leteckej spoločnosti len raz (`Shared.cs`).

## Pravidlá leteckých spoločností

Ryanair vie filtrovať len podľa času odletu. Čas pristátia preto server prepočíta na čas odletu podľa trvania každej trasy a výsledok ešte raz skontroluje.

Wizz Air dáva ceny po trasách, najviac 42 dní naraz, preto sa automaticky overia len najsľubnejšie miesta a ostatné na kliknutie. Pri krátkom období stačí jedna otázka na deň pre všetky miesta naraz. Kurzy mien sú z [open.er-api.com](https://www.exchangerate-api.com).

Ryanair dostane najviac 40 požiadaviek naraz a potom 8 za sekundu, Wizz Air 40 a potom jednu za tri sekundy (viac nedovolí). Hľadanie na pozadí má pomalšie tempo, aby kliknutia nečakali. Po odmietnutí sa server Ryanaira päť minút a Wizz Airu minútu nepýta a vráti chybu 503.
