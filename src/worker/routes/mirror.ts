import { Hono, type Context, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Mirrors } from "../../shared/commands";
import { hash, newToken } from "../auth";
import type { AppEnv } from "../env";
import { mirrorHub, mirrorView } from "../mirror";
import { codeSchema } from "../schema";

const PAIR_MINUTES = 10;
const MAX_WAITING = 5;
const DAY = 86_400_000;
const MIRROR_DAYS = 365;
/** Enough of the hash to name a mirror, never enough to be its token. */
const ID = "substr(token_hash, 1, 16)";

type MirrorEnv = AppEnv & { Variables: { mirrorId: string } };
const cookie = { prefix: "host", httpOnly: true, secure: true, sameSite: "Strict", path: "/" } as const;

const keepMirrorCookie = (c: Context, token: string) => setCookie(c, "mirror", token, { ...cookie, maxAge: (MIRROR_DAYS * DAY) / 1000 });

/** A separate cookie and scope from the owner's login: neither one opens the other's routes. */
const requireMirror: MiddlewareHandler<MirrorEnv> = async (c, next) => {
  const token = getCookie(c, "mirror", "host");
  const id = token && await c.env.DB.prepare(`SELECT ${ID} AS id FROM sessions WHERE token_hash = ? AND scope = 'mirror' AND expires_at > ?`).bind(await hash(token), Date.now()).first<string>("id");
  if (!id) return c.json({ error: "unauthorized", message: "This mirror isn't paired." }, 401);
  c.set("mirrorId", id);
  await next();
};

// ---------- used by the mirror ----------
export const mirror = new Hono<MirrorEnv>();

/** Starts pairing. Open to anyone, but it grants nothing until the code is approved on the phone. */
mirror.post("/pair", async (c) => {
  const now = Date.now();
  const secret = newToken();
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
  const [, added] = await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM pairings WHERE expires_at < ?").bind(now),
    c.env.DB.prepare("INSERT OR IGNORE INTO pairings (code, secret_hash, expires_at) SELECT ?, ?, ? WHERE (SELECT count(*) FROM pairings) < ?").bind(code, await hash(secret), now + PAIR_MINUTES * 60_000, MAX_WAITING),
  ]);
  if (!added.meta.changes) return c.json({ error: "busy", message: "Too many screens are waiting to pair. Try again in a few minutes." }, 429);
  setCookie(c, "pairing", secret, { ...cookie, maxAge: PAIR_MINUTES * 60 });
  return c.json({ code });
});

/** Asked every couple of seconds while the code is showing. */
mirror.post("/pair/check", async (c) => {
  const secret = getCookie(c, "pairing", "host");
  const secretHash = secret ? await hash(secret) : "";
  const waiting = await c.env.DB.prepare("SELECT 1 FROM pairings WHERE secret_hash = ? AND expires_at > ?").bind(secretHash, Date.now()).first();
  if (!waiting) return c.json({ error: "expired", message: "That code expired." }, 410);
  // Deleting it is what claims it, so one approval can only ever make one token.
  const claimed = await c.env.DB.prepare("DELETE FROM pairings WHERE secret_hash = ? AND approved = 1").bind(secretHash).run();
  if (!claimed.meta.changes) return c.json({ paired: false });
  const token = newToken();
  await c.env.DB.prepare("INSERT INTO sessions (token_hash, created_at, expires_at, scope) VALUES (?, ?, ?, 'mirror')").bind(await hash(token), Date.now(), Date.now() + MIRROR_DAYS * DAY).run();
  deleteCookie(c, "pairing", { prefix: "host", secure: true, path: "/" });
  keepMirrorCookie(c, token);
  return c.json({ paired: true });
});

mirror.use("*", requireMirror);

/** Checked whenever the mirror page starts, which also renews its token. */
mirror.post("/hello", async (c) => {
  const token = getCookie(c, "mirror", "host")!;
  await c.env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?").bind(Date.now() + MIRROR_DAYS * DAY, await hash(token)).run();
  keepMirrorCookie(c, token);
  return c.body(null, 204);
});

mirror.get("/live", (c) => {
  if (c.req.header("Upgrade") !== "websocket") return c.json({ error: "expected_websocket" }, 426);
  const headers = new Headers(c.req.raw.headers);
  headers.set("X-Mirror-Id", c.get("mirrorId"));
  return mirrorHub(c.env).fetch(new Request(c.req.raw, { headers }));
});

mirror.get("/photos/:key{[0-9a-f-]{36}\\.(?:jpg|png)}", async (c) => {
  const key = c.req.param("key");
  const showing = (await mirrorView(c.env)).outfit?.items.some((i) => i.photo_key === key);
  const photo = showing ? await c.env.PHOTOS.get(key) : null;
  if (!photo) return c.json({ error: "not_found" }, 404);
  return c.body(photo.body, 200, { "Content-Type": photo.httpMetadata?.contentType ?? "image/jpeg", "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" });
});

// ---------- used by the phone ----------
export const mirrors = new Hono<AppEnv>();

mirrors.get("/", async (c) => {
  const [{ results }, on, connected] = await Promise.all([
    c.env.DB.prepare(`SELECT ${ID} AS id, created_at AS paired_at FROM sessions WHERE scope = 'mirror' ORDER BY created_at`).all<{ id: string; paired_at: number }>(),
    c.env.DB.prepare("SELECT v FROM settings WHERE k = 'mirror_on'").first<string>("v"),
    mirrorHub(c.env).connected(),
  ]);
  return c.json({ on: on !== "0", list: results.map((m) => ({ ...m, connected: connected.includes(m.id) })) } satisfies Mirrors);
});

mirrors.post("/", async (c) => {
  const code = codeSchema.safeParse((await c.req.json<{ code?: unknown }>().catch(() => null))?.code);
  const done = code.success && await c.env.DB.prepare("UPDATE pairings SET approved = 1 WHERE code = ? AND approved = 0 AND expires_at > ?").bind(code.data, Date.now()).run();
  if (!done || !done.meta.changes) return c.json({ error: "bad_code", message: "That code isn't right, or it expired. Check the mirror for the current one." }, 400);
  return c.body(null, 204);
});

mirrors.delete("/:id{[0-9a-f]{16}}", async (c) => {
  await c.env.DB.prepare(`DELETE FROM sessions WHERE scope = 'mirror' AND ${ID} = ?`).bind(c.req.param("id")).run();
  await mirrorHub(c.env).revoke(c.req.param("id"));
  return c.body(null, 204);
});
