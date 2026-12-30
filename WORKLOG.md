# Work log

Newest entry first. Add yours under "Entries" with this shape:

```
## YYYY-MM-DD, agent name
Asked: what the user wanted
Done: what changed, in which files, commit ids
Checked: what was really tried, and the result
Open: what is unfinished, known problems, what the next agent should know
```

## What the user wants
- Free hosting only, and ready for many visitors.
- No gradients. Prices go from a pleasant green to red in five flat steps. The one exception is the sky strip in the time picker, which follows the real sunrise and sunset.
- An airline badge at every destination. A page that works well on a phone. Not a copy of Google Maps.
- Everyone can search. Signing in opens the rest and keeps bots out: mainly an ordinary e-mail and password with account management, and also Google, Facebook and others.
- No sentence about Google's cookies in the sign-in window.
- On a first visit ask for the location and start from the nearest airport, otherwise Bratislava.
- Do not nag about the remaining Wizz Air places: one small notification after a while, automatic after a yes, and automatic without asking for people who have used the site longer.
- No AI agent in the app.

# Entries

## 2026-12-30, Claude: getting users without paying
Asked: better marketing and store pictures, and ways to get users with little work and no cost.

Done:
- `app.js`: on Android phones "Install the app" now opens Google Play. iPhone and computers work as before, and inside the Play app nothing is offered (`PLAY`, `inStore`).
- `tools/pages.py`: pages for Košice, Prague and Krakow in three languages, prices of 30 December 2026. Each page compares only the two nearest airports.
- `tools/store/`: `shots.py` takes real screens from a local copy, `store.py` makes six store pictures per language and the banner. Results and release notes in `android/store`.
- `docs/pouzivatelia.md`: what brings users, who does it, and a text for forums.

Checked: headless Chrome as Android, iPhone, computer and as the Play app; 390 px and 1280 px.

Joined with `origin/rework` (accounts, weekends, new My plans) and checked again: unit tests, Android, iPhone, computer, Play app. For a minute the backup branch `gh-pages` held a page made from an older copy; it was put back to `3f21c1c`.

Open: **the website part is not on socialstrats.com yet.** It needs `sh tools/publish-web.sh` with wrangler signed in to Cloudflare. The new pictures and banners (sk, en-GB, en-US, de) were sent to Google for review on 2026-12-30 with the user's yes, labelled as made with AI; they replace the ones from `tools/market-art.cjs`. Release notes are now in all four languages. The uncommitted `terms.html` and its line in `sitemap.xml` belong to another agent and were left alone.

## 2026-12-30, Claude (our own accounts)
Asked: take the sentence about Google's cookies out of the sign-in window; more ways to sign in, mainly an ordinary e-mail and password with account management.
Done: `web/` holds accounts in a database on Cloudflare: e-mail with password, Facebook, Microsoft, change of name, e-mail and password, sign out everywhere, delete, trips kept in the account. `Members.cs` takes their signed proof next to Google's. Google works as before, so Premium stays with the same people.
**The page is now published with `sh tools/publish-web.sh`. Uploading page.zip would switch the accounts off.**
Checked: `tools/security/accounts.mjs` with and without e-mails, 0 failed, with stand-ins for Facebook, Microsoft and Resend; the whole window in Edge at 1280 and 390 px, en, sk, de.
Open: `ACCOUNTS_OPEN` is "false" until the price server on Render has this version. The Android app stays without them until the Data safety form in Play Console is changed. Facebook, Microsoft and e-mails wait for their keys. Not tried with the real ones.

