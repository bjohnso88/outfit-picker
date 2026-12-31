import { useCallback, useEffect, useState } from "react";
import type { Item } from "../../shared/items";
import { api, photoUrl } from "../api";
import { useFavorites, WornNav } from "../favorites";

export function Favorites({ items }: { items: Item[] }) {
  const { favorites, error, run } = useFavorites();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [disliked, setDisliked] = useState<number[][]>([]);
  const loadDisliked = useCallback(() => api.disliked().then(setDisliked).catch((err: Error) => setProblem(err.message)), []);
  useEffect(() => void loadDisliked(), [loadDisliked]);

  async function wear(ids: number[]) {
    setBusy(true);
    setProblem("");
    try {
      await api.pick({ locked: ids });
      location.hash = "/";
    } catch (err) {
      setProblem((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Favorites</h1>
      <WornNav on="/favorites" />
      {(error || problem) && <p className="error" role="alert">{error || problem}</p>}
      {!favorites && !error && <p className="muted">Loading…</p>}
      {favorites?.length === 0 && <p className="muted">Nothing saved yet. On Today, tap "Save to favorites" under an outfit you like.</p>}
      {favorites && favorites.length > 0 && <p className="muted">These come back in your daily picks when they're clean and suit the weather and your plans. The coat and socks are chosen on the day.</p>}
      {favorites?.map((f) => {
        const outfit = items.filter((i) => f.item_ids.includes(i.id));
        const dirty = outfit.filter((i) => i.dirty);
        return (
          <section key={f.id} className="wear">
            <div className="thumbs">{outfit.map((i) => <img key={i.id} src={photoUrl(i)} alt="" loading="lazy" />)}</div>
            <p>{outfit.map((i) => i.name).join(", ")}</p>
            {dirty.length > 0 && <p className="muted">Needs washing: {dirty.map((i) => i.name).join(", ")}</p>}
            <div className="row">
              <button disabled={busy || dirty.length > 0} onClick={() => wear(f.item_ids)}>Wear today</button>
              <button className="danger" disabled={busy} onClick={() => confirm("Remove this from your favorites?") && void run(api.removeFavorite(f.id))}>Remove</button>
            </div>
          </section>
        );
      })}
      {disliked.length > 0 && (
        <>
          <h2>Never suggested ({disliked.length})</h2>
          <p className="muted">You said these don't go together.</p>
          {disliked.map((ids) => {
            const outfit = items.filter((i) => ids.includes(i.id));
            return (
              <section key={ids.join()} className="wear">
                <div className="thumbs">{outfit.map((i) => <img key={i.id} src={photoUrl(i)} alt="" loading="lazy" />)}</div>
                <p>{outfit.map((i) => i.name).join(", ")}</p>
                <button onClick={() => { setProblem(""); api.allowLook(ids).then(loadDisliked).catch((err: Error) => setProblem(err.message)); }}>Allow again</button>
              </section>
            );
          })}
        </>
      )}
    </>
  );
}
