# Outfit Picker

A small web app that picks an outfit for the day from your weather and plans.
This repo holds the public demo version, which uses a sample closet (no personal data).

- Live app: https://outfitpicker.bixjohnson.com
- Project write-up: on the Projects page of [bixjohnson.com](https://bixjohnson.com)

## Files

| File | What it is |
| --- | --- |
| `index.html` | The whole app: page, styles, and the JavaScript that picks outfits |
| `wrangler.jsonc` | Cloudflare settings: serve this folder as a static site |
| `.assetsignore` | Files Cloudflare should not publish (config, README, git) |

## Making changes

Edit `index.html` and push to `main`. Cloudflare rebuilds and publishes the
app automatically within a minute or two.

To try it locally first, double-click `index.html` to open it in your browser.

## History

This app used to live in the `bixjohnson` website repo as `outfit-picker.html`.
Its earlier commits were carried over, so `git log --follow index.html` shows
the full history.