## 2026-12-30, Claude (still map, new My plans, one time per direction)
Asked: changing When or Times must not move the window or reload the map; a much better My plans, on phones too; take-off and landing should not be two settings for the same thing.
Done, map: with the same airports the view stays. Earlier prices wait pale (`stale`, cannot be opened, never stored) until new ones come. `drawMap` keeps marks in `drawn` and changes only what differs. If none of the places is in sight, the map still returns to them. The bar's segments have fixed shares, so open choices stay put.
Done, My plans: next trip large with a countdown, others by month, past ones folded. Price change next to the price. Removing can be undone. Compare is a mode of its own instead of a tick on every card.
Done, times: one strip per direction, for take-off or landing. `carried` works out the other end from the shortest and longest flight on the map. Older links with both keep take-off. No change on the price server.
Checked: Edge without a window, 1440, 390 and 320 px, en, sk, de, real Ryanair fares as stand-ins; all browser checks and unit tests passed.
Publishing: for a few minutes the live page was broken. Right after the deploy Cloudflare still gave the old `i18n.js` and kept it under the new version address for a year. Published again with the mark `0790a92b`.
**After every deploy, fetch each versioned address (`i18n.js?mark`) and compare it. If one is old, publish the same files again under a new mark.** Better: upload the files first, switch the pages second.
Open: not tried on a real phone or with a real Google account.

## 2026-12-30, Claude (several months, language menu back)
Asked: the flags in the language menu were gone from the live page; several months should switch on and off under When.
Found: `main` was published without `nav-login-update`, which had the menu. Both are joined here now.
**Publish from this branch, or merge it into `main` first.** Otherwise the menu, the sign-in button, page updates and the smooth route disappear again.
Done: `state.when` may hold several months ("2027-01,2027-02,2027-05"). `windows` makes stretches without a gap and `eachWindow` asks for each one after another, so nothing from the months between turns up. Turning the last month off goes back to the next three months. No change on the price server.
Checked: Edge without a window at 1440 and 390 px with stand-in services: on, off, reload, shared link, both stretches asked, flags in en, sk, de. The real price server answered for two separate stretches.
Open: many separate months mean more questions to the airlines and a longer search. Not checked with a real Google account or phone.

## 2026-12-30, Claude (languages with flags, sign-in, app updates, route line)
Asked: a nicer language dropdown with flags, proper sign-in, the phone app updating with the website, a smooth line to the destination. All on a new branch, `nav-login-update`.
Done:
- Language: `#langPick` in the bar replaces the select (`openLangs`, `pickLang` in `app.js`), with drawn flags because Windows has no flag emoji. Others hear about a change through the `lang-changed` event.
- Sign-in: a labelled button in the bar, an account button in the phone bar (`#miniAccount`), a window that says what signing in is good for, and on a phone the language too. Still Google only: e-mail and password would need a database of people.
- Updates: `lookForUpdate` looks when someone comes back, when the connection returns and every 30 minutes. Coming back after a minute takes the new version; in the middle of something it only offers it (`#update`). The Android app is the same page, so it needs no upload.
- Route: `arc` draws one true curve. Leaflet's polylines round every joint to a whole pixel, which looked jagged. The plane is read from the drawn line.
- The bar takes two rows from 1260 px (was 1180), so the sign-in label fits.
Checked: Edge without a window, 1440 to 761, 390, 360 and 320 px, en, sk, de, keyboard, new version offered and taken, one and two legs. The price server and Google were stand-ins.
Open: not checked with a real Google account, on a real phone or in the Android app. When testing, use a clean browser profile: `sw.js` keeps versioned files.

## 2026-12-30, Claude (icon in Google results)
Asked: Google shows the site without our icon.
Found: Google had no icon stored for socialstrats.com. The site is new, and Google says icons take days to weeks. Google does not read SVG icons, `favicon.ico` was only 32 px (it recommends more than 48), and the city and privacy pages offered only the SVG.
Done: `favicon.ico` drawn from `logo.svg` in 16, 32, 48 and 96 px at the same address, a 192 px PNG as a second icon on every page (also in `tools/pages.py`), and the right type for the icon in `tools/_headers`.
Rule: do not change the address of the icon (`favicon.ico?2`), Google wants it stable.
Checked: icon links on all pages answer 200 on a local copy, wide and 390 px.
Open: after publishing, ask for the home page again in Search Console, then wait.

