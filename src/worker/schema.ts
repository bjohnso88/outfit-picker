import { z } from "zod";
import { REJECT, type Command } from "../shared/commands";
import { BINS, COLORS, FITS, PATTERNS, TYPES, type Bin } from "../shared/items";
import type { Command } from "../shared/commands";
import { BINS, COLORS, FITS, PATTERNS, TYPES, type Backup, type Bin } from "../shared/items";

/** Same shape for AI suggestions, minus the wash box, which is the owner's call. */
export const suggestionSchema = z.object({
  name: z.string().trim().min(1).max(80),
  type: z.enum(TYPES),
  color: z.enum(COLORS),
  color2: z.enum(COLORS).nullable(),
  pattern: z.enum(PATTERNS),
  warmth: z.number().int().min(1).max(5),
  formality: z.number().int().min(1).max(5),
  fit: z.enum(FITS).nullable(),
  waterproof: z.boolean(),
});

export const itemSchema = suggestionSchema.extend({ wash_after: z.boolean(), wash_every: z.number().int().min(1).max(10).default(1), bin: z.enum(Object.keys(BINS) as [Bin, ...Bin[]]).nullable().default(null), wear_for: z.string().trim().max(100).nullable().default(null) });

export const idsSchema = z.array(z.number().int().positive()).min(1).max(100).transform((ids) => [...new Set(ids)]);

export const wearSchema = z.object({ worn_on: z.iso.date(), item_ids: idsSchema });

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const settingsSchema = z.object({
  ai_cap_cents: z.number().int().min(0).max(10_000),
  style: z.string().trim().max(1000),
  runs: z.number().int().min(-1).max(1),
  place: z.object({ name: z.string().min(1).max(100), lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), tz: z.string().max(60) }),
  push_time: clock.nullable(),
}).partial();

export const pickSchema = z.object({
  locked: z.array(z.number().int().positive()).max(10).default([]),
  formality: z.number().int().min(1).max(5).nullish(),
  /** Skip outfits already shown today. */
  fresh: z.boolean().default(false),
  /** Set by hand when there's no forecast. */
  weather: z.object({ temp: z.number().min(-60).max(130), wet: z.boolean() }).nullish(),
});

/** Two weeks at most: the forecast doesn't go much further. */
export const tripSchema = z.object({ place: settingsSchema.shape.place.unwrap(), start: z.iso.date(), end: z.iso.date() })
  .refine(({ start, end }) => end >= start && Date.parse(end) - Date.parse(start) < 14 * 86_400_000);

export const eventSchema = z.object({ title: z.string().trim().min(1).max(120), start: clock.nullable() });

export const calendarSchema = z.object({ events: z.string().max(20_000) });

export const subSchema = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(1000),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
});

/** AI may only point at outfits by number, so it can't add clothes. */
export const rankingSchema = z.object({ ranked: z.array(z.object({ outfit: z.number().int(), reason: z.string() })) });

export const commandSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("next") }),
  z.object({ do: z.literal("choose"), index: z.number().int().min(0) }),
  z.object({ do: z.literal("lock"), item_id: z.number().int() }),
  z.object({ do: z.literal("swap"), item_id: z.number().int() }),
  z.object({ do: z.literal("wore") }),
  z.object({ do: z.literal("undo") }),
  z.object({ do: z.literal("reject"), why: z.enum(Object.keys(REJECT) as [keyof typeof REJECT]) }),
  z.object({ do: z.literal("screen"), on: z.boolean() }),
]) satisfies z.ZodType<Command>;

/** Six digits, however they were typed: "123 456" is fine. */
export const codeSchema = z.string().transform((s) => s.replace(/\D/g, "")).pipe(z.string().length(6));

export const photoKeySchema = z.object({ key: z.string().max(60) });

/** The parts of Gemini's reply the app uses. */
export const pictureSchema = z.object({
  steps: z.array(z.object({ type: z.string(), content: z.array(z.object({ type: z.string(), data: z.string().optional() })).default([]) })),
  usage: z.object({
    total_input_tokens: z.number(),
    total_output_tokens: z.number(),
    total_thought_tokens: z.number().default(0),
    output_tokens_by_modality: z.array(z.object({ modality: z.string(), tokens: z.number() })),
  }),
});

const id = z.number().int().positive();
const photoKey = z.string().regex(/^[0-9a-f-]{36}\.(jpg|png)$/);

/** Strict, so a field this version doesn't know about is refused instead of quietly lost. */
export const backupSchema = z.strictObject({
  version: z.literal(1),
  made_at: z.string(),
  items: z.array(z.strictObject({
    // Drafts can have blanks.
    ...itemSchema.shape, name: z.string().max(80),
    type: itemSchema.shape.type.nullable(), color: itemSchema.shape.color.nullable(), pattern: itemSchema.shape.pattern.nullable(),
    warmth: itemSchema.shape.warmth.nullable(), formality: itemSchema.shape.formality.nullable(),
    id, photo_key: photoKey, original_key: photoKey, store_key: photoKey.nullable(), draft: z.boolean(), dirty: z.boolean(), wears_since: z.number().int().min(0),
  })).min(1).max(5000),
  wears: z.array(z.strictObject({ id, worn_on: z.iso.date(), item_ids: z.array(id) })).max(20_000),
  favorites: z.array(z.strictObject({ id, item_ids: z.array(id) })).max(5000),
  settings: z.strictObject({ ...settingsSchema.required().shape, place: settingsSchema.shape.place.unwrap().nullable() }),
}) satisfies z.ZodType<Backup>;

export const linkSchema = z.object({ url: z.string().min(1).max(4000) });
