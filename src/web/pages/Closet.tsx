import { useState } from "react";
import { matches, sortLaundry, TYPES, type Item, type ItemType } from "../../shared/items";
import { api, localDate, photoUrl } from "../api";

export function Closet({ items, drafts, reload }: { items: Item[]; drafts: number; reload: () => Promise<void> }) {
  const [type, setType] = useState<ItemType | null>(null);
  const [laundry, setLaundry] = useState<"clean" | "dirty" | null>(null);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<number[] | null>(null); // null = not selecting
  const [date, setDate] = useState(localDate());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const shown = items.filter((i) => (!type || i.type === type) && (!laundry || i.dirty === (laundry === "dirty")) && matches(i, search));
  const toggle = (id: number) => setPicked((p) => (p!.includes(id) ? p!.filter((x) => x !== id) : [...p!, id]));

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setError("");
    try {
      const message = await action();
      setPicked(null);
      setNotice(message);
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const wore = () => run(async () => {
    const { dirty_ids } = await api.wore(date, picked!);
    const bins = sortLaundry(items.filter((i) => dirty_ids.includes(i.id)).map((i) => ({ ...i, dirty: true })));
    return `Outfit logged. ${bins.length ? bins.map((b) => `${b.label}: ${b.items.map((i) => i.name).join(", ")}.`).join(" ") : "Nothing needs washing."}`;
  });
  const washed = (ids: number[]) => run(async () => {
    await api.washed(ids);
    return `${ids.length} marked washed.`;
  });

  async function buildAround() {
    setBusy(true);
    setError("");
    try {
      await api.pick({ locked: picked! });
      location.hash = "/";
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const chip = (label: string, on: boolean, onClick: () => void) => <button key={label} className="chip" aria-pressed={on} onClick={onClick}>{label}</button>;

  const card = (i: Item) => {
    const body = (
      <>
        <img src={photoUrl(i)} alt="" loading="lazy" />
        <span className="name">{i.name}</span>
        <span className="muted">{i.type}</span>
        {i.dirty && <span className="tag">Needs washing</span>}
      </>
    );
    return picked
      ? <button key={i.id} className="card" aria-pressed={picked.includes(i.id)} onClick={() => toggle(i.id)}>{body}</button>
      : <a key={i.id} className="card" href={`#/item/${i.id}`}>{body}</a>;
  };
  const grid = (list: Item[]) => <div className={picked ? "grid selecting" : "grid"}>{list.map(card)}</div>;

  if (!items.length) {
    return (
      <>
        <h1>Closet</h1>
        <p>{drafts ? `${drafts} waiting for your review before they show up here.` : "Your closet is empty. Add a few photos to get started."}</p>
        <a className="button primary" href="#/add">{drafts ? "Review them" : "Add clothes"}</a>
      </>
    );
  }

  return (
    <>
      <header className="row">
        <h1>Closet</h1>
        <button onClick={() => { setPicked(picked ? null : []); setDate(localDate()); setNotice(""); setError(""); }}>{picked ? "Cancel" : "Select"}</button>
      </header>
      <input type="search" className="search" aria-label="Search your closet" placeholder="Search, like navy polo" autoCorrect="off" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="chips" role="group" aria-label="Laundry">
        {chip("Clean", laundry === "clean", () => setLaundry(laundry === "clean" ? null : "clean"))}
        {chip("Needs washing", laundry === "dirty", () => setLaundry(laundry === "dirty" ? null : "dirty"))}
      </div>
      <div className="chips" role="group" aria-label="Type">
        {TYPES.map((t) => chip(t, type === t, () => setType(type === t ? null : t)))}
      </div>
      {notice && <p className="notice" role="status">{notice}</p>}
      {error && !picked && <p className="error" role="alert">{error}</p>}
      {!shown.length && <p className="muted">Nothing matches.</p>}
      {laundry !== "dirty" ? grid(shown) : sortLaundry(shown).map((b) => (
        <section key={b.label} aria-label={b.label}>
          <header className="row bin">
            <h2>{b.label} ({b.items.length})</h2>
            {!picked && <button disabled={busy} onClick={() => washed(b.items.map((i) => i.id))}>All washed</button>}
          </header>
          {grid(b.items)}
        </section>
      ))}
      {picked && (
        <div className="actions">
          {error && <p className="error" role="alert">{error}</p>}
          <label className="inline">{picked.length} selected, worn on
            <input type="date" value={date} max={localDate()} onChange={(e) => setDate(e.target.value)} />
          </label>
          <div className="row">
            <button className="primary" disabled={busy || !picked.length || !date} onClick={wore}>I wore this</button>
            <button disabled={busy || !picked.length} onClick={() => washed(picked)}>Mark washed</button>
          </div>
          <button disabled={busy || !picked.length} onClick={buildAround}>Build an outfit around {picked.length > 1 ? "these" : "this"}</button>
        </div>
      )}
    </>
  );
}
