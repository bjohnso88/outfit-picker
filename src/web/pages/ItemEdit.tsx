import { useState, type FormEvent } from "react";
import { alwaysWashed, BINS, getsDirty, COLORS, FITS, FORMALITY, PATTERNS, TYPES, WARMTH, type Item, type ItemFields } from "../../shared/items";
import { api, photoUrl } from "../api";

const go = (path: string) => { location.hash = path; };

export function ItemEdit({ item, drafts, reload }: { item: Item; drafts: Item[]; reload: () => Promise<void> }) {
  const [f, setF] = useState(item);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [making, setMaking] = useState(false);
  const set = <K extends keyof ItemFields>(k: K, v: ItemFields[K] | null) => setF((old) => ({ ...old, [k]: v }));

  async function run(action: () => Promise<unknown>, next: string) {
    setBusy(true);
    setError("");
    try {
      await action();
      go(next);
      await reload();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  async function picture(action: () => Promise<unknown>) {
    setMaking(true);
    setError("");
    try {
      await action();
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setMaking(false);
    }
  }
  const choices = [...new Set([item.original_key, item.photo_key, item.store_key])].filter((k) => k !== null);

  const nextDraft = drafts.find((d) => d.id !== item.id);
  const after = item.draft ? (nextDraft ? `/item/${nextDraft.id}` : "/closet") : "/closet";

  function save(e: FormEvent) {
    e.preventDefault();
    const { name, type, color, color2, pattern, warmth, formality, fit, waterproof, wash_after, wash_every, bin, wear_for } = f;
    // The required selects guarantee these are filled in; the server checks again.
    void run(() => api.saveItem(item.id, { name, type, color, color2, pattern, warmth, formality, fit, waterproof, wash_after, wash_every, bin, wear_for } as ItemFields), after);
  }

  const select = <K extends "type" | "color" | "color2" | "pattern" | "fit">(k: K, label: string, options: readonly string[], optional = false) => (
    <label>{label}
      <select value={f[k] ?? ""} required={!optional} onChange={(e) => set(k, (e.target.value || null) as ItemFields[K] | null)}>
        <option value="">{optional ? "None" : "Choose…"}</option>
        {options.map((o) => <option key={o} value={o}>{o[0].toUpperCase() + o.slice(1)}</option>)}
      </select>
    </label>
  );
  const scale = (k: "warmth" | "formality", label: string, options: readonly string[]) => (
    <label>{label}
      <select value={f[k] ?? ""} required onChange={(e) => set(k, Number(e.target.value) || null)}>
        <option value="">Choose…</option>
        {options.map((o, i) => <option key={o} value={i + 1}>{o}</option>)}
      </select>
    </label>
  );

  return (
    <form onSubmit={save}>
      <header className="row">
        <h1>{item.draft ? "Review" : "Edit item"}</h1>
        <a href={item.draft ? "#/add" : "#/closet"}>Back</a>
      </header>
      {choices.length === 1 ? <img className="photo" src={photoUrl(item)} alt="Photo of this item" /> : (
        <fieldset className="choices" disabled={making}>
          <legend>Tap the picture to use</legend>
          {choices.map((key) => {
            const label = key === item.original_key ? "Your photo" : key === item.store_key ? "Store style" : "Earlier store style";
            return (
              <button key={key} type="button" aria-pressed={key === item.photo_key} onClick={() => picture(() => api.choosePicture(item.id, key))}>
                <img src={photoUrl({ photo_key: key })} alt="" />{label}
              </button>
            );
          })}
        </fieldset>
      )}
      <button type="button" disabled={making} onClick={() => picture(() => api.makePicture(item.id))}>
        {making ? "Working…" : item.store_key ? "Try the store style again" : "Make a store-style picture"}
      </button>
      <p className="muted">{item.store_key ? "Check logos and lettering, since AI can get them wrong. " : ""}Each try costs about 4 cents and sends your photo to Google.</p>
      <label>Name<input value={f.name} maxLength={80} required onChange={(e) => set("name", e.target.value)} /></label>
      <div className="fields">
        {select("type", "Type", TYPES)}
        {select("pattern", "Pattern", PATTERNS)}
        {select("color", "Main color", COLORS)}
        {select("color2", "Second color", COLORS, true)}
        {scale("warmth", "Best for", WARMTH)}
        {scale("formality", "Formality", FORMALITY)}
        {select("fit", "Fit", FITS, true)}
      </div>
      <label className="check"><input type="checkbox" checked={f.waterproof} onChange={(e) => set("waterproof", e.target.checked)} />Good in rain or snow</label>
      {!alwaysWashed(f.type) && (
        <label className="check"><input type="checkbox" checked={f.wash_after} onChange={(e) => set("wash_after", e.target.checked)} />Needs washing after wearing</label>
      )}
      {getsDirty(f) && (
        <>
          <label>Laundry bin
            <select value={f.bin ?? ""} required onChange={(e) => set("bin", (e.target.value || null) as ItemFields["bin"])}>
              <option value="">Choose…</option>
              {Object.entries(BINS).map(([bin, label]) => <option key={bin} value={bin}>{label}</option>)}
            </select>
          </label>
          <label>Wears before washing
            <select value={f.wash_every} onChange={(e) => set("wash_every", Number(e.target.value))}>
              {Array.from({ length: 10 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
            </select>
          </label>
        </>
      )}
      <label>Wear this for (optional)<input value={f.wear_for ?? ""} maxLength={100} placeholder="Game, tailgate" onChange={(e) => set("wear_for", e.target.value)} /></label>
      <p className="muted">When a plan for the day has one of these words, your outfit is built around this.</p>
      {!item.dirty && item.wears_since > 0 && <p className="muted">Worn {item.wears_since} {item.wears_since === 1 ? "time" : "times"} since it was washed.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{item.draft ? (nextDraft ? "Save and review next" : "Save to closet") : "Save"}</button>
      {item.dirty && <button type="button" disabled={busy} onClick={() => run(() => api.washed([item.id]), "/closet")}>Mark washed</button>}
      {!item.draft && !item.dirty && <button type="button" disabled={busy} onClick={() => run(() => api.needsWash(item.id), "/closet")}>Needs washing now</button>}
      <button type="button" className="danger" disabled={busy}
        onClick={() => confirm("Delete this item and its photo? This can't be undone.") && void run(() => api.deleteItem(item.id), after)}>Delete</button>
    </form>
  );
}
