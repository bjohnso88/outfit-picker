import type { Place } from "./picks";

export const TYPES = ["top", "bottom", "layer", "outerwear", "shoes", "socks", "accessory"] as const;
export const COLORS = ["black", "white", "cream", "grey", "navy", "blue", "light blue", "green", "olive", "brown", "tan", "red", "burgundy", "pink", "orange", "yellow", "purple", "multicolor"] as const;
export const PATTERNS = ["solid", "striped", "checked", "plaid", "graphic", "textured", "other"] as const;
export const FITS = ["slim", "regular", "relaxed", "oversized"] as const;
export const WARMTH = ["Hot days", "Warm", "Mild", "Cool", "Deep cold"] as const;
export const FORMALITY = ["Lounging", "Casual", "Smart casual", "Business", "Formal"] as const;

export const BINS = { dry: "Wash and dry", hang: "Wash and hang dry" } as const;

export type Bin = keyof typeof BINS;
export type ItemType = (typeof TYPES)[number];

/** What AI suggests and the review form edits. */
export interface ItemFields {
  name: string;
  type: ItemType;
  color: (typeof COLORS)[number];
  color2: (typeof COLORS)[number] | null;
  pattern: (typeof PATTERNS)[number];
  warmth: number;
  formality: number;
  fit: (typeof FITS)[number] | null;
  waterproof: boolean;
  wash_after: boolean;
  /** How many wears before it needs washing. */
  wash_every: number;
  /** Which laundry bin it goes in. Null until chosen. */
  bin: Bin | null;
  /** Words to look for in plans, separated by commas, like "game, tailgate". */
  wear_for: string | null;
}

/** Drafts may have blanks; saved items never do (except color2 and fit). */
export type Item = { [K in keyof ItemFields]: ItemFields[K] | null } & {
  id: number;
  /** The picture shown everywhere: either the original or a store-style one. */
  photo_key: string;
  original_key: string;
  store_key: string | null;
  draft: boolean;
  dirty: boolean;
  name: string;
  waterproof: boolean;
  wash_after: boolean;
  wash_every: number;
  /** Wears since it was last washed. */
  wears_since: number;
};

export interface Wear {
  id: number;
  worn_on: string;
  item_ids: number[];
}

/** Leaves out the coat and socks, which are chosen on the day. */
export interface Favorite {
  id: number;
  item_ids: number[];
}

export interface WearStats {
  outfits: number;
  items: { item_id: number; wears: number; last: string }[];
}

export interface Settings {
  ai_cap_cents: number;
  ai_spent_cents: number;
  style: string;
  /** 1 runs warm (dress lighter), -1 runs cold. */
  runs: number;
  place: string | null;
  /** HH:MM, or null when the morning notification is off. */
  push_time: string | null;
  vapid_key: string | null;
  /** Whether a calendar key exists. */
  calendar: boolean;
}

export interface Backup {
  version: 1;
  made_at: string;
  items: Item[];
  /** Every one, oldest first. */
  wears: Wear[];
  favorites: Favorite[];
  /** Looks never to suggest again. */
  disliked: number[][];
  settings: Pick<Settings, "ai_cap_cents" | "style" | "runs" | "push_time"> & { place: Place | null };
}

const ALWAYS_WASH: readonly ItemType[] = ["top", "bottom", "layer", "socks"];

/** Tops, bottoms, layers and socks always need washing at some point; anything else only if its box is checked. */
export const alwaysWashed = (type: ItemType | null) => type !== null && ALWAYS_WASH.includes(type);
export const getsDirty = (item: Pick<Item, "type" | "wash_after">) => alwaysWashed(item.type) || item.wash_after;

/** Dirty clothes sorted into their bins, leaving out empty ones. */
export const sortLaundry = (items: Item[]) =>
  ([...Object.entries(BINS), [null, "No bin chosen"]] as [Bin | null, string][])
    .map(([bin, label]) => ({ label, items: items.filter((i) => i.dirty && i.bin === bin) }))
    .filter((b) => b.items.length);

const LOW = 2;

/** A nudge to do laundry, or null. Needs more dirty than clean, so a small closet isn't always "running low". */
export function laundryWarning(items: Item[]): string | null {
  const low = (["top", "bottom", "socks"] as const).flatMap((type) => {
    const own = items.filter((i) => i.type === type && !i.draft);
    const clean = own.filter((i) => !i.dirty).length;
    if (clean > LOW || own.length - clean <= clean) return [];
    const name = type === "socks" ? (clean === 1 ? "pair of socks" : "pairs of socks") : clean === 1 ? type : `${type}s`;
    return [`${clean || "no"} clean ${name}`];
  });
  return low.length ? `Laundry soon: ${low.join(", ")} left.` : null;
}

/** True when every word typed starts a word in the item's name or details, so "nav pol" finds a navy polo. */
export function matches(item: Item, search: string): boolean {
  const words = [item.name, item.type, item.color, item.color2, item.pattern, item.fit].join(" ").toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return search.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).every((s) => words.some((w) => w.startsWith(s)));
}
