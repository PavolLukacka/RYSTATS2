# SocialStrats

**Kam sa dá letieť s Ryanairom a Wizz Airom za váš rozpočet.** Živá verzia: [socialstrats.com](https://socialstrats.com)

![Mapa Európy s cenami letov z Bratislavy](SocialStrats/SocialStrats/wwwroot/cover.jpg)

Vyberiete letisko, obdobie a dĺžku pobytu a na jednej mape uvidíte všetky miesta aj s cenou. Čím zelenšia cena, tým lacnejší let.

![Aplikácia na mobile: mapa, hľadanie, detail cesty a kalendár cien](docs/mobil.jpg)

## Čo vie

- **Ryanair aj Wizz Air naraz**, aj v kombinácii: tam s jedným, späť s druhým.
- **Až 4 odletové letiská** a návrat na iné letisko, než z ktorého ste odleteli.
- **Čas odletu aj pristátia** pre cestu tam aj späť, na páse oblohy podľa skutočného východu a západu slnka.
- **Kalendár cien** a všetky lety v daný deň, s odkazom priamo na rezerváciu.
- **Vyberte za mňa:** tri tipy podľa ceny, počasia, času na mieste a pohodlných hodín. Bez AI, pravidlá sú vo funkcii `ranked` v `app.js`.
- **Filtre:** rozpočet, krajina a druh cesty (pláž, mesto, pamiatky, príroda, zábava, lyžovačka).
- **Moje plány**: uložené cesty s poznámkou a ďalšími výdavkami, porovnanie až troch ciest a kontrola, či cena klesla alebo stúpla.
- **Víkendy** od piatka do nedele jedným stlačením, aj len s letmi po 15:00.
- **Dobrá cena?** Pri ceste vidno, či je cena nižšia než zvyčajne na tej trase v danom mesiaci.
- **Ubytovanie a služby** pri vybranej ceste: odkazy s vyplneným mestom a dátumami.
- **Premium** (zatiaľ vypnuté): stretnutie až štyroch ľudí z rôznych letísk, dve mestá v jednej ceste, najlacnejšia cesta v každom z 12 mesiacov a pre každú dĺžku pobytu do 14 nocí. Platí sa cez Stripe.
- **Angličtina, slovenčina, nemčina**, 8 mien, export do CSV, zdieľanie odkazom.

## Spustenie na počítači

Potrebujete [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0). Žiadny API kľúč netreba. V priečinku repozitára:

```bash
dotnet run --project SocialStrats/SocialStrats
```

Potom otvorte `http://localhost:5295`.

Program pre Windows (`SocialStrats.exe`) vytvorí na ploche príkaz `powershell -ExecutionPolicy Bypass -File desktop\build.ps1`.

## Dokumentácia

- [Architektúra](docs/architektura.md): ako to funguje a čo je v ktorom súbore
- [API](docs/api.md): endpointy, parametre a tempo požiadaviek
- [Nasadenie](docs/nasadenie.md): ako zverejniť zmenu, hosting a doména
- [Bezpečnosť](docs/bezpecnost.md): prihlásenie, limity a výsledok testu
- [Pôvodný tímový projekt](docs/povodny-projekt.md): prvá verzia s AI agentom a prínos členov tímu

Prvá verzia stále beží na [rystats.azurewebsites.net](https://rystats.azurewebsites.net/).

## Obmedzenia

- Ceny sú z verejných, ale neoficiálnych API. Môžu sa kedykoľvek zmeniť alebo prestať fungovať.
- Ceny sú pre jedného dospelého s malou batožinou. Konečnú cenu určuje letecká spoločnosť.
- Wizz Air udáva jednu cenu na deň a účtuje v mene letiska odletu. Aplikácia ju prepočíta denným kurzom.

Projekt slúži na osobné a študijné účely. Nie je spojený so spoločnosťami Ryanair a Wizz Air. Fotky sú z Wikimedia Commons (autor a licencia sú pri každej), počasie z NASA POWER, mapa z OpenFreeMap a OpenStreetMap.
