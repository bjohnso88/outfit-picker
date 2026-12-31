// The daily pick: gathers weather, plans and laundry, lets the rules build outfits, then asks AI to rank them.
import type { z } from "zod";
import type { Command, REJECT } from "../shared/commands";
import { FORMALITY, laundryWarning, type Item } from "../shared/items";
import type { DayEvent, Option, Pick, Today } from "../shared/picks";
import { buildOutfits, contextFor, explain, favoriteFor, formalityFor, forPlans, lookIds, lookKey, outfitKey, RUNS_DEGREES, shiftTemp, swapsFor, type PickContext } from "../shared/rules";
import { rankOutfits } from "./ai";
import { sendToAll } from "./push";
import { allDislikes, allFavorites, dislike } from "./routes/favorites";
import { allItems } from "./routes/items";
import { logWear, undoWear } from "./routes/wears";
import type { pickSchema } from "./schema";
import { getSettings, localNow, setSetting } from "./settings";
import { getWeather } from "./weather";

/** A problem to show the person as is. */
export class PickError extends Error {}

async function loadPick(db: D1Database, day: string, items: Item[]): Promise<Today["pick"]> {
  const row = await db.prepare("SELECT json, worn FROM picks WHERE day = ?").bind(day).first<{ json: string; worn: number }>();
  if (!row) return null;
  const pick: Pick = JSON.parse(row.json);
  if (row.worn || !pick.options.length) return { ...pick, worn: !!row.worn };
  // Drop outfits that stopped being possible since they were picked: an item was deleted or went in the wash.
  const usable = new Set(items.filter((i) => !i.draft && (!i.dirty || pick.locked.includes(i.id))).map((i) => i.id));
  const current = pick.options[pick.index];
  const options = pick.options.filter((o) => o.item_ids.every((id) => usable.has(id)));
  if (!options.length) return null;
  return { ...pick, options, index: Math.max(options.indexOf(current), 0), worn: false };
}

const savePick = (db: D1Database, day: string, pick: Pick) =>
  db.prepare("UPDATE picks SET json = ? WHERE day = ?").bind(JSON.stringify({ ...pick, worn: undefined }), day).run();

async function load(env: Env) {
  const [settings, items] = await Promise.all([getSettings(env.DB), allItems(env.DB)]);
  const { day } = localNow(settings.tz);
  const [weather, events, pick] = await Promise.all([
    getWeather(env.DB, settings.place),
    env.DB.prepare("SELECT id, start, title FROM events WHERE day = ? ORDER BY start IS NOT NULL, start, id").bind(day).all<DayEvent>(),
    loadPick(env.DB, day, items),
  ]);
  const today: Today = { day, weather, has_place: !!settings.place, events: events.results, formality: formalityFor(events.results.map((e) => e.title)), pick };
  return { settings, items, today };
}

export const getToday = async (env: Env) => (await load(env)).today;

async function lastWorn(db: D1Database): Promise<Record<number, string>> {
  const { results } = await db.prepare("SELECT item_id, max(worn_on) AS day FROM wear_items JOIN wears ON wears.id = wear_id GROUP BY item_id").all<{ item_id: number; day: string }>();
  return Object.fromEntries(results.map((r) => [r.item_id, r.day]));
}

