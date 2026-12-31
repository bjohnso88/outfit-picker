// Picks outfits with plain rules, no AI. Everything here is pure, so it works the same offline and in tests.
import { FORMALITY, getsDirty, WARMTH, type Item, type ItemType } from "./items";
import type { TripDay } from "./picks";

export interface PickContext {
  /** Feels-like °F, already adjusted for running warm or cold. */
  temp: number;
  wet: boolean;
  /** 1 to 5, as in FORMALITY. */
  formality: number;
  /** YYYY-MM-DD */
  day: string;
  /** Item id to the last day it was worn. */
  lastWorn: Record<number, string>;
  /** Looks the owner turned down for good, as lookKey. */
  disliked?: string[];
}

/** How much warmer it feels to someone who runs warm. */
export const RUNS_DEGREES = 8;

export interface BuildResult {
  outfits: Item[][];
  /** Why no outfit could be made. Empty when there is one. */
  missing: string[];
  /** Worth knowing, but not a dealbreaker. */
  notes: string[];
}

const PLURAL: Record<ItemType, string> = {
  top: "tops", bottom: "bottoms", layer: "layers", outerwear: "coats or jackets", shoes: "shoes", socks: "socks", accessory: "accessories",
};
/** How many of each to try, best first. Kept small to stay well under the free plan's 10 ms of CPU. */
const TRY: Partial<Record<ItemType, number>> = { top: 6, bottom: 6, layer: 3, outerwear: 3, shoes: 4 };
const ORDER: ItemType[] = ["outerwear", "layer", "top", "bottom", "socks", "shoes", "accessory"];

/** Same five steps as an item's warmth: 1 hot days to 5 deep cold. */
export const warmthFor = (temp: number) => (temp >= 80 ? 1 : temp >= 65 ? 2 : temp >= 50 ? 3 : temp >= 32 ? 4 : 5);

/** A typical temperature for each step, warmest first. */
export const TYPICAL = [85, 72, 57, 40, 15];

/** The temperature some warmth steps away, or undefined past either end. */
export const shiftTemp = (temp: number, steps: number): number | undefined => (steps ? TYPICAL[warmthFor(temp) - 1 + steps] : temp);

const EVENT_FORMALITY: [RegExp, number][] = [
  [/\b(wedding|funeral|gala|black tie|formal)\b/i, 5],
  [/\b(interview|presentation|court|conference|board)\b/i, 4],
  [/\b(dinner|date|church|mass|meeting|theater|theatre|concert|party|brunch|graduation|work)\b/i, 3],
  [/\b(gym|workout|run|yoga|practice|lift)\b/i, 1],
];

/** The dressiest thing on the calendar wins. A gym session only counts when it's the only plan. */
export function formalityFor(titles: string[]): number {
  const levels = titles.map((t) => EVENT_FORMALITY.find(([re]) => re.test(t))?.[1] ?? 2);
  return levels.length ? Math.max(...levels) : 2;
}

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Clean items meant for something in today's plans, at most one of each type. Matches whole words only. */
export function forPlans(items: Item[], titles: string[]): Item[] {
  const plans = titles.map((t) => ` ${words(t)} `);
  const meant = items.filter((i) => !i.draft && !i.dirty && i.wear_for?.split(",").map(words).some((w) => w && plans.some((p) => p.includes(` ${w} `))));
  return meant.filter((i, n) => meant.findIndex((m) => m.type === i.type) === n);
}

// ---------- colors and patterns ----------
const NEUTRAL = new Set(["black", "white", "cream", "grey", "navy", "tan", "brown"]);
const pairs = (list: string) => new Set(list.split(",").flatMap((p) => [p, p.split("+").reverse().join("+")]));
const CLASH = pairs("red+pink,red+orange,red+green,red+purple,red+burgundy,burgundy+orange,burgundy+pink,pink+orange,pink+yellow,green+purple,green+orange,green+pink,orange+purple,yellow+purple,olive+green,olive+purple,olive+pink");
const UNEASY = pairs("black+navy,black+brown,navy+blue");
const SHOWN: ItemType[] = ["top", "bottom", "layer", "outerwear", "shoes"];

