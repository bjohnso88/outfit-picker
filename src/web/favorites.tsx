import { useCallback, useEffect, useState } from "react";
import type { Favorite, Item } from "../shared/items";
import { COMPLETE, lookIds } from "../shared/rules";
import { api } from "./api";

export function useFavorites() {
  const [favorites, setFavorites] = useState<Favorite[] | null>(null);
  const [error, setError] = useState("");
  const run = useCallback((action: Promise<Favorite[]>) => action.then((f) => { setFavorites(f); setError(""); }).catch((err: Error) => setError(err.message)), []);
  const refresh = useCallback(() => run(api.favorites()), [run]);
  useEffect(() => void refresh(), [refresh]);
  return { favorites, error, run, refresh };
}

/** Saves an outfit, or takes it off the list. Hidden for anything that isn't a whole outfit. */
export function FavoriteButton({ outfit, favorites, run }: { outfit: Item[] } & Pick<ReturnType<typeof useFavorites>, "favorites" | "run">) {
  if (!favorites || !COMPLETE.every((t) => outfit.some((i) => i.type === t))) return null;
  const saved = favorites.find((f) => f.item_ids.join() === lookIds(outfit).join());
  return (
    <button aria-pressed={!!saved} onClick={() => run(saved ? api.removeFavorite(saved.id) : api.addFavorite(outfit.map((i) => i.id)))}>
      {saved ? "★ Favorite" : "☆ Save to favorites"}
    </button>
  );
}

/** Moves between the three history screens, which share one tab. */
export function WornNav({ on }: { on: "/worn" | "/favorites" | "/stats" }) {
  const link = (to: typeof on, label: string) => <a className="button chip" href={`#${to}`} aria-current={to === on ? "page" : undefined}>{label}</a>;
  return <nav className="chips" aria-label="History">{link("/worn", "History")}{link("/favorites", "Favorites")}{link("/stats", "Stats")}</nav>;
}
