import { env, exports } from "cloudflare:workers";
import { vi } from "vitest";
import type { Item, ItemFields } from "../src/shared/items";

export const ORIGIN = "https://outfits.test";
export const send = (path: string, init: RequestInit = {}) => exports.default.fetch(new Request(ORIGIN + path, init));

let cookie = "";
export async function signIn() {
  const res = await send("/api/login", { method: "POST", body: JSON.stringify({ key: "test-key" }) });
  cookie = res.headers.get("Set-Cookie")!.split(";")[0];
  return res;
}

/** A signed-in request. */
export function api(path: string, method = "GET", body?: unknown) {
  return send(path, { method, headers: { Cookie: cookie }, body: body === undefined ? undefined : body instanceof Uint8Array ? body as BodyInit : JSON.stringify(body) });
}

export async function reset() {
  await env.DB.batch(["wear_items", "wears", "items", "sessions", "ai_spend", "picks", "events", "subs", "settings", "pairings", "favorites", "dislikes"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.prepare("INSERT INTO settings (k, v) VALUES ('ai_cap_cents', '200')").run();
}

export const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

export const POLO: Omit<ItemFields, "wash_after" | "wash_every" | "bin" | "wear_for"> = {
  name: "Navy knit polo", type: "top", color: "navy", color2: null, pattern: "solid", warmth: 2, formality: 3, fit: "regular", waterproof: false,
};

type Reply = (req: Request) => Response | Promise<Response>;

/** Replaces the network, so tests never reach a real service. */
export function mockNet(hosts: Record<string, Reply>) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const req = new Request(input as RequestInfo, init);
    const reply = hosts[new URL(req.url).hostname];
    if (!reply) throw new Error(`Unexpected request to ${req.url}`);
    return reply(req);
  });
}

export const mockAI = (reply: Reply) => mockNet({ "api.anthropic.com": reply });

export const aiReply = (payload: unknown = POLO, usage = { input_tokens: 1000, output_tokens: 200 }) =>
  Response.json({ id: "msg_test", type: "message", role: "assistant", model: "test", stop_reason: "end_turn", stop_sequence: null, usage, content: [{ type: "text", text: JSON.stringify(payload) }] });

export async function upload() {
  const res = await api("/api/items", "POST", JPEG);
  return { status: res.status, ...(await res.json<{ item: Item; ai_message: string | null }>()) };
}

export async function addItem(fields: Partial<ItemFields> = {}): Promise<Item> {
  const { item } = await upload();
  const res = await api(`/api/items/${item.id}`, "PUT", { ...POLO, wash_after: false, ...fields });
  if (res.status !== 200) throw new Error(await res.text());
  return res.json();
}

export const listItems = async () => (await api("/api/items")).json<Item[]>();
