import { Hono } from "hono";
import { dirtyAfterWear, type Item, type Wear } from "../../shared/items";
import type { AppEnv } from "../env";
import { wearSchema } from "../schema";

export const wears = new Hono<AppEnv>();

wears.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT w.id, w.worn_on, json_group_array(wi.item_id) AS item_ids
     FROM wears w JOIN wear_items wi ON wi.wear_id = w.id
     GROUP BY w.id ORDER BY w.worn_on DESC, w.id DESC LIMIT 60`,
  ).all<{ id: number; worn_on: string; item_ids: string }>();
  return c.json(results.map((r): Wear => ({ ...r, item_ids: JSON.parse(r.item_ids) })));
});

/** Logs an outfit and marks what needs washing, all or nothing. Null if an item isn't in the closet. */
export async function logWear(db: D1Database, day: string, itemIds: number[]): Promise<number[] | null> {
  const { results } = await db.prepare("SELECT id, type, wash_after FROM items WHERE draft = 0 AND id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(itemIds)).all<Pick<Item, "id" | "type"> & { wash_after: number }>();
  if (results.length !== itemIds.length) return null;
  const dirty = results.filter((r) => dirtyAfterWear({ type: r.type, wash_after: !!r.wash_after })).map((r) => r.id);
  await db.batch([
    db.prepare("INSERT INTO wears (worn_on) VALUES (?)").bind(day),
    db.prepare("INSERT INTO wear_items (wear_id, item_id) SELECT (SELECT max(id) FROM wears), value FROM json_each(?)").bind(JSON.stringify(itemIds)),
    db.prepare("UPDATE items SET dirty = 1 WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(dirty)),
  ]);
  return dirty;
}

wears.post("/", async (c) => {
  const parsed = wearSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid", message: "Pick at least one item and a date." }, 400);
  const dirty = await logWear(c.env.DB, parsed.data.worn_on, parsed.data.item_ids);
  if (!dirty) return c.json({ error: "not_found", message: "One of those items isn't in your closet anymore." }, 404);
  return c.json({ dirty_ids: dirty }, 201);
});

/** Removes a mistaken log entry. Laundry is left alone, since the item may be dirty from another day. */
wears.delete("/:id{[0-9]+}", async (c) => {
  await c.env.DB.prepare("DELETE FROM wears WHERE id = ?").bind(Number(c.req.param("id"))).run();
  return c.body(null, 204);
});
