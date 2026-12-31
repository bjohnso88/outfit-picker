import { Hono } from "hono";
import type { Item } from "../../shared/items";
import { storePicture, suggestItem } from "../ai";
import type { AppEnv } from "../env";
import { LinkError, pictureFrom } from "../link";
import { idsSchema, itemSchema, linkSchema, photoKeySchema } from "../schema";

const MAX_PHOTO = 3_000_000;

type Row = Omit<Item, "draft" | "dirty" | "waterproof" | "wash_after"> & Record<"draft" | "dirty" | "waterproof" | "wash_after", number>;

const toItem = ({ created_at: _, ...r }: Row & { created_at?: string }): Item => ({
  ...r, draft: !!r.draft, dirty: !!r.dirty, waterproof: !!r.waterproof, wash_after: !!r.wash_after,
});

const getItem = async (db: D1Database, id: number) => {
  const row = await db.prepare("SELECT * FROM items WHERE id = ?").bind(id).first<Row>();
  return row && toItem(row);
};

export async function allItems(db: D1Database): Promise<Item[]> {
  const { results } = await db.prepare("SELECT * FROM items ORDER BY id DESC").all<Row>();
  return results.map(toItem);
}

export const items = new Hono<AppEnv>();

items.get("/", async (c) => c.json(await allItems(c.env.DB)));

/** Body is one JPEG. The draft is stored before AI runs, so a failure never loses the photo. */
items.post("/", async (c) => {
  if (Number(c.req.header("Content-Length") ?? 0) > MAX_PHOTO) return c.json({ error: "too_big", message: "That photo is too big." }, 413);
  const photo = new Uint8Array(await c.req.arrayBuffer());
  if (photo.length > MAX_PHOTO) return c.json({ error: "too_big", message: "That photo is too big." }, 413);
  if (photo[0] !== 0xff || photo[1] !== 0xd8 || photo[2] !== 0xff) return c.json({ error: "not_jpeg", message: "That file isn't a photo the app can read." }, 400);

  const key = `${crypto.randomUUID()}.jpg`;
  await c.env.PHOTOS.put(key, photo, { httpMetadata: { contentType: "image/jpeg" } });
  const id = (await c.env.DB.prepare("INSERT INTO items (photo_key, original_key) VALUES (?1, ?1) RETURNING id").bind(key).first<number>("id"))!;

  const ai = await suggestItem(c.env, photo);
  if (ai.ok) {
    const s = ai.suggestion;
    // draft = 1: if it was already filled in and saved by hand, leave that alone.
    await c.env.DB.prepare(
      "UPDATE items SET name = ?, type = ?, color = ?, color2 = ?, pattern = ?, warmth = ?, formality = ?, fit = ?, waterproof = ? WHERE id = ? AND draft = 1",
    ).bind(s.name, s.type, s.color, s.color2, s.pattern, s.warmth, s.formality, s.fit, +s.waterproof, id).run();
  }
  return c.json({ item: await getItem(c.env.DB, id), ai_message: ai.ok ? null : ai.message }, 201);
});

/** Hands the phone the picture from a store link. The phone shrinks it and adds it like any other photo. */
items.post("/link", async (c) => {
  const parsed = linkSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid", message: "That doesn't look like a web link." }, 400);
  try {
    const { bytes, type } = await pictureFrom(parsed.data.url);
    return c.body(bytes as Uint8Array<ArrayBuffer>, 200, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  } catch (err) {
    if (err instanceof LinkError) return c.json({ error: "bad_link", message: err.message }, 422);
    throw err;
  }
});

/** Marks clothes washed, or in need of it before they've had all their wears. */
items.post("/:state{washed|dirty}", async (c) => {
  const ids = idsSchema.safeParse((await c.req.json<{ ids?: unknown }>().catch(() => null))?.ids);
  if (!ids.success) return c.json({ error: "invalid", message: "Pick at least one item." }, 400);
  await c.env.DB.prepare("UPDATE items SET dirty = ?1, wears_since = iif(?1, wears_since, 0) WHERE id IN (SELECT value FROM json_each(?2))").bind(+(c.req.param("state") === "dirty"), JSON.stringify(ids.data)).run();
  return c.body(null, 204);
});

/** Saves the whole form, and turns a draft into a real closet item. */
items.put("/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const parsed = itemSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((i) => i.path[0]))].join(", ");
    return c.json({ error: "invalid", message: `Still needed: ${fields || "item details"}.` }, 400);
  }
  const f = parsed.data;
  await c.env.DB.prepare(
    "UPDATE items SET draft = 0, name = ?, type = ?, color = ?, color2 = ?, pattern = ?, warmth = ?, formality = ?, fit = ?, waterproof = ?, wash_after = ?, wash_every = ?, bin = ?, wear_for = ? WHERE id = ?",
  ).bind(f.name, f.type, f.color, f.color2, f.pattern, f.warmth, f.formality, f.fit, +f.waterproof, +f.wash_after, f.wash_every, f.bin, f.wear_for || null, id).run();
  const item = await getItem(c.env.DB, id);
  return item ? c.json(item) : c.json({ error: "not_found", message: "That item is gone." }, 404);
});

