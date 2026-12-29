# Security test

Attacks a copy of the server **on your own computer**. Never point it at the live site: it floods the server on purpose.

1. `pip install cryptography pyjwt`, then in this folder `python keys.py` and `python -m http.server 5390 --bind 127.0.0.1 --directory stand`
2. In `SocialStrats/SocialStrats`: `dotnet build -c Debug`, then run `bin/Debug/net10.0/SocialStrats.dll` with
   `ASPNETCORE_ENVIRONMENT=Production GOOGLE_ID=test-id GOOGLE_KEYS=http://127.0.0.1:5390/certs SESSION_KEY=<any 32+ letters> PAGE_ORIGINS=http://127.0.0.1:5392 BEHIND_PROXY=true ASPNETCORE_URLS=http://127.0.0.1:5391`
3. In this folder: `python pentest.py`. The last line must say `failed: 0`. Restart the server before a second run, because its limits remember the first one.
