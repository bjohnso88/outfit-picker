import { lazy, StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Item } from "../shared/items";
import { api, ApiError } from "./api";
import { Add } from "./pages/Add";
import { Closet } from "./pages/Closet";
import { Favorites } from "./pages/Favorites";
import { ItemEdit } from "./pages/ItemEdit";
import { Login } from "./pages/Login";
import { Pack } from "./pages/Pack";
import { Remote } from "./pages/Remote";
import { Settings } from "./pages/Settings";
import { Stats } from "./pages/Stats";
import { Today } from "./pages/Today";
import { Worn } from "./pages/Worn";
import "./styles.css";

function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => { setHash(location.hash); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash.replace(/^#/, "") || "/";
}

function App() {
  const path = useHash();
  const [items, setItems] = useState<Item[] | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    try {
      setItems(await api.items());
      setSignedOut(false);
      setError("");
    } catch (err) {
      if ((err as ApiError).status === 401) setSignedOut(true);
      else setError((err as Error).message);
    }
  }, []);
  useEffect(() => void reload(), [reload]);

  if (signedOut) return <Login onDone={reload} />;
  if (!items) {
    return <main>{error ? <><p className="error" role="alert">{error}</p><button onClick={reload}>Try again</button></> : <p className="muted">Loading…</p>}</main>;
  }

  const drafts = items.filter((i) => i.draft);
  const id = Number(/^\/item\/(\d+)$/.exec(path)?.[1]);
  const editing = items.find((i) => i.id === id);
  const tab = editing ? (editing.draft ? "/add" : "/closet") : path === "/favorites" || path === "/stats" ? "/worn" : path;

  const link = (to: string, label: string) => <a href={`#${to}`} aria-current={tab === to ? "page" : undefined}>{label}</a>;
  return (
    <>
      <main>
        {error && <p className="error" role="alert">{error}</p>}
        {editing ? <ItemEdit key={editing.id} item={editing} drafts={drafts} reload={reload} />
          : path === "/add" ? <Add drafts={drafts} reload={reload} />
          : path === "/worn" ? <Worn items={items} />
          : path === "/favorites" ? <Favorites items={items} />
          : path === "/stats" ? <Stats items={items.filter((i) => !i.draft)} />
          : path === "/settings" ? <Settings onSignOut={() => setSignedOut(true)} />
          : path === "/pack" ? <Pack items={items} />
          : path === "/mirror" ? <Remote items={items} reload={reload} />
          : path === "/closet" ? <Closet items={items.filter((i) => !i.draft)} drafts={drafts.length} reload={reload} />
          : <Today items={items} reload={reload} />}
      </main>
      <nav className="tabs" aria-label="Main">
        {link("/", "Today")}
        {link("/closet", "Closet")}
        {link("/add", drafts.length ? `Add (${drafts.length})` : "Add")}
        {link("/worn", "Worn")}
        {link("/settings", "Settings")}
      </nav>
    </>
  );
}

// The mirror is its own screen with its own token, so it never loads the app or asks for the login key.
const Mirror = lazy(() => import("./mirror/Mirror").then((m) => ({ default: m.Mirror })));
const isMirror = /^\/mirror\/?$/.test(location.pathname);

createRoot(document.getElementById("root")!).render(<StrictMode>{isMirror ? <Mirror /> : <App />}</StrictMode>);