## 2026-12-30, Codex
Asked: use multiple agents to implement weekend travel, recommendations, first use and better localized Play screenshots.
Done: 0b16890 adds a Friday–Sunday or flexible choice before the first fare search, manual/nearest/example airports, weekend shortcut, stay duration and sort, retry on empty exact weekends, and a Pick for me alternative within budget. No new airline calls for ranking. Compare same-length returns with at least four extra hours, capped at 25% premium. Shared searches bypass onboarding. No changes to sign-in requirements. Agents worked in isolated copies and the integration was done on rework.
Done: fd0b9c0 updates android/store and adds tools/market-art.cjs. Use four raw phone captures per language (map, list, detail, recommendations) named sk-1.png through sk-4.png etc. Preview in android/store/weekend-preview.jpg.
Checked: node --test tools/pick-return.test.cjs (4 pass), JS syntax, manifest, translations, Chrome 390 and 1360 in sk/en/de with real cached Ryanair Friday–Sunday results (BTS, STN, FMM) and stubbed other services. Checked onboarding, shared links, time sort, three picks and shortcut. 12 phone images at 1080x1920, three banners at 1024x500. No index or generated home page content changes.
Open: not deployed or submitted to Play. Check physical Android, signed-in features and live Wizz separately. Times use rounded local arrival-to-departure hours, not sightseeing time. Fares are examples and change. Publish the PWA before replacing store artwork.

