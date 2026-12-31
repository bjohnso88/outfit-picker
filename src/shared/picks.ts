export interface Weather {
  now: number;
  high: number;
  low: number;
  /** Average feels-like for the rest of the waking day, which is what to dress for. */
  feels: number;
  wet: boolean;
  summary: string;
  place: string;
}

/** What to dress for on one day of a trip. */
export interface TripDay {
  /** YYYY-MM-DD */
  day: string;
  /** Average feels-like °F for the waking day. */
  temp: number;
  wet: boolean;
}

export interface DayEvent {
  id: number;
  start: string | null;
  title: string;
}

export interface Option {
  item_ids: number[];
  reason: string;
}

export interface Pick {
  options: Option[];
  /** Which option is the current outfit. */
  index: number;
  locked: number[];
  by: "ai" | "rules";
  missing: string[];
  notes: string[];
  /** What the outfits were built for, so a swap follows the same rules. */
  temp: number;
  wet: boolean;
  formality: number;
  /** The temp before "Too warm" or "Too cold", and how many warmth steps those moved it. Lasts all day. */
  base?: number;
  shift?: number;
  /** Pieces already swapped away, so tapping Swap again keeps moving. */
  swapped: number[];
  /** Outfits already shown, so asking for new ones gives new ones. */
  seen: string[];
  /** What "Wore it" changed, so it can be put back. */
  undo?: WearUndo;
}

export interface WearUndo {
  wear_id: number;
  /** Ids can be reused after a delete, so this confirms it's the same log entry. */
  created_at: string;
  /** Laundry state from just before, and whether this wear left it dirty. */
  before: { id: number; dirty: number; wears_since: number; dirtied: number }[];
}

export interface Today {
  day: string;
  weather: Weather | null;
  has_place: boolean;
  events: DayEvent[];
  /** Suggested by today's plans. */
  formality: number;
  pick: (Pick & { worn: boolean }) | null;
}

export interface Place {
  name: string;
  lat: number;
  lon: number;
  tz: string;
}
