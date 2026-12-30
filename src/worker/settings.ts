import type { Place } from "../shared/picks";

export interface Stored {
  ai_cap_cents: number;
  style: string;
  runs: number;
  place: Place | null;
  tz: string;
  push_time: string | null;
}

export async function getSettings(db: D1Database): Promise<Stored> {
  const { results } = await db.prepare("SELECT k, v FROM settings").all<{ k: string; v: string }>();
  const s = Object.fromEntries(results.map((r) => [r.k, r.v]));
  const place = s.place ? (JSON.parse(s.place) as Place) : null;
  return { ai_cap_cents: Number(s.ai_cap_cents), style: s.style ?? "", runs: Number(s.runs ?? 0), place, tz: place?.tz ?? s.tz ?? "UTC", push_time: s.push_time || null };
}

export const setSetting = (db: D1Database, k: string, v: string) =>
  db.prepare("INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(k, v);

export const validTz = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** Local date and time, since the Worker's own clock is UTC. */
export function localNow(tz: string, at = new Date()): { day: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(at);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
