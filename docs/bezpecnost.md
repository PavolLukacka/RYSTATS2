# Bezpečnosť

## Čo môže návštevník bez prihlásenia
Hľadať, vidieť mapu a ceny, otvoriť cestu a rezervovať. Najviac 80 požiadaviek za 10 minút z jedného pripojenia.

## Čo je po prihlásení cez Google
Kalendár cien, všetky lety v daný deň, kombinácie letísk, časy odletu a pristátia a kontrola cien uložených ciest. Zámok je na serveri, nie iba na stránke. **Zapne sa až po vyplnení `GOOGLE_ID`** (pozri [Nasadenie](nasadenie.md)).

Server overí podpísané potvrdenie od Googlu a vydá vlastný preukaz na 30 dní. Zoznam používateľov nevedie. Všetky preukazy naraz zrušíte zmenou `SESSION_KEY` na Renderi. Zmení sa tým aj kód každého účtu, takže predplatitelia Premium by oň prišli, kým im v Stripe neopravíte `member`.

## Ochrana
| Hrozba | Ochrana |
|---|---|
| Boty a zahltenie | Limity na pripojenie a na účet, celá IPv6 domácnosť sa počíta ako jedna, rovnaké otázky sa spájajú |
| Vymyslené letiská, jazyky a dátumy | Odmietnu sa skôr, než sa server opýta leteckej spoločnosti |
| Falošné prihlásenie | Kontrola podpisu, vydavateľa, aplikácie a platnosti |
| Premium bez platby | O zaplatení rozhoduje server podľa Stripe. Cudzia, vymyslená ani zrušená platba neplatí. Keď Stripe neodpovedá, Premium sa neotvorí |
| Údaje o karte | Zadávajú sa len na stránke Stripe, k nám sa nedostanú |
| Vložený skript | Údaje idú do stránky len ako text, k tomu Content-Security-Policy |
| Podvrhnutá knižnica | Kontrolné súčty súborov z jsDelivr |
| Veľké alebo pomalé požiadavky | Limit veľkosti a času |
| Čítanie cien inou stránkou | CORS povoľuje len naše adresy |

## Test
29. 12. 2026 prešla miestna kópia 68 útočnými kontrolami bez chyby (`tools/security`). Bol to vlastný automatický test, nie nezávislý audit.

Premium má vlastný test (`premium.py`) s náhradou za Stripe. So skutočným Stripe ešte skúšané nebolo.

## Čo ostáva
- Vytrvalého útočníka s mnohými pripojeniami limity len spomalia.
- GitHub Pages nedovolí nastaviť hlavičky, preto stránku možno vložiť do cudzej stránky. Prihlasovacie okno patrí Googlu a má vlastnú ochranu.
- Preukaz je uložený v prehliadači. Kto má prístup k prehliadaču, má aj preukaz.
