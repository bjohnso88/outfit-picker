import { Hono } from "hono";
import { login, logoutAll, requireLogin, sameOrigin } from "./auth";
import type { AppEnv } from "./env";
import { items } from "./routes/items";
import { settings } from "./routes/settings";
import { today } from "./routes/today";
import { wears } from "./routes/wears";
import { morningPush } from "./today";

const app = new Hono<AppEnv>();

app.use("/api/*", sameOrigin);
app.post("/api/login", login);

// Everything registered below this line needs a login.
app.use("/api/*", requireLogin);
app.post("/api/logout", logoutAll);
app.route("/api/items", items);
app.route("/api/wears", wears);
app.route("/api/today", today);
app.route("/api/settings", settings);

app.get("/api/photos/:key{[0-9a-f-]{36}\\.jpg}", async (c) => {
  const photo = await c.env.PHOTOS.get(c.req.param("key"));
  if (!photo) return c.json({ error: "not_found" }, 404);
  return c.body(photo.body, 200, { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" });
});

app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "internal_error", message: "Something went wrong on the server." }, 500);
});

app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: app.fetch,
  scheduled: (_event, env, ctx) => ctx.waitUntil(morningPush(env)),
} satisfies ExportedHandler<Env>;
