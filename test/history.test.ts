import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { laundryWarning, sortLaundry, type Favorite, type Item, type WearStats } from "../src/shared/items";
import { matches, sortLaundry, type Favorite, type Item, type WearStats } from "../src/shared/items";
import type { Today } from "../src/shared/picks";
import { addItem, aiReply, api, listItems, mockNet, reset, signIn, upload } from "./helpers";

beforeEach(async () => {
  await reset();
  await signIn();
  mockNet({ "api.anthropic.com": () => aiReply() });
});
afterEach(() => vi.restoreAllMocks());

const wear = async (...item_ids: number[]) => (await (await api("/api/wears", "POST", { worn_on: "2026-01-01", item_ids })).json<{ dirty_ids: number[] }>()).dirty_ids;
const get = async (id: number) => (await listItems()).find((i) => i.id === id)!;

describe("several wears before washing", () => {
  it("only goes in the wash pile after the last one, and washing starts the count over", async () => {
    const jeans = await addItem({ type: "bottom", wash_every: 3 });
    const tee = await addItem();
    expect(await wear(jeans.id, tee.id)).toEqual([tee.id]);
    expect(await wear(jeans.id)).toEqual([]);
    expect(await get(jeans.id)).toMatchObject({ dirty: false, wears_since: 2 });
    expect(await wear(jeans.id)).toEqual([jeans.id]);
    await api("/api/items/washed", "POST", { ids: [jeans.id] });
    expect(await get(jeans.id)).toMatchObject({ dirty: false, wears_since: 0 });
    expect(await wear(jeans.id)).toEqual([]);
  });

  it("can be marked dirty early", async () => {
    const jeans = await addItem({ type: "bottom", wash_every: 3 });
    expect((await api("/api/items/dirty", "POST", { ids: [jeans.id] })).status).toBe(204);
    expect((await get(jeans.id)).dirty).toBe(true);
  });

  it("never dirties shoes unless their box is checked", async () => {
    const plain = await addItem({ type: "shoes" });
    const boxed = await addItem({ type: "shoes", wash_after: true, wash_every: 2 });
    expect(await wear(plain.id, boxed.id)).toEqual([]);
    expect(await wear(plain.id, boxed.id)).toEqual([boxed.id]);
  });

  it("refuses silly numbers", async () => {
    const { item } = await upload();
    for (const wash_every of [0, 11, 1.5]) expect((await api(`/api/items/${item.id}`, "PUT", { ...item, wash_every })).status).toBe(400);
  });
});

describe("stats", () => {
  it("counts wears and remembers the last one", async () => {
    const [a, b] = [await addItem(), await addItem()];
    expect(await (await api("/api/wears/stats")).json()).toEqual({ outfits: 0, items: [] });
    await api("/api/wears", "POST", { worn_on: "2026-03-01", item_ids: [a.id] });
    await wear(a.id, b.id);
    const stats = await (await api("/api/wears/stats")).json<WearStats>();
    expect(stats.outfits).toBe(2);
    expect(stats.items).toEqual([{ item_id: a.id, wears: 2, last: "2026-03-01" }, { item_id: b.id, wears: 1, last: "2026-01-01" }]);
  });
});

