import { Hono } from "hono";
import { hash, newToken } from "../auth";
import type { AppEnv } from "../env";
import { mirrorHub } from "../mirror";
import { calendarSchema } from "../schema";
import { getSettings, localNow } from "../settings";
import { pickAgainForPlans } from "../today";

const YEAR = 365 * 86_400_000;

/** One line per event, like "18:30 Dinner" or "6:30 PM Dinner". Shortcuts gives all-day events a midnight start. */
export function parseEvents(text: string): { start: string | null; title: string }[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const [, h, m, half, rest] = /^\s*(\d{1,2}):(\d{2})\s*([ap]\.?m\.?\b)?\s*(.*)$/i.exec(line) ?? [null, "0", "00", undefined, line];
    const title = rest.trim().slice(0, 120);
    const hour = half ? (Number(h) % 12) + (/^p/i.test(half) ? 12 : 0) : Number(h);
    if (!title) return [];
    // Not a real time, so it must be part of the name.
    if (hour > 23 || Number(m) > 59) return [{ start: null, title: line.trim().slice(0, 120) }];
    const start = `${String(hour).padStart(2, "0")}:${m}`;
    return [{ start: start === "00:00" ? null : start, title }];
  }).slice(0, 50);
}

// ---------- used by the iPhone Shortcut ----------
export const calendar = new Hono<AppEnv>();

/** Replaces today's imported plans. Its token can do nothing else, not even read. */
calendar.post("/", async (c) => {
  const token = /^Bearer (\S+)$/i.exec(c.req.header("Authorization") ?? "")?.[1];
  const known = token && await c.env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ? AND scope = 'calendar' AND expires_at > ?").bind(Date.now() + YEAR, await hash(token), Date.now()).run();
  if (!known || !known.meta.changes) return c.json({ error: "unauthorized", message: "That calendar key isn't right. Make a new one in Settings." }, 401);
  const parsed = calendarSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid", message: 'Send JSON with "events" as text, one event per line.' }, 400);
  const { day } = localNow((await getSettings(c.env.DB)).tz);
  const events = parseEvents(parsed.data.events);
  const before = await c.env.DB.prepare("SELECT title FROM events WHERE day = ? AND imported = 1 ORDER BY id").bind(day).all<{ title: string }>();
  const changed = before.results.map((e) => e.title).join("\n") !== events.map((e) => e.title).join("\n");
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM events WHERE day < ?1 OR (day = ?1 AND imported = 1)").bind(day),
    ...events.map((e) => c.env.DB.prepare("INSERT INTO events (day, start, title, imported) VALUES (?, ?, ?, 1)").bind(day, e.start, e.title)),
  ]);
  c.executionCtx.waitUntil((async () => {
    if (changed) await pickAgainForPlans(c.env).catch((err) => console.error("Pick after import failed:", err));
    await mirrorHub(c.env).refresh();
  })());
  return c.json({ added: events.length });
});

// ---------- used by the phone's Settings ----------
export const calendarKey = new Hono<AppEnv>();

/** Shown once, then only its hash is kept. A new key replaces the old one. */
calendarKey.post("/", async (c) => {
  const token = newToken();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM sessions WHERE scope = 'calendar'"),
    c.env.DB.prepare("INSERT INTO sessions (token_hash, created_at, expires_at, scope) VALUES (?, ?, ?, 'calendar')").bind(await hash(token), Date.now(), Date.now() + YEAR),
  ]);
  return c.json({ token }, 201);
});

calendarKey.delete("/", async (c) => {
  await c.env.DB.batch([c.env.DB.prepare("DELETE FROM sessions WHERE scope = 'calendar'"), c.env.DB.prepare("DELETE FROM events WHERE imported = 1")]);
  return c.body(null, 204);
});