const colors = (i: Item) => [i.color, i.color2].filter((c) => c !== null) as string[];
const bold = (i: Item) => i.pattern !== "solid" && i.pattern !== "textured";
const anyPair = (a: Item, b: Item, set: Set<string>) => colors(a).some((x) => colors(b).some((y) => set.has(`${x}+${y}`)));

export function clashes(a: Item, b: Item): boolean {
  if (!SHOWN.includes(a.type!) || !SHOWN.includes(b.type!)) return false;
  if (bold(a) && bold(b)) return true;
  const multi = (x: Item, y: Item) => colors(x).includes("multicolor") && colors(y).some((c) => !NEUTRAL.has(c));
  return multi(a, b) || multi(b, a) || anyPair(a, b, CLASH);
}

// ---------- single items ----------
const formalityOk = (i: Item, ctx: PickContext) => i.type === "socks" || Math.abs(i.formality! - ctx.formality) <= 1;

function weatherOk(i: Item, ctx: PickContext): boolean {
  const t = warmthFor(ctx.temp);
  const w = i.warmth!;
  switch (i.type) {
    // Layers and a coat go on top, so these can be lighter than the day, but never much warmer.
    case "top": case "bottom": return w <= t + 1 && w >= Math.min(t, 4) - 2;
    case "layer": return w <= t + 1 && w >= t - 2;
    case "outerwear": return t >= 4 ? w >= t - 1 : i.waterproof && w <= t + 2;
    case "shoes": return Math.abs(w - t) <= 2;
    default: return w <= t + 2;
  }
}

export const daysSince = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** Lower is better. */
function itemScore(i: Item, ctx: PickContext): number {
  const ideal = i.type === "shoes" || i.type === "outerwear" ? warmthFor(ctx.temp) : Math.min(warmthFor(ctx.temp), 4);
  const last = ctx.lastWorn[i.id];
  const ago = last ? daysSince(last, ctx.day) : Infinity;
  const recent = ago <= 1 ? 6 : ago <= 3 ? 4 : ago <= 7 ? 2 : ago <= 14 ? 1 : 0;
  // Rewearing shoes or a coat is normal.
  const matters = i.type === "shoes" || i.type === "outerwear" ? 0.25 : 1;
  return Math.abs(i.warmth! - ideal) * 2 + Math.abs(i.formality! - ctx.formality) * 1.5 + recent * matters;
}

/** Clean, right for the weather and the plans, best first. In the wet, waterproof wins if there is any. */
function candidates(items: Item[], type: ItemType, ctx: PickContext): Item[] {
  const ok = items.filter((i) => i.type === type && !i.draft && !i.dirty && formalityOk(i, ctx) && weatherOk(i, ctx));
  const dry = ctx.wet && (type === "shoes" || type === "outerwear") ? ok.filter((i) => i.waterproof) : [];
  return (dry.length ? dry : ok).sort((a, b) => itemScore(a, ctx) - itemScore(b, ctx) || a.id - b.id);
}

function whyNone(items: Item[], type: ItemType, ctx: PickContext): string {
  const own = items.filter((i) => i.type === type && !i.draft);
  const clean = own.filter((i) => !i.dirty);
  const name = PLURAL[type];
  const weather = `${WARMTH[warmthFor(ctx.temp) - 1].toLowerCase()} weather`;
  if (!own.length) return `You don't have any ${name} in your closet yet.`;
  if (!clean.length) return `All your ${name} need washing.`;
  if (!clean.some((i) => formalityOk(i, ctx))) return `None of your clean ${name} suit ${FORMALITY[ctx.formality - 1].toLowerCase()} plans.`;
  if (!clean.some((i) => weatherOk(i, ctx))) return `None of your clean ${name} suit ${weather}.`;
  return `None of your clean ${name} suit both ${FORMALITY[ctx.formality - 1].toLowerCase()} plans and ${weather}.`;
}

