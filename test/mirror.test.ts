import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mirrors, MirrorView } from "../src/shared/commands";
import type { Item } from "../src/shared/items";
import type { Today } from "../src/shared/picks";
import { pickForMirror } from "../src/worker/today";
import { addItem, aiReply, api, mockNet, ORIGIN, reset, send, signIn } from "./helpers";

let clothes: Item[];
beforeEach(async () => {
  await reset();
  await signIn();
  mockNet({ "api.anthropic.com": () => aiReply() });
  clothes = [
    await addItem({ name: "Polo", warmth: 3 }), await addItem({ name: "Tee", warmth: 3, color: "white" }), await addItem({ name: "Chinos", type: "bottom", color: "tan", warmth: 3 }), await addItem({ name: "Loafers", type: "shoes", color: "brown", warmth: 3 }),
  ];
  await api("/api/settings", "PUT", { ai_cap_cents: 0 });
});
afterEach(async () => { await api("/api/logout", "POST"); vi.useRealTimers(); vi.restoreAllMocks(); });

const cookieFrom = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(`__Host-${name}=`) && !c.includes("Max-Age=0"))?.split(";")[0] ?? "";
const post = (path: string, cookie = "", body?: string) => send(path, { method: "POST", headers: { Cookie: cookie }, body });

async function startPairing() {
  const res = await post("/api/mirror/pair");
  return { code: (await res.json<{ code: string }>()).code, secret: cookieFrom(res, "pairing") };
}
async function pair() {
  const { code, secret } = await startPairing();
  expect((await api("/api/mirrors", "POST", { code })).status).toBe(204);
  return cookieFrom(await post("/api/mirror/pair/check", secret), "mirror");
}
const makeOutfit = async () => (await api("/api/today/pick", "POST", { weather: { temp: 55, wet: false } })).json<Today>();
const command = (body: object) => api("/api/today/command", "POST", body);
const mirrors = async () => (await api("/api/mirrors")).json<Mirrors>();

/** Opens the live connection and collects what the mirror is sent. */
async function connect(cookie: string) {
  const res = await send("/api/mirror/live", { headers: { Cookie: cookie, Upgrade: "websocket" } });
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  const views: MirrorView[] = [];
  const state = { closed: 0 };
  ws.addEventListener("message", (e) => { if (e.data !== "pong") views.push(JSON.parse(e.data as string)); });
  ws.addEventListener("close", (e) => { state.closed = e.code; });
  ws.accept();
  await vi.waitFor(() => expect(views).toHaveLength(1));
  return { views, state, latest: () => views.at(-1)! };
}

describe("pairing", () => {
  it("needs the code approved on the phone, and works once", async () => {
    const { code, secret } = await startPairing();
    expect(code).toMatch(/^\d{6}$/);
    expect(await (await post("/api/mirror/pair/check", secret)).json()).toEqual({ paired: false });
    expect((await api("/api/mirrors", "POST", { code: `${code.slice(0, 3)} ${code.slice(3)}` })).status).toBe(204);
    expect((await api("/api/mirrors", "POST", { code })).status).toBe(400);
    const checks = await Promise.all([post("/api/mirror/pair/check", secret), post("/api/mirror/pair/check", secret)]);
    expect(checks.filter((r) => cookieFrom(r, "mirror"))).toHaveLength(1);
    expect((await mirrors()).list).toHaveLength(1);
    expect((await post("/api/mirror/pair/check", secret)).status).toBe(410);
  });

  it("knowing the code isn't enough without the mirror's own secret", async () => {
    const { code } = await startPairing();
    await api("/api/mirrors", "POST", { code });
    for (const cookie of ["", "__Host-pairing=guess"]) expect((await post("/api/mirror/pair/check", cookie)).status).toBe(410);
    expect((await mirrors()).list).toEqual([]);
  });

  it("refuses wrong and expired codes", async () => {
    const { code, secret } = await startPairing();
    for (const bad of [code === "000000" ? "111111" : "000000", "", "12", null]) expect((await api("/api/mirrors", "POST", { code: bad })).status).toBe(400);
    await env.DB.prepare("UPDATE pairings SET expires_at = 1").run();
    expect((await api("/api/mirrors", "POST", { code })).status).toBe(400);
    expect((await post("/api/mirror/pair/check", secret)).status).toBe(410);
  });

  it("limits how many screens can wait, so strangers can't fill the database", async () => {
    for (let n = 0; n < 5; n++) expect((await post("/api/mirror/pair")).status).toBe(200);
    expect((await post("/api/mirror/pair")).status).toBe(429);
  });
});

