import { Hono } from "hono";
import type { Item } from "../../shared/items";
import { suggestItem } from "../ai";
import type { AppEnv } from "../env";
import { idsSchema, itemSchema } from "../schema";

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
  const id = (await c.env.DB.prepare("INSERT INTO items (photo_key) VALUES (?) RETURNING id").bind(key).first<number>("id"))!;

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

/** Marks clothes washed. */
items.post("/washed", async (c) => {
  const ids = idsSchema.safeParse((await c.req.json<{ ids?: unknown }>().catch(() => null))?.ids);
  if (!ids.success) return c.json({ error: "invalid", message: "Pick at least one item." }, 400);
  await c.env.DB.prepare("UPDATE items SET dirty = 0 WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids.data)).run();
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
    "UPDATE items SET draft = 0, name = ?, type = ?, color = ?, color2 = ?, pattern = ?, warmth = ?, formality = ?, fit = ?, waterproof = ?, wash_after = ? WHERE id = ?",
  ).bind(f.name, f.type, f.color, f.color2, f.pattern, f.warmth, f.formality, f.fit, +f.waterproof, +f.wash_after, id).run();
  const item = await getItem(c.env.DB, id);
  return item ? c.json(item) : c.json({ error: "not_found", message: "That item is gone." }, 404);
});

items.delete("/:id{[0-9]+}", async (c) => {
  const key = await c.env.DB.prepare("DELETE FROM items WHERE id = ? RETURNING photo_key").bind(Number(c.req.param("id"))).first<string>("photo_key");
  if (!key) return c.json({ error: "not_found", message: "That item is gone." }, 404);
  await c.env.PHOTOS.delete(key);
  return c.body(null, 204);
});
