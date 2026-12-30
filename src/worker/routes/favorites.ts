import { Hono } from "hono";
import type { Favorite } from "../../shared/items";
import { COMPLETE, lookIds } from "../../shared/rules";
import type { AppEnv } from "../env";
import { idsSchema } from "../schema";
import { allItems } from "./items";

export async function allFavorites(db: D1Database): Promise<Favorite[]> {
  const { results } = await db.prepare("SELECT id, item_ids FROM favorites ORDER BY id DESC").all<{ id: number; item_ids: string }>();
  return results.map((f) => ({ id: f.id, item_ids: JSON.parse(f.item_ids) }));
}

export const favorites = new Hono<AppEnv>();

favorites.get("/", async (c) => c.json(await allFavorites(c.env.DB)));

favorites.post("/", async (c) => {
  const ids = idsSchema.safeParse((await c.req.json<{ item_ids?: unknown }>().catch(() => null))?.item_ids);
  if (!ids.success) return c.json({ error: "invalid", message: "Couldn't read that outfit." }, 400);
  const outfit = (await allItems(c.env.DB)).filter((i) => !i.draft && ids.data.includes(i.id));
  if (outfit.length !== ids.data.length) return c.json({ error: "not_found", message: "One of those items isn't in your closet anymore." }, 404);
  if (!COMPLETE.every((t) => outfit.some((i) => i.type === t))) return c.json({ error: "invalid", message: "A favorite needs a top, a bottom and shoes." }, 400);
  await c.env.DB.prepare("INSERT OR IGNORE INTO favorites (item_ids) VALUES (?)").bind(JSON.stringify(lookIds(outfit))).run();
  return c.json(await allFavorites(c.env.DB), 201);
});

favorites.delete("/:id{[0-9]+}", async (c) => {
  await c.env.DB.prepare("DELETE FROM favorites WHERE id = ?").bind(Number(c.req.param("id"))).run();
  return c.json(await allFavorites(c.env.DB));
});
