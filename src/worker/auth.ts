import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "./env";
import { mirrorHub } from "./mirror";

const encoder = new TextEncoder();
const COOKIE = "session";
const DAYS = 365;

/** Constant-time comparison via SHA-256 digests, so length and content don't leak timing. */
async function keysMatch(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(given)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

export const hash = async (token: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(token))), (b) => b.toString(16).padStart(2, "0")).join("");

export const newToken = () => crypto.randomUUID() + crypto.randomUUID();

/** Trades the login key for an HttpOnly cookie, so photos load in <img> tags and the key isn't kept on the phone. */
export async function login(c: Context<AppEnv>) {
  if (!c.env.API_KEY) return c.json({ error: "server_misconfigured", message: "The login key isn't set on the server." }, 500);
  const body = await c.req.json<{ key?: unknown }>().catch(() => null);
  if (typeof body?.key !== "string" || !(await keysMatch(body.key.trim(), c.env.API_KEY))) {
    return c.json({ error: "unauthorized", message: "That key isn't right." }, 401);
  }
  const token = newToken();
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
    c.env.DB.prepare("INSERT INTO sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)").bind(await hash(token), now, now + DAYS * 86_400_000),
  ]);
  setCookie(c, COOKIE, token, { prefix: "host", httpOnly: true, secure: true, sameSite: "Strict", path: "/", maxAge: DAYS * 86_400 });
  return c.body(null, 204);
}

/** Signs out every device, mirrors included, so a lost phone can be locked out. */
export async function logoutAll(c: Context<AppEnv>) {
  await c.env.DB.prepare("DELETE FROM sessions").run();
  await mirrorHub(c.env).revoke();
  deleteCookie(c, COOKIE, { prefix: "host", secure: true, path: "/" });
  return c.body(null, 204);
}

export const requireLogin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = getCookie(c, COOKIE, "host");
  const session = token
    ? await c.env.DB.prepare("SELECT 1 FROM sessions WHERE token_hash = ? AND scope = 'owner' AND expires_at > ?").bind(await hash(token), Date.now()).first()
    : null;
  if (!session) return c.json({ error: "unauthorized", message: "Please sign in." }, 401);
  await next();
};

/** SameSite treats every *.bixjohnson.com site as us, so also refuse changes and live connections from another origin. */
export const sameOrigin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const origin = c.req.header("Origin");
  if ((c.req.method !== "GET" || c.req.header("Upgrade")) && origin && origin !== new URL(c.req.url).origin) {
    return c.json({ error: "forbidden", message: "Request came from another site." }, 403);
  }
  await next();
};