/** `retry` is another go at today's outfit, without the one turned down. Its temp is already adjusted for running warm or cold. */
export async function makePick(env: Env, input: z.output<typeof pickSchema>, retry?: { temp: number; shift: number; not?: string }): Promise<Today> {
  const { settings, items, today } = await load(env);
  const conditions = input.weather ?? (today.weather && { temp: today.weather.feels, wet: today.weather.wet });
  if (!conditions) throw new PickError("There's no forecast right now. Choose the temperature to get a pick.");
  let locked = items.filter((i) => !i.draft && input.locked.includes(i.id));
  if (locked.length !== new Set(input.locked).size) throw new PickError("One of those items isn't in your closet anymore.");

  const baseTemp = retry?.temp ?? conditions.temp + settings.runs * RUNS_DEGREES;
  const shift = retry?.shift ?? today.pick?.shift ?? 0;
  const base: PickContext = {
    // Someone who runs warm dresses as if it were warmer out.
    temp: shiftTemp(baseTemp, shift) ?? baseTemp, wet: conditions.wet,
    formality: input.formality ?? today.formality, day: today.day, lastWorn: await lastWorn(env.DB), disliked: await allDislikes(env.DB),
  };
  const before = input.fresh ? today.pick?.seen ?? [] : [];
  const build = () => {
    const ctx = input.formality ? base : contextFor(locked, base);
    const { outfits, ...rest } = buildOutfits(items, ctx, locked.map((i) => i.id), before);
    return { ctx, ...rest, outfits: outfits.filter((o) => outfitKey(o) !== retry?.not) };
  };
  // Only the day's first pick does this by itself. After that, clearing the locks has to stick.
  const first = !(await env.DB.prepare("SELECT 1 FROM picks WHERE day = ?").bind(today.day).first());
  // A game-day jersey shouldn't decide what to wear to the same day's interview. Today offers it instead.
  const suits = (i: Item) => i.type === "socks" || i.type === "accessory" || Math.abs(i.formality! - base.formality) <= 1;
  const meant = first && !locked.length ? forPlans(items, today.events.map((e) => e.title)).filter(suits) : [];
  if (meant.length) locked = meant;
  let built = build();
  if (meant.length && !built.outfits.length) {
    locked = [];
    built = build();
  }
  const { ctx, outfits, missing, notes } = built;
  if (retry?.not && !outfits.length) throw new PickError(`Nothing else works today. ${missing.join(" ")}`.trim());
  const lockedIds = locked.map((i) => i.id);

  const byRules = (list: Item[][]): Option[] => list.map((o) => ({ item_ids: o.map((i) => i.id), reason: explain(o, ctx) }));
  // Plans go to AI only as a dress level. Event titles stay in this app.
  const ranked = outfits.length ? await rankOutfits(env, {
    outfits, style: settings.style, locked: lockedIds,
    weather: `feels like ${Math.round(shift ? base.temp : conditions.temp)}°F, ${conditions.wet ? "wet" : "dry"}`, plans: FORMALITY[ctx.formality - 1],
  }) : null;
  const itemsOf = (o: Option) => o.item_ids.map((id) => items.find((i) => i.id === id)!);
  // A favorite that suits the day goes first, and the others make up the rest.
  const favorite = favoriteFor(items, ctx, lockedIds, (await allFavorites(env.DB)).map((f) => f.item_ids), before);
  const other = (o: Option) => !favorite || lookIds(itemsOf(o)).join() !== lookIds(favorite).join();
  const options = (ranked ?? []).filter(other).slice(0, favorite ? 2 : 3);
  if (favorite) options.unshift({ item_ids: favorite.map((i) => i.id), reason: `One of your favorites. ${explain(favorite, ctx)}` });
  for (const option of byRules(outfits).filter(other)) {
    if (options.length < 3 && !options.some((o) => o.item_ids.join() === option.item_ids.join())) options.push(option);
  }
  const shown = options.map((o) => outfitKey(itemsOf(o)));
  // Once everything has been shown, start the list over.
  const seen = shown.some((k) => before.includes(k)) ? shown : [...before, ...shown];
  const pick: Pick = { options, index: 0, locked: lockedIds, by: ranked ? "ai" : "rules", missing: options.length ? [] : missing, notes, temp: ctx.temp, wet: ctx.wet, formality: ctx.formality, base: baseTemp, shift, swapped: [], seen };
  await env.DB.prepare("INSERT INTO picks (day, json) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET json = excluded.json, worn = 0").bind(today.day, JSON.stringify(pick)).run();
  return { ...today, pick: { ...pick, worn: false } };
}

/** For plans that arrive after the day's first pick, which happens at 5 am with a mirror. Leaves the outfit alone once it's been changed or worn. */
export async function pickAgainForPlans(env: Env): Promise<void> {
  const { pick, weather, day } = await getToday(env);
  if (!pick || !weather || pick.worn || pick.index || pick.locked.length || pick.swapped.length || pick.seen.length > pick.options.length) return;
  await env.DB.prepare("DELETE FROM picks WHERE day = ? AND worn = 0").bind(day).run();
  await makePick(env, { locked: [], fresh: false });
}