// ---------- whole outfits ----------
function outfitScore(outfit: Item[], ctx: PickContext): number {
  const t = warmthFor(ctx.temp);
  let s = outfit.reduce((sum, i) => sum + itemScore(i, ctx), 0);
  const top = outfit.find((i) => i.type === "top");
  const hasLayer = outfit.some((i) => i.type === "layer");
  // Optional pieces shouldn't lose just for adding their own score, so going without costs something.
  if (t >= 3 && !hasLayer) s += (top?.warmth ?? 3) <= 2 ? 5 : 1;
  for (let a = 0; a < outfit.length; a++) {
    for (let b = a + 1; b < outfit.length; b++) if (anyPair(outfit[a], outfit[b], UNEASY)) s += 1;
  }
  return s;
}

/** Formality follows what's already on: nobody wants a blazer built around gym shorts. */
export function contextFor(locked: Item[], ctx: PickContext): PickContext {
  const dressy = locked.filter((i) => i.type !== "socks" && i.type !== "accessory" && i.formality);
  return dressy.length ? { ...ctx, formality: Math.round(dressy.reduce((s, i) => s + i.formality!, 0) / dressy.length) } : ctx;
}

const sorted = (outfit: Item[]) => [...outfit].sort((a, b) => ORDER.indexOf(a.type!) - ORDER.indexOf(b.type!));

/** Identifies an outfit whatever order its pieces are in. Socks don't make it a different outfit. */
export const outfitKey = (outfit: Item[]) => outfit.filter((i) => i.type !== "socks").map((i) => i.id).sort((a, b) => a - b).join();

/**
 * Complete outfits, best and most different first. Locked items are in every one, whatever the rules say about them.
 * Use contextFor first if the formality should follow the locked items.
 * Outfits in `seen` are left out until there's nothing new left to show.
 */
