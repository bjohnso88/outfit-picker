import { z } from "zod";
import { COLORS, FITS, PATTERNS, TYPES } from "../shared/items";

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

export const itemSchema = suggestionSchema.extend({ wash_after: z.boolean() });

export const idsSchema = z.array(z.number().int().positive()).min(1).max(100).transform((ids) => [...new Set(ids)]);

export const wearSchema = z.object({ worn_on: z.iso.date(), item_ids: idsSchema });

export const settingsSchema = z.object({ ai_cap_cents: z.number().int().min(0).max(10_000) });
