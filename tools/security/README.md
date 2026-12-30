# Security test

Attacks a copy of the server **on your own computer**. Never point it at the live site: it floods the server on purpose.

1. `pip install cryptography pyjwt`, then in this folder `python keys.py` and `python -m http.server 5390 --bind 127.0.0.1 --directory stand`
2. In `SocialStrats/SocialStrats`: `dotnet build -c Debug`, then run `bin/Debug/net10.0/SocialStrats.dll` with
   `ASPNETCORE_ENVIRONMENT=Production GOOGLE_ID=test-id GOOGLE_KEYS=http://127.0.0.1:5390/certs SESSION_KEY=<any 32+ letters> PAGE_ORIGINS=http://127.0.0.1:5392 BEHIND_PROXY=true REVIEW_CODE=stand-in-review-code-123 ASPNETCORE_URLS=http://127.0.0.1:5391`
3. In this folder: `python pentest.py`. The last line must say `failed: 0`. Restart the server before a second run, because its limits remember the first one.
4. For our own accounts: in `web` run `npx wrangler dev --port 8812 --var SITE:https://socialstrats.com ACCOUNTS_OPEN:true`, start the server with
   `ACCOUNTS_KEYS=http://127.0.0.1:8812/api/account/keys` added, and run `node accounts.mjs`. The last line must say `failed: 0`.
5. For Premium also run `python fakestripe.py`, a stand-in for Stripe, start the server with `STRIPE_KEY=rk_test_standin STRIPE_PRICE=price_test STRIPE_API=http://127.0.0.1:5394/v1/` added, and run `python premium.py`. It needs the internet, because it also asks for real Ryanair prices.
