# Outfit Picker

A private closet app: photograph your clothes, get a daily outfit from what's clean, and track what needs washing.
A screen behind two-way glass can show the outfit, with your phone as the remote. See [mirror setup](docs/mirror-setup.md).
A daily iPhone Shortcut can bring in your calendar. See [calendar setup](docs/calendar-setup.md).

- Public demo, with a made-up closet: https://outfitpicker.bixjohnson.com/demo/
- The app itself needs a login key.

This repo is public. No real closet data, photos, or keys belong in it.

## How it fits together

| Path | What it is |
| --- | --- |
| `src/worker/` | Cloudflare Worker: login and API, on D1 (data) and a private R2 bucket (photos) |
| `src/worker/ai.ts` | Every AI call (Claude for details and ranking, Gemini for store-style pictures), the models, their prices, and the monthly spending cap |
| `src/shared/items.ts` | Clothing fields and the "what gets dirty" rule |
| `src/shared/rules.ts` | The picking rules. They work without AI, which only ranks and explains the results |
| `src/worker/today.ts` | The daily pick: weather, plans, locking, swapping, and the morning notification |
| `src/shared/commands.ts` | Every remote action, in one list, so voice or gestures can send the same ones later |
| `src/worker/mirror.ts` | What the mirror may see, and the live connection that updates it |
| `src/web/` | The home-screen web app, and the mirror page in `src/web/mirror/` |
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

To test removing a mirror, use `npm run build && npx wrangler dev`. Under `vite preview` the removed mirror's open connection wasn't dropped.

## Releasing

Pushing to `main` updates the live site. The Cloudflare build command must be `npm run build`.
Apply new migrations with `npm run db:migrate:remote` before merging the code that needs them.
`npm run deploy` releases from this machine and also sends the production keys from Infisical.

If a change to `MODEL` or `PICTURE_MODEL` in `src/worker/ai.ts` changes the price, update the prices next to it, or the cap will be wrong.
