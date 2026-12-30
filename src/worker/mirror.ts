import { DurableObject } from "cloudflare:workers";
import type { MirrorView } from "../shared/commands";
import { allItems } from "./routes/items";
import { getToday } from "./today";

export const REVOKED = 4001;

export async function mirrorView(env: Env): Promise<MirrorView> {
  const [today, items, on] = await Promise.all([
    getToday(env), allItems(env.DB), env.DB.prepare("SELECT v FROM settings WHERE k = 'mirror_on'").first<string>("v"),
  ]);
  // When the screen is off, send nothing but that.
  if (on === "0") return { on: false, weather: null, events: [], outfit: null, message: null };
  const { weather: w, pick } = today;
  const option = pick?.options[pick.index];
  return {
    on: true,
    weather: w && { now: w.now, high: w.high, low: w.low, summary: w.summary },
    events: today.events.map(({ start, title }) => ({ start, title })),
    outfit: option && pick ? {
      reason: option.reason, worn: pick.worn,
      items: option.item_ids.map((id) => items.find((i) => i.id === id)).filter((i) => i !== undefined).map((i) => ({ name: i.name, photo_key: i.photo_key, locked: pick.locked.includes(i.id) })),
    } : null,
    message: option ? null : pick?.missing.join(" ") || "No outfit yet. Pick one on your phone.",
  };
}

/** Holds the open connections to mirrors and sends them the latest view. Sleeps, at no cost, between changes. */
export class Mirror extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  /** Only reached through /api/mirror/live, which has already checked the mirror's token. */
  async fetch(req: Request): Promise<Response> {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [req.headers.get("X-Mirror-Id")!]);
    await this.refresh();
    return new Response(null, { status: 101, webSocket: client });
  }

  async refresh() {
    const sockets = this.ctx.getWebSockets();
    if (!sockets.length) return;
    const view = JSON.stringify(await mirrorView(this.env));
    for (const ws of sockets) if (ws.readyState === WebSocket.OPEN) ws.send(view);
  }

  connected(): string[] {
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN).flatMap((ws) => this.ctx.getTags(ws));
  }

  /** Cuts off one mirror, or all of them. */
  revoke(id?: string) {
    for (const ws of this.ctx.getWebSockets(id)) ws.close(REVOKED, "revoked");
  }
}

export const mirrorHub = (env: Env) => env.MIRROR.getByName("main");
