import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Backup } from "../src/shared/items";
import { readZip, Zip } from "../src/web/zip";
import { addItem, aiReply, api, JPEG, listItems, mockAI, reset, signIn, upload } from "./helpers";

beforeEach(async () => {
  await reset();
  await signIn();
  mockAI(() => aiReply());
});
afterEach(() => void vi.restoreAllMocks());

it("holds the whole closet and history, and no logins", async () => {
  const items = [await addItem(), await addItem({ type: "bottom" }), await addItem({ type: "shoes" })];
  const ids = items.map((i) => i.id);
  // More than the history screen shows.
  for (let n = 0; n < 65; n++) await api("/api/wears", "POST", { worn_on: "2026-01-01", item_ids: ids });
  await api("/api/favorites", "POST", { item_ids: ids });
  await api("/api/settings", "PUT", { style: "Old-school prep" });
  const text = await (await api("/api/backup")).text();
  const data: Backup = JSON.parse(text);
  expect(data.items.map((i) => i.id).sort()).toEqual([...ids].sort());
  expect(data.wears).toHaveLength(65);
  expect(data.favorites).toMatchObject([{ item_ids: ids }]);
  expect(data.settings.style).toBe("Old-school prep");
  expect(text).not.toMatch(/token|endpoint|secret/);
});

it("writes a valid zip", async () => {
  const zip = new Zip();
  await zip.add("a.txt", new Blob(["123456789"]));
  await zip.add("photos/é.jpg", new Blob(["x"]));
  const bytes = new DataView(await zip.finish().arrayBuffer());
  expect(bytes.getUint32(14, true)).toBe(0xcbf43926); // the published CRC-32 of "123456789"
  const end = bytes.byteLength - 22;
  expect(bytes.getUint32(end, true)).toBe(0x06054b50);
  expect(bytes.getUint16(end + 10, true)).toBe(2);
  // The index points at each file's own header.
  const index = bytes.getUint32(end + 16, true);
  expect(bytes.getUint32(index, true)).toBe(0x02014b50);
  const second = index + 46 + 5;
  expect(bytes.getUint32(bytes.getUint32(second + 42, true), true)).toBe(0x04034b50);
});

it("reads its own zips, and refuses damaged or foreign ones", async () => {
  const zip = new Zip();
  await zip.add("closet.json", new Blob(["{}"]));
  await zip.add("photos/é 1.jpg", new Blob(["photo"]));
  const file = zip.finish();
  const files = await readZip(file);
  expect(await Promise.all([...files].map(async ([name, blob]) => [name, await blob.text()]))).toEqual([["closet.json", "{}"], ["photos/é 1.jpg", "photo"]]);
  const bytes = new Uint8Array(await file.arrayBuffer());
  bytes[30 + "closet.json".length] ^= 1;
  for (const bad of [new Blob([bytes]), file.slice(0, -5), new Blob(["hello"]), new Blob([])]) await expect(readZip(bad)).rejects.toThrow("damaged");
});

describe("loading a backup", () => {
  const load = (data: unknown) => api("/api/backup", "POST", data);
  const make = async () => (await api("/api/backup")).json<Backup>();

  it("brings everything back exactly", async () => {
    const [polo, jeans, shoes] = [await addItem({ bin: "hang", color2: "white", wear_for: "game" }), await addItem({ type: "bottom", wash_every: 3, bin: "dry" }), await addItem({ type: "shoes", waterproof: true, fit: null })];
    await upload();
    mockAI(() => new Response("{}", { status: 500 }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await upload(); // a draft with nothing filled in
    await api("/api/wears", "POST", { worn_on: "2026-01-01", item_ids: [polo.id, jeans.id, shoes.id] });
    await api("/api/wears", "POST", { worn_on: "2026-01-02", item_ids: [jeans.id] });
    await api("/api/favorites", "POST", { item_ids: [polo.id, jeans.id, shoes.id] });
    await api("/api/settings", "PUT", { style: "Prep", runs: 1, push_time: "07:00", place: { name: "Testville", lat: 12.3, lon: -65.4, tz: "America/New_York" } });
    await api("/api/today/pick", "POST", { locked: [polo.id, jeans.id, shoes.id], weather: { temp: 55, wet: false } });
    await api("/api/today/command", "POST", { do: "reject", why: "combo" });
    await api("/api/favorites", "POST", { item_ids: [polo.id, jeans.id, shoes.id] });
    await env.DB.prepare("INSERT INTO dislikes (item_ids) VALUES (?)").bind(JSON.stringify([jeans.id, shoes.id])).run();
    const before = await make();
    expect(before.disliked).toHaveLength(1);

    await reset();
    await signIn();
    expect((await load(before)).status).toBe(204);
    expect({ ...(await make()), made_at: "" }).toEqual({ ...before, made_at: "" });
    // New clothes still get their own number.
    expect(before.items.map((i) => i.id)).not.toContain((await upload()).item.id);
  });

  it("refuses a closet that isn't empty, and bad files, without changing anything", async () => {
    await addItem();
    const data = await make();
    expect((await load(data)).status).toBe(409);
    expect((await api("/api/backup?check", "POST", data)).status).toBe(409);
    expect(await listItems()).toHaveLength(1);
    await reset();
    await signIn();
    expect((await api("/api/backup?check", "POST", data)).status).toBe(204);
    expect((await api("/api/backup?check", "POST", {})).status).toBe(400);
    expect(await listItems()).toEqual([]);
    const orphan = { ...data, wears: [{ id: 1, worn_on: "2026-01-01", item_ids: [99999] }] };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await load(orphan)).status).toBe(500);
    for (const bad of [null, {}, { ...data, version: 2 }, { ...data, items: [{ ...data.items[0], surprise: 1 }] }, { ...data, items: [{ ...data.items[0], photo_key: "../x" }] }]) expect((await load(bad)).status).toBe(400);
    expect(await listItems()).toEqual([]);
  });

  it("puts photos back without replacing any", async () => {
    const key = `${crypto.randomUUID()}.jpg`;
    const put = (photo: Uint8Array) => api(`/api/backup/photos/${key}`, "PUT", photo);
    expect((await put(new Uint8Array([1, 2, 3]))).status).toBe(400);
    expect((await put(JPEG)).status).toBe(204);
    expect((await put(new Uint8Array([...JPEG, 9]))).status).toBe(204);
    expect(new Uint8Array(await (await api(`/api/photos/${key}`)).arrayBuffer())).toEqual(JPEG);
  });
});
