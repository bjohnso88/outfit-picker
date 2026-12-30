import { Hono, type Context } from "hono";
import type { Today } from "../../shared/picks";
import type { AppEnv } from "../env";
import { eventSchema, pickSchema } from "../schema";
import { getSettings, localNow, validTz } from "../settings";
import { choose, getToday, makePick, PickError, swap, toggleLock, wore } from "../today";

export const today = new Hono<AppEnv>();

async function reply(c: Context<AppEnv>, action: Promise<Today>) {
  try {
    return c.json(await action);
  } catch (err) {
    if (err instanceof PickError) return c.json({ error: "no_pick", message: err.message }, 409);
    throw err;
  }
}

const idFrom = async (c: Context<AppEnv>, key: string) => {
  const value = (await c.req.json<Record<string, unknown>>().catch(() => null))?.[key];
  return Number.isInteger(value) ? (value as number) : -1;
};

today.get("/", async (c) => {
  // Until a location is set, the phone's time zone decides what "today" is.
  const tz = c.req.query("tz");
  if (tz && validTz(tz)) await c.env.DB.prepare("INSERT OR IGNORE INTO settings (k, v) VALUES ('tz', ?)").bind(tz).run();
  return reply(c, getToday(c.env));
});

today.post("/pick", async (c) => {
  const parsed = pickSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid", message: "Couldn't read that request." }, 400);
  return reply(c, makePick(c.env, parsed.data));
});
today.post("/choose", async (c) => reply(c, choose(c.env, await idFrom(c, "index"))));
today.post("/lock", async (c) => reply(c, toggleLock(c.env, await idFrom(c, "item_id"))));
today.post("/swap", async (c) => reply(c, swap(c.env, await idFrom(c, "item_id"))));
today.post("/wore", async (c) => reply(c, wore(c.env)));

today.post("/events", async (c) => {
  const parsed = eventSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid", message: "Give the plan a name." }, 400);
  const { day } = localNow((await getSettings(c.env.DB)).tz);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM events WHERE day < ?").bind(day),
    c.env.DB.prepare("INSERT INTO events (day, start, title) VALUES (?, ?, ?)").bind(day, parsed.data.start, parsed.data.title),
  ]);
  return reply(c, getToday(c.env));
});

today.delete("/events/:id{[0-9]+}", async (c) => {
  await c.env.DB.prepare("DELETE FROM events WHERE id = ?").bind(Number(c.req.param("id"))).run();
  return reply(c, getToday(c.env));
});