describe("the mirror's token", () => {
  it("can't be used anywhere else in the app", async () => {
    await makeOutfit();
    const mirror = await pair();
    const asLogin = mirror.replace("__Host-mirror=", "__Host-session=");
    const routes: [string, string][] = [
      ["GET", "/api/items"], ["GET", "/api/today"], ["POST", "/api/today/command"], ["GET", "/api/settings"], ["GET", "/api/wears"], ["GET", "/api/mirrors"], ["POST", "/api/mirrors"], ["GET", `/api/photos/${clothes[0].photo_key}`],
    ];
    for (const [method, path] of routes) {
      for (const Cookie of [mirror, asLogin]) expect((await send(path, { method, headers: { Cookie } })).status, `${method} ${path}`).toBe(401);
    }
  });

  it("only opens photos in the current outfit", async () => {
    const { pick } = await makeOutfit();
    const mirror = await pair();
    const shown = pick!.options[pick!.index].item_ids;
    for (const item of clothes) {
      const res = await send(`/api/mirror/photos/${item.photo_key}`, { headers: { Cookie: mirror } });
      expect(res.status, item.name).toBe(shown.includes(item.id) ? 200 : 404);
    }
    await command({ do: "screen", on: false });
    expect((await send(`/api/mirror/photos/${clothes.find((i) => shown.includes(i.id))!.photo_key}`, { headers: { Cookie: mirror } })).status).toBe(404);
  });

  it("refuses the main login, bad tokens, and other sites", async () => {
    const owner = cookieFrom(await signIn(), "session").replace("__Host-session=", "__Host-mirror=");
    const mirror = await pair();
    const live = (headers: Record<string, string>) => send("/api/mirror/live", { headers: { Upgrade: "websocket", ...headers } });
    expect((await live({})).status).toBe(401);
    expect((await live({ Cookie: owner })).status).toBe(401);
    expect((await live({ Cookie: mirror, Origin: "https://bixjohnson.com" })).status).toBe(403);
    expect((await live({ Cookie: mirror, Origin: ORIGIN })).status).toBe(101);
  });

  it("stops working, and drops the connection, when revoked", async () => {
    const [a, b] = [await pair(), await pair()];
    const [liveA, liveB] = [await connect(a), await connect(b)];
    const { list } = await mirrors();
    expect(list.map((m) => m.connected)).toEqual([true, true]);
    expect((await api(`/api/mirrors/${list[0].id}`, "DELETE")).status).toBe(204);
    await vi.waitFor(() => expect(liveA.state.closed + liveB.state.closed).toBe(4001));
    expect((await mirrors()).list.map((m) => m.id)).toEqual([list[1].id]);
    const statuses = await Promise.all([a, b].map(async (m) => (await post("/api/mirror/hello", m)).status));
    expect(statuses.sort()).toEqual([204, 401]);
  });

  it("is cut off by signing out everywhere", async () => {
    const mirror = await pair();
    const live = await connect(mirror);
    await api("/api/logout", "POST");
    await vi.waitFor(() => expect(live.state.closed).toBe(4001));
    expect((await post("/api/mirror/hello", mirror)).status).toBe(401);
  });
});

