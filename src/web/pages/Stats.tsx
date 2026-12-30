import { useEffect, useState } from "react";
import type { Item, WearStats } from "../../shared/items";
import { daysSince } from "../../shared/rules";
import { api, localDate, photoUrl } from "../api";
import { WornNav } from "../favorites";

const LONG_AGO = 90;
const times = (n: number) => `${n} ${n === 1 ? "time" : "times"}`;

export function Stats({ items }: { items: Item[] }) {
  const [stats, setStats] = useState<WearStats | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api.stats().then(setStats).catch((err: Error) => setError(err.message)); }, []);

  const worn = items.flatMap((item) => { const s = stats?.items.find((x) => x.item_id === item.id); return s ? [{ item, ...s, ago: daysSince(s.last, localDate()) }] : []; });
  const most = [...worn].sort((a, b) => b.wears - a.wears || a.ago - b.ago).slice(0, 5);
  const longAgo = worn.filter((w) => w.ago >= LONG_AGO).sort((a, b) => b.ago - a.ago);
  const never = items.filter((i) => !worn.some((w) => w.item === i));

  const list = (title: string, rows: { item: Item; note: string }[]) => rows.length > 0 && (
    <>
      <h2>{title}</h2>
      <ul className="stats">
        {rows.map(({ item, note }) => <li key={item.id}><a href={`#/item/${item.id}`}><img src={photoUrl(item)} alt="" loading="lazy" /><span>{item.name}</span><span className="muted">{note}</span></a></li>)}
      </ul>
    </>
  );

  return (
    <>
      <h1>Stats</h1>
      <WornNav on="/stats" />
      {error && <p className="error" role="alert">{error}</p>}
      {!stats && !error && <p className="muted">Loading…</p>}
      {stats && (
        <>
          <p>{items.length} {items.length === 1 ? "item" : "items"} in your closet, {stats.outfits} {stats.outfits === 1 ? "outfit" : "outfits"} logged.</p>
          {list("Most worn", most.map((w) => ({ item: w.item, note: times(w.wears) })))}
          {list("Not worn in 3 months", longAgo.map((w) => ({ item: w.item, note: `${w.ago} days ago` })))}
          {list(`Never worn (${never.length})`, never.map((item) => ({ item, note: item.type ?? "" })))}
        </>
      )}
    </>
  );
}
