# rookmark-proxy

Cloudflare Worker that gives Rookmark a CORS-enabled door to two sources that the
browser cannot call directly:

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | Liveness probe. |
| `GET /fide/player/:id` | FIDE profile as JSON (ratings, birth year, federation, title). |
| `GET /fide/player?id=:id` | Same, query-string form. Add `&debug=1` to see upstream attempts. |
| `GET /fide/calculations?id=..&period=YYYY-MM-DD&rating=0` | FIDE rating-calculation HTML fragment. |
| `GET /chess-results?path=/tnr123.aspx?...` | Proxies a chess-results page (HTML, Excel, PGN). |
| `POST /chess-results?path=/PartieSuche.aspx` | Same for form posts; the body is forwarded. |
| `GET /proxy?url=https://s2.chess-results.com/...` | Allow-listed host proxy. |

All responses include `Access-Control-Allow-Origin: *`.

## FIDE data

`/fide/player/:id` tries the official `ratings.fide.com` page first, then the
Lichess FIDE mirror (which is built from the official monthly rating lists) when
FIDE's WAF blocks the request. FIDE aggressively throttles datacenter IPs,
including Cloudflare's, so the mirror is the practical source in production; the
official attempt is kept because it is the only source that distinguishes
"Not rated" players. Successful lookups are cached for 6 hours in the Worker.

## Deploy

The token lives in `~/.cloudflare` (`accountid:` / `token:` lines):

```bash
cd workers/rookmark-proxy
CLOUDFLARE_API_TOKEN="$(sed -n 's/^token:[[:space:]]*//p' ~/.cloudflare | xargs)" \
CLOUDFLARE_ACCOUNT_ID="$(sed -n 's/^accountid:[[:space:]]*//p' ~/.cloudflare | xargs)" \
npx wrangler deploy
```

Production URL: <https://rookmark-proxy.rodrigo-estrada.workers.dev>

## Notes

- `chess-results.com` returns its pages without CORS headers; this Worker is the
  only way the PWA can read them.
- chess-results' `PartieSuche.aspx` player search is currently broken upstream
  (HTTP 500), so the automation still relies on tournament pages/PGN IDs.