export function buildOutfits(items: Item[], ctx: PickContext, lockedIds: number[] = [], seen: string[] = [], limit = 6): BuildResult {
  const locked = items.filter((i) => lockedIds.includes(i.id));
  const t = warmthFor(ctx.temp);
  const has = (type: ItemType) => locked.some((i) => i.type === type);
  const missing: string[] = [];
  const notes: string[] = [];

  // Each slot is a list to choose from; null means "go without".
  const slots: (Item | null)[][] = [];
  const need = (type: ItemType) => {
    if (has(type)) return;
    const found = candidates(items, type, ctx);
    if (!found.length) missing.push(whyNone(items, type, ctx));
    slots.push(found);
  };
  need("top");
  need("bottom");
  if (t >= 4) need("outerwear");
  else if (ctx.wet && !has("outerwear")) {
    const found = candidates(items, "outerwear", ctx);
    if (found.length) slots.push(found);
    else notes.push("It may be wet out, and there's no clean light rain jacket to add.");
  }
  need("shoes");
  if (t >= 3 && !has("layer")) slots.push([...candidates(items, "layer", ctx), null]);
  if (missing.length) return { outfits: [], missing, notes };

  // On a mild day a warm top or a layer is enough; both is too much.
  const tooWarm = (outfit: Item[]) => t === 3 && outfit.some((i) => i.type === "layer" && !lockedIds.includes(i.id)) && outfit.some((i) => i.type === "top" && i.warmth! >= 3);

  let disliked = false;
  const search = (lists: (Item | null)[][], stopAt: number) => {
    const out: { outfit: Item[]; score: number }[] = [];
    let steps = 0;
    const walk = (n: number, chosen: Item[]) => {
      if (out.length >= stopAt || ++steps > 60_000) return;
      if (n === lists.length) {
        if (ctx.disliked?.includes(lookKey(chosen))) disliked = true;
        else if (!tooWarm(chosen)) out.push({ outfit: chosen, score: outfitScore(chosen, ctx) });
        return;
      }
      for (const next of lists[n]) {
        if (!next) walk(n + 1, chosen);
        else if (!chosen.some((c) => clashes(c, next))) walk(n + 1, [...chosen, next]);
      }
    };
    walk(0, locked);
    return out;
  };

  const cut = slots.map((list) => {
    const type = list.find((i) => i)?.type;
    const best = list.filter((i) => i).slice(0, type ? TRY[type] : 0);
    return list.includes(null) ? [...best, null] : best;
  });
  let found = search(cut, Infinity);
  // Only if the best few all clash with each other: look through everything for one that works.
  if (!found.length) found = search(slots, 20);
  if (!found.length) return { outfits: [], missing: [disliked ? "The only outfits left for today are ones you said don't go together." : "Your clean clothes that suit today clash in color or pattern. A plain piece in a neutral color would fix it."], notes };

  const unseen = found.filter((f) => !seen.includes(outfitKey(f.outfit)));
  if (unseen.length) found = unseen;

  // Take the best, then keep preferring outfits that repeat less of what's already on the list.
  const REPEAT: Partial<Record<ItemType, number>> = { top: 5, bottom: 4, layer: 2, shoes: 1.5 };
  // The same top and bottom again reads as the same outfit, whatever the shoes.
  const core = (o: Item[]) => o.filter((i) => i.type === "top" || i.type === "bottom").map((i) => i.id).join();
  const SAME_CORE = 12;
  let pool = found.sort((a, b) => a.score - b.score).slice(0, 200);
  const outfits: Item[][] = [];
  while (pool.length && outfits.length < limit) {
    const best = pool.reduce((a, b) => (b.score < a.score ? b : a));
    outfits.push(best.outfit);
    pool = pool.filter((p) => p !== best).map((p) => ({
      ...p, score: p.score + (core(p.outfit) === core(best.outfit) ? SAME_CORE : 0) + p.outfit.reduce((s, i) => s + (best.outfit.includes(i) && !lockedIds.includes(i.id) ? REPEAT[i.type!] ?? 0 : 0), 0),
    }));
  }

  // Socks don't affect the look here, so every outfit gets the best clean pair.
  const socks = has("socks") ? null : candidates(items, "socks", ctx)[0];
  if (!socks && !has("socks") && items.some((i) => i.type === "socks" && !i.draft)) notes.push("No suitable clean socks.");
  if (ctx.wet && outfits.some((o) => o.some((i) => i.type === "shoes" && !i.waterproof))) notes.push("It may be wet out, and these shoes aren't waterproof.");
  return { outfits: outfits.map((o) => sorted(socks ? [...o, socks] : o)), missing, notes };
}

/** What an outfit needs before it can be a favorite. */
export const COMPLETE: ItemType[] = ["top", "bottom", "shoes"];

/** The pieces that make a look. The coat and socks depend on the day. */
export const lookIds = (outfit: Item[]) => outfit.filter((i) => i.type !== "outerwear" && i.type !== "socks").map((i) => i.id).sort((a, b) => a - b);

export const lookKey = (outfit: Item[]) => JSON.stringify(lookIds(outfit));

