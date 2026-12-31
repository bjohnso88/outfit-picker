import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TYPES, type Settings, type Wear } from "../src/shared/items";
import { addItem, aiReply, api, JPEG, listItems, mockAI, ORIGIN, POLO, reset, send, signIn, upload } from "./helpers";

beforeEach(async () => {
  await reset();
  await signIn();
  mockAI(() => aiReply());
});
afterEach(() => void vi.restoreAllMocks());

const spent = () => env.DB.prepare("SELECT coalesce(sum(micros), 0) AS n FROM ai_spend").first<number>("n");
const setCap = (cents: number) => api("/api/settings", "PUT", { ai_cap_cents: cents });

describe("login", () => {
  it("refuses every API and photo route without a login", async () => {
    const { item } = await upload();
    const routes: [string, string][] = [
      ["GET", "/api/items"], ["POST", "/api/items"], ["PUT", `/api/items/${item.id}`], ["DELETE", `/api/items/${item.id}`], ["POST", "/api/items/washed"],
      ["GET", "/api/wears"], ["POST", "/api/wears"], ["DELETE", "/api/wears/1"], ["GET", "/api/settings"], ["PUT", "/api/settings"],
      ["GET", `/api/photos/${item.photo_key}`], ["POST", `/api/items/${item.id}/picture`], ["PUT", `/api/items/${item.id}/picture`], ["POST", "/api/items/dirty"], ["POST", "/api/items/link"], ["GET", "/api/favorites"], ["POST", "/api/favorites"], ["DELETE", "/api/favorites/1"], ["GET", "/api/favorites/disliked"], ["POST", "/api/favorites/allow"], ["GET", "/api/wears/stats"], ["POST", "/api/logout"], ["GET", "/api/today"], ["POST", "/api/today/pick"], ["POST", "/api/today/command"], ["GET", "/api/mirrors"], ["POST", "/api/mirrors"], ["DELETE", "/api/mirrors/0123456789abcdef"],
      ["GET", `/api/photos/${item.photo_key}`], ["POST", `/api/items/${item.id}/picture`], ["PUT", `/api/items/${item.id}/picture`], ["POST", "/api/items/dirty"], ["POST", "/api/items/link"], ["GET", "/api/favorites"], ["POST", "/api/favorites"], ["DELETE", "/api/favorites/1"], ["GET", "/api/wears/stats"], ["GET", "/api/backup"], ["POST", "/api/logout"], ["GET", "/api/today"], ["POST", "/api/today/pick"], ["POST", "/api/today/command"], ["GET", "/api/mirrors"], ["POST", "/api/mirrors"], ["DELETE", "/api/mirrors/0123456789abcdef"],
      ["GET", `/api/photos/${item.photo_key}`], ["POST", `/api/items/${item.id}/picture`], ["PUT", `/api/items/${item.id}/picture`], ["POST", "/api/items/dirty"], ["POST", "/api/items/link"], ["GET", "/api/favorites"], ["POST", "/api/favorites"], ["DELETE", "/api/favorites/1"], ["GET", "/api/wears/stats"], ["GET", "/api/backup"], ["POST", "/api/backup"], ["PUT", `/api/backup/photos/${item.photo_key}`], ["POST", "/api/logout"], ["GET", "/api/today"], ["POST", "/api/today/pick"], ["POST", "/api/today/command"], ["GET", "/api/mirrors"], ["POST", "/api/mirrors"], ["DELETE", "/api/mirrors/0123456789abcdef"],
      ["GET", "/api/mirror/live"], ["POST", "/api/mirror/hello"], ["GET", `/api/mirror/photos/${item.photo_key}`],
      ["POST", "/api/today/events"], ["DELETE", "/api/today/events/1"], ["GET", "/api/settings/places?q=x"], ["POST", "/api/calendar"], ["POST", "/api/settings/calendar"], ["DELETE", "/api/settings/calendar"], ["POST", "/api/settings/push"], ["POST", "/api/settings/push/test"], ["GET", "/api/anything-else"],
      ["POST", "/api/today/events"], ["DELETE", "/api/today/events/1"], ["GET", "/api/settings/places?q=x"], ["POST", "/api/settings/trip-weather"], ["POST", "/api/settings/push"], ["POST", "/api/settings/push/test"], ["GET", "/api/anything-else"],
    ];
    for (const [method, path] of routes) {
      expect((await send(path, { method })).status, `${method} ${path}`).toBe(401);
      expect((await send(path, { method, headers: { Cookie: "__Host-session=wrong" } })).status, `${method} ${path} with a bad cookie`).toBe(401);
    }
    expect(await listItems()).toHaveLength(1);
  });

  it("refuses a wrong key and sets a locked-down cookie for the right one", async () => {
    for (const body of ['{"key":"nope"}', "{}", "null", "not json"]) {
      expect((await send("/api/login", { method: "POST", body })).status).toBe(401);
    }
    const cookie = (await signIn()).headers.get("Set-Cookie")!;
    for (const part of ["__Host-session=", "HttpOnly", "Secure", "SameSite=Strict"]) expect(cookie).toContain(part);
  });

  it("stops working after sign-out or expiry", async () => {
    await env.DB.prepare("UPDATE sessions SET expires_at = 1").run();
    expect((await api("/api/items")).status).toBe(401);
    await signIn();
    expect((await api("/api/logout", "POST")).status).toBe(204);
    expect((await api("/api/items")).status).toBe(401);
  });

  it("refuses changes sent from another site", async () => {
    const from = (origin: string) => send("/api/login", { method: "POST", headers: { Origin: origin }, body: '{"key":"test-key"}' });
    expect((await from("https://bixjohnson.com")).status).toBe(403);
    expect((await from(ORIGIN)).status).toBe(204);
  });
});

