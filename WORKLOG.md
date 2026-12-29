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
- Everyone can search. Signing in with Google opens the rest and keeps bots out.
- On a first visit ask for the location and start from the nearest airport, otherwise Bratislava.
- Do not nag about the remaining Wizz Air places: one small notification after a while, automatic after a yes, and automatic without asking for people who have used the site longer.
- No AI agent in the app.

# Entries

## 2026-12-29, Claude
Asked: basic search for everyone with a sign-in for the rest, protection against intrusion and a penetration test, nearest airport at the start, a quieter Wizz Air check, and a handover for Codex.

Done:
- `Members.cs`, `Program.cs`: the server checks Google's proof and gives a 30-day pass. Calendar, flights, combinations and time filters need it. Guests get 80 requests in 10 minutes per connection.
- Security fixes: unknown airports, languages and dates are refused before any airline is asked; size and time limits; security headers; Content-Security-Policy and checksums on the page.
- `app.js`: `locate`, `scanRest`, `offer`, `guest`, `loginCard`. `account.js`: sign-in, with Google Drive as a separate choice.

Checked: `tools/security/pentest.py`, 68 checks, 0 failed, on a local copy. The guest, sign-in and member flow was tried in Chrome with a stand-in for Google, never with real Google.

Open:
- **Signing in is switched off** until a Google client ID exists. It goes into `GOOGLE_ID` in `wwwroot/app.js` and into the variable `GOOGLE_ID` on Render, where `SESSION_KEY` is also needed (32 or more random letters). Until then everything is open to everyone, with 600 requests a minute per connection.
- **https://socialstrats.com shows a security warning**, because GitHub has not issued the certificate yet. The DNS records are correct. The domain was removed and added again in the Pages settings of `RYSTATS2` on 2026-12-29 at about 20:00 to restart the request. When it is ready, tick "Enforce HTTPS" there. Until then use http://socialstrats.com (allowed for now in `PAGE_ORIGINS`, in `render.yaml` and on Render; remove it there after the certificate comes and before signing in is switched on) or https://socialstrats.onrender.com. Browsers only ask for the location over https.
- Published from commit `16974f8`: GitHub Pages, both Render services and the desktop exe (built, not opened).
- The DNS record `garancky` (CNAME to `garancky.onrender.com`) must be added in Squarespace. It belongs to another live app of the user.
- `SocialStrats.exe` is built by `desktop/build.ps1` and has to be rebuilt after changes.

## 2026-12-29, Claude (earlier the same day)
Version 2: rework without the AI agent, Wizz Air added, airport combinations, publishing on GitHub Pages and Render, phone layout, five-step price colours, airline badges, link cover, documentation. See `git log`.
