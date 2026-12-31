import { Hono } from "hono";
import type { Backup, Wear } from "../../shared/items";
import type { AppEnv } from "../env";
import { backupSchema } from "../schema";
import { getSettings, setSetting, validTz } from "../settings";
import { allDislikes, allFavorites } from "./favorites";
import { allItems } from "./items";

export const backup = new Hono<AppEnv>();

/** Everything you entered. Leaves out logins, paired mirrors and notification addresses. Photos are fetched one by one. */
backup.get("/", async (c) => {
  const [items, wears, favorites, disliked, { ai_cap_cents, style, runs, place, push_time }] = await Promise.all([
    allItems(c.env.DB),
    c.env.DB.prepare("SELECT w.id, w.worn_on, json_group_array(wi.item_id) AS item_ids FROM wears w JOIN wear_items wi ON wi.wear_id = w.id GROUP BY w.id ORDER BY w.worn_on, w.id")
      .all<{ id: number; worn_on: string; item_ids: string }>(),
    allFavorites(c.env.DB),
    allDislikes(c.env.DB),
    getSettings(c.env.DB),
  ]);
  return c.json({
    version: 1, made_at: new Date().toISOString(), items, favorites, disliked: disliked.map((d) => JSON.parse(d)), settings: { ai_cap_cents, style, runs, place, push_time },
    wears: wears.results.map((w): Wear => ({ ...w, item_ids: JSON.parse(w.item_ids) })),
  } satisfies Backup, 200, { "Cache-Control": "no-store" });
});

const MAX_PHOTO = 10_000_000;
/** The columns match the item fields, so a new field is restored as soon as the schema has it. */
const COLUMNS = Object.keys(backupSchema.shape.items.element.shape);

/** Puts back one photo from a backup. Never replaces one that's already here. */
backup.put("/photos/:key{[0-9a-f-]{36}\\.(?:jpg|png)}", async (c) => {
  if (Number(c.req.header("Content-Length") ?? 0) > MAX_PHOTO) return c.json({ error: "too_big", message: "A photo in that backup is too big." }, 413);
  const photo = new Uint8Array(await c.req.arrayBuffer());
  const type = photo[0] === 0xff && photo[1] === 0xd8 ? "image/jpeg" : photo[0] === 0x89 && photo[1] === 0x50 ? "image/png" : null;
  if (!type || photo.length > MAX_PHOTO) return c.json({ error: "invalid", message: "A photo in that backup can't be read." }, 400);
  await c.env.PHOTOS.put(c.req.param("key"), photo, { httpMetadata: { contentType: type }, onlyIf: new Headers({ "If-None-Match": "*" }) });
  return c.body(null, 204);
});

/** Loads the rest of a backup into an empty closet. All or nothing. With ?check, only says whether it would work. */
backup.post("/", async (c) => {
  const parsed = backupSchema.safeParse(await c.req.json().catch(() => null));
  const place = parsed.data?.settings.place;
  if (!parsed.success || (place && !validTz(place.tz))) return c.json({ error: "invalid", message: "That backup can't be read. It may be from a different version of the app." }, 400);
  const { DB } = c.env;
  if (await DB.prepare("SELECT 1 FROM items LIMIT 1").first()) return c.json({ error: "not_empty", message: "A backup can only be loaded into an empty closet." }, 409);
  if (c.req.query("check") !== undefined) return c.body(null, 204);
  const { items, wears, favorites, disliked, settings } = parsed.data;
  await DB.batch([
    // History can outlive its clothes. Clear it, so old entries can't clash with the ones coming in.
    ...["wears", "favorites", "dislikes", "picks"].map((t) => DB.prepare(`DELETE FROM ${t}`)),
    DB.prepare(`INSERT INTO items (${COLUMNS.join(", ")}) SELECT ${COLUMNS.map((k) => `value ->> '${k}'`).join(", ")} FROM json_each(?)`).bind(JSON.stringify(items)),
    DB.prepare("INSERT INTO wears (id, worn_on) SELECT value ->> 'id', value ->> 'worn_on' FROM json_each(?)").bind(JSON.stringify(wears)),
    DB.prepare("INSERT INTO wear_items (wear_id, item_id) SELECT w.value ->> 'id', i.value FROM json_each(?) w, json_each(w.value, '$.item_ids') i").bind(JSON.stringify(wears)),
    DB.prepare("INSERT INTO favorites (id, item_ids) SELECT value ->> 'id', value ->> 'item_ids' FROM json_each(?)").bind(JSON.stringify(favorites)),
    DB.prepare("INSERT INTO dislikes (item_ids) SELECT value FROM json_each(?)").bind(JSON.stringify(disliked)),
    ...Object.entries(settings).map(([k, v]) => setSetting(DB, k, v === null ? "" : k === "place" ? JSON.stringify(v) : String(v))),
  ]);
  return c.body(null, 204);
});
