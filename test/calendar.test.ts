import { beforeEach, describe, expect, it } from "vitest";
import type { Settings } from "../src/shared/items";
import type { Today } from "../src/shared/picks";
import { parseEvents } from "../src/worker/routes/calendar";
import { api, reset, send, signIn } from "./helpers";

let key: string;
const makeKey = async () => (await (await api("/api/settings/calendar", "POST")).json<{ token: string }>()).token;
const sync = (events: unknown, token = key) => send("/api/calendar", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ events }) });
const plans = async () => (await (await api("/api/today")).json<Today>()).events.map((e) => [e.start, e.title]);

beforeEach(async () => {
  await reset();
  await signIn();
  key = await makeKey();
});

it("reads the times a Shortcut can send", () => {
  expect(parseEvents("18:30 Dinner\r\n6:30 PM Dinner\n12:15 am Late show\n9:05 5:30 train\n00:00 Holiday\nNo time\n\n25:99 Odd name\n10:00   ")).toEqual([
    { start: "18:30", title: "Dinner" }, { start: "18:30", title: "Dinner" }, { start: "00:15", title: "Late show" }, { start: "09:05", title: "5:30 train" },
    { start: null, title: "Holiday" }, { start: null, title: "No time" }, { start: null, title: "25:99 Odd name" },
  ]);
});

describe("calendar import", () => {
  it("replaces the last import, and leaves typed-in plans alone", async () => {
    await api("/api/today/events", "POST", { title: "Typed in", start: "08:00" });
    expect(await (await sync("09:00 Meeting\n18:30 Dinner")).json()).toEqual({ added: 2 });
    await sync("10:00 Interview");
    expect(await plans()).toEqual([["08:00", "Typed in"], ["10:00", "Interview"]]);
    expect((await (await api("/api/today")).json<Today>()).formality).toBe(4);
    expect(await (await sync("")).json()).toEqual({ added: 0 });
    expect(await plans()).toEqual([["08:00", "Typed in"]]);
  });

  it("refuses wrong, replaced and removed keys", async () => {
    const old = key;
    key = await makeKey();
    expect((await sync("09:00 x", old)).status).toBe(401);
    expect((await sync("09:00 x", "nope")).status).toBe(401);
    expect((await sync(["not text"])).status).toBe(400);
    await sync("09:00 x");
    expect(await (await api("/api/settings")).json<Settings>()).toMatchObject({ calendar: true });
    await api("/api/settings/calendar", "DELETE");
    expect((await sync("09:00 x")).status).toBe(401);
    expect(await plans()).toEqual([]);
    expect(await (await api("/api/settings")).json<Settings>()).toMatchObject({ calendar: false });
  });

  it("has a key that opens nothing else", async () => {
    for (const cookie of [`__Host-session=${key}`, `__Host-mirror=${key}`]) {
      for (const path of ["/api/items", "/api/today", "/api/settings", "/api/mirror/live"]) expect((await send(path, { headers: { Cookie: cookie, Authorization: `Bearer ${key}` } })).status).toBe(401);
    }
  });

  it("is turned off by signing out everywhere", async () => {
    await api("/api/logout", "POST");
    expect((await sync("09:00 x")).status).toBe(401);
  });
});
