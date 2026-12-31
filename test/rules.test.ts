import { describe, expect, it } from "vitest";
import type { Item } from "../src/shared/items";
import { buildOutfits, clashes, contextFor, explain, favoriteFor, formalityFor, forPlans, lookKey, planTrip, swapsFor, type PickContext } from "../src/shared/rules";

let nextId = 1;
const item = (type: Item["type"], fields: Partial<Item> = {}): Item => ({
  id: nextId++, photo_key: "x", original_key: "x", store_key: null, draft: false, dirty: false, name: `${fields.color ?? "grey"} ${type}`, type, color: "grey", color2: null,
  pattern: "solid", warmth: 3, formality: 2, fit: null, waterproof: false, wash_after: false, wash_every: 1, wears_since: 0, bin: null, wear_for: null, ...fields,
});
const ctx = (over: Partial<PickContext> = {}): PickContext => ({ temp: 55, wet: false, formality: 2, day: "2026-06-15", lastWorn: {}, ...over });
const types = (outfit: Item[]) => outfit.map((i) => i.type);

const closet = () => ({
  tee: item("top", { color: "white", warmth: 2 }), polo: item("top", { color: "navy", warmth: 2, formality: 3 }), sweater: item("top", { color: "cream", warmth: 4, formality: 3 }),
  jeans: item("bottom", { color: "navy" }), chinos: item("bottom", { color: "tan", formality: 3 }),
  overshirt: item("layer", { color: "olive" }),
  coat: item("outerwear", { color: "brown", warmth: 5, formality: 3 }), shell: item("outerwear", { color: "black", warmth: 3, waterproof: true }),
  sneakers: item("shoes", { color: "white" }), boots: item("shoes", { color: "brown", warmth: 4, waterproof: true }),
  socks: item("socks", {}),
});

describe("complete outfits", () => {
  it("always has a top, bottom and shoes, and never two of a kind", () => {
    const { outfits, missing } = buildOutfits(Object.values(closet()), ctx());
    expect(missing).toEqual([]);
    expect(outfits.length).toBeGreaterThanOrEqual(3);
    for (const o of outfits) {
      expect(types(o)).toEqual(expect.arrayContaining(["top", "bottom", "shoes", "socks"]));
      expect(new Set(types(o)).size).toBe(o.length);
    }
    expect(new Set(outfits.map((o) => o.map((i) => i.id).join())).size).toBe(outfits.length);
  });

  it("offers three genuinely different outfits, not one with the shoes changed", () => {
    const { outfits } = buildOutfits(Object.values(closet()), ctx());
    const cores = outfits.slice(0, 3).map((o) => o.filter((i) => i.type === "top" || i.type === "bottom").map((i) => i.id).join());
    expect(new Set(cores).size).toBe(3);
  });
});

it("still varies the clothes when one combination scores far better than the rest", () => {
  const [good, worn] = [item("top"), item("top")];
  const all = [good, worn, item("bottom"), item("shoes"), item("shoes"), item("shoes")];
  const { outfits } = buildOutfits(all, ctx({ lastWorn: { [worn.id]: "2026-06-14" } }));
  expect(outfits[0]).toContain(good);
  expect(outfits[1]).toContain(worn);
});

describe("dirty items and drafts", () => {
  it("are never picked, even when they'd be the best choice", () => {
    const c = closet();
    c.tee.dirty = true;
    c.jeans.draft = true;
    c.sneakers.dirty = true;
    const { outfits } = buildOutfits(Object.values(c), ctx());
    expect(outfits.length).toBeGreaterThan(0);
    for (const o of outfits) expect(o.some((i) => i.dirty || i.draft)).toBe(false);
  });

  it("explains when everything of one kind needs washing", () => {
    const c = closet();
    c.jeans.dirty = c.chinos.dirty = true;
    expect(buildOutfits(Object.values(c), ctx())).toMatchObject({ outfits: [], missing: ["All your bottoms need washing."] });
  });
});

describe("clothes meant for a plan", () => {
  it("match whole words in any plan, clean only, one of each type", () => {
    const jersey = item("top", { wear_for: "Game, tail-gate" });
    const spare = item("top", { wear_for: "game" });
    const cap = item("accessory", { wear_for: "game" });
    const others = [item("top", { wear_for: "game", dirty: true }), item("top", { wear_for: " , " }), item("top")];
    const all = [...others, jersey, spare, cap];
    expect(forPlans(all, ["Lunch", "Hockey GAME!"])).toEqual([jersey, cap]);
    expect(forPlans(all, ["Tail gate at noon"])).toEqual([jersey]);
    expect(forPlans(all, ["Board games", "Gamestop run", ""])).toEqual([]);
    expect(forPlans(all, [])).toEqual([]);
  });
});

