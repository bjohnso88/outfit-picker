import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { REJECT } from "../../shared/commands";
import { FORMALITY, sortLaundry, WARMTH, type Item } from "../../shared/items";
import { FORMALITY, laundryWarning, sortLaundry, WARMTH, type Item } from "../../shared/items";
import type { Today as TodayData } from "../../shared/picks";
import { TYPICAL as TEMPS } from "../../shared/rules";
import { forPlans } from "../../shared/rules";
import { api, photoUrl, prettyTime, type PickInput } from "../api";
import { FavoriteButton, useFavorites } from "../favorites";

export function Today({ items, reload }: { items: Item[]; reload: () => Promise<void> }) {
  const [data, setData] = useState<TodayData | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [start, setStart] = useState("");
  const [manual, setManual] = useState<{ temp: number; wet: boolean }>({ temp: TEMPS[2], wet: false });
  const started = useRef(false);
  const fav = useFavorites();

  const run = useCallback(async (label: string, action: () => Promise<TodayData>) => {
    setBusy(label);
    setError("");
    try {
      setData(await action());
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setBusy(null);
    }
  }, []);

  const load = useCallback(() => run("Loading…", async () => {
    const today = await api.today();
    // Nothing picked yet, or the closet may have changed since nothing could be: pick now.
    const needsPick = !today.pick || (!today.pick.options.length && !today.pick.worn);
    return needsPick && today.weather ? api.pick({ locked: today.pick?.locked ?? [] }) : today;
  }), [run]);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load();
  }, [load]);

  // iPhones keep the app open in the background for days, so coming back may mean a new day.
  useEffect(() => {
    const back = () => { if (document.visibilityState === "visible" && !busy) void load(); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [busy, load]);

  if (!data) return <><h1>Today</h1>{error ? <p className="error" role="alert">{error}</p> : <p className="muted" role="status">Choosing an outfit…</p>}</>;

  const { weather, pick, events } = data;
  const laundry = laundryWarning(items);
  const meant = forPlans(items, events.map((e) => e.title));
  const byId = new Map(items.map((i) => [i.id, i]));
  const names = (ids: number[]) => ids.map((id) => byId.get(id)?.name).filter(Boolean).join(", ");
  const repick = (over: Partial<PickInput> = {}) => run("Choosing outfits…", () => api.pick({ locked: pick?.locked ?? [], weather: weather ? null : manual, ...over }));

  async function addEvent(e: FormEvent) {
    e.preventDefault();
    if (await run("Saving…", () => api.addEvent(title, start || null))) { setTitle(""); setStart(""); }
  }
  async function log(command: "wore" | "undo") {
    if (await run(command === "wore" ? "Logging…" : "Undoing…", () => api.command({ do: command }))) await reload();
  }

  return (
    <>
      <header className="row"><h1>Today</h1><span><a href="#/pack">Pack</a> &nbsp; <a href="#/mirror">Mirror</a></span></header>
      {weather
        ? <p className="weather"><strong>{weather.now}°</strong> {weather.summary} <span className="muted">High {weather.high}°, low {weather.low}°{weather.wet ? ", wet at times" : ""}</span></p>
        : (
          <div className="panel">
            <p>{data.has_place ? "The forecast isn't available right now." : <>Add your location in <a href="#/settings">Settings</a> for the forecast.</>} Or choose the weather:</p>
            <div className="fields">
              <label>Temperature
                <select value={manual.temp} onChange={(e) => setManual({ ...manual, temp: Number(e.target.value) })}>
                  {WARMTH.map((w, i) => <option key={w} value={TEMPS[i]}>{w}</option>)}
                </select>
              </label>
              <label className="check"><input type="checkbox" checked={manual.wet} onChange={(e) => setManual({ ...manual, wet: e.target.checked })} />Rain or snow</label>
            </div>
            {!pick && <button className="primary" disabled={!!busy} onClick={() => repick()}>Pick an outfit</button>}
          </div>
        )}

      {(error || fav.error) && <p className="error" role="alert">{error || fav.error}</p>}
      {busy && <p className="muted" role="status">{busy}</p>}

      {laundry && <p className="muted">{laundry} <a href="#/closet">Open closet</a></p>}

      {pick && (
        <section aria-label="Outfits" aria-busy={!!busy}>
          {pick.locked.length > 0 && <p className="notice">Built around: {names(pick.locked)}</p>}
          {pick.missing.length > 0 && (
            <div className="panel">
              <strong>Can't make a good outfit yet</strong>
              <ul>{pick.missing.map((m) => <li key={m}>{m}</li>)}</ul>
              <a href="#/closet">Open closet</a>
            </div>
          )}
          {pick.notes.map((n) => <p key={n} className="muted">{n}</p>)}

          {pick.options.map((o, n) => n === pick.index ? (
            <article key={n} className="outfit">
              <p className="reason">{o.reason}</p>
              <div className="grid">
                {o.item_ids.map((id) => byId.get(id)).filter((i) => i !== undefined).map((i) => {
                  const locked = pick.locked.includes(i.id);
                  return (
                    <div key={i.id} className="card">
                      <img src={photoUrl(i)} alt="" />
                      <span className="name">{i.name}</span>
                      <span className="muted">{i.type}</span>
                      {!pick.worn && (
                        <div className="piece">
                          <button aria-pressed={locked} aria-label={`${locked ? "Unlock" : "Lock"} ${i.name}`} disabled={!!busy} onClick={() => run("Saving…", () => api.command({ do: "lock", item_id: i.id }))}>{locked ? "Locked" : "Lock"}</button>
                          <button aria-label={`Swap ${i.name}`} disabled={!!busy || locked} onClick={() => run("Swapping…", () => api.command({ do: "swap", item_id: i.id }))}>Swap</button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {pick.worn
                ? <p className="notice" role="status">Logged as worn today. {pick.undo && <button onClick={() => log("undo")} disabled={!!busy}>Undo</button>} <button onClick={() => repick({ locked: [] })} disabled={!!busy}>Pick another</button>
                  {sortLaundry(items.filter((i) => o.item_ids.includes(i.id))).map((b) => <span key={b.label} className="muted bin-line">{b.label}: {b.items.map((i) => i.name).join(", ")}</span>)}
                </p>
                : (
                  <div className="row wide">
                    <button className="primary" disabled={!!busy} onClick={() => log("wore")}>Wore it</button>
                    <button disabled={!!busy} onClick={() => repick({ fresh: true, formality: pick.formality })}>{pick.locked.length ? "More around these" : "New outfits"}</button>
                  </div>
                )}
              {!pick.worn && (
                <details className="reject">
                  <summary>Not this one</summary>
                  <div className="chips" role="group" aria-label="What's wrong with it">
                    {(Object.keys(REJECT) as (keyof typeof REJECT)[]).map((why) => (
                      <button key={why} className="chip" disabled={!!busy} onClick={(e) => { const box = e.currentTarget.closest("details")!; void run("Finding something else…", () => api.command({ do: "reject", why })).then(() => { box.open = false; void fav.refresh(); }); }}>{REJECT[why]}</button>
                    ))}
                  </div>
                </details>
              )}
              <FavoriteButton outfit={o.item_ids.map((id) => byId.get(id)).filter((i) => i !== undefined)} favorites={fav.favorites} run={fav.run} />
            </article>
          ) : !pick.worn && (
            <button key={n} className="other" disabled={!!busy} onClick={() => run("Switching…", () => api.command({ do: "choose", index: n }))}>
              <span className="thumbs">{o.item_ids.map((id) => byId.get(id)).filter((i) => i !== undefined).map((i) => <img key={i.id} src={photoUrl(i)} alt={i.name} />)}</span>
              <span>{o.reason}</span>
            </button>
          ))}
          {pick.locked.length > 0 && !pick.worn && <button disabled={!!busy} onClick={() => repick({ locked: [] })}>Clear locked items</button>}
          {pick.by === "rules" && pick.options.length > 0 && <p className="muted">Picked by the built-in rules. AI wasn't available.</p>}
        </section>
      )}

      <h2>Plans</h2>
      {events.map((e) => (
        <div key={e.id} className="row event">
          <span>{e.start && <strong>{prettyTime(e.start)} </strong>}{e.title}</span>
          <button aria-label={`Remove ${e.title}`} disabled={!!busy} onClick={() => run("Saving…", () => api.removeEvent(e.id))}>Remove</button>
        </div>
      ))}
      <form onSubmit={addEvent} className="add-event">
        <label>Add a plan<input value={title} maxLength={120} required placeholder="Dinner downtown" onChange={(e) => setTitle(e.target.value)} /></label>
        <label>Time<input type="time" value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <button disabled={!!busy || !title.trim()}>Add</button>
      </form>
      {pick && !pick.worn && meant.some((i) => !pick.options[pick.index]?.item_ids.includes(i.id)) && (
        <div className="panel">
          <p>For your plans: {names(meant.map((i) => i.id))}.</p>
          <button disabled={!!busy} onClick={() => repick({ locked: meant.map((i) => i.id) })}>Build around {meant.length > 1 ? "these" : "this"}</button>
        </div>
      )}
      {pick && !pick.worn && pick.locked.length === 0 && data.formality !== pick.formality && (
        <div className="panel">
          <p>Your plans call for {FORMALITY[data.formality - 1].toLowerCase()}. These outfits are {FORMALITY[pick.formality - 1].toLowerCase()}.</p>
          <button disabled={!!busy} onClick={() => repick({ formality: data.formality })}>Dress for my plans</button>
        </div>
      )}
      {pick && !pick.worn && (
        <label>Dress for
          <select value={pick.formality} disabled={!!busy} onChange={(e) => repick({ formality: Number(e.target.value) })}>
            {FORMALITY.map((f, i) => <option key={f} value={i + 1}>{f}{i + 1 === data.formality ? " (from your plans)" : ""}</option>)}
          </select>
        </label>
      )}
    </>
  );
}
