import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { Command, Mirrors } from "../../shared/commands";
import type { Item } from "../../shared/items";
import type { Today } from "../../shared/picks";
import { api, photoUrl } from "../api";

export function Remote({ items, reload }: { items: Item[]; reload: () => Promise<void> }) {
  const [today, setToday] = useState<Today | null>(null);
  const [mirrors, setMirrors] = useState<Mirrors | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const refresh = useCallback(() => api.mirrors().then(setMirrors).catch((err: Error) => setError(err.message)), []);
  useEffect(() => {
    void refresh();
    api.today().then(setToday).catch((err: Error) => setError(err.message));
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  async function run(action: () => Promise<unknown>, done = "") {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await action();
      setNotice(done);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const send = (command: Command) => run(async () => {
    setToday(await api.command(command));
    if (command.do === "screen") await refresh();
    if (command.do === "wore" || command.do === "undo") await reload();
  });
  const pair = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => { await api.pairMirror(code); setCode(""); }, "Approved. The mirror will switch over in a few seconds.");
  };

  if (!mirrors) return <><h1>Mirror</h1>{error ? <p className="error" role="alert">{error}</p> : <p className="muted">Loading…</p>}</>;
  const pick = today?.pick;
  const option = pick?.options[pick.index];
  const live = mirrors.list.some((m) => m.connected);

  return (
    <>
      <h1>Mirror</h1>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}

      {mirrors.list.length > 0 && (
        <>
          <p className="muted">{!mirrors.on ? "Screen is off." : live ? "Connected." : "Not connected right now."}</p>
          {option && (
            <>
              <p className="reason">{pick.worn ? "Logged as worn today." : option.reason}</p>
              <div className="locks">
                {option.item_ids.map((id) => items.find((i) => i.id === id)).filter((i) => i !== undefined).map((i) => (
                  <button key={i.id} aria-pressed={pick.locked.includes(i.id)} aria-label={`${pick.locked.includes(i.id) ? "Unlock" : "Lock"} ${i.name}`} disabled={busy || pick.worn} onClick={() => send({ do: "lock", item_id: i.id })}>
                    <img src={photoUrl(i)} alt="" />{pick.locked.includes(i.id) ? "Locked" : "Lock"}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="remote">
            <button className="primary" disabled={busy} onClick={() => send({ do: "next" })}>Next outfit</button>
            {pick?.worn && pick.undo
              ? <button disabled={busy} onClick={() => send({ do: "undo" })}>Undo "Wore it"</button>
              : <button disabled={busy || !option || pick?.worn} onClick={() => send({ do: "wore" })}>Wore it</button>}
            <button disabled={busy} onClick={() => send({ do: "screen", on: !mirrors.on })}>Turn screen {mirrors.on ? "off" : "on"}</button>
          </div>
          <h2>Paired mirrors</h2>
          {mirrors.list.map((m) => (
            <div key={m.id} className="row event">
              <span>Paired {new Date(m.paired_at).toLocaleDateString()} <span className="muted">{m.connected ? "Connected" : "Not connected"}</span></span>
              <button className="danger" disabled={busy} onClick={() => confirm("Remove this mirror? It will need a new code to connect again.") && void run(async () => { await api.removeMirror(m.id); await refresh(); }, "Mirror removed.")}>Remove</button>
            </div>
          ))}
        </>
      )}

      <h2>Pair a mirror</h2>
      <p className="muted">On the mirror's screen, open {location.host}/mirror. Then type the code it shows here. A mirror can only see the outfit, weather and plans on its display.</p>
      <form onSubmit={pair}>
        <label>Code<input inputMode="numeric" autoComplete="off" value={code} placeholder="123 456" required onChange={(e) => setCode(e.target.value)} /></label>
        <button className="primary" disabled={busy || code.replace(/\D/g, "").length !== 6}>Pair</button>
      </form>
    </>
  );
}
