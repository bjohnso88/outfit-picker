import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publicUrl } from "../src/worker/link";
import { api, mockNet, reset, signIn } from "./helpers";

beforeEach(async () => { await reset(); await signIn(); });
afterEach(() => vi.restoreAllMocks());

const page = (head: string) => new Response(`<html><head>${head}</head></html>`, { headers: { "Content-Type": "text/html" } });
const image = (type = "image/webp", size = 3) => new Response(new Uint8Array(size).fill(7), { headers: { "Content-Type": type } });
const get = async (url: unknown) => {
  const res = await api("/api/items/link", "POST", { url });
  return { status: res.status, type: res.headers.get("Content-Type"), message: res.ok ? (await res.arrayBuffer(), "") : (await res.json<{ message: string }>()).message };
};

describe("adding from a link", () => {
  it("finds the product picture, following redirects and relative addresses", async () => {
    const asked: string[] = [];
    mockNet({
      "short.example.com": () => new Response(null, { status: 301, headers: { Location: "https://shop.example.com/polo" } }),
      "shop.example.com": (req) => { asked.push(req.url); expect(req.headers.get("Cookie")).toBeNull(); return req.url.endsWith("/polo") ? page('<meta name="twitter:image" content="/small.jpg"><meta property="og:image" content="/big.webp?w=1&amp;h=2">') : image(); },
    });
    expect(await get("https://short.example.com/x")).toMatchObject({ status: 200, type: "image/webp" });
    expect(asked).toEqual(["https://shop.example.com/polo", "https://shop.example.com/big.webp?w=1&h=2"]);
  });

  it("takes a link straight to a picture", async () => {
    mockNet({ "cdn.example.com": () => image("image/jpeg") });
    expect(await get("https://cdn.example.com/a.jpg")).toMatchObject({ status: 200, type: "image/jpeg" });
  });

  it.each([
    ["blocks apps", () => new Response("no", { status: 403 }), "screenshot"],
    ["is limiting apps", () => new Response("no", { status: 429 }), "Try again in a minute"],
    ["is gone", () => new Response("no", { status: 404 }), "doesn't exist"],
    ["has no picture", () => page("<title>Hi</title>"), "Couldn't find a picture"],
    ["points somewhere private", () => page('<meta property="og:image" content="http://127.0.0.1/x.jpg">'), "Couldn't find a picture"],
    ["redirects somewhere private", () => new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/" } }), "Couldn't open"],
    ["redirects forever", () => new Response(null, { status: 302, headers: { Location: "https://shop.example.com/again" } }), "Couldn't open"],
    ["sends an SVG, which can hold scripts", () => image("image/svg+xml"), "Couldn't find a picture"],
    ["sends something huge", () => image("image/png", 12_000_001), "too big"],
    ["is offline", () => { throw new Error("offline"); }, "Couldn't open"],
  ])("explains when the store %s", async (_, reply, message) => {
    mockNet({ "shop.example.com": reply });
    const res = await get("https://shop.example.com/polo");
    expect(res.status).toBe(422);
    expect(res.message).toContain(message);
  });

  it("refuses anything that isn't a public web address, without fetching", async () => {
    const net = mockNet({});
    for (const url of ["polo", "ftp://example.com/a", "file:///etc/passwd", "http://localhost/a", "http://10.0.0.1/a", "http://[::1]/a", "http://2130706433/", "https://user:pw@example.com/", "https://example.com:8080/", "https://nas.local/"]) {
      expect(publicUrl(url), url).toBeNull();
      expect((await get(url)).status).toBe(422);
    }
    for (const url of ["", null, 5]) expect((await get(url)).status).toBe(400);
    expect(net).not.toHaveBeenCalled();
  });
});
