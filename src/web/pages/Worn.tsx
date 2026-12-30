import { useCallback, useEffect, useState } from "react";
import type { Item, Wear } from "../../shared/items";
import { api, photoUrl } from "../api";
import { FavoriteButton, useFavorites, WornNav } from "../favorites";

const pretty = (date: string) => new Date(`${date}T12:00`).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });

export function Worn({ items }: { items: Item[] }) {
  const [wears, setWears] = useState<Wear[] | null>(null);
  const [error, setError] = useState("");
  const fav = useFavorites();
  const load = useCallback(() => api.wears().then(setWears).catch((err: Error) => setError(err.message)), []);
  useEffect(() => void load(), [load]);

  const remove = (id: number) => {
    if (confirm("Remove this from your history? Laundry stays as it is.")) api.deleteWear(id).then(load).catch((err: Error) => setError(err.message));
  };

  return (
    <>
      <h1>Worn</h1>
      <WornNav on="/worn" />
      {(error || fav.error) && <p className="error" role="alert">{error || fav.error}</p>}
      {!wears && !error && <p className="muted">Loading…</p>}
      {wears?.length === 0 && <p className="muted">Nothing logged yet. In Closet, tap Select, choose what you wore, then tap "I wore this".</p>}
      {wears?.map((w) => {
        const worn = items.filter((i) => w.item_ids.includes(i.id));
        return (
          <section key={w.id} className="wear">
            <header className="row"><h2>{pretty(w.worn_on)}</h2><button className="danger" onClick={() => remove(w.id)}>Remove</button></header>
            <div className="thumbs">{worn.map((i) => <img key={i.id} src={photoUrl(i)} alt={i.name} loading="lazy" />)}</div>
            <p className="muted">{worn.map((i) => i.name).join(", ")}</p>
            <FavoriteButton outfit={worn} favorites={fav.favorites} run={fav.run} />
          </section>
        );
      })}
    </>
  );
}
