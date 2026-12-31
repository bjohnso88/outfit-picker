import { Hono } from "hono";
import type { Backup, Wear } from "../../shared/items";
import type { AppEnv } from "../env";
import { getSettings } from "../settings";
import { allFavorites } from "./favorites";
import { allItems } from "./items";

export const backup = new Hono<AppEnv>();

/** Everything you entered. Leaves out logins, paired mirrors and notification addresses. Photos are fetched one by one. */
backup.get("/", async (c) => {
  const [items, wears, favorites, { ai_cap_cents, style, runs, place, push_time }] = await Promise.all([
    allItems(c.env.DB),
    c.env.DB.prepare("SELECT w.id, w.worn_on, json_group_array(wi.item_id) AS item_ids FROM wears w JOIN wear_items wi ON wi.wear_id = w.id GROUP BY w.id ORDER BY w.worn_on, w.id")
      .all<{ id: number; worn_on: string; item_ids: string }>(),
    allFavorites(c.env.DB),
    getSettings(c.env.DB),
  ]);
  return c.json({
    version: 1, made_at: new Date().toISOString(), items, favorites, settings: { ai_cap_cents, style, runs, place, push_time },
    wears: wears.results.map((w): Wear => ({ ...w, item_ids: JSON.parse(w.item_ids) })),
  } satisfies Backup, 200, { "Cache-Control": "no-store" });
});
