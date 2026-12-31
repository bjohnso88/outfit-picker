import { useEffect, useState, type FormEvent } from "react";
import type { Settings as Data } from "../../shared/items";
import type { Place } from "../../shared/picks";
import { api } from "../api";
import { loadBackup, makeBackup, saveFile } from "../backup";
import { subscribe } from "../push";

export function Settings({ onSignOut }: { onSignOut: () => void }) {
  const [s, setS] = useState<Data | null>(null);
  const [cap, setCap] = useState("");
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [saved, setSaved] = useState(""); // which section just saved, and what to say
  const [error, setError] = useState("");
  const [calendarKey, setCalendarKey] = useState("");
  const [backup, setBackup] = useState<File | string | null>(null); // the file once ready, or progress until then
  const [restoring, setRestoring] = useState("");

  useEffect(() => {
    api.settings().then((d) => { setS(d); setCap((d.ai_cap_cents / 100).toFixed(2)); }).catch((err: Error) => setError(err.message));
  }, []);

  async function run(message: string, action: () => Promise<unknown>) {
    setSaved("");
    setError("");
    try {
      await action();
      setSaved(message);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  const save = (message: string, change: Parameters<typeof api.saveSettings>[0], after: Partial<Data>) =>
    run(message, async () => { await api.saveSettings(change); setS((old) => old && { ...old, ...after }); });

  if (!s) return <><h1>Settings</h1>{error ? <p className="error" role="alert">{error}</p> : <p className="muted">Loading…</p>}</>;

  const search = (e: FormEvent) => { e.preventDefault(); void run("", async () => setPlaces(await api.places(query))); };
  const choose = (p: Place) => { setPlaces(null); setQuery(""); void save("Location saved.", { place: p }, { place: p.name }); };

  return (
    <>
      <h1>Settings</h1>
      <div className="toast" role="status">{saved && <p className="notice">{saved}</p>}</div>
      {error && <p className="error" role="alert">{error}</p>}

      <h2>Location</h2>
      <p>{s.place ?? "Not set"}</p>
      <form onSubmit={search}>
        <label>City<input value={query} required minLength={2} onChange={(e) => setQuery(e.target.value)} /></label>
        <button>Search</button>
      </form>
      {places?.length === 0 && <p className="muted">No matches. Try just the city name.</p>}
      {places?.map((p) => <button key={`${p.name}${p.lat}${p.lon}`} className="other" onClick={() => choose(p)}>{p.name}</button>)}
      <p className="muted">Only the rough area is saved and sent to the weather service, Open-Meteo.</p>

      <h2>Your style</h2>
      <form onSubmit={(e) => { e.preventDefault(); void save("Style saved.", { style: s.style, runs: s.runs }, {}); }}>
        <label>Style profile
          <textarea rows={4} maxLength={1000} value={s.style} placeholder="The look you're going for, and anything you avoid." onChange={(e) => setS({ ...s, style: e.target.value })} />
        </label>
        <label>Temperature
          <select value={s.runs} onChange={(e) => setS({ ...s, runs: Number(e.target.value) })}>
            <option value={1}>I run warm, dress me lighter</option>
            <option value={0}>Normal</option>
            <option value={-1}>I run cold, dress me warmer</option>
          </select>
        </label>
        <button className="primary">Save style</button>
      </form>
      <p className="muted">Your style profile goes to Claude with each pick, along with item names. Plan names don't.</p>

      <h2>Morning notification</h2>
      {s.vapid_key ? (
        <>
          <label>Send at
            <input type="time" step={900} value={s.push_time ?? ""} onChange={(e) => {
              const push_time = e.target.value || null;
              void save(push_time ? "Notification time saved." : "Notifications are off.", { push_time }, { push_time });
            }} />
          </label>
          <div className="row wide">
            <button onClick={() => run("This device will get notifications.", () => subscribe(s.vapid_key!))}>Turn on for this device</button>
            <button onClick={() => run("Sent.", async () => { if (!(await api.testPush()).sent) throw new Error("No device accepted it. Turn it on for this device first."); })}>Send a test</button>
          </div>
          <button disabled={!s.push_time} onClick={() => save("Notifications are off.", { push_time: null }, { push_time: null })}>Turn off</button>
          <p className="muted">On iPhone, add this app to your Home Screen first and open it from there. It can arrive up to 15 minutes late.</p>
        </>
      ) : <p className="muted">Not set up on the server yet.</p>}

      <h2>Calendar</h2>
      <p className="muted">An iPhone Shortcut can add today's calendar events to your plans each morning. <a href="https://github.com/bjohnso88/outfit-picker/blob/main/docs/calendar-setup.md" target="_blank" rel="noreferrer">Setup steps</a></p>
      {calendarKey && (
        <>
          <label>Your calendar key, shown only once<input readOnly value={calendarKey} onFocus={(e) => e.target.select()} /></label>
          <button className="primary" onClick={() => run("Copied.", () => navigator.clipboard.writeText(calendarKey))}>Copy key</button>
        </>
      )}
      <div className="row wide">
        <button onClick={() => (!s.calendar || confirm("Make a new key? The one in your Shortcut will stop working.")) && void run("", async () => { setCalendarKey((await api.makeCalendarKey()).token); setS({ ...s, calendar: true }); })}>{s.calendar ? "Make a new key" : "Make a calendar key"}</button>
        {s.calendar && <button className="danger" onClick={() => confirm("Disconnect your calendar? This also removes its plans from today.") && void run("Calendar disconnected.", async () => { await api.removeCalendarKey(); setCalendarKey(""); setS({ ...s, calendar: false }); })}>Disconnect</button>}
      </div>

      <h2>Mirror</h2>
      <a className="button" href="#/mirror">Pair or control the mirror</a>

      <h2>AI spending</h2>
      <p>{s.ai_spent_cents > 0 && s.ai_spent_cents < 1 ? "Less than $0.01" : `$${(s.ai_spent_cents / 100).toFixed(2)}`} used this month.</p>
      <form onSubmit={(e) => { e.preventDefault(); void save("AI limit saved.", { ai_cap_cents: Math.round(Number(cap) * 100) }, {}); }}>
        <label>Monthly limit, in dollars
          <input type="number" inputMode="decimal" min="0" max="100" step="0.01" required value={cap} onChange={(e) => setCap(e.target.value)} />
        </label>
        <p className="muted">At the limit, the built-in rules pick your outfits and you fill in new clothes by hand. Store-style pictures cost about 4 cents each. $0 turns AI off. The month resets at midnight UTC on the 1st.</p>
        <button className="primary">Save limit</button>
      </form>

      <h2>Backup</h2>
      <p className="muted">One zip file with every photo, your item details, wear history, favorites and settings. It's private, so keep it somewhere safe.</p>
      {backup instanceof File
        ? <button className="primary" onClick={() => run("", () => saveFile(backup))}>Save {backup.name} ({(backup.size / 1e6).toFixed(1)} MB)</button>
        : (
          <button disabled={!!backup} onClick={() => run("", async () => {
            setBackup("Starting…");
            try {
              const { file, skipped } = await makeBackup((done, total) => setBackup(`Photo ${done + 1} of ${total}…`));
              setBackup(file);
              if (skipped) throw new Error(`${skipped} ${skipped === 1 ? "photo was" : "photos were"} missing, so the backup doesn't include ${skipped === 1 ? "it" : "them"}.`);
            } catch (err) {
              setBackup((b) => (b instanceof File ? b : null));
              throw err;
            }
          })}>{backup ?? "Make a backup"}</button>
        )}
      <p><label className={restoring ? "button plain disabled" : "button plain"}>{restoring || "Load a backup"}
        <input type="file" accept=".zip,application/zip" className="visually-hidden" disabled={!!restoring} onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void run("", async () => {
            setRestoring("Checking the file…");
            try {
              await loadBackup(file, (done, total) => setRestoring(`Photo ${done + 1} of ${total}…`));
              location.assign("/");
            } finally {
              setRestoring("");
            }
          });
        }} />
      </label></p>
      <p className="muted">Loading one only works while your closet is empty. It also replaces your settings.</p>

      <h2>Devices</h2>
      <p className="muted">Lost a phone? This signs out every device, including this one.</p>
      <button className="danger" onClick={() => confirm("Sign out everywhere?") && void run("", async () => { await api.logout(); onSignOut(); })}>Sign out everywhere</button>
    </>
  );
}
