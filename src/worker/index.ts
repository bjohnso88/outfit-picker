import { Hono } from "hono";
import type { Settings } from "../shared/items";
import { spentMicros } from "./ai";
import { login, logoutAll, requireLogin, sameOrigin } from "./auth";
import type { AppEnv } from "./env";
import { items } from "./routes/items";
import { wears } from "./routes/wears";
import { settingsSchema } from "./schema";

const app = new Hono<AppEnv>();

app.use("/api/*", sameOrigin);
app.post("/api/login", login);

// Everything registered below this line needs a login.
app.use("/api/*", requireLogin);
app.post("/api/logout", logoutAll);
app.route("/api/items", items);
app.route("/api/wears", wears);

app.get("/api/photos/:key{[0-9a-f-]{36}\\.jpg}", async (c) => {
  const photo = await c.env.PHOTOS.get(c.req.param("key"));
  if (!photo) return c.json({ error: "not_found" }, 404);
  return c.body(photo.body, 200, { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" });
});

app.get("/api/settings", async (c) => {
  const cap = await c.env.DB.prepare("SELECT v FROM settings WHERE k = 'ai_cap_cents'").first<string>("v");
  return c.json({ ai_cap_cents: Number(cap), ai_spent_cents: (await spentMicros(c.env.DB)) / 10_000 } satisfies Settings);
});

app.put("/api/settings", async (c) => {
  const parsed = settingsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid", message: "The limit must be between $0 and $100." }, 400);
  await c.env.DB.prepare("UPDATE settings SET v = ? WHERE k = 'ai_cap_cents'").bind(String(parsed.data.ai_cap_cents)).run();
  return c.body(null, 204);
});

app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "internal_error", message: "Something went wrong on the server." }, 500);
});

app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
