# Instructions for AI agents (Codex, Claude and others)

Several agents work on this project in turns. **Read `WORKLOG.md` before you start, and add an entry when you finish.**
That file and the git history are how you understand each other.

## Working together
- Work on branch `rework`. Run `git status` and `git log --oneline -10` first. If there are uncommitted changes you did not make, leave them alone and ask the user.
- Only one agent works at a time. Make small commits whose message says what changed and why.
- Do not undo another agent's decision without a reason written in `WORKLOG.md`. The section "What the user wants" there has the last word.
- Commit only after the change was tried in a browser, wide and at phone width (390 px).

## The project
SocialStrats: Ryanair and Wizz Air prices on one map, https://socialstrats.com. An ASP.NET Core (.NET 10) price server in
`SocialStrats/SocialStrats`, and a plain HTML/CSS/JS page in its `wwwroot`: no framework, no build step.
Details, in Slovak: `docs/architektura.md`, `docs/api.md`, `docs/nasadenie.md`, `docs/bezpecnost.md`.

- Run: `dotnet run --project SocialStrats/SocialStrats`, then http://localhost:5295
- Build check: `dotnet build -c Debug` in `SocialStrats/SocialStrats` (0 warnings)
- Security test, on your own computer only: `tools/security/README.md`

## Rules that are easy to break
- **Airlines:** the prices come from unofficial addresses. Keep the slow pace in `Courier.cs`, `Ryanair.cs` and `Wizz.cs`, never disguise requests or get round a refusal, and test with `airlines=FR` where you can. Wizz Air refuses after about 150 requests in 5 minutes.
- **Texts:** every text is in `i18n.js` in all three languages (en, sk, de), with the same keys.
- **Page code:** `app.js` and `account.js` share one scope, so top-level names must differ. Build elements with `el()`, which puts text in as text. Never put data into `innerHTML`.
- **Content-Security-Policy:** it sits in a meta tag in `index.html`. A new outside address must be added there. Files from jsDelivr have checksums in `loadMap`, so a new version needs a new checksum.
- **Locks:** what needs signing in is enforced on the server (`full` group and `HasTimes` in `Program.cs`), not only on the page.
- **Secrets:** none in the repository. `SESSION_KEY` exists only on Render. `GOOGLE_ID` is public. Keys for Facebook, Microsoft and e-mails exist only on Cloudflare (`tools/login-setup.mjs`).
- **Do not make the public repository `RYSTATS2` private and do not delete it:** hosting reads from it.
- Leave `docs/archive`, `docs/povodny-projekt.md` and the "LLM prompt history" folders as they are: they are graded team work.
- Ask the user before publishing, changing DNS or hosting settings, or deleting anything.