describe("favorites", () => {
  let c: Record<"polo" | "tee" | "jeans" | "chinos" | "shoes" | "socks", Item>;
  beforeEach(async () => {
    c = {
      polo: await addItem({ warmth: 3 }), tee: await addItem({ color: "white", warmth: 3 }), jeans: await addItem({ type: "bottom", color: "navy", warmth: 3 }),
      chinos: await addItem({ type: "bottom", color: "tan", warmth: 3 }), shoes: await addItem({ type: "shoes", color: "white", warmth: 3 }), socks: await addItem({ type: "socks" }),
    };
    await api("/api/settings", "PUT", { ai_cap_cents: 0 });
  });
  const save = async (...items: Item[]) => api("/api/favorites", "POST", { item_ids: items.map((i) => i.id) });
  const list = async () => (await api("/api/favorites")).json<Favorite[]>();
  const pick = async (body = {}) => (await (await api("/api/today/pick", "POST", { weather: { temp: 55, wet: false }, ...body })).json<Today>()).pick!;

  it("saves a look once, without the socks", async () => {
    expect((await save(c.tee, c.chinos, c.shoes, c.socks)).status).toBe(201);
    await save(c.shoes, c.tee, c.chinos);
    const [only, ...rest] = await list();
    expect([only.item_ids, rest]).toEqual([[c.tee.id, c.chinos.id, c.shoes.id], []]);
    expect(await (await api(`/api/favorites/${only.id}`, "DELETE")).json()).toEqual([]);
  });

  it("refuses partial outfits, drafts and missing items", async () => {
    expect((await save(c.tee, c.shoes)).status).toBe(400);
    const { item: draft } = await upload();
    expect((await save(c.tee, c.chinos, c.shoes, draft)).status).toBe(404);
    expect((await api("/api/favorites", "POST", { item_ids: [c.tee.id, c.chinos.id, c.shoes.id, 99999] })).status).toBe(404);
    expect(await list()).toEqual([]);
  });

  it("leads the day's outfits, only once, and says so", async () => {
    await save(c.tee, c.chinos, c.shoes);
    const { options } = await pick();
    expect(options[0].reason).toContain("One of your favorites.");
    expect(options[0].item_ids).toEqual([c.tee.id, c.chinos.id, c.socks.id, c.shoes.id]);
    expect(options).toHaveLength(3);
    expect(options.filter((o) => o.item_ids.includes(c.tee.id) && o.item_ids.includes(c.chinos.id))).toHaveLength(1);
    expect((await pick({ fresh: true })).options[0].reason).not.toContain("favorites");
  });

  it("goes away when one of its pieces is deleted", async () => {
    await save(c.tee, c.chinos, c.shoes);
    await save(c.polo, c.jeans, c.shoes);
    await api(`/api/items/${c.tee.id}`, "DELETE");
    expect((await list()).map((f) => f.item_ids)).toEqual([[c.polo.id, c.jeans.id, c.shoes.id]]);
  });
});

describe("laundry warning", () => {
  const own = (type: Item["type"], clean: number, dirty: number) =>
    Array.from({ length: clean + dirty }, (_, n) => ({ type, draft: false, dirty: n >= clean }) as Item);

  it("speaks up only when most of a kind is dirty and few are left", () => {
    expect(laundryWarning([])).toBeNull();
    expect(laundryWarning([...own("top", 3, 9), ...own("bottom", 2, 1), ...own("shoes", 0, 4)])).toBeNull();
    expect(laundryWarning([...own("top", 1, 5), ...own("bottom", 2, 3), ...own("socks", 0, 6)])).toBe("Laundry soon: 1 clean top, 2 clean bottoms, no clean pairs of socks left.");
  });
it("finds clothes by the start of any word in their details", () => {
  const polo = { name: "Knit polo", type: "top", color: "navy", color2: "white", pattern: "striped", fit: null } as Item;
  for (const s of ["", "  ", "polo", "NAV pol", "white, top", "stripe"]) expect(matches(polo, s), s).toBe(true);
  for (const s of ["olo", "navy jeans", "null"]) expect(matches(polo, s), s).toBe(false);
});

describe("laundry bins", () => {
  it("remembers each item's bin, and leaves it unset rather than guessing", async () => {
    const tee = await addItem({ bin: "dry" });
    expect([(await addItem({ bin: "hang" })).bin, tee.bin, (await addItem()).bin]).toEqual(["hang", "dry", null]);
    expect((await api(`/api/items/${tee.id}`, "PUT", { ...tee, bin: "bleach" })).status).toBe(400);
  });

  it("sorts only what's dirty, and skips empty bins", async () => {
    const items = [await addItem({ bin: "dry" }), await addItem({ bin: "hang" }), await addItem({ bin: "dry" }), await addItem()];
    await wear(items[0].id, items[3].id);
    expect(sortLaundry(await listItems()).map((b) => [b.label, b.items.map((i) => i.id)])).toEqual([["Wash and dry", [items[0].id]], ["No bin chosen", [items[3].id]]]);
  });
});
