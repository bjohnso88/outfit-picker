import { Hono, type Context } from "hono";
import type { Today } from "../../shared/picks";
import type { AppEnv } from "../env";
import { commandSchema, eventSchema, pickSchema } from "../schema";
import { getSettings, localNow, validTz } from "../settings";
import { getToday, makePick, PickError, runCommand } from "../today";

export const today = new Hono<AppEnv>();

async function reply(c: Context<AppEnv>, action: Promise<Today>) {
  try {
    return c.json(await action);
  } catch (err) {
    if (err instanceof PickError) return c.json({ error: "no_pick", message: err.message }, 409);
    throw err;
  }
}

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

today.post("/command", async (c) => {
  const parsed = commandSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid", message: "Couldn't read that request." }, 400);
  return reply(c, runCommand(c.env, parsed.data));
});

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
