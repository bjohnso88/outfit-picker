/** Why an outfit was turned down, and the button for it. */
export const REJECT = { warm: "Too warm", cold: "Too cold", dressy: "Too dressy", casual: "Too casual", combo: "Don't like it together" } as const;

/** Everything that can change the current outfit or the mirror. The phone sends these today; voice or gestures can send the same ones later. */
export type Command =
  | { do: "next" }
  | { do: "choose"; index: number }
  | { do: "lock"; item_id: number }
  | { do: "swap"; item_id: number }
  | { do: "wore" }
  | { do: "undo" }
  | { do: "reject"; why: keyof typeof REJECT }
  | { do: "screen"; on: boolean };

/** What the mirror shows. This is all it can read. */
export interface MirrorView {
  on: boolean;
  weather: { now: number; high: number; low: number; summary: string } | null;
  events: { start: string | null; title: string }[];
  outfit: { reason: string; worn: boolean; items: { name: string; photo_key: string; locked: boolean }[] } | null;
  message: string | null;
}

export interface Mirrors {
  on: boolean;
  list: { id: string; paired_at: number; connected: boolean }[];
}
