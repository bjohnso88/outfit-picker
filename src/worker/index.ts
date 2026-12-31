import { Hono } from "hono";
import { login, logoutAll, requireLogin, sameOrigin } from "./auth";
import type { AppEnv } from "./env";
import { mirrorHub } from "./mirror";
import { calendar, calendarKey } from "./routes/calendar";
import { backup } from "./routes/backup";
import { favorites } from "./routes/favorites";
import { items } from "./routes/items";
import { mirror, mirrors } from "./routes/mirror";
import { settings } from "./routes/settings";
import { today } from "./routes/today";
import { wears } from "./routes/wears";
import { morningPush, pickForMirror } from "./today";

const app = new Hono<AppEnv>();

app.use("/api/*", sameOrigin);
app.post("/api/login", login);

// These have their own, more limited tokens.
app.route("/api/mirror", mirror);
app.route("/api/calendar", calendar);

// Everything registered below this line needs a login.
app.use("/api/*", requireLogin);
// Whatever changed, let the mirror know.
app.use("/api/*", async (c, next) => {
  await next();
  if (c.req.method !== "GET" && c.res.ok) c.executionCtx.waitUntil(mirrorHub(c.env).refresh());
});
app.post("/api/logout", logoutAll);
app.route("/api/items", items);
app.route("/api/wears", wears);
app.route("/api/favorites", favorites);
app.route("/api/today", today);
app.route("/api/settings/calendar", calendarKey);
app.route("/api/settings", settings);
app.route("/api/mirrors", mirrors);
app.route("/api/backup", backup);

app.get("/api/photos/:key{[0-9a-f-]{36}\\.(?:jpg|png)}", async (c) => {
  const photo = await c.env.PHOTOS.get(c.req.param("key"));
  if (!photo) return c.json({ error: "not_found" }, 404);
  return c.body(photo.body, 200, { "Content-Type": photo.httpMetadata?.contentType ?? "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" });
});

app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "internal_error", message: "Something went wrong on the server." }, 500);
});

app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export { Mirror } from "./mirror";

export default {
  fetch: app.fetch,
  // The refresh keeps the mirror's weather and date current even when nothing else changes.
  scheduled: async (_event, env) => {
    await morningPush(env);
    await pickForMirror(env).catch((err) => console.error("Mirror pick failed:", err));
    await mirrorHub(env).refresh();
  },
} satisfies ExportedHandler<Env>;
