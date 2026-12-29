# Nasadenie

| Časť | Kde beží | Ako sa aktualizuje |
|---|---|---|
| Stránka socialstrats.com | GitHub Pages, vetva `gh-pages` v **verejnom** repozitári `RYSTATS2` | `sh tools/publish-page.sh` |
| Server s cenami | Render, služba `socialstrats-api` | Render, Manual Deploy, Deploy latest commit |
| Záložná stránka socialstrats.onrender.com | Render, služba `socialstrats` | rovnako |

Všetko je na bezplatných plánoch.

> **Verejný repozitár `RYSTATS2` nemažte ani neskrývajte.** Bezplatné GitHub Pages fungujú len z verejného repozitára a Render z neho číta kód. Bez neho by stránka prestala fungovať.

## Zverejnenie zmeny

1. Zmenu uložte do gitu a pošlite do oboch repozitárov: `git push origin rework` a `git push private rework:main`.
2. Stránka: `sh tools/publish-page.sh`. Zverejní len to, čo je uložené v gite. Zmena je viditeľná o pár minút.
3. Ak sa menil server (`*.cs`), spustite nasadenie v Renderi.

Ak máte repozitár stiahnutý nanovo, pomenujte vzdialené repozitáre takto: `origin` je verejný `RYSTATS2`, `private` je tento.

## Nastavenia servera

| Premenná | Význam |
|---|---|
| `BEHIND_PROXY` | `true` na Renderi, aby limit platil pre skutočného návštevníka |
| `PAGE_ORIGINS` | Adresy stránok, ktoré smú čítať ceny, oddelené čiarkou |
| `GOOGLE_ID` | Verejné ID prihlásenia cez Google. Prázdne znamená, že prihlásenie je vypnuté a nič nie je zamknuté |
| `SESSION_KEY` | Tajný kľúč na podpis preukazov, aspoň 32 náhodných znakov. Je len na Renderi, nikdy v gite |

## Zapnutie prihlásenia

1. V Google Cloud vytvorte OAuth Client ID typu Web application s adresami `https://socialstrats.com`, `https://www.socialstrats.com` a `https://socialstrats.onrender.com`. Pre ukladanie ciest zapnite aj Google Drive API.
2. Na Renderi nastavte `GOOGLE_ID` a `SESSION_KEY` a nasaďte server.
3. Až potom vyplňte `GOOGLE_ID` vo `wwwroot/app.js` a zverejnite stránku.

## Obmedzenia bezplatného plánu

- Server po 15 minútach bez návštevy zaspí a budí sa asi minútu. Stránka to návštevníkovi povie.
- Render dáva 750 hodín mesačne spolu pre všetky bezplatné služby v účte.

## Doména

Doména je v Squarespace. Záznamy pre web: štyri `A` záznamy na GitHub Pages (`185.199.108.153` až `185.199.111.153`) a `www` ako `CNAME` na `pavollukacka.github.io`. Záznamy `MX` a `TXT` patria e-mailu, tie nemeňte.
