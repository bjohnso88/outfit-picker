import type { MirrorView } from "../../shared/commands";

export type Link = { state: "connecting" | "live" | "offline" } | { state: "pairing"; code: string };

const REVOKED = 4001;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const post = (path: string) => fetch(`/api/mirror${path}`, { method: "POST" });

/** Shows codes until one is approved. */
async function pairUp(setLink: (l: Link) => void, stopped: () => boolean) {
  while (!stopped()) {
    const res = await post("/pair");
    if (!res.ok) { await wait(30_000); continue; }
    const { code } = await res.json() as { code: string };
    setLink({ state: "pairing", code });
    while (!stopped()) {
      await wait(2000);
      const check = await post("/pair/check").catch(() => null);
      if (check?.status === 410) break; // expired: show a new one
      if (check?.ok && (await check.json() as { paired: boolean }).paired) return;
    }
  }
}

/** One connection, from open to close. Resolves with the close code. */
function listen(setLink: (l: Link) => void, setView: (v: MirrorView) => void, onSocket: (ws: WebSocket) => void) {
  return new Promise<number>((resolve) => {
    const ws = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/mirror/live`);
    onSocket(ws);
    let heard = Date.now();
    // A dropped network often leaves the socket looking open, so ask now and then.
    const beat = setInterval(() => {
      if (Date.now() - heard > 45_000) done(0);
      else if (ws.readyState === WebSocket.OPEN) ws.send("ping");
    }, 15_000);
    const done = (code: number) => { clearInterval(beat); ws.close(); resolve(code); };
    ws.onmessage = (e) => {
      heard = Date.now();
      if (e.data === "pong") return;
      setLink({ state: "live" });
      setView(JSON.parse(e.data) as MirrorView);
    };
    ws.onclose = (e) => done(e.code);
  });
}

/** Stays connected for good: pairs when it has to, reconnects when it drops. Returns a stop function. */
export function connectMirror(setLink: (l: Link) => void, setView: (v: MirrorView | null) => void) {
  let stop = false;
  let socket: WebSocket | null = null;
  const stopped = () => stop;
  const onOnline = () => { if (socket?.readyState !== WebSocket.OPEN) socket?.close(); };
  addEventListener("online", onOnline);

  // This page runs for months, so reload around 4 am to pick up new versions and renew the token.
  const started = Date.now();
  const nightly = setInterval(() => {
    if (new Date().getHours() === 4 && Date.now() - started > 2 * 3_600_000 && socket?.readyState === WebSocket.OPEN) location.reload();
  }, 60_000);

  void (async () => {
    let failures = 0;
    while (!stop) {
      try {
        const hello = await post("/hello");
        if (hello.status === 401) {
          setView(null);
          await pairUp(setLink, stopped);
          continue;
        }
        if (!hello.ok) throw new Error(`HTTP ${hello.status}`);
        const opened = Date.now();
        const code = await listen(setLink, setView, (ws) => { socket = ws; });
        if (code === REVOKED) { failures = 0; continue; }
        if (Date.now() - opened > 10_000) failures = 0;
      } catch { /* offline: try again below */ }
      if (stop) return;
      setLink({ state: "offline" });
      await wait(Math.min(1000 * 2 ** failures++, 15_000));
    }
  })();
  return () => { stop = true; socket?.close(); clearInterval(nightly); removeEventListener("online", onOnline); };
}