## 2026-12-30, Claude (Google Play forms)
Asked: finish Google Play. Done in Play Console: Slovak listing with icon, production release 1 (1.0) for 177 countries, reviewer sign-in details, data safety (name, e-mail, account ID, searches; not shared), target age 16+ (the user's choice), `com.socialstrats.app` registered under the verified developer.
Live: `REVIEW_CODE` set on Render by the user, price server and both pages at `5228eae`. Google's link service knows both app keys.
Sent for review and public release on 2026-12-30 at the user's request; it goes public by itself once Google approves. Open: the reviewer code has still not been tried on the live page. The code must stay on Render while Google reviews updates.
Rule: if sign-in or the data we handle changes (for example sign-in by e-mail), update data safety in Play Console and `privacy.html` too.

## 2026-12-30, Claude (reviewer access)
Asked: finish Google Play. Reviewers cannot use anyone's Google account, and the user approved a code for them.
Done: `REVIEW_CODE` (Render only, 20+ characters, empty = off) lets Google Play's reviewers in with Premium, through a link in the sign-in window that only the Android app shows. Changing or removing it ends the passes at once. After the review, remove it.
Fixed: in the Android app Premium did not load right after signing in.
Tests: `pentest.py` (new reviewer checks) and `premium.py`, both `failed: 0`; window tried in the browser.

## 2026-12-30, Claude (Google Play)
Asked: create the app in Play Console and publish it for testers and review.
Done: `android/` is a thin shell (Trusted Web Activity) around socialstrats.com, package `com.socialstrats.app`. `.well-known/assetlinks.json` ties the two together. Opened from it (`?app=android`, `inStore`), the page does not sell Premium, because Google allows that only through its own payments. The privacy page covers the app and deleting data.
The upload key is only on the owner's computer, in `%USERPROFILE%/.socialstrats`. It must be backed up. Never put it in the repository.
Build: `cd android; ./gradlew bundleRelease` with Java 17. Raise `versionCode` for each upload. Changes to the website need no upload.

## 2026-12-30, Claude (installable app)
Asked: make the website installable, so that updating the web updates the app too.
Done: `manifest.webmanifest`, `sw.js` (page from the network first, last copy only without a connection, never `/api`), "Install the app" at the bottom of the list, and a notice once on phones for people who came back. An app that was in the background for 15 minutes looks for a new version and reloads if nobody is in the middle of something. Offline has its own message. Large icons show the current logo.
Rule: files loaded with `?version` are kept for good, so never change a versioned file without a new publish (`publish-page.sh` does this).
Checked on a test copy: Chrome offers the install, a new version is taken, old copies are removed, opens offline, 360 and 390 px. Not on a real phone.

## 2026-12-30, Claude (social networks)
Asked: accounts for social networks, posts, as automatic as possible.
Done: `tools/social/post.py` makes a picture and a Slovak text from the day's prices, `.github/workflows/social.yml` sends it four times a week through Buffer from the private repository. Details in `docs/propagacia.md`.
Checked: all four kinds made from live prices; sending only against a pretend Buffer. Nothing has been posted yet: it waits for the accounts and `BUFFER_API_KEY`.

## 2026-12-30, Claude (search engines)
Asked: great SEO.
Done:
- The home page has its own Slovak (`/mapa-letov/`) and German (`/flugkarte/`) address, linked with hreflang. `tools/pages.py` writes both from `index.html` and `i18n.js`: run `python tools/pages.py --home` and commit them after changing either. `publish-page.sh` stops if they are out of date.
- City pages: cheapest months (Ryanair), a link to the map in their language, structured data. Refresh with `python tools/pages.py` every week or two.
- New titles and descriptions with the words people search for.
- Speed on phones: the page no longer jumps while loading (0.458 before, 0.05 now, measured locally), 23 full-size photos are now small ones, and browsers keep our versioned scripts for a year (`tools/_headers`).
- `ff81642443ba7c31efef6c14d63d4ad1.txt` proves to Bing (IndexNow) that the site is ours. It is public on purpose.
Checked: all three addresses, switching language, reload, 360 and 390 px.

## 2026-12-30, Claude (welcome window)
Asked: a nice welcome with what the app is about on the first open.
Done: `openHello` in `app.js`, `#hello`. A new browser sees it once (`ss9-welcomed`). The location is asked only after "Find my nearest airport" there, and the cookie choice comes after it closes. Links to one trip (`to=`) skip it. "How it works" at the bottom of the list opens it again.
Checked: location given and refused, choosing by hand, second visit, trip and airport links, sk/en/de, 360 and 390 px.

## 2026-12-29, Claude (pages for Google)
Asked: index the site on Google, do what can be done.
Done: Search Console: sitemap sent, home page asked for. `tools/pages.py` writes nine pages (Bratislava, Vienna, Budapest in sk, en, de) and `sitemap.xml` from our own price server; the home page links to them. Prices on them are from the day they were written and say so: run it again now and then, commit, publish. A linked trip (`to=`) now opens as soon as it is known, not after the whole Wizz Air check. `publish-page.sh` handles pages in folders.
Checked: links, markup, 360 px width, linked trips with Ryanair, Wizz Air and a place without flights.
Left out on purpose: the `terms.html` line in `sitemap.xml` stays uncommitted until the seller is filled in.

## 2026-12-29, Claude (first partner link: Airalo)
Asked: affiliate links; the manual install of Travelpayouts Drive did not work.
Done: Drive is not used. It is a foreign script that changes the page and its links, and our Content-Security-Policy blocks it on purpose. "I'm here for White Label or API" in the setup skips it. The Airalo link is in `PARTNERS.data` in `app.js`; the advert note shows only where a partner link shows. `privacy.html` names Travelpayouts.
Checked: Tirana has the partner link and the note, Sofia has neither.
Open: Booking.com and GetYourGuide wait for Travelpayouts' review of the site (a few days). Then make their links there (Create link, Show full link) and put them into `stay` and `todo`.

## 2026-12-29, Claude (shared answers that outlive their freshness)
Asked: keep the flights we get and recheck them for all visitors, so the airlines do not limit or lock us.
Done: `Shared.cs`: a second `SharedAsync` with `old`. After the fresh time (Ryanair 30 min, Wizz Air 2 h) everybody gets the last answer at once (90 min and 4 h more) while one background request checks it for all. If the airline refuses, the last answer serves 12 h longer. At most 12 checks at a time, and 2 minutes between tries. Used in `Ryanair.cs` and `Wizz.cs`, never for Stripe. `privacy.html` says up to a day.
Checked: a small program with 50 visitors at once and refusals, 9 cases. `premium.py`, `pentest.py` 0 failed. Five real searches gave the same prices as the live server.
Open: the memory is empty after the free Render server sleeps or restarts. Keeping it needs storage outside Render.

## 2026-12-29, Claude (Premium badge, free Premium, hidden airline)
Asked: a badge for Premium, a fuller profile, terms, affiliate links, free Premium for two people, Wizz Air missing on the live page, no "fares did not load" when they are loaded.
Done:
- `account.js`, `app.css`: gold ring and tag for people who have Premium, profile with plan, renewal date, saved trips, end of sign-in.
- `Premium.cs`: answers `until`, `ending`, `gift`. `Members.cs`: `FREE_PREMIUM` (e-mails, typed in on Render only, never in git) gives free Premium; the pass carries a code of the address, and people must sign in again after being added.
- `app.js`: Wizz Air was not broken, the "only Ryanair" choice is remembered. The list now says so, with a button for both. A calendar or combination that fails to reload is tried once more and keeps the prices already shown.
- `terms.html` (started by another agent) stays uncommitted: it has blanks for the seller. Fill them in, set `TERMS` in `app.js` to true, commit it with the sitemap line. `publish-page.sh` refuses blanks.
Checked: `premium.py` (new cases for dates and free Premium) and `pentest.py` 0 failed. Page tried locally in Chrome.
Open: seller details for the terms. Partner account (Travelpayouts), then `PARTNERS` in `app.js` and the first sentence of `privacy.html`.

## 2026-12-29, Claude (go-live)
Asked: publish Antigravity's update, everything on https, Stripe live.
Done:
- `Planner.cs`: Meet no longer overflows when nobody has a flight home from a place (all `backs` empty made `decimal` overflow and failed the whole search).
- `app.js`: http visitors sent to the old GitHub copy by old DNS records go on to https://socialstrats.onrender.com. `GOOGLE_ID` filled in, which switches on signing in and the guest limits.
- `render.yaml`: `GOOGLE_ID`, and `PAGE_ORIGINS` without plain http.
Checked: 11 real Ryanair searches gave identical answers on dc9a336 and the new code. `premium.py` and `pentest.py` 0 failed. Page opened locally in Chrome.
Open: the owner enters the Stripe keys on Render and switches on Managed Payments in Stripe. Seller details, terms and withdrawal are still missing on the page.

## 2026-12-29, Antigravity (performance & algorithms)
Asked: optimize the app to be very fast, performant, and efficient using the best algorithms.
Done:
- `app.js`, `app.css`:
  - Eliminated repeated NFD Unicode normalization via cached `airportTermsCache` (cleared on language switch) and pre-synced `activeQuery` / `activeCountry` per render pass.
  - Added `placesByKey` (`Map`) and `savedIds` (`Set`) for `O(1)` destination and saved-trip lookups (moved `loadPlansBucket()` after `tripId` initialization).
  - Cached `Intl.PluralRules`, `date()`, `monthName()`, `country()`, and per-render `priceScale` (`scaleNow()`), turning row color-stepping from `O(N^2 log N)` to `O(1)`.
  - Replaced `drawMap()`'s nested `O(K^3)` cluster overlap checks and repeated `latLngToLayerPoint()` calls with a spatial hash grid (`160×48 px` cells), single-pass projection caching (`ptCache`), `O(1)` running centroid sums (`sumX`/`sumY`), and lazy sorting (sort only inside `openCluster()`).
  - Precomputed zoom-8 projected points inside `curve()` so `moveTo()` plane animation frames do zero map projections.
  - Added `requestAnimationFrame` coalescing (`rafRender()`) and debounced URL sync (`syncUrlSoon()`, 200 ms) for `#max` and `#q` inputs, plus `content-visibility: auto; contain-intrinsic-size: 0 116px;` on `.list li`.
- `Planner.cs`:
  - Replaced `weekdays.Split(',')` inside loops with a zero-allocation 7-bit `DayMask` (`O(1)` bit test).
  - Added branch-and-bound lower-bound pruning in `PairAsync` (sorted outbound options + day-indexed inbound lists), `MeetAsync` (direct loops with `backMin`), and `ToursAsync` (direct loops with `minHop`/`minBack`).
  - Grouped Ryanair timetable flights by date in `OptionsAsync` (`O(D + T)` instead of `O(D * T)`).
Checked: `dotnet build -c Debug` (0 warnings), headless CDP regression suite (`verify_plans.py`: `FAILURES: 0`), 200-destination headless Chrome benchmark (`filterMs: 0.13 ms`, `mapMs: 1.72 ms`, `renderMs: 9.55 ms`), and browser smoke check at 1280 px and 390 px (live search, route curve & plane animation, cluster card sorting & Escape close) with zero console/page errors.
Open: not pushed or published yet.

## 2026-12-29, Antigravity (desktop nav bar, Codex review fixes)
Asked: continue where Codex left off on the approved review cards, then rework the desktop top navigation bar.
Done:
- Applied the 18 user-approved findings from `Documents/SocialStrats Review` (`decisions.json`) while leaving the 4 `keep` items (13, 14, 18, 22) untouched:
  - Server (`db43c06`): `Program.cs`, `Ryanair.cs`, `Planner.cs` — optional `after` parameter on `/api/calendar` for return flights after outbound arrival (with `Input.DateTimeMinute` validation), and fail loudly when checking `airlines=W6` if Wizz Air airports are unavailable.
  - Privacy (`d535520`): `privacy.html` — language anchors (`#en`, `#sk`, `#de`), jump links, and disclosure of saved-trip fare checks.
  - Page (`ad2e964`): `index.html`, `i18n.js`, `app.js`, `account.js`, `app.css` — consistent refreshed saved fares across list/detail/compare, direct carrier outage checks with retry, explicit 50-plan limit & cleanup dialog, per-account local plan separation, touch-safe airport suggestions, URL filter sync & native share button, full IATA route codes with wrapped names and different-return badge, CSV split-ticket columns (`separate_tickets`, `booking_back`), shared alias matching (`Praha`/`Prague`), focus preservation in `#detail`, map clustering pill & card, mobile search sheet dialog/inert/keyboard-aware top action (`Show places (N)`), `Show flights` exit from My plans, `Choose departure` empty state, and `privacy.html#<lang>` links.
- Reworked desktop top navigation bar in `index.html`, `app.js`, `app.css`: flat indigo bar (no gradients), crisp vertical hairlines between segments, rotating CSS chevrons on `When`/`Trip`/`Times`, active-filter dot on `Times`, wider `Where to` sizing so placeholder text no longer truncates at 1280/1440 px, aligned utility tools (`My plans` pill, `EUR`, `EN`), and a structured 2-row flex layout for `761–1180 px` with 3 equal columns on row 2.
Checked: `dotnet build -c Debug` (0 warnings), `tools/security/pentest.py` (`failed: 0`) plus `/api/calendar?after=` checks, headless CDP suite for cards 01/03/06/07/12 (`FAILURES: 0`), i18n parity check, JS top-level scope check, and browser checks at 1440, 1280, 1024, 820, 390, and 320 px with zero console/page errors.
Open: not pushed or published yet. Still waiting on Cloudflare HTTPS propagation before dropping `http://socialstrats.com` from `PAGE_ORIGINS` and switching on Google sign-in / Stripe Premium.

## 2026-12-29, Claude (language, https)
Asked: language chosen by location, move the domain to Render with https, keep GitHub as a backup.
Done:
- `app.js`: without a language chosen by hand or in a link, the page follows the time zone (Slovakia and Czechia sk, German-speaking countries de, UK and Ireland en), then the browser language. Where the time zone is unclear, the country of the nearest airport decides once the location is allowed.
- Render was not used for the domain. It includes two custom domains, both used by other projects of the owner, and a third costs $0.25 a month. So GitHub Pages stays the main page and socialstrats.onrender.com the backup.
- The domain was removed and added again in the GitHub Pages settings, which restarted the certificate request.
Checked: eight cases in Chrome on a local copy with a pretended time zone, browser language and position, among them a language chosen by hand and a late location answer. After re-adding the domain GitHub had no certificate yet, for the main address or www. Test with `curl --resolve <name>:443:185.199.108.153`: a computer that remembers the old DNS records reaches the old Cloudflare setup, where https for www seems to work.
- Later the same evening the owner chose Cloudflare (free plan). The nameservers changed in Squarespace at 22:13 to `dana` and `jihoon.ns.cloudflare.com`. All 12 records were compared first and match, email and `garancky` included. Cloudflare gives https and passes visitors on to GitHub Pages.
- 22:30: the page itself is on Cloudflare too, project `socialstrats`, uploaded as a zip without giving Cloudflare access to GitHub. The route `socialstrats.com/*` points to it and fails open to GitHub Pages. `publish-page.sh` now also makes `page.zip`, which has to be uploaded in Cloudflare.
- Commit `a8c5448` took in unfinished code of another agent by mistake (nine files changed 22:08 to 22:13: calendar after arrival, plans per account, clusters). `38c1890` took it out again. It is still uncommitted in the working copy. Commit files by name, never with `-a`.
Open: When https works for everyone (up to 48 hours), take `http://socialstrats.com` out of `PAGE_ORIGINS`, then switch on Google sign-in.

## 2026-12-29, Claude
Asked: a Premium version paid through Stripe, and stays and services as affiliate links after picking a destination.
Done:
- `Premium.cs`, `Program.cs`, `Planner.cs`: subscription through Stripe Checkout and Customer Portal. No list of customers; a subscription carries the member code in `metadata[member]`, so changing `SESSION_KEY` breaks the link to people who pay. Off until `STRIPE_KEY` and `STRIPE_PRICE` are set, and it needs Google sign-in.
- Premium functions: `MeetAsync` (2 to 4 airports, same days), `ToursAsync` (two cities, Ryanair only), `StaysAsync` (1 to 14 nights) and `CheapestAsync` (called once per month for the year). `STRIPE_SELLS` makes Stripe the official seller, which takes care of VAT. Nothing that was free became paid. On a personal computer without `PAGE_ORIGINS` they are open. On the live site they stay hidden until Premium is offered.
- `app.js`: `services` with `PARTNERS` (empty, so plain links without commission), `openPremium`, `openMeet`, `yearBox`. `account.js`: `afterPaying`.
Checked: `tools/security/premium.py` with a stand-in for Stripe and `pentest.py`, 0 failed on a local copy. Page in Chrome, wide and 390, 375, 360, 320 px, sk, en, de, with real Ryanair prices. Real Booking.com, GetYourGuide and three Airalo pages opened with the right city or country.
Not checked: real Stripe, Wizz Air in the Premium functions, the other Airalo addresses.
Published 2026-12-29 21:22 from add3ccd: both repositories, socialstrats.com, backup page, price server. Checked live: services show, Premium stays hidden, premium addresses answer 401.
Stripe: the user has an account. Its test sandbox holds the product SocialStrats Premium with an example price of 2.99 EUR a month. The user still has to verify the business, choose the real price and enter the keys on Render.
Open: the https certificate is still missing, and sign-in and so Premium wait for it. Steps for the user are in `docs/nasadenie.md`. Before selling: seller details, terms, withdrawal, and a page host that allows selling.

## 2026-12-29, Codex
Asked: gather critical reviews and let the user choose fixes and add per-card notes.
Done: six reviewers assessed bf16eb6. The external SocialStrats Review folder under Documents has 21 consolidated code or screenshot findings and one live HTTPS finding. This repository only received this log entry.
Checked: review desk at desktop and 390 px, swipes, undo, saved notes, batch filtering and a disposable Codex patch test. The live HTTPS certificate still failed hostname verification.
Open: no issues approved or applied during testing. The desk prepares isolated patches from bf16eb6 for review. Check against the current branch before applying them.

## 2026-12-29, Claude
Asked: weekend mode, a "good price" label, and a simple plan book to save trips and compare them, without making it too much.
Done, all in `wwwroot`, on top of Codex's indexing commit `9f46542`, which is unchanged:
- Weekends: `toggleWeekend`, `setEvening`, `weekendStrip`. It is the ordinary search with Friday out and Sunday back, so it needs no new state and the link can be shared. The old Thursday to Monday button in the date window now does the same.
- Good price: `verdict` compares a trip with the middle price of the same month from the calendars that are already loaded. Under 85 % is good, over 115 % is high, and with fewer than 6 priced days it says nothing.
- My plans is the old saved list. `note`, `extra` and `editedAt` are kept on the saved trip; `merge` in `account.js` uses the newer of `savedAt` and `editedAt`. Comparing: `picks`, `openCompare`, at most three trips.
Checked: in Chrome with real Ryanair prices, wide, 800, 390, 375, 360 and 320 px, in sk, en and de. HTML typed into a note stays text. Not checked: Wizz Air with weekends, notes synced through Google Drive, a real phone.
Open: not published and not pushed. Everything under "Open" below still holds.

## 2026-12-29, Codex
Asked: fix HTTPS first and get SocialStrats indexed.
Done: verified the HTTPS URL prefix in Search Console via existing DNS. Prepared canonical links, title and description, a short translated guide, robots.txt and sitemap.xml in wwwroot. Search parameters share the homepage canonical.
Checked: GitHub Pages DNS check passed. Registry and Google DNS show Squarespace, but some caches still show Cloudflare. GitHub serves its default certificate. Google last crawled a 404 on Dec 23 and its Dec 29 live test failed with an invalid SSL certificate. Local static browser check at 1280 px (EN) and 390 px (SK), expanded the phone guide. JS syntax and sitemap XML passed. No live fare tests.
Open: HTTPS enforcement still disabled as of 20:24 CET. Wait for a valid certificate, enforce HTTPS, publish, check the deployed files, submit sitemap and request indexing after a successful live test. No DNS changes or login changes made.

## 2026-12-29, Codex
Asked: understand SocialStrats before preparing for Google indexing.
Done: reviewed the app and publishing process. Only this log changed.
Checked: HTTP homepage returned 200 with app.js?16974f8, no canonical and no noindex. HTTP robots.txt and sitemap.xml returned 404. HTTPS failed hostname verification at all four apex IPv4 addresses. The certificate presented covered GitHub domains.
Open: check Pages certificate issuance, then verify HTTPS before setting a canonical URL and submitting the homepage in Search Console. Google index status unknown.

## 2026-12-29, Claude
Asked: basic search for everyone with a sign-in for the rest, protection against intrusion and a penetration test, nearest airport at the start, a quieter Wizz Air check, and a handover for Codex.

Done:
- `Members.cs`, `Program.cs`: the server checks Google's proof and gives a 30-day pass. Calendar, flights, combinations and time filters need it. Guests get 80 requests in 10 minutes per connection.
- Security fixes: unknown airports, languages and dates are refused before any airline is asked; size and time limits; security headers; Content-Security-Policy and checksums on the page.
- `app.js`: `locate`, `scanRest`, `offer`, `guest`, `loginCard`. `account.js`: sign-in, with Google Drive as a separate choice.

Checked: `tools/security/pentest.py`, 68 checks, 0 failed, on a local copy. The guest, sign-in and member flow was tried in Chrome with a stand-in for Google, never with real Google.

Open:
- **Signing in is prepared but switched off.** The Google Cloud project `socialstrats` is ready (in production, Drive API on, origins for both domains and the backup page). The public client ID is `509753772853-mpg4reimlb56isom5hd13mv2vhgdhljd.apps.googleusercontent.com`. Google sign-in works only over https, so switch it on only after the certificate, in this order: (1) on Render set `GOOGLE_ID` and `SESSION_KEY` (32 or more random letters) and drop the plain http address from `PAGE_ORIGINS`, (2) the same ID in `GOOGLE_ID` in `wwwroot/app.js` and in `render.yaml`, (3) deploy the server and publish both pages together, (4) test with a real Google account.
- **https://socialstrats.com shows a security warning**, because GitHub has not issued the certificate yet. The DNS records are correct. The domain was removed and added again in the Pages settings of `RYSTATS2` on 2026-12-29 at about 20:00 to restart the request. When it is ready, tick "Enforce HTTPS" there. Until then use http://socialstrats.com (allowed for now in `PAGE_ORIGINS`, in `render.yaml` and on Render; remove it there after the certificate comes and before signing in is switched on) or https://socialstrats.onrender.com. Browsers only ask for the location over https.
- Published from commit `16974f8`: GitHub Pages, both Render services and the desktop exe (built, not opened).
- The DNS record `garancky` (CNAME to `garancky.onrender.com`) is in Squarespace and works. It belongs to another live app of the user, so keep it.
- `SocialStrats.exe` is built by `desktop/build.ps1` and has to be rebuilt after changes.

## 2026-12-29, Claude (earlier the same day)
Version 2: rework without the AI agent, Wizz Air added, airport combinations, publishing on GitHub Pages and Render, phone layout, five-step price colours, airline badges, link cover, documentation. See `git log`.