describe("packing for a trip", () => {
  const days = (n: number, temp = 55) => Array.from({ length: n }, (_, d) => ({ day: `2026-06-1${d}`, temp, wet: false }));
  const packed = (plan: ReturnType<typeof planTrip>) => new Set(plan.flatMap((p) => p.outfit.map((i) => i.id)));

  it("reuses pieces, but never past their wears between washes", () => {
    const tops = [item("top"), item("top", { color: "white" }), item("top", { color: "navy" }), item("top", { color: "cream" })];
    const bottoms = [item("bottom", { wash_every: 3, wears_since: 1 }), item("bottom", { color: "tan" }), item("bottom", { color: "navy", wash_every: 3 })];
    const shoes = [item("shoes"), item("shoes", { color: "white" }), item("shoes", { color: "brown" })];
    const plan = planTrip([...tops, ...bottoms, ...shoes], days(4), 2);
    expect(plan.every((p) => p.outfit.length)).toBe(true);
    const wears = (i: Item) => plan.filter((p) => p.outfit.some((o) => o.id === i.id)).length;
    for (const i of [...tops, ...bottoms]) expect(i.wears_since + wears(i)).toBeLessThanOrEqual(i.wash_every);
    expect(shoes.filter(wears)).toHaveLength(1);
    expect(packed(plan).size).toBeLessThanOrEqual(4 + 2 + 1);
  });

  it("says which day it ran out, and why", () => {
    const plan = planTrip([item("top"), item("bottom", { wash_every: 5 }), item("shoes")], days(2), 2);
    expect(plan[0].outfit).toHaveLength(3);
    expect(plan[1]).toMatchObject({ outfit: [], notes: ["All your tops need washing."] });
  });

  it("mentions running out of socks", () => {
    const [one, two] = planTrip([item("top", { wash_every: 5 }), item("bottom", { wash_every: 5 }), item("shoes"), item("socks")], days(2), 2);
    expect(one).toMatchObject({ outfit: expect.arrayContaining([expect.objectContaining({ type: "socks" })]), notes: [] });
    expect(two.outfit).toHaveLength(3);
    expect(two.notes).toEqual(["No suitable clean socks."]);
  });

  it("skips looks I turned down", () => {
    const all = Object.values(closet());
    const [{ outfit }] = planTrip(all, days(1), 2);
    const [again] = planTrip(all, days(1), 2, [lookKey(outfit)]);
    expect(again.outfit.length).toBeGreaterThan(0);
    expect(lookKey(again.outfit)).not.toBe(lookKey(outfit));
  });

  it("packs for each day's own weather", () => {
    const c = closet();
    const [hot, cold] = planTrip(Object.values(c), [{ day: "2026-06-10", temp: 75, wet: false }, { day: "2026-06-11", temp: 38, wet: false }], 3);
    expect(types(hot.outfit)).not.toContain("outerwear");
    expect(types(cold.outfit)).toContain("outerwear");
  });
});

describe("tiny closets", () => {
  it("says what's missing instead of making something up", () => {
    expect(buildOutfits([], ctx()).missing).toHaveLength(3);
    const { outfits, missing } = buildOutfits([item("top"), item("bottom")], ctx());
    expect(outfits).toEqual([]);
    expect(missing).toEqual(["You don't have any shoes in your closet yet."]);
  });

  it("returns the one outfit it can make, once", () => {
    const only = [item("top"), item("bottom"), item("shoes")];
    const { outfits } = buildOutfits(only, ctx());
    expect(outfits).toHaveLength(1);
    expect(outfits[0].map((i) => i.id).sort()).toEqual(only.map((i) => i.id).sort());
  });

  it("only ever uses items from the closet", () => {
    const all = Object.values(closet());
    for (const o of buildOutfits(all, ctx()).outfits) for (const i of o) expect(all).toContain(i);
  });
});

describe("locked items", () => {
  it("stay in every outfit, and nothing else of that type is added", () => {
    const c = closet();
    const { outfits } = buildOutfits(Object.values(c), ctx(), [c.polo.id]);
    expect(outfits.length).toBeGreaterThanOrEqual(3);
    for (const o of outfits) expect(o.filter((i) => i.type === "top")).toEqual([c.polo]);
  });

  it("stay even when dirty, too warm, or clashing with each other", () => {
    const red = item("top", { color: "red", dirty: true, warmth: 5 });
    const pink = item("bottom", { color: "pink", warmth: 5 });
    const { outfits } = buildOutfits([red, pink, ...Object.values(closet())], ctx({ temp: 85 }), [red.id, pink.id]);
    expect(outfits.length).toBeGreaterThan(0);
    for (const o of outfits) expect(o).toEqual(expect.arrayContaining([red, pink]));
  });

  it("set how dressy the rest should be", () => {
    const suit = item("bottom", { color: "grey", formality: 5 });
    const shirt = item("top", { color: "white", formality: 5, warmth: 2 });
    const oxfords = item("shoes", { color: "black", formality: 5 });
    const { outfits } = buildOutfits([suit, shirt, oxfords, ...Object.values(closet())], contextFor([suit], ctx({ formality: 2 })), [suit.id]);
    expect(outfits[0]).toEqual(expect.arrayContaining([suit, shirt, oxfords]));
  });

  it("still say what's missing for the rest", () => {
    const polo = item("top");
    expect(buildOutfits([polo], ctx(), [polo.id]).missing).toEqual(["You don't have any bottoms in your closet yet.", "You don't have any shoes in your closet yet."]);
  });

  it("can be the whole outfit", () => {
    const all = [item("top"), item("bottom"), item("shoes")];
    expect(buildOutfits(all, ctx(), all.map((i) => i.id)).outfits).toHaveLength(1);
  });
});