/** The best favorite for the day with a coat and socks added, or null. Not one whose top was worn this past week. */
export function favoriteFor(items: Item[], ctx: PickContext, lockedIds: number[], favorites: number[][], seen: string[] = []): Item[] | null {
  const cold = warmthFor(ctx.temp) >= 4;
  const locked = items.filter((i) => lockedIds.includes(i.id));
  const ok = (i: Item) => locked.includes(i) || (!i.draft && !i.dirty && formalityOk(i, ctx) && weatherOk(i, ctx));
  const recent = (i: Item) => i.type === "top" && !locked.includes(i) && ctx.lastWorn[i.id] && daysSince(ctx.lastWorn[i.id], ctx.day) <= 7;
  const fits = favorites.flatMap((ids) => {
    const look = items.filter((i) => ids.includes(i.id));
    if (look.length !== ids.length || !look.every(ok) || look.some(recent) || lookIds(locked).some((id) => !ids.includes(id))) return [];
    const add = (type: ItemType) => locked.find((i) => i.type === type) ?? candidates(items, type, ctx).find((i) => !look.some((l) => clashes(l, i)));
    const coat = cold || ctx.wet ? add("outerwear") : locked.find((i) => i.type === "outerwear");
    if (cold && !coat) return [];
    const outfit = sorted([...look, coat, add("socks")].filter((i) => i !== undefined));
    return seen.includes(outfitKey(outfit)) ? [] : [{ outfit, score: outfitScore(outfit, ctx) }];
  });
  return fits.sort((a, b) => a.score - b.score)[0]?.outfit ?? null;
}

/**
 * An outfit for each day of a trip, reusing what's already packed when it still looks good.
 * Nothing is worn more times than it can go between washes. `notes` says why a day has no outfit, or what its outfit is short of.
 */
export function planTrip(items: Item[], days: TripDay[], formality: number, disliked: string[] = []): { day: TripDay; outfit: Item[]; notes: string[] }[] {
  const worn = new Map<number, number>();
  return days.map((day, n) => {
    const left = items.map((i) => (getsDirty(i) && i.wears_since + (worn.get(i.id) ?? 0) >= i.wash_every ? { ...i, dirty: true } : i));
    const ctx: PickContext = { ...day, formality, lastWorn: {}, disliked };
    const { outfits, missing, notes } = buildOutfits(left, ctx, [], [], 40);
    const wearsLeft = (i: Item) => Math.min(getsDirty(i) ? i.wash_every - i.wears_since : Infinity, days.length - n);
    // One more piece to carry counts about as much as something a bit too warm and a bit too dressy. Pieces that will last the trip get a head start.
    const cost = (o: Item[]) => outfitScore(o, ctx) + o.reduce((sum, i) => sum + (worn.has(i.id) ? 0 : 3 + 1 / wearsLeft(i)), 0);
    const outfit = outfits.map((o) => ({ o, cost: cost(o) })).sort((a, b) => a.cost - b.cost)[0]?.o ?? [];
    for (const i of outfit) worn.set(i.id, (worn.get(i.id) ?? 0) + 1);
    return { day, outfit, notes: [...missing, ...notes] };
  });
}

/** Other pieces that could take one item's place while everything else stays put, best first. */
export function swapsFor(items: Item[], outfit: Item[], out: Item, ctx: PickContext): Item[] {
  const rest = outfit.filter((i) => i.id !== out.id);
  return candidates(items, out.type!, ctx).filter((c) => c.id !== out.id && !rest.some((r) => r.id === c.id || clashes(r, c)));
}

/** One line on why an outfit works, for when AI isn't available. */
export function explain(outfit: Item[], ctx: PickContext): string {
  const weather = { 1: "a hot day", 2: "a warm day", 3: "a mild day", 4: "a cool day", 5: "a freezing day" }[warmthFor(ctx.temp)];
  const recent = outfit.some((i) => (i.type === "top" || i.type === "bottom") && ctx.lastWorn[i.id] && daysSince(ctx.lastWorn[i.id], ctx.day) <= 7);
  const rainy = ctx.wet && outfit.some((i) => i.waterproof) ? ", ready for wet weather" : "";
  const [top, bottom, shoes] = ["top", "bottom", "shoes"].map((t) => outfit.find((i) => i.type === t)?.name);
  return `${top}, ${bottom} and ${shoes}: ${FORMALITY[ctx.formality - 1].toLowerCase()} and right for ${weather}${rainy}${recent ? "." : ", with nothing you wore this past week."}`;
}
