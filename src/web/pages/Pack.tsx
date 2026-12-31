import { useState, type FormEvent } from "react";
import { FORMALITY, TYPES, WARMTH, type Item } from "../../shared/items";
import type { Place, TripDay } from "../../shared/picks";
import { planTrip, RUNS_DEGREES, TYPICAL } from "../../shared/rules";
import { api, localDate, photoUrl } from "../api";

/** Kept on this phone so the list survives closing the app mid-pack. Only item numbers and dates, never the place. */
interface Trip {
  days: { day: TripDay; ids: number[]; notes: string[] }[];
  packed: number[];
}
const KEY = "trip";
const saved = (): Trip | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? "null") as Trip | null; } catch { return null; } };
const pretty = (day: string) => new Date(`${day}T12:00`).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });

/** Every date from start to end. Noon keeps clock changes from skipping one. */
function datesBetween(start: string, end: string): string[] {
  const dates: string[] = [];
  for (const d = new Date(`${start}T12:00`); localDate(d) <= end && dates.length < 14; d.setDate(d.getDate() + 1)) dates.push(localDate(d));
  return dates;
}

export function Pack({ items }: { items: Item[] }) {
  const [trip, setTrip] = useState(saved);
  const [weather, setWeather] = useState("forecast"); // or a step on the warmth scale
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [start, setStart] = useState(localDate());
  const [end, setEnd] = useState(localDate());
  const [formality, setFormality] = useState(2);
  const [wash, setWash] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const keep = (t: Trip | null) => {
    setTrip(t);
    if (t) localStorage.setItem(KEY, JSON.stringify(t));
    else localStorage.removeItem(KEY);
  };

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const search = (e: FormEvent) => { e.preventDefault(); void run(async () => setPlaces(await api.places(query))); };

  const plan = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const dates = datesBetween(start, end);
      if (!dates.length || dates.at(-1) !== end) throw new Error("Trips can be 1 to 14 days, ending on or after the first day.");
      const byHand = weather !== "forecast";
      if (!byHand && !place) throw new Error("Search for where you're going first, or choose the weather yourself.");
      const [{ runs }, disliked] = await Promise.all([api.settings(), api.disliked()]);
      // A temperature chosen by hand already means what it should feel like to you.
      const days = byHand ? dates.map((day) => ({ day, temp: TYPICAL[Number(weather)], wet: false }))
        : (await api.tripWeather(place!, start, end)).map((d) => ({ ...d, temp: d.temp + runs * RUNS_DEGREES }));
      const closet = wash ? items.map((i) => ({ ...i, dirty: false, wears_since: 0 })) : items;
      keep({ days: planTrip(closet, days, formality, disliked.map((ids) => JSON.stringify(ids))).map((d) => ({ day: d.day, ids: d.outfit.map((i) => i.id), notes: d.notes })), packed: [] });
    });
  };

  if (trip) {
    const wanted = new Set(trip.days.flatMap((d) => d.ids));
    const list = TYPES.flatMap((t) => items.filter((i) => i.type === t && wanted.has(i.id)));
    const toggle = (id: number) => keep({ ...trip, packed: trip.packed.includes(id) ? trip.packed.filter((p) => p !== id) : [...trip.packed, id] });
    return (
      <>
        <header className="row"><h1>Packing list</h1><button onClick={() => confirm("Clear this list and plan another trip?") && keep(null)}>New trip</button></header>
        <p>{list.filter((i) => trip.packed.includes(i.id)).length} of {list.length} packed, for {trip.days.length} {trip.days.length === 1 ? "day" : "days"}.</p>
        <div className="packing">
          {list.map((i) => (
            <label key={i.id} className="check">
              <input type="checkbox" checked={trip.packed.includes(i.id)} onChange={() => toggle(i.id)} />
              <img src={photoUrl(i)} alt="" loading="lazy" />
              <span>{i.name}{i.dirty && <span className="muted"> Needs washing</span>}</span>
            </label>
          ))}
        </div>
        <p className="muted">Wear the bulkiest shoes and coat to travel. This doesn't include underwear, sleepwear or toiletries.</p>
        <h2>Day by day</h2>
        {trip.days.map(({ day, ids, notes }) => {
          const outfit = ids.map((id) => items.find((i) => i.id === id)).filter((i) => i !== undefined);
          return (
            <section key={day.day} className="wear">
              <h3>{pretty(day.day)} <span className="muted">Dress for {day.temp}°{day.wet ? ", wet" : ""}</span></h3>
              <div className="thumbs">{outfit.map((i) => <img key={i.id} src={photoUrl(i)} alt="" loading="lazy" />)}</div>
              <p className="muted">{outfit.length ? `${outfit.map((i) => i.name).join(", ")}.` : "No outfit."}</p>
              {notes.map((n) => <p key={n}>{n}</p>)}
            </section>
          );
        })}
      </>
    );
  }

  return (
    <>
      <header className="row"><h1>Pack for a trip</h1><a href="#/">Back</a></header>
      <p className="muted">Plans an outfit for each day and reuses pieces to keep the bag small.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <label className="spaced">Weather
        <select value={weather} onChange={(e) => setWeather(e.target.value)}>
          <option value="forecast">Use the forecast (next two weeks)</option>
          {WARMTH.map((w, n) => <option key={w} value={n}>{w}</option>)}
        </select>
      </label>
      {weather === "forecast" && (
        <>
          <form onSubmit={search}>
            <label>City<input value={query} required minLength={2} onChange={(e) => setQuery(e.target.value)} /></label>
            <button disabled={busy}>Search</button>
          </form>
          {places?.length === 0 && <p className="muted">No matches. Try just the city name.</p>}
          {places?.map((p) => <button key={`${p.name}${p.lat}${p.lon}`} className="other" onClick={() => { setPlace(p); setPlaces(null); setQuery(""); }}>{p.name}</button>)}
          <p>{place ? `Going to ${place.name}` : "No city chosen yet."}</p>
        </>
      )}
      <form onSubmit={plan}>
        <div className="fields">
          <label>First day<input type="date" required min={localDate()} value={start} onChange={(e) => { setStart(e.target.value); if (e.target.value > end) setEnd(e.target.value); }} /></label>
          <label>Last day<input type="date" required min={start} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
        </div>
        <label>Dress for
          <select value={formality} onChange={(e) => setFormality(Number(e.target.value))}>{FORMALITY.map((f, n) => <option key={f} value={n + 1}>{f}</option>)}</select>
        </label>
        <label className="check"><input type="checkbox" checked={wash} onChange={(e) => setWash(e.target.checked)} />I'll do laundry before I go</label>
        <button className="primary" disabled={busy}>{busy ? "Working…" : "Make a packing list"}</button>
      </form>
    </>
  );
}