describe("live updates", () => {
  it("shows each change from the phone", async () => {
    const live = await connect(await pair());
    expect(live.latest()).toMatchObject({ on: true, outfit: null, message: expect.stringContaining("Pick one") });
    const { pick } = await makeOutfit();
    await vi.waitFor(() => expect(live.latest().outfit?.reason).toBe(pick!.options[0].reason));
    await command({ do: "next" });
    await vi.waitFor(() => expect(live.latest().outfit?.reason).toBe(pick!.options[1].reason));
    await command({ do: "lock", item_id: pick!.options[1].item_ids[0] });
    await vi.waitFor(() => expect(live.latest().outfit?.items.filter((i) => i.locked)).toHaveLength(1));
    await command({ do: "wore" });
    await vi.waitFor(() => expect(live.latest().outfit?.worn).toBe(true));
  });

  it("sends nothing personal while the screen is off", async () => {
    await makeOutfit();
    await api("/api/today/events", "POST", { title: "Dinner", start: "18:00" });
    const live = await connect(await pair());
    expect(live.latest().events).toEqual([{ title: "Dinner", start: "18:00" }]);
    await command({ do: "screen", on: false });
    await vi.waitFor(() => expect(live.latest()).toEqual({ on: false, weather: null, events: [], outfit: null, message: null }));
    await command({ do: "screen", on: true });
    await vi.waitFor(() => expect(live.latest().outfit).not.toBeNull());
  });

  it("says what's missing when there's no outfit", async () => {
    await api("/api/wears", "POST", { worn_on: "2026-01-01", item_ids: [clothes[2].id] });
    await makeOutfit();
    expect((await connect(await pair())).latest().message).toBe("All your bottoms need washing.");
  });
});

describe("next", () => {
  it("goes around the list, and makes a pick when there isn't one", async () => {
    const { pick } = await makeOutfit();
    const seen = [];
    for (const _ of pick!.options) seen.push((await (await command({ do: "next" })).json<Today>()).pick!.index);
    expect(seen).toEqual([...pick!.options.keys()].slice(1).concat(0));
    await env.DB.prepare("DELETE FROM picks").run();
    expect((await command({ do: "next" })).status).toBe(409); // no forecast in this test, so it asks for one
  });

  it("refuses commands it doesn't know", async () => {
    for (const body of [{}, { do: "explode" }, { do: "lock" }, { do: "screen", on: "yes" }]) expect((await command(body)).status).toBe(400);
  });
});

describe("the first pick of the day", () => {
  it("is made for a paired mirror after 5 am, and only once", async () => {
    let forecasts = 0;
    vi.mocked(fetch).mockRestore();
    mockNet({ "api.open-meteo.com": () => { forecasts++; return Response.json({ current: { temperature_2m: 55, weather_code: 0 }, hourly: { time: Array(24).fill("t"), apparent_temperature: Array(24).fill(55), precipitation_probability: Array(24).fill(0), weather_code: Array(24).fill(0) }, daily: { temperature_2m_max: [60], temperature_2m_min: [50] } }); } });
    await api("/api/settings", "PUT", { place: { name: "Testville", lat: 1, lon: 1, tz: "America/New_York" } });
    const picks = () => env.DB.prepare("SELECT count(*) AS n FROM picks").first("n");
    const at = (iso: string) => vi.useFakeTimers({ now: new Date(iso), toFake: ["Date"] });
    at("2099-06-15T12:00:00Z");
    await pickForMirror(env);
    expect(await picks()).toBe(0); // no mirror
    await env.DB.prepare("INSERT INTO sessions (token_hash, created_at, expires_at, scope) VALUES ('x', 0, 9e15, 'mirror')").run();
    at("2099-06-15T08:45:00Z"); // 4:45 am in New York
    await pickForMirror(env);
    expect(await picks()).toBe(0);
    at("2099-06-15T09:00:00Z");
    await pickForMirror(env);
    expect(await picks()).toBe(1);
    expect(forecasts).toBeGreaterThan(0);
  });
});