const pictures = (i: Pick<Item, "photo_key" | "original_key" | "store_key">) => new Set([i.original_key, i.photo_key, i.store_key].filter((k) => k !== null));

/** Makes a new store-style picture. It isn't shown anywhere until it's chosen. */
items.post("/:id{[0-9]+}/picture", async (c) => {
  const id = Number(c.req.param("id"));
  const item = await getItem(c.env.DB, id);
  const photo = item && await c.env.PHOTOS.get(item.original_key);
  if (!photo) return c.json({ error: "not_found", message: "That item is gone." }, 404);
  const made = await storePicture(c.env, new Uint8Array(await photo.arrayBuffer()));
  if (!made.ok) return c.json({ error: "no_picture", message: made.message }, 502);

  // shortcut: Gemini only makes see-through pictures as full-size PNGs, shrink them if the closet loads slowly.
  const key = `${crypto.randomUUID()}.png`;
  await c.env.PHOTOS.put(key, made.png, { httpMetadata: { contentType: "image/png" } });
  const saved = await c.env.DB.prepare("UPDATE items SET store_key = ?1 WHERE id = ?2 AND store_key IS ?3").bind(key, id, item.store_key).run();
  const now = await getItem(c.env.DB, id);
  // Lost a race with a delete or another try, or replaced a picture nobody chose.
  const unused = saved.meta.changes ? item.store_key : key;
  if (unused && !(now && pictures(now).has(unused))) await c.env.PHOTOS.delete(unused);
  return now ? c.json(now) : c.json({ error: "not_found", message: "That item is gone." }, 404);
});

/** Chooses which of the item's own pictures to show everywhere. */
items.put("/:id{[0-9]+}/picture", async (c) => {
  const id = Number(c.req.param("id"));
  const parsed = photoKeySchema.safeParse(await c.req.json().catch(() => null));
  const item = await getItem(c.env.DB, id);
  if (!item) return c.json({ error: "not_found", message: "That item is gone." }, 404);
  const chosen = parsed.success && await c.env.DB.prepare("UPDATE items SET photo_key = ?1 WHERE id = ?2 AND ?1 IN (photo_key, original_key, store_key)").bind(parsed.data.key, id).run();
  if (!chosen || !chosen.meta.changes) return c.json({ error: "invalid", message: "That picture is gone. Reload and choose again." }, 400);
  const now = await getItem(c.env.DB, id);
  if (now && !pictures(now).has(item.photo_key)) await c.env.PHOTOS.delete(item.photo_key);
  return c.json(now);
});

items.delete("/:id{[0-9]+}", async (c) => {
  const gone = await c.env.DB.prepare("DELETE FROM items WHERE id = ? RETURNING photo_key, original_key, store_key").bind(Number(c.req.param("id"))).first<Pick<Item, "photo_key" | "original_key" | "store_key">>();
  if (!gone) return c.json({ error: "not_found", message: "That item is gone." }, 404);
  await c.env.DB.batch(["favorites", "dislikes"].map((t) => c.env.DB.prepare(`DELETE FROM ${t} WHERE EXISTS (SELECT 1 FROM json_each(item_ids) WHERE value = ?)`).bind(Number(c.req.param("id")))));
  await c.env.PHOTOS.delete([...pictures(gone)]);
  return c.body(null, 204);
});
