# rookmark-proxy

Cloudflare Worker that gives Rookmark a CORS-enabled door to two sources that the
browser cannot call directly:

| Endpoint                                                  | Purpose                                                                                  |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `GET /health`                                             | Liveness probe.                                                                          |
| `GET /fide/player/:id`                                    | FIDE profile as JSON (ratings, birth year, federation, title).                           |
| `GET /fide/player?id=:id`                                 | Same, query-string form. Add `&debug=1` to see upstream attempts.                        |
| `POST /fide/players`                                      | Bulk D1 lookup: `{ "ids": ["1503014", ...] }` (up to 500). Returns `{ players: [...] }`. |
| `GET /fide/search?name=...`                               | Search the official FIDE list by name.                                                   |
| `POST /fide/search`                                       | Bulk name search: `{ "names": ["Magnus Carlsen", ...] }` (up to 20).                     |
| `GET /fide/calculations?id=..&period=YYYY-MM-DD&rating=0` | FIDE rating-calculation HTML fragment.                                                   |
| `GET /chess-results?path=/tnr123.aspx?...`                | Proxies a chess-results page (HTML, Excel, PGN).                                         |
| `POST /chess-results?path=/PartieSuche.aspx`              | Same for form posts; the body is forwarded.                                              |
| `GET /chess-results/player-tournaments?fide=:id`          | JSON list of Chess-Results tournaments played by a FIDE ID.                              |
| `GET /proxy?url=https://s2.chess-results.com/...`         | Allow-listed host proxy.                                                                 |

All responses include `Access-Control-Allow-Origin: *`.

## FIDE data

`/fide/player/:id` answers from a **D1 table built from FIDE's official monthly
downloadable lists** (`standard/rapid/blitz_rating_list.zip`). That source is
authoritative, includes the latest monthly removals, and is not blocked by FIDE's
WAF. A row with all three ratings `NULL` means the player is **not rated**.

IDs not present in D1 (new players, players outside the current ID list) fall
back to the official `ratings.fide.com` page and then to the Lichess FIDE mirror.
FIDE throttles datacenter IPs aggressively, so those live paths are best-effort.

The D1 table is refreshed on the 2nd of each month by
`.github/workflows/refresh-fide.yml`, using `scripts/build-fide-data.mjs` and the
ID list in `data/fide-ids.txt`. To add newly imported players, regenerate that
file from a Rookmark backup and re-run the workflow:

```bash
node scripts/export-fide-ids.mjs /path/to/rookmark.sqlite
gh workflow run refresh-fide.yml
```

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