describe("weather", () => {
  it("needs a real coat in the cold, and says so without one", () => {
    const c = closet();
    for (const o of buildOutfits(Object.values(c), ctx({ temp: 15 })).outfits) expect(o).toContain(c.coat);
    c.coat.dirty = true;
    expect(buildOutfits(Object.values(c), ctx({ temp: 15 })).missing).toEqual(["None of your clean coats or jackets suit deep cold weather."]);
  });

  it("skips layers, coats and sweaters in the heat", () => {
    for (const o of buildOutfits([...Object.values(closet()), item("bottom", { warmth: 1 }), item("shoes", { warmth: 1 })], ctx({ temp: 90 })).outfits) {
      expect(types(o)).not.toContain("layer");
      expect(types(o)).not.toContain("outerwear");
      expect(o.every((i) => i.warmth! <= 3)).toBe(true);
    }
  });

  it("uses waterproof shoes and a jacket in the rain, and warns when it can't", () => {
    const c = closet();
    const rain = ctx({ wet: true });
    for (const o of buildOutfits(Object.values(c), rain).outfits) expect(o).toEqual(expect.arrayContaining([c.boots, c.shell]));
    c.boots.dirty = c.shell.dirty = true;
    const { outfits, notes } = buildOutfits(Object.values(c), rain);
    expect(outfits.length).toBeGreaterThan(0);
    expect(notes).toHaveLength(2);
  });

  it("doesn't put a layer over a warm top on a mild day", () => {
    for (const o of buildOutfits(Object.values(closet()), ctx({ temp: 55 })).outfits) {
      if (types(o).includes("layer")) expect(o.find((i) => i.type === "top")!.warmth).toBeLessThan(3);
    }
  });
});

describe("formality", () => {
  it("stays within one step of the plans, or says what's lacking", () => {
    const c = closet();
    expect(buildOutfits(Object.values(c), ctx({ formality: 5 })).missing[0]).toBe("None of your clean tops suit formal plans.");
    for (const o of buildOutfits(Object.values(c), ctx({ formality: 3 })).outfits) for (const i of o) if (i.type !== "socks") expect(i.formality).toBeGreaterThanOrEqual(2);
  });

  it("comes from the dressiest event", () => {
    expect(formalityFor([])).toBe(2);
    expect(formalityFor(["Gym"])).toBe(1);
    expect(formalityFor(["Gym", "Job interview", "Groceries"])).toBe(4);
    expect(formalityFor(["Sam's wedding"])).toBe(5);
    expect(formalityFor(["Runway tour"])).toBe(2);
  });
});

describe("colors and patterns", () => {
  it("knows clashes in both directions, including second colors", () => {
    const [red, pink, navy] = [item("top", { color: "red" }), item("bottom", { color: "pink" }), item("bottom", { color: "navy" })];
    expect([clashes(red, pink), clashes(pink, red), clashes(red, navy)]).toEqual([true, true, false]);
    expect(clashes(item("top", { color: "white", color2: "red" }), pink)).toBe(true);
    expect(clashes(item("top", { pattern: "plaid" }), item("bottom", { pattern: "striped" }))).toBe(true);
    expect(clashes(item("top", { pattern: "plaid" }), item("bottom", { pattern: "textured" }))).toBe(false);
  });

  it("never puts clashing pieces together", () => {
    const loud = [item("top", { color: "red" }), item("top", { color: "green" }), item("bottom", { color: "pink" }), item("bottom", { color: "grey" }), item("shoes", { color: "white" })];
    const { outfits } = buildOutfits(loud, ctx());
    expect(outfits).toHaveLength(2);
    for (const o of outfits) expect(o).toContain(loud[3]);
  });

  it("looks past the best few when those all clash", () => {
    const reds = Array.from({ length: 12 }, () => item("top", { color: "red" }));
    const plain = item("top", { color: "white", warmth: 1 });
    const { outfits } = buildOutfits([...reds, plain, item("bottom", { color: "pink" }), item("shoes")], ctx());
    expect(outfits[0]).toContain(plain);
  });

  it("says so when nothing goes together", () => {
    const { outfits, missing } = buildOutfits([item("top", { color: "red" }), item("bottom", { color: "pink" }), item("shoes")], ctx());
    expect(outfits).toEqual([]);
    expect(missing[0]).toContain("clash");
  });
});

