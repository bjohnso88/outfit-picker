import { Hono } from "hono";
import type { Favorite } from "../../shared/items";
import { COMPLETE, lookKey } from "../../shared/rules";
import type { AppEnv } from "../env";
import { idsSchema } from "../schema";
import { allItems } from "./items";

export async function allFavorites(db: D1Database): Promise<Favorite[]> {
  const { results } = await db.prepare("SELECT id, item_ids FROM favorites ORDER BY id DESC").all<{ id: number; item_ids: string }>();
  return results.map((f) => ({ id: f.id, item_ids: JSON.parse(f.item_ids) }));
}

export async function allDislikes(db: D1Database): Promise<string[]> {
  return (await db.prepare("SELECT item_ids FROM dislikes").all<{ item_ids: string }>()).results.map((d) => d.item_ids);
}

/** A look can't be both, so the latest choice wins. */
export const dislike = (db: D1Database, key: string) => db.batch([
  db.prepare("INSERT OR IGNORE INTO dislikes (item_ids) VALUES (?)").bind(key),
  db.prepare("DELETE FROM favorites WHERE item_ids = ?").bind(key),
]);

export const favorites = new Hono<AppEnv>();

favorites.get("/", async (c) => c.json(await allFavorites(c.env.DB)));

favorites.post("/", async (c) => {
  const ids = idsSchema.safeParse((await c.req.json<{ item_ids?: unknown }>().catch(() => null))?.item_ids);
  if (!ids.success) return c.json({ error: "invalid", message: "Couldn't read that outfit." }, 400);
  const outfit = (await allItems(c.env.DB)).filter((i) => !i.draft && ids.data.includes(i.id));
  if (outfit.length !== ids.data.length) return c.json({ error: "not_found", message: "One of those items isn't in your closet anymore." }, 404);
  if (!COMPLETE.every((t) => outfit.some((i) => i.type === t))) return c.json({ error: "invalid", message: "A favorite needs a top, a bottom and shoes." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT OR IGNORE INTO favorites (item_ids) VALUES (?)").bind(lookKey(outfit)),
    c.env.DB.prepare("DELETE FROM dislikes WHERE item_ids = ?").bind(lookKey(outfit)),
  ]);
  return c.json(await allFavorites(c.env.DB), 201);
});

favorites.get("/disliked", async (c) => c.json((await allDislikes(c.env.DB)).map((d) => JSON.parse(d) as number[])));

/** Lets a turned-down look be suggested again. */
favorites.post("/allow", async (c) => {
  const ids = idsSchema.safeParse((await c.req.json<{ item_ids?: unknown }>().catch(() => null))?.item_ids);
  if (!ids.success) return c.json({ error: "invalid", message: "Couldn't read that outfit." }, 400);
  await c.env.DB.prepare("DELETE FROM dislikes WHERE item_ids = ?").bind(JSON.stringify(ids.data)).run();
  return c.body(null, 204);
});

favorites.delete("/:id{[0-9]+}", async (c) => {
  await c.env.DB.prepare("DELETE FROM favorites WHERE id = ?").bind(Number(c.req.param("id"))).run();
  return c.json(await allFavorites(c.env.DB));
});
