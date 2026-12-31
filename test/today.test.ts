import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../src/shared/items";
import type { Today } from "../src/shared/picks";
import { morningPush, pickAgainForPlans } from "../src/worker/today";
import { addItem, aiReply, api, listItems, mockNet, reset, signIn } from "./helpers";

const PLACE = { name: "Testville", lat: 12.3456, lon: -65.4321, tz: "America/New_York" };
const forecast = (feels = 55, wet = false) => Response.json({
  current: { temperature_2m: 57.4, weather_code: wet ? 61 : 2 },
  hourly: { time: Array(24).fill("t"), apparent_temperature: Array(24).fill(feels), precipitation_probability: Array(24).fill(wet ? 90 : 0), weather_code: Array(24).fill(wet ? 61 : 2) },
  daily: { temperature_2m_max: [61], temperature_2m_min: [44] },
});

let rank: () => Response;
let weather: () => Response;
let aiBodies: string[];
let weatherUrls: string[];
let pushes: number;
let c: Record<"tee" | "polo" | "jeans" | "chinos" | "sneakers" | "boots", Item>;

beforeEach(async () => {
  await reset();
  await signIn();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mockNet({ "api.anthropic.com": () => aiReply() });
  c = {
    tee: await addItem({ name: "White tee", color: "white", warmth: 3, formality: 2 }), polo: await addItem({ name: "Navy polo", warmth: 3 }),
    jeans: await addItem({ name: "Jeans", type: "bottom", color: "navy", warmth: 3, formality: 2 }), chinos: await addItem({ name: "Chinos", type: "bottom", color: "tan", warmth: 3 }),
    sneakers: await addItem({ name: "Sneakers", type: "shoes", color: "white", warmth: 3 }), boots: await addItem({ name: "Boots", type: "shoes", color: "brown", warmth: 3 }),
  };
  vi.mocked(fetch).mockRestore();
  rank = () => aiReply({ ranked: [{ outfit: 2, reason: "Second one is sharpest." }, { outfit: 1, reason: "Easy and clean." }, { outfit: 3, reason: "Solid backup." }] });
  weather = () => forecast();
  [aiBodies, weatherUrls, pushes] = [[], [], 0];
  mockNet({
    "api.anthropic.com": async (req) => { aiBodies.push(await req.text()); return rank(); },
    "api.open-meteo.com": (req) => { weatherUrls.push(req.url); return weather(); },
    "push.example.com": () => { pushes++; return new Response(null, { status: 201 }); },
  });
  await api("/api/settings", "PUT", { place: PLACE });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const call = async (path: string, body: unknown = {}) => {
  const res = await api(`/api/today${path}`, "POST", body);
  return { status: res.status, body: await res.json<Today & { message: string }>() };
};
const today = async () => (await api("/api/today")).json<Today>();
const pick = async (body: unknown = {}) => (await call("/pick", body)).body.pick!;
const ids = (p: Today["pick"]) => p!.options[p!.index].item_ids;

describe("the daily pick", () => {
  it("uses the forecast, and AI's order and reasons", async () => {
    const p = await pick();
    expect(p.by).toBe("ai");
    expect(p.options.map((o) => o.reason)).toEqual(["Second one is sharpest.", "Easy and clean.", "Solid backup."]);
    expect(p.temp).toBe(55);
    expect((await today()).pick).toEqual(p);
    expect((await today()).weather).toMatchObject({ now: 57, high: 61, low: 44, feels: 55, wet: false, place: "Testville" });
  });

  it.each([
    ["is down", () => new Response("{}", { status: 500 })],
    ["returns nonsense", () => aiReply({ hello: 1 })],
    ["names outfits that don't exist", () => aiReply({ ranked: [{ outfit: 99, reason: "x" }, { outfit: 0, reason: "y" }, { outfit: -1, reason: "z" }] })],
  ])("still returns 3 outfits with reasons when AI %s", async (_, reply) => {
    rank = reply;
    const p = await pick();
    expect(p.by).toBe("rules");
    expect(p.options).toHaveLength(3);
    for (const o of p.options) expect(o.reason).toContain("mild day");
  });

  it("fills in from the rules when AI ranks too few or repeats itself", async () => {
    rank = () => aiReply({ ranked: [{ outfit: 1, reason: "Great." }, { outfit: 1, reason: "Great again." }] });
    const p = await pick();
    expect(p.options).toHaveLength(3);
    expect(new Set(p.options.map((o) => o.item_ids.join())).size).toBe(3);
  });

  it("works without AI at the spending cap", async () => {
    await api("/api/settings", "PUT", { ai_cap_cents: 0 });
    expect(await pick()).toMatchObject({ by: "rules" });
    expect(aiBodies).toEqual([]);
  });

  it("asks for a temperature when there's no forecast, then uses it", async () => {
    weather = () => new Response("", { status: 503 });
    expect((await today()).weather).toBeNull();
    expect(await call("/pick")).toMatchObject({ status: 409, body: { message: expect.stringContaining("temperature") } });
    expect((await pick({ weather: { temp: 60, wet: false } })).options).toHaveLength(3);
  });

  it("says what's missing and doesn't pay AI to hear it", async () => {
    await api("/api/wears", "POST", { worn_on: "2026-01-01", item_ids: [c.jeans.id, c.chinos.id] });
    expect(await pick()).toMatchObject({ options: [], missing: ["All your bottoms need washing."] });
    expect(aiBodies).toEqual([]);
  });

  it("dresses lighter for someone who runs warm", async () => {
    await api("/api/settings", "PUT", { runs: 1 });
    expect((await pick()).temp).toBe(63);
  });
});

describe("plans", () => {
  it("set the dress level, but their names never go to AI", async () => {
    await api("/api/settings", "PUT", { style: "Old-school prep" });
    expect((await call("/events", { title: "Dinner with Alexandra", start: "18:30" })).body).toMatchObject({ formality: 3, events: [{ title: "Dinner with Alexandra", start: "18:30" }] });
    expect((await pick()).formality).toBe(3);
    expect(aiBodies[0]).toContain("Old-school prep");
    expect(aiBodies[0]).not.toContain("Alexandra");
    expect(aiBodies[0]).not.toContain("Testville");
  });

  it("can be removed, and refuse bad input", async () => {
    const { events } = (await call("/events", { title: "Gym", start: null })).body;
    expect((await (await api(`/api/today/events/${events[0].id}`, "DELETE")).json<Today>()).events).toEqual([]);
    expect((await call("/events", { title: " ", start: null })).status).toBe(400);
    expect((await call("/events", { title: "x", start: "25:00" })).status).toBe(400);
  });
});

describe("wear this for", () => {
  const meantForGames = (item: Item) => api(`/api/items/${item.id}`, "PUT", { ...item, wear_for: "game" });

  it("builds the day's first pick around it, and lets me clear it", async () => {
    await meantForGames(c.polo);
    await call("/events", { title: "Hockey game", start: null });
    const first = await pick();
    expect(first.locked).toEqual([c.polo.id]);
    expect(first.options.every((o) => o.item_ids.includes(c.polo.id))).toBe(true);
    expect((await pick({ locked: [] })).locked).toEqual([]);
  });

  it("leaves dressier plans in charge", async () => {
    await api(`/api/items/${c.tee.id}`, "PUT", { ...c.tee, wear_for: "game" });
    await call("/events", { title: "Interview", start: "09:00" });
    await call("/events", { title: "Hockey game", start: "19:00" });
    expect(await pick()).toMatchObject({ formality: 4, locked: [] });
  });

  it("stays cleared even if the day's outfits all fall through", async () => {
    await meantForGames(c.polo);
    await call("/events", { title: "Game", start: null });
    await pick();
    const { options } = await pick({ locked: [] });
    await api("/api/items/dirty", "POST", { ids: [...new Set(options.flatMap((o) => o.item_ids))].filter((id) => id === c.sneakers.id || id === c.boots.id) });
    expect((await today()).pick).toBeNull();
    await api("/api/items/washed", "POST", { ids: [c.sneakers.id, c.boots.id] });
    expect((await pick()).locked).toEqual([]);
  });

  it("doesn't get in the way when nothing goes with it", async () => {
    const jersey = c.polo;
    await api(`/api/items/${jersey.id}`, "PUT", { ...jersey, color: "red", wear_for: "game" });
    for (const i of [c.jeans, c.chinos]) await api(`/api/items/${i.id}`, "PUT", { ...i, color: "green" });
    await call("/events", { title: "Game", start: null });
    const p = await pick();
    expect(p.locked).toEqual([]);
    expect(p.options.length).toBeGreaterThan(0);
  });
});

describe("plans that arrive after the first pick", () => {
  it("pick again, unless I've already changed the outfit", async () => {
    const add = (title: string) => env.DB.prepare("INSERT INTO events (day, title, imported) VALUES (?, ?, 1)").bind(new Intl.DateTimeFormat("en-CA", { timeZone: PLACE.tz }).format(), title).run();
    expect((await pick()).formality).toBe(2);
    await add("Dinner");
    await pickAgainForPlans(env);
    expect((await today()).pick!.formality).toBe(3);
    await call("/command", { do: "choose", index: 1 });
    const mine = (await today()).pick;
    await add("Interview");
    await pickAgainForPlans(env);
    expect((await today()).pick).toEqual(mine);
  });
});

describe("build around this", () => {
  it("keeps what I'm wearing in all three outfits, even from the wash pile", async () => {
    await api("/api/wears", "POST", { worn_on: "2026-01-01", item_ids: [c.polo.id] });
    const p = await pick({ locked: [c.polo.id] });
    expect(p.options).toHaveLength(3);
    for (const o of p.options) {
      expect(o.item_ids).toContain(c.polo.id);
      expect(o.item_ids).not.toContain(c.tee.id);
    }
    expect((await today()).pick!.options).toHaveLength(3);
  });

  it("refuses items that aren't in the closet", async () => {
    expect((await call("/pick", { locked: [99999] })).status).toBe(409);
  });
});

describe("asking for new outfits", () => {
  it("shows ones I haven't seen until they run out", async () => {
    rank = () => new Response("{}", { status: 500 });
    const shown: string[] = [];
    // 2 tops, 2 bottoms and 2 shoes make 8 outfits.
    for (const count of [3, 3, 2]) {
      const p = await pick({ fresh: true });
      expect(p.options).toHaveLength(count);
      shown.push(...p.options.map((o) => [...o.item_ids].sort().join()));
    }
    expect(new Set(shown).size).toBe(8);
    expect((await pick({ fresh: true })).options).toHaveLength(3);
  });
});

describe("changing the outfit", () => {
  it("swaps one piece, leaves the rest, and keeps offering new ones", async () => {
    const third = await addThirdShoes();
    const before = ids(await pick());
    const shoes = [c.sneakers.id, c.boots.id, third.id];
    const first = before.find((id) => shoes.includes(id))!;
    const seen = [first];
    for (let n = 0; n < 3; n++) {
      const after = ids((await call("/command", { do: "swap", item_id: seen.at(-1) })).body.pick);
      expect(after.filter((id) => !shoes.includes(id))).toEqual(before.filter((id) => !shoes.includes(id)));
      seen.push(after.find((id) => shoes.includes(id))!);
    }
    expect(new Set(seen.slice(0, 3))).toEqual(new Set(shoes));
    expect(seen[3]).not.toBe(seen[2]);
  });
  async function addThirdShoes() {
    const ai = rank;
    rank = () => aiReply();
    const item = await addItem({ name: "Loafers", type: "shoes", color: "black", warmth: 3 });
    rank = ai;
    return item;
  }

  it("won't swap a locked piece until it's unlocked", async () => {
    const [id] = ids(await pick());
    expect((await call("/command", { do: "lock", item_id: id })).body.pick!.locked).toEqual([id]);
    expect(await call("/command", { do: "swap", item_id: id })).toMatchObject({ status: 409, body: { message: expect.stringContaining("locked") } });
    expect((await call("/command", { do: "lock", item_id: id })).body.pick!.locked).toEqual([]);
    expect((await call("/command", { do: "swap", item_id: id })).status).toBe(200);
  });

  it("explains when there's nothing to swap in", async () => {
    await api("/api/wears", "POST", { worn_on: "2026-01-01", item_ids: [c.jeans.id] });
    await pick();
    expect(await call("/command", { do: "swap", item_id: c.chinos.id })).toMatchObject({ status: 409, body: { message: expect.stringContaining("Nothing else clean") } });
  });

  it("switches between outfits, and refuses ones that aren't there", async () => {
    await pick();
    expect((await call("/command", { do: "choose", index: 2 })).body.pick!.index).toBe(2);
    expect((await call("/command", { do: "choose", index: 7 })).status).toBe(409);
    expect((await today()).pick!.index).toBe(2);
  });

  it("drops outfits whose clothes went in the wash after they were picked", async () => {
    const p = await pick();
    const [gone] = ids(p).filter((id) => id === c.tee.id || id === c.polo.id);
    await api("/api/wears", "POST", { worn_on: "2026-01-01", item_ids: [gone] });
    const left = (await today()).pick;
    for (const o of left?.options ?? []) expect(o.item_ids).not.toContain(gone);
  });
});

describe("wore it", () => {
  it("logs once however many times it's tapped, and marks laundry", async () => {
    const outfit = ids(await pick());
    const taps = await Promise.all([call("/command", { do: "wore" }), call("/command", { do: "wore" }), call("/command", { do: "wore" })]);
    for (const t of taps) expect(t.body.pick!.worn).toBe(true);
    const log = await (await api("/api/wears")).json<{ item_ids: number[] }[]>();
    expect(log).toHaveLength(1);
    expect(log[0].item_ids.sort()).toEqual([...outfit].sort());
    const dirty = (await listItems()).filter((i) => i.dirty);
    expect(dirty.map((i) => i.type).sort()).toEqual(["bottom", "top"]);
    expect((await today()).pick).toMatchObject({ worn: true });
  });
});

describe("undo", () => {
  const history = async () => (await api("/api/wears")).json<unknown[]>();
  const state = async () => (await listItems()).map(({ id, dirty, wears_since }) => ({ id, dirty, wears_since }));

  it("puts the history and laundry back, however many times it's tapped", async () => {
    await pick();
    const before = await state();
    await call("/command", { do: "wore" });
    expect(await state()).not.toEqual(before);
    const taps = await Promise.all([call("/command", { do: "undo" }), call("/command", { do: "undo" })]);
    for (const t of taps) expect(t.body.pick).toMatchObject({ worn: false });
    expect(await state()).toEqual(before);
    expect(await history()).toEqual([]);
    expect((await call("/command", { do: "wore" })).body.pick!.worn).toBe(true);
    expect(await history()).toHaveLength(1);
  });

  it("leaves a dirty piece I was already wearing dirty", async () => {
    await api("/api/items/dirty", "POST", { ids: [c.polo.id] });
    await pick({ locked: [c.polo.id] });
    await call("/command", { do: "wore" });
    await call("/command", { do: "undo" });
    expect((await listItems()).filter((i) => i.dirty).map((i) => i.id)).toEqual([c.polo.id]);
  });

  it("doesn't clean something that was marked dirty, or washed and worn again, since then", async () => {
    for (const i of [c.jeans, c.chinos]) await api(`/api/items/${i.id}`, "PUT", { ...i, wash_every: 3 });
    const outfit = ids(await pick());
    await call("/command", { do: "wore" });
    const bottom = outfit.find((id) => id === c.jeans.id || id === c.chinos.id)!;
    const top = outfit.find((id) => id === c.tee.id || id === c.polo.id)!;
    await api("/api/items/dirty", "POST", { ids: [bottom] });
    await api("/api/items/washed", "POST", { ids: [top] });
    await api("/api/wears", "POST", { worn_on: "2026-01-01", item_ids: [top] });
    await call("/command", { do: "undo" });
    expect((await listItems()).filter((i) => i.dirty).map((i) => i.id).sort()).toEqual([bottom, top].sort());
  });

  it("keeps later laundry changes and other history", async () => {
    const outfit = ids(await pick());
    await call("/command", { do: "wore" });
    const top = outfit.find((id) => id === c.tee.id || id === c.polo.id)!;
    await api("/api/items/washed", "POST", { ids: [top] });
    const [logged] = (await history()) as { id: number }[];
    await api(`/api/wears/${logged.id}`, "DELETE");
    await env.DB.prepare("INSERT INTO wears (id, worn_on, created_at) VALUES (?, '2026-01-01', '2026-01-01 00:00:00')").bind(logged.id).run();
    await call("/command", { do: "undo" });
    expect(await env.DB.prepare("SELECT count(*) AS n FROM wears").first("n")).toBe(1);
    expect((await listItems()).find((i) => i.id === top)).toMatchObject({ dirty: false, wears_since: 0 });
  });
});

describe("not this one", () => {
  const reject = (why: string) => call("/command", { do: "reject", why });
  const coreOf = (item_ids: number[]) => [...item_ids].sort().join();

  it("drops a combination for good, without asking AI again, until I allow it", async () => {
    const [first, second] = (await pick()).options;
    const { body } = await reject("combo");
    expect(body.pick!.options).toHaveLength(2);
    expect(ids(body.pick)).toEqual(second.item_ids);
    expect(aiBodies).toHaveLength(1);
    const offered = async () => {
      rank = () => new Response("{}", { status: 500 });
      const all: string[] = [];
      for (let n = 0; n < 3; n++) all.push(...(await pick({ fresh: n > 0 })).options.map((o) => coreOf(o.item_ids)));
      return all;
    };
    expect(await offered()).not.toContain(coreOf(first.item_ids));
    const [saved] = await (await api("/api/favorites/disliked")).json<number[][]>();
    expect(coreOf(saved)).toBe(coreOf(first.item_ids));
    expect((await api("/api/favorites/allow", "POST", { item_ids: saved })).status).toBe(204);
    expect(await offered()).toContain(coreOf(first.item_ids));
  });

  it("says so when every combination has been turned down", async () => {
    await api("/api/settings", "PUT", { ai_cap_cents: 0 });
    await api("/api/wears", "POST", { worn_on: "2026-01-01", item_ids: [c.jeans.id, c.tee.id] });
    await pick({ locked: [c.boots.id] });
    const { body } = await reject("combo");
    expect(body.pick).toMatchObject({ options: [], missing: [expect.stringContaining("don't go together")] });
  });

  it("dresses lighter or more casually, and keeps my locked pieces", async () => {
    await api("/api/settings", "PUT", { runs: 1 });
    await pick({ locked: [c.polo.id], formality: 3 });
    const lighter = (await reject("warm")).body.pick!;
    expect(lighter).toMatchObject({ temp: 72, formality: 3, locked: [c.polo.id] });
    // It lasts for the day, and the opposite answer takes it back.
    expect((await pick({ locked: [c.polo.id], fresh: true, formality: 3 })).temp).toBe(72);
    expect((await reject("cold")).body.pick!.temp).toBe(63);
    await reject("warm");
    expect(lighter.options.every((o) => o.item_ids.includes(c.polo.id))).toBe(true);
    expect((await reject("dressy")).body.pick).toMatchObject({ temp: 72, formality: 2 });
  });

  it("changes the clothes, not just the label, when a piece is locked", async () => {
    const [loafers, runners] = [await quiet({ type: "shoes", name: "Loafers", color: "black", warmth: 3, formality: 4 }), await quiet({ type: "shoes", name: "Runners", color: "grey", warmth: 3, formality: 1 })];
    const shoes = async () => (await reject("dressy")).body.pick!.options.flatMap((o) => o.item_ids);
    await pick({ locked: [c.polo.id], formality: 3 });
    const casual = await shoes();
    expect(casual).toContain(runners.id);
    expect(casual).not.toContain(loafers.id);
  });
  async function quiet(fields: Parameters<typeof addItem>[0]) {
    const ai = rank;
    rank = () => aiReply();
    const item = await addItem(fields);
    rank = ai;
    return item;
  }

  it("never hands back the outfit I just turned down", async () => {
    await api("/api/items/dirty", "POST", { ids: [c.tee.id, c.jeans.id, c.boots.id] });
    const before = await pick();
    expect(before.options).toHaveLength(1);
    expect(await reject("warm")).toMatchObject({ status: 409, body: { message: expect.stringContaining("Nothing else works") } });
    expect((await today()).pick).toEqual(before);
  });

  it("doesn't swap back into a combination I turned down", async () => {
    await pick({ locked: [c.jeans.id, c.boots.id] });
    const [bad] = (await today()).pick!.options;
    const top = bad.item_ids.find((id) => id === c.tee.id || id === c.polo.id)!;
    const { body } = await reject("combo");
    expect(ids(body.pick)).not.toContain(top);
    const other = ids(body.pick).find((id) => id === c.tee.id || id === c.polo.id)!;
    expect((await call("/command", { do: "swap", item_id: other })).status).toBe(409);
  });

  it("keeps the current outfit when nothing else would work", async () => {
    const before = await pick();
    const res = await reject("cold"); // no coats in this closet
    expect(res).toMatchObject({ status: 409, body: { message: expect.stringContaining("coats") } });
    expect((await today()).pick).toEqual(before);
  });

  it("takes a disliked look off the favorites, and the other way around", async () => {
    const look = ids(await pick());
    await api("/api/favorites", "POST", { item_ids: look });
    await reject("combo");
    expect(await (await api("/api/favorites")).json()).toEqual([]);
    await api("/api/favorites", "POST", { item_ids: look });
    expect(await (await api("/api/favorites/disliked")).json()).toEqual([]);
  });
});

describe("location", () => {
  it("is rounded before it's stored or sent anywhere", async () => {
    await today();
    const url = new URL(weatherUrls[0]);
    expect([url.searchParams.get("latitude"), url.searchParams.get("longitude")]).toEqual(["12.3", "-65.4"]);
    expect(await env.DB.prepare("SELECT v FROM settings WHERE k = 'place'").first("v")).not.toContain("12.34");
  });

  it("reuses a recent forecast", async () => {
    await today();
    await today();
    expect(weatherUrls).toHaveLength(1);
  });
});

describe("trip forecast", () => {
  const trip = async (over = {}) => {
    const res = await api("/api/settings/trip-weather", "POST", { place: PLACE, start: "2026-06-10", end: "2026-06-11", ...over });
    return { status: res.status, body: await res.json() };
  };

  it("averages each waking day, and sends only the rough place", async () => {
    const time = ["2026-06-10", "2026-06-11"].flatMap((d) => Array.from({ length: 24 }, (_, h) => `${d}T${String(h).padStart(2, "0")}:00`));
    // Freezing, wet nights shouldn't count.
    const night = (t: string) => Number(t.slice(11, 13)) < 7;
    weather = () => Response.json({ hourly: {
      time, apparent_temperature: time.map((t) => (night(t) ? 0 : t < "2026-06-11" ? 70 : 50)),
      precipitation_probability: time.map((t) => (night(t) || t === "2026-06-11T15:00" ? 90 : 0)), weather_code: time.map(() => 61),
    } });
    expect(await trip()).toEqual({ status: 200, body: [{ day: "2026-06-10", temp: 70, wet: false }, { day: "2026-06-11", temp: 50, wet: true }] });
    expect(weatherUrls.at(-1)).toContain("latitude=12.3&longitude=-65.4");
  });

  it("refuses bad dates, and explains when there's no forecast", async () => {
    expect((await trip({ end: "2026-06-09" })).status).toBe(400);
    expect((await trip({ end: "2026-06-24" })).status).toBe(400);
    weather = () => Response.json({ hourly: { time: ["2026-06-10T12:00"], apparent_temperature: [null], precipitation_probability: [null], weather_code: [null] } });
    expect((await trip()).status).toBe(502);
    weather = () => new Response("{}", { status: 400 });
    expect(await trip()).toMatchObject({ status: 502, body: { message: expect.stringContaining("two weeks") } });
  });
});

describe("morning notification", () => {
  const at = (iso: string) => vi.useFakeTimers({ now: new Date(iso), toFake: ["Date"] });
  async function subscribe() {
    const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const p256dh = b64((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
    const res = await api("/api/settings/push", "POST", { endpoint: "https://push.example.com/abc", keys: { p256dh, auth: b64(crypto.getRandomValues(new Uint8Array(16))) } });
    expect(res.status).toBe(204);
    const vapid = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
    const jwk = (await crypto.subtle.exportKey("jwk", vapid.privateKey)) as JsonWebKey;
    return { ...env, VAPID_PUBLIC_KEY: b64((await crypto.subtle.exportKey("raw", vapid.publicKey)) as ArrayBuffer), VAPID_PRIVATE_KEY: jwk.d! } as Env;
  }

  it("is off by default", async () => {
    await morningPush(await subscribe());
    expect(pushes).toBe(0);
  });

  it("goes out once a day at the local time I chose, with a fresh pick", async () => {
    const e = await subscribe();
    await api("/api/settings", "PUT", { push_time: "07:00" });
    at("2026-06-15T10:45:00Z"); // 6:45 in New York
    await morningPush(e);
    expect(pushes).toBe(0);
    at("2026-06-15T11:00:00Z");
    await Promise.all([morningPush(e), morningPush(e)]);
    at("2026-06-15T11:15:00Z");
    await morningPush(e);
    expect(pushes).toBe(1);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM picks WHERE day = '2026-06-15'").first("n")).toBe(1);
    at("2026-06-16T11:00:00Z");
    await morningPush(e);
    expect(pushes).toBe(2);
  });

  it("tries again later if the forecast was down", async () => {
    const e = await subscribe();
    await api("/api/settings", "PUT", { push_time: "07:00" });
    const ok = weather;
    weather = () => new Response("", { status: 503 });
    at("2026-06-15T11:00:00Z");
    await morningPush(e);
    expect(pushes).toBe(0);
    weather = ok;
    at("2026-06-15T11:15:00Z");
    await morningPush(e);
    expect(pushes).toBe(1);
  });
});