describe("recent wear", () => {
  it("prefers what hasn't been worn lately, but will repeat if that's all there is", () => {
    const [a, b, bottom, shoes] = [item("top"), item("top"), item("bottom"), item("shoes")];
    const worn = ctx({ lastWorn: { [a.id]: "2026-06-14" } });
    expect(buildOutfits([a, b, bottom, shoes], worn).outfits[0]).toContain(b);
    expect(buildOutfits([a, bottom, shoes], worn).outfits[0]).toContain(a);
  });
});

describe("swapping one piece", () => {
  it("offers only clean, suitable, non-clashing pieces of the same type", () => {
    const c = closet();
    const outfit = [c.tee, c.jeans, c.sneakers];
    const dirty = item("shoes", { dirty: true });
    const loud = item("shoes", { pattern: "graphic" });
    const patterned = { ...c.tee, pattern: "striped" as const };
    expect(swapsFor([...Object.values(c), dirty], outfit, c.sneakers, ctx())).toEqual([c.boots]);
    expect(swapsFor([...Object.values(c), loud], [patterned, c.jeans, c.sneakers], c.sneakers, ctx())).toEqual([c.boots]);
    expect(swapsFor([c.tee, c.jeans, c.sneakers], outfit, c.sneakers, ctx())).toEqual([]);
  });
});

it("handles a big closet", () => {
  const kinds: Item["type"][] = ["top", "bottom", "layer", "outerwear", "shoes", "socks"];
  const colors: Item["color"][] = ["navy", "white", "grey", "olive", "tan", "blue"];
  const big = Array.from({ length: 300 }, (_, n) => item(kinds[n % 6], { color: colors[(n * 7) % 5], warmth: 3 + (n % 3), formality: 2 + (n % 2) }));
  const { outfits } = buildOutfits(big, ctx({ temp: 40 }));
  expect(outfits).toHaveLength(6);
});

it("explains an outfit in one line", () => {
  expect(explain([item("top", { name: "Navy polo" }), item("bottom", { name: "Chinos" }), item("shoes", { name: "Loafers" })], ctx())).toBe("Navy polo, Chinos and Loafers: casual and right for a mild day, with nothing you wore this past week.");
});

describe("favorites", () => {
  const set = () => ({ polo: item("top", { color: "navy" }), jeans: item("bottom", { color: "tan" }), shoes: item("shoes", { color: "white" }), coat: item("outerwear", { color: "black", warmth: 4 }), socks: item("socks") });
  const fav = (s: ReturnType<typeof set>, over: Partial<PickContext> = {}, locked: number[] = [], seen: string[] = []) => favoriteFor(Object.values(s), ctx(over), locked, [[s.polo.id, s.jeans.id, s.shoes.id]], seen);

  it("comes back with socks, and a coat only when it's cold", () => {
    const s = set();
    expect(types(fav(s)!)).toEqual(["top", "bottom", "socks", "shoes"]);
    expect(types(fav(s, { temp: 40 })!)).toEqual(["outerwear", "top", "bottom", "socks", "shoes"]);
    expect(favoriteFor([s.polo, s.jeans, s.shoes], ctx({ temp: 40 }), [], [[s.polo.id, s.jeans.id, s.shoes.id]])).toBeNull();
  });

  it.each([
    ["a piece is dirty", { jeans: { dirty: true } }, {}],
    ["it's too hot for it", {}, { temp: 95 }],
    ["the plans are too dressy", {}, { formality: 5 }],
  ])("stays away when %s", (_, change, over) => {
    const s = set();
    for (const [k, v] of Object.entries(change)) Object.assign(s[k as "jeans"], v);
    expect(fav(s, over)).toBeNull();
  });

  it("isn't repeated within a week, and respects locks and what was already shown", () => {
    const s = set();
    expect(fav(s, { lastWorn: { [s.polo.id]: "2026-06-10" } })).toBeNull();
    expect(fav(s, { lastWorn: { [s.polo.id]: "2026-06-01" } })).not.toBeNull();
    const other = item("top");
    expect(favoriteFor([...Object.values(s), other], ctx(), [other.id], [[s.polo.id, s.jeans.id, s.shoes.id]])).toBeNull();
    expect(fav(s, {}, [s.polo.id])).not.toBeNull();
    expect(fav(s, {}, [], [[s.polo.id, s.jeans.id, s.shoes.id].join()])).toBeNull();
  });
});