/** The one way to change the current outfit, whether a tap, a voice or a gesture asked for it. */
export async function runCommand(env: Env, command: Command): Promise<Today> {
  switch (command.do) {
    case "next": {
      const { pick } = await getToday(env);
      return pick?.options.length && !pick.worn ? choose(env, "next") : makePick(env, { locked: [], fresh: false });
    }
    case "choose": return choose(env, command.index);
    case "lock": return toggleLock(env, command.item_id);
    case "swap": return swap(env, command.item_id);
    case "wore": return wore(env);
    case "undo": return undo(env);
    case "reject": return reject(env, command.why);
    case "screen":
      await setSetting(env.DB, "mirror_on", command.on ? "1" : "0").run();
      return getToday(env);
  }
}

/** Turns down the current outfit and picks again, fixing what was wrong with it. */
async function reject(env: Env, why: keyof typeof REJECT): Promise<Today> {
  const { items, today, pick } = await current(env);
  if (pick.worn) throw new PickError("That outfit is already logged as worn.");
  const look = (o: Option) => lookKey(items.filter((i) => o.item_ids.includes(i.id)));
  const again = { locked: pick.locked, fresh: true, formality: pick.formality, weather: { temp: pick.temp, wet: pick.wet } };
  const { base: temp = pick.temp, shift = 0 } = pick;
  const not = outfitKey(items.filter((i) => pick.options[pick.index].item_ids.includes(i.id)));
  if (why === "combo") {
    const gone = look(pick.options[pick.index]);
    await dislike(env.DB, gone);
    pick.options = pick.options.filter((o) => look(o) !== gone);
    if (!pick.options.length) return makePick(env, again, { temp, shift });
    pick.index %= pick.options.length;
    pick.swapped = [];
    await savePick(env.DB, today.day, pick);
    return today;
  }
  if (why === "warm" || why === "cold") {
    const to = shift + (why === "warm" ? -1 : 1);
    if (shiftTemp(temp, to) === undefined) throw new PickError(`These are already the ${why === "warm" ? "lightest" : "warmest"} clothes that suit your plans.`);
    return makePick(env, again, { temp, shift: to, not });
  }
  const formality = pick.formality + (why === "dressy" ? -1 : 1);
  if (formality < 1 || formality > 5) throw new PickError(`This is already as ${why === "dressy" ? "casual" : "dressy"} as it gets.`);
  return makePick(env, { ...again, formality }, { temp, shift, not });
}

/** Loads the current outfit, or explains why there isn't one to change. */
async function current(env: Env) {
  const loaded = await load(env);
  const { pick } = loaded.today;
  if (!pick?.options.length) throw new PickError("There's no outfit yet. Pick one first.");
  return { ...loaded, pick };
}

async function choose(env: Env, index: number | "next"): Promise<Today> {
  const { today, pick } = await current(env);
  const to = index === "next" ? (pick.index + 1) % pick.options.length : index;
  if (!pick.options[to]) throw new PickError("That outfit isn't on the list anymore.");
  pick.index = to;
  pick.swapped = [];
  await savePick(env.DB, today.day, pick);
  return today;
}

/** Locks or unlocks a piece of the current outfit. */
async function toggleLock(env: Env, itemId: number): Promise<Today> {
  const { today, pick } = await current(env);
  if (pick.locked.includes(itemId)) pick.locked = pick.locked.filter((id) => id !== itemId);
  else if (pick.options[pick.index].item_ids.includes(itemId)) pick.locked = [...pick.locked, itemId];
  else throw new PickError("That item isn't in this outfit.");
  await savePick(env.DB, today.day, pick);
  return today;
}

