import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Backup } from "../src/shared/items";
import { Zip } from "../src/web/zip";
import { addItem, aiReply, api, mockAI, reset, signIn } from "./helpers";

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
