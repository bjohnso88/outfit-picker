import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";

export function Settings({ onSignOut }: { onSignOut: () => void }) {
  const [cap, setCap] = useState("");
  const [spent, setSpent] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api.settings()
      .then((s) => { setCap((s.ai_cap_cents / 100).toFixed(2)); setSpent(s.ai_spent_cents); })
      .catch((err: Error) => setError(err.message));
  }, []);

  function save(e: FormEvent) {
    e.preventDefault();
    setNotice("");
    setError("");
    api.setCap(Math.round(Number(cap) * 100)).then(() => setNotice("Saved.")).catch((err: Error) => setError(err.message));
  }

  return (
    <>
      <h1>Settings</h1>
      {error && <p className="error" role="alert">{error}</p>}
      <form onSubmit={save}>
        <h2>AI spending</h2>
        {spent !== null && <p>{spent > 0 && spent < 1 ? "Less than $0.01" : `$${(spent / 100).toFixed(2)}`} used this month.</p>}
        <label>Monthly limit, in dollars
          <input type="number" inputMode="decimal" min="0" max="100" step="0.01" required value={cap} onChange={(e) => setCap(e.target.value)} />
        </label>
        <p className="muted">At the limit, AI stops and you fill in details by hand. $0 turns AI off. The month resets at midnight UTC on the 1st.</p>
        <button className="primary" disabled={spent === null}>Save limit</button>
        {notice && <p className="notice" role="status">{notice}</p>}
      </form>
      <h2>Devices</h2>
      <p className="muted">Lost a phone? This signs out every device, including this one.</p>
      <button className="danger" onClick={() => confirm("Sign out everywhere?") && void api.logout().then(onSignOut).catch((err: Error) => setError(err.message))}>Sign out everywhere</button>
    </>
  );
}