describe("adding clothes", () => {
  it("fills in AI's suggestion as a draft, then saves my edits", async () => {
    const { item, ai_message, status } = await upload();
    expect(status).toBe(201);
    expect(ai_message).toBeNull();
    expect(item).toMatchObject({ ...POLO, draft: true, dirty: false });
    const saved = await (await api(`/api/items/${item.id}`, "PUT", { ...POLO, name: "My polo", wash_after: false })).json();
    expect(saved).toMatchObject({ name: "My polo", draft: false });
  });

  it("serves the photo privately", async () => {
    const { item } = await upload();
    const res = await api(`/api/photos/${item.photo_key}`);
    expect(res.headers.get("Cache-Control")).toContain("private");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
  });

  it.each([
    ["an outage", () => new Response("{}", { status: 529 })],
    ["nonsense", () => aiReply({ type: "spaceship" })],
    ["no connection", () => { throw new Error("offline"); }],
  ])("keeps the photo and lets me fill it in when AI returns %s", async (_, reply) => {
    vi.restoreAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockAI(reply);
    const { item, ai_message } = await upload();
    expect(ai_message).toContain("by hand");
    expect(item).toMatchObject({ draft: true, type: null });
    expect((await api(`/api/items/${item.id}`, "PUT", { ...POLO, wash_after: false })).status).toBe(200);
  });

  it("refuses files that aren't JPEGs and incomplete forms", async () => {
    expect((await api("/api/items", "POST", new Uint8Array([1, 2, 3, 4]))).status).toBe(400);
    const { item } = await upload();
    const res = await api(`/api/items/${item.id}`, "PUT", { ...POLO, warmth: 9, wash_after: false });
    expect(res.status).toBe(400);
    expect((await res.json<{ message: string }>()).message).toContain("warmth");
    expect((await listItems())[0].draft).toBe(true);
  });

  it("deletes the photo along with the item", async () => {
    const item = await addItem();
    expect((await api(`/api/items/${item.id}`, "DELETE")).status).toBe(204);
    expect(await listItems()).toEqual([]);
    expect(await env.PHOTOS.get(item.photo_key)).toBeNull();
  });
});

describe("AI spending cap", () => {
  it("records the real cost", async () => {
    await upload();
    expect(await spent()).toBe(1000 * 0.1 + 200 * 0.5);
    expect(await (await api("/api/settings")).json<Settings>()).toMatchObject({ ai_cap_cents: 200, ai_spent_cents: 0.02 });
  });

  it("makes no AI call when the cap is $0", async () => {
    await setCap(0);
    const fetches = vi.mocked(fetch).mock.calls.length;
    expect((await upload()).ai_message).toContain("limit");
    expect(vi.mocked(fetch).mock.calls.length).toBe(fetches);
  });

  it("holds when many photos upload at once", async () => {
    vi.restoreAllMocks();
    // Every call costs its worst case, so any overshoot would show.
    const ai = mockAI(() => aiReply(POLO, { input_tokens: 12_000, output_tokens: 2000 }));
    await setCap(1); // 10,000 micros: room for four 2,200-micro calls
    await Promise.all(Array.from({ length: 12 }, upload));
    expect(ai).toHaveBeenCalledTimes(4);
    expect(await spent()).toBe(8800);
    expect(await listItems()).toHaveLength(12);
  });

  it("gives the money back when the call was refused", async () => {
    vi.restoreAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockAI(() => new Response("{}", { status: 500 }));
    await upload();
    expect(await spent()).toBe(0);
  });
});

describe("laundry", () => {
  const wear = (...ids: number[]) => api("/api/wears", "POST", { worn_on: "2026-12-29", item_ids: ids });
  const dirtyIds = async () => (await listItems()).filter((i) => i.dirty).map((i) => i.id).sort();

  it.each(TYPES)("handles a worn %s", async (type) => {
    const plain = await addItem({ type });
    const boxed = await addItem({ type, wash_after: true });
    expect((await wear(plain.id, boxed.id)).status).toBe(201);
    const always = ["top", "bottom", "layer", "socks"].includes(type);
    expect(await dirtyIds()).toEqual(always ? [plain.id, boxed.id] : [boxed.id]);
  });

  it("logs the outfit, and only washes what I say", async () => {
    const [a, b, unworn] = [await addItem(), await addItem({ type: "bottom" }), await addItem()];
    await wear(a.id, b.id, a.id);
    const log = await (await api("/api/wears")).json<Wear[]>();
    expect(log).toMatchObject([{ worn_on: "2026-12-29" }]);
    expect(log[0].item_ids.sort()).toEqual([a.id, b.id]);
    await api("/api/items/washed", "POST", { ids: [a.id] });
    expect(await dirtyIds()).toEqual([b.id]);
    expect(unworn.dirty).toBe(false);
    // Removing the log entry doesn't pretend the laundry got done.
    await api(`/api/wears/${log[0].id}`, "DELETE");
    expect(await (await api("/api/wears")).json()).toEqual([]);
    expect(await dirtyIds()).toEqual([b.id]);
  });

  it("refuses drafts, missing items and bad dates without logging anything", async () => {
    const saved = await addItem();
    const { item: draft } = await upload();
    expect((await wear(saved.id, draft.id)).status).toBe(404);
    expect((await wear(saved.id, 99999)).status).toBe(404);
    expect((await api("/api/wears", "POST", { worn_on: "yesterday", item_ids: [saved.id] })).status).toBe(400);
    expect(await (await api("/api/wears")).json()).toEqual([]);
    expect(await dirtyIds()).toEqual([]);
  });
});
