import { Hono } from "hono";
import type { Settings } from "../../shared/items";
import { spentMicros } from "../ai";
import type { AppEnv } from "../env";
import { sendToAll } from "../push";
import { settingsSchema, subSchema, tripSchema } from "../schema";
import { getSettings, setSetting, validTz } from "../settings";
import { findPlaces, roundPlace, tripWeather } from "../weather";

export const settings = new Hono<AppEnv>();

settings.get("/", async (c) => {
  const s = await getSettings(c.env.DB);
  return c.json({
    ai_cap_cents: s.ai_cap_cents, ai_spent_cents: (await spentMicros(c.env.DB)) / 10_000, style: s.style, runs: s.runs,
    place: s.place?.name ?? null, push_time: s.push_time, vapid_key: c.env.VAPID_PUBLIC_KEY || null,
    calendar: !!(await c.env.DB.prepare("SELECT 1 FROM sessions WHERE scope = 'calendar' AND expires_at > ?").bind(Date.now()).first()),
  } satisfies Settings);
});

/** Changes only what's sent. */
settings.put("/", async (c) => {
  const parsed = settingsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || (parsed.data.place && !validTz(parsed.data.place.tz))) {
    return c.json({ error: "invalid", message: "That setting isn't valid. The AI limit must be between $0 and $100." }, 400);
  }
  const { place, push_time, ...rest } = parsed.data;
  const values: [string, string][] = Object.entries(rest).map(([k, v]) => [k, String(v)]);
  if (place) values.push(["place", JSON.stringify(roundPlace(place))]);
  if (push_time !== undefined) values.push(["push_time", push_time ?? ""]);
  if (values.length) await c.env.DB.batch(values.map(([k, v]) => setSetting(c.env.DB, k, v)));
  return c.body(null, 204);
});

settings.get("/places", async (c) => {
  const q = c.req.query("q")?.trim() ?? "";
  if (q.length < 2) return c.json([]);
  try {
    return c.json(await findPlaces(q.slice(0, 100)));
  } catch (err) {
    console.error("Place search failed:", err);
    return c.json({ error: "unavailable", message: "Couldn't search for places. Try again in a minute." }, 502);
  }
});

/** The trip itself isn't saved. */
settings.post("/trip-weather", async (c) => {
  const parsed = tripSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || !validTz(parsed.data.place.tz)) return c.json({ error: "invalid", message: "Trips can be 1 to 14 days, ending on or after the first day." }, 400);
  const { place, start, end } = parsed.data;
  try {
    return c.json(await tripWeather(roundPlace(place), start, end));
  } catch (err) {
    console.error("Trip forecast failed:", err);
    return c.json({ error: "unavailable", message: "There's no forecast for those dates. It only reaches about two weeks ahead. Choose the weather yourself instead." }, 502);
  }
});

settings.post("/push", async (c) => {
  const parsed = subSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid", message: "This browser sent an unusable subscription." }, 400);
  await c.env.DB.prepare("INSERT INTO subs (endpoint, json) VALUES (?, ?) ON CONFLICT (endpoint) DO UPDATE SET json = excluded.json").bind(parsed.data.endpoint, JSON.stringify(parsed.data)).run();
  return c.body(null, 204);
});

settings.post("/push/test", async (c) => c.json({ sent: await sendToAll(c.env, { title: "Outfit Picker", body: "Notifications work." }) }));
