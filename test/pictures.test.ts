import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../src/shared/items";
import { addItem, aiReply, api, JPEG, listItems, mockNet, reset, signIn } from "./helpers";

const GEMINI = "generativelanguage.googleapis.com";
const PNG = [0x89, 0x50, 0x4e, 0x47];
let n = 0;
const reply = (bytes: number[] | null = [...PNG, n++]) => Response.json({
  steps: [{ type: "thought" }, { type: "model_output", content: bytes ? [{ type: "image", mime_type: "image/png", data: btoa(String.fromCharCode(...bytes)) }] : [{ type: "text", text: "no" }] }],
  usage: { total_input_tokens: 1000, total_output_tokens: 1130, total_thought_tokens: 90, output_tokens_by_modality: [{ modality: "image", tokens: 1120 }, { modality: "text", tokens: 10 }] },
});
const COST = 1000 * 1.5 + 1120 * 30 + 100 * 7.5;

let item: Item;
const net = (gemini: (req: Request) => Response | Promise<Response>) => {
  vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  return mockNet({ "api.anthropic.com": () => aiReply(), [GEMINI]: gemini });
};
beforeEach(async () => {
  await reset();
  await env.PHOTOS.delete((await env.PHOTOS.list()).objects.map((o) => o.key));
  await signIn();
  net(() => reply());
  item = await addItem();
  await env.DB.prepare("DELETE FROM ai_spend").run();
});
afterEach(() => vi.restoreAllMocks());

const make = () => api(`/api/items/${item.id}/picture`, "POST");
const made = async () => (await make()).json<Item>();
const choose = (key: unknown) => api(`/api/items/${item.id}/picture`, "PUT", { key });
const exists = async (key: string | null) => !!key && !!(await env.PHOTOS.head(key));
const spent = async () => (await env.DB.prepare("SELECT micros FROM ai_spend").first<number>("micros")) ?? 0;

describe("store-style pictures", () => {
  it("shows my photo until I choose the new one, and lets me switch back", async () => {
    const after = await made();
    expect(after).toMatchObject({ photo_key: item.photo_key, original_key: item.photo_key, store_key: expect.stringMatching(/\.png$/) });
    expect(await (await choose(after.store_key)).json()).toMatchObject({ photo_key: after.store_key });
    const res = await api(`/api/photos/${after.store_key}`);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect([...new Uint8Array(await res.arrayBuffer())].slice(0, 4)).toEqual(PNG);
    expect(await (await choose(item.photo_key)).json()).toMatchObject({ photo_key: item.photo_key });
    expect(new Uint8Array(await (await api(`/api/photos/${item.photo_key}`)).arrayBuffer())).toEqual(JPEG);
  });

  it("asks Google not to keep the photo, and always starts from the original", async () => {
    const bodies: { store: boolean; input: { data?: string }[] }[] = [];
    net(async (req) => { bodies.push(await req.json()); expect(req.headers.get("x-goog-api-key")).toBe("test-gemini-key"); return reply(); });
    await choose((await made()).store_key);
    await make();
    for (const b of bodies) {
      expect(b.store).toBe(false);
      expect(b.input[0].data).toBe(btoa(String.fromCharCode(...JPEG)));
    }
    expect(bodies).toHaveLength(2);
  });

  it("trying again keeps the one in use, and cleans up the ones nobody uses", async () => {
    const a = (await made()).store_key;
    const b = (await made()).store_key;
    expect([await exists(a), await exists(b)]).toEqual([false, true]);
    await choose(b);
    const c = (await made()).store_key;
    expect((await listItems())[0].photo_key).toBe(b);
    expect([await exists(b), await exists(c)]).toEqual([true, true]);
    await choose(c);
    expect([await exists(b), await exists(c), await exists(item.original_key)]).toEqual([false, true, true]);
  });

  it("two tries at once leave no stray pictures", async () => {
    await Promise.all([make(), make()]);
    const [now] = await listItems();
    const { objects } = await env.PHOTOS.list();
    expect(objects.map((o) => o.key).filter((k) => k.endsWith(".png"))).toEqual([now.store_key]);
  });

  it("never runs just because a photo was added", async () => {
    const gemini = vi.fn(() => reply());
    net(gemini);
    await addItem();
    expect(gemini).not.toHaveBeenCalled();
  });

  it("only accepts this item's own pictures", async () => {
    const other = await addItem();
    for (const key of [other.photo_key, "nope", null, 5]) expect((await choose(key)).status).toBe(400);
    expect((await listItems()).find((i) => i.id === item.id)!.photo_key).toBe(item.photo_key);
  });

  it("deletes every picture with the item, even one still being made", async () => {
    const { store_key } = await made();
    net(async () => { await api(`/api/items/${item.id}`, "DELETE"); return reply(); });
    expect((await make()).status).toBe(404);
    expect([await exists(item.original_key), await exists(store_key)]).toEqual([false, false]);
    expect((await env.PHOTOS.list()).objects.filter((o) => o.key.endsWith(".png"))).toEqual([]);
  });

  it("counts the real cost, and stops at the cap", async () => {
    await make();
    expect(await spent()).toBe(COST);
    await api("/api/settings", "PUT", { ai_cap_cents: 13 });
    const gemini = net(() => reply());
    await Promise.all(Array.from({ length: 6 }, make)); // 94,150 micros left: room to reserve one at a time
    expect(gemini.mock.calls.length).toBeLessThanOrEqual(2);
    expect(await spent()).toBeLessThanOrEqual(130_000);
    expect((await (await make()).json<{ message: string }>()).message).toContain("limit");
  });

  it.each([
    ["is refused", () => new Response("{}", { status: 400 }), 0],
    ["sends no picture", () => reply(null), COST],
    ["sends something that isn't a PNG", () => reply([1, 2, 3]), COST],
    ["sends nonsense", () => Response.json({}), 60_000],
    ["goes offline", () => { throw new Error("offline"); }, 60_000],
  ])("keeps my photo when Gemini %s", async (_, gemini, cost) => {
    net(gemini);
    expect((await make()).status).toBe(502);
    expect((await listItems())[0]).toEqual(item);
    expect(await spent()).toBe(cost);
  });
});
