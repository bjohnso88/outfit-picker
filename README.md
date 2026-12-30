# Outfit Picker

A private closet app: photograph your clothes, log what you wore, and track what needs washing.
Outfit picking and a smart mirror display come next.

- Public demo, with a made-up closet: https://outfitpicker.bixjohnson.com/demo/
- The app itself needs a login key.

This repo is public. No real closet data, photos, or keys belong in it.

## How it fits together

| Path | What it is |
| --- | --- |
| `src/worker/` | Cloudflare Worker: login and API, on D1 (data) and a private R2 bucket (photos) |
| `src/worker/ai.ts` | Every AI call, the model, its prices, and the monthly spending cap |
| `src/shared/items.ts` | Clothing fields and the "what gets dirty" rule |
| `src/web/` | The home-screen web app |
| `public/demo/` | The demo: one standalone page that is blocked from making network requests |
| `migrations/` | Database setup |

## Running it

Keys live in Infisical (`.dev.vars.example` lists the names).

```sh
npm install
npm run dev        # pulls dev keys, sets up the local database, starts the app
npm test
npm run typecheck
```

## Releasing

Pushing to `main` updates the live site. The Cloudflare build command must be `npm run build`.
Apply new migrations with `npm run db:migrate:remote` before merging the code that needs them.
`npm run deploy` releases from this machine and also sends the production keys from Infisical.

If a change to `MODEL` in `src/worker/ai.ts` changes the price, update the prices next to it, or the cap will be wrong.