async function swap(env: Env, itemId: number): Promise<Today> {
  const { items, today, pick } = await current(env);
  const option = pick.options[pick.index];
  const outfit = option.item_ids.map((id) => items.find((i) => i.id === id)!);
  const out = outfit.find((i) => i.id === itemId);
  if (!out) throw new PickError("That item isn't in this outfit.");
  if (pick.locked.includes(itemId)) throw new PickError("That one is locked. Unlock it to swap it.");
  const ctx: PickContext = { temp: pick.temp, wet: pick.wet, formality: pick.formality, day: today.day, lastWorn: await lastWorn(env.DB) };
  const disliked = await allDislikes(env.DB);
  const choices = swapsFor(items, outfit, out, ctx).filter((c) => !disliked.includes(lookKey(outfit.map((i) => (i.id === itemId ? c : i)))));
  if (!choices.length) throw new PickError(`Nothing else clean goes with the rest of this outfit in place of ${out.name}.`);
  // Keep moving through the choices, then start over once they've all been seen.
  let next = choices.find((c) => !pick.swapped.includes(c.id));
  if (!next) {
    pick.swapped = pick.swapped.filter((id) => !choices.some((c) => c.id === id));
    next = choices[0];
  }
  pick.swapped = [...new Set([...pick.swapped, itemId])];
  const changed = outfit.map((i) => (i.id === itemId ? next : i));
  pick.options[pick.index] = { item_ids: changed.map((i) => i.id), reason: explain(changed, ctx) };
  await savePick(env.DB, today.day, pick);
  return today;
}

async function wore(env: Env): Promise<Today> {
  const { today, pick } = await current(env);
  // Claiming it first means a double tap can't log the outfit twice.
  const claimed = await env.DB.prepare("UPDATE picks SET worn = 1, json = ? WHERE day = ? AND worn = 0").bind(JSON.stringify({ ...pick, worn: undefined }), today.day).run();
  if (claimed.meta.changes) {
    try {
      const logged = await logWear(env.DB, today.day, pick.options[pick.index].item_ids);
      if (!logged) throw new PickError("One of those items isn't in your closet anymore.");
      pick.undo = logged.undo;
    } catch (err) {
      await env.DB.prepare("UPDATE picks SET worn = 0 WHERE day = ?").bind(today.day).run();
      throw err;
    }
    await savePick(env.DB, today.day, pick);
  }
  return { ...today, pick: { ...pick, worn: true } };
}

/** For a mistaken "Wore it". */
async function undo(env: Env): Promise<Today> {
  const { today, pick } = await current(env);
  if (pick.worn) {
    if (!pick.undo) throw new PickError("This one can't be undone here. Remove it from your history instead.");
    await undoWear(env.DB, today.day, pick.undo);
  }
  return getToday(env);
}

const MORNING = "05:00";

/** So a mirror isn't blank in the morning: makes the day's first pick once anyone could be up to see it. */
export async function pickForMirror(env: Env): Promise<void> {
  const paired = await env.DB.prepare("SELECT 1 FROM sessions WHERE scope = 'mirror' AND expires_at > ?").bind(Date.now()).first();
  if (!paired || localNow((await getSettings(env.DB)).tz).time < MORNING) return;
  const { pick, weather } = await getToday(env);
  if (!pick && weather) await makePick(env, { locked: [], fresh: false });
}

/** Runs every 15 minutes. Sends once a day, at or up to 2 hours after the chosen time. */
export async function morningPush(env: Env): Promise<void> {
  const { push_time, tz } = await getSettings(env.DB);
  if (!push_time) return;
  const { day, time } = localNow(tz);
  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const late = minutes(time) - minutes(push_time);
  if (late < 0 || late > 120) return;
  // Claim today, so an overlapping run can't send it twice.
  const claim = await env.DB.prepare("INSERT INTO settings (k, v) VALUES ('push_day', ?1) ON CONFLICT (k) DO UPDATE SET v = ?1 WHERE v <> ?1").bind(day).run();
  if (!claim.meta.changes) return;
  try {
    let today = await getToday(env);
    if (!today.pick?.options.length) today = await makePick(env, { locked: [], fresh: false });
    const pick = today.pick!;
    const option = pick.options[pick.index];
    const items = await allItems(env.DB);
    const names = option && items.filter((i) => option.item_ids.includes(i.id)).map((i) => i.name);
    const weather = today.weather ? `${today.weather.now}° and ${today.weather.summary.toLowerCase()}. ` : "";
    await sendToAll(env, { title: names ? "Today's outfit" : "No outfit for today", body: weather + [names ? `${names.join(", ")}.` : pick.missing.join(" "), laundryWarning(items)].filter(Boolean).join(" ") });
  } catch (err) {
    console.error("Morning push failed, will try again:", err);
    await env.DB.prepare("DELETE FROM settings WHERE k = 'push_day'").run();
  }
}
