# Nasadenie

| Časť | Kde beží | Ako sa aktualizuje |
|---|---|---|
| Stránka socialstrats.com a účty | Cloudflare, Workers & Pages, projekt `socialstrats` | `sh tools/publish-web.sh` |
| Záloha na GitHube | GitHub Pages, vetva `gh-pages` v **verejnom** repozitári `RYSTATS2` | `sh tools/publish-page.sh` |
| Server s cenami | Render, služba `socialstrats-api` | Render, Manual Deploy, Deploy latest commit |
| Záložná stránka socialstrats.onrender.com | Render, služba `socialstrats` | rovnako |

Všetko je na bezplatných plánoch.

> **Verejný repozitár `RYSTATS2` nemažte ani neskrývajte.** Bezplatné GitHub Pages fungujú len z verejného repozitára a Render z neho číta kód. Bez neho by stránka prestala fungovať.

## Zverejnenie zmeny

1. Zmenu uložte do gitu a pošlite do oboch repozitárov: `git push origin rework` a `git push private rework:main`.
2. Stránka: `sh tools/publish-web.sh` nahrá stránku aj účty (`web/`) na socialstrats.com. `page.zip` cez New deployment už **nenahrávajte**, vypli by ste tým účty. `sh tools/publish-page.sh` aktualizuje zálohu na GitHube. Zverejní sa len to, čo je uložené v gite.
3. Ak sa menil server (`*.cs`), spustite nasadenie v Renderi.

Ak máte repozitár stiahnutý nanovo, pomenujte vzdialené repozitáre takto: `origin` je verejný `RYSTATS2`, `private` je tento.

## Nastavenia servera

| Premenná | Význam |
|---|---|
| `BEHIND_PROXY` | `true` na Renderi, aby limit platil pre skutočného návštevníka |
| `PAGE_ORIGINS` | Adresy stránok, ktoré smú čítať ceny, oddelené čiarkou |
| `GOOGLE_ID` | Verejné ID prihlásenia cez Google. Prázdne znamená, že prihlásenie je vypnuté a nič nie je zamknuté |
| `SESSION_KEY` | Tajný kľúč na podpis preukazov, aspoň 32 náhodných znakov. Je len na Renderi, nikdy v gite. Po spustení Premium ho nemeňte, inak predplatné stratí väzbu na účty |
| `STRIPE_KEY` | Obmedzený kľúč (restricted key) zo Stripe. Je len na Renderi, nikdy v gite. Prázdny znamená, že Premium sa nepredáva |
| `STRIPE_PRICE` | ID ceny predplatného v Stripe (`price_...`) |
| `FREE_PREMIUM` | E-maily ľudí s Premium zadarmo, oddelené čiarkou. Len na Renderi, nikdy v gite (repozitár je verejný). Človek sa musí po pridaní odhlásiť a znova prihlásiť |
| `REVIEW_CODE` | Kód pre recenzentov Google Play (aspoň 20 znakov). Len na Renderi a vo formulári v Play Console. V aplikácii pre Android ním otvoria celú aplikáciu bez účtu Google. Po kontrole ho vymažte alebo zmeňte, staré prihlásenia tým hneď skončia |
| `STRIPE_SELLS` | `true` znamená, že oficiálnym predajcom je Stripe (Managed Payments): rieši DPH v jednotlivých krajinách, reklamácie platieb a podporu k platbám, za 3,5 % navyše k bežným poplatkom. Slovensko je podporované, Stripe musí účet schváliť |

## Zapnutie prihlásenia

1. V Google Cloud vytvorte OAuth Client ID typu Web application s adresami `https://socialstrats.com`, `https://www.socialstrats.com` a `https://socialstrats.onrender.com`. Pre ukladanie ciest zapnite aj Google Drive API.
2. Na Renderi nastavte `GOOGLE_ID` a `SESSION_KEY` a nasaďte server.
3. Až potom vyplňte `GOOGLE_ID` vo `wwwroot/app.js` a zverejnite stránku.

## Vlastné účty (e-mail, Facebook, Microsoft)

Kód je vo `web/`, beží na Cloudflare pri stránke a databáza je v Durable Object `Accounts`. Cenový server účty nevidí: dostane potvrdenie podpísané kľúčom, ktorý vznikol v databáze a nikdy ju neopustí, a overí ho verejným kľúčom z `https://socialstrats.com/api/account/keys`. Žiadne spoločné tajomstvo netreba.

1. Najprv nasaďte cenový server (`Members.cs`), inak by sa ľudia nedostali k zamknutým cenám.
2. Vo `web/wrangler.json` dajte `ACCOUNTS_OPEN` na `"true"` a spustite `sh tools/publish-web.sh`.
3. Aplikácia pre Android ich ukáže až po `ACCOUNTS_IN_STORE` na `"true"`. Predtým v Play Console upravte formulár Bezpečnosť údajov (e-mail, meno, cesty) a zadajte adresu na zmazanie účtu `https://socialstrats.com/privacy#delete`.
4. Facebook, Microsoft a odkazy na nové heslo: `node tools/login-setup.mjs facebook` (alebo `microsoft`, `mail`). Tlačidlá sa objavia samy. Bez `mail` dostane človek pri registrácii záchranný kód.

E-mail z Facebooku a Microsoftu sa len zobrazuje. Účty sa podľa neho nespájajú, lebo ho nikto neoveril. Kto má Premium cez Google, musí sa ďalej prihlasovať cez Google.

## Zapnutie Premium

Najprv musí fungovať `https` a prihlásenie, lebo predplatné patrí k účtu.

1. V Stripe vytvorte produkt s opakovanou cenou (daňový kód `txcd_10103000`, softvér ako služba na osobné použitie) a v nastaveniach zapnite Customer Portal so zrušením predplatného.
2. Vytvorte restricted key s právami: Checkout Sessions zápis, Customer Portal zápis, Subscriptions čítanie, Prices čítanie. Nič iné.
3. Na Renderi zadajte `STRIPE_KEY` a `STRIPE_PRICE`. Začnite v testovacom režime a kúpte si Premium testovacou kartou zo stránok Stripe.
4. Pred ostrým predajom doplňte údaje predajcu, obchodné podmienky a odstúpenie od zmluvy.

## Partnerské odkazy

Ubytovanie a služby pri ceste sú zatiaľ obyčajné odkazy bez provízie. Po schválení v partnerskom programe vložte jeho odkaz do `PARTNERS` vo `wwwroot/app.js`, s `{url}` na mieste cieľovej adresy. Odkazy sa potom samy označia ako reklama. Zároveň upravte prvú vetu v `privacy.html`, ktorá hovorí, že stránka reklamu nemá.

## Obmedzenia bezplatného plánu

- Server po 15 minútach bez návštevy zaspí a budí sa asi minútu. Stránka to návštevníkovi povie.
- Render dáva 750 hodín mesačne spolu pre všetky bezplatné služby v účte.

## Doména

Doména je kúpená v Squarespace, ale jej záznamy sa od 29. 12. 2026 spravujú v **Cloudflare** (nameservery `dana.ns.cloudflare.com` a `jihoon.ns.cloudflare.com`, bezplatný plán). Zmeny záznamov v Squarespace už nemajú účinok. Certifikát https dáva Cloudflare. Trasa (route) `socialstrats.com/*` posiela návštevníkov na projekt `socialstrats`. Pod ňou zostal záznam na `pavollukacka.github.io`: keď trasu zmažete, stránku hneď ukazuje záloha z GitHubu. Záznam `garancky` patrí inej aplikácii a záznamy `MX` a `TXT` patria e-mailu, tie nemeňte.
