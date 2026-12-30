import { useState, type FormEvent } from "react";
import { api } from "../api";

export function Login({ onDone }: { onDone: () => Promise<void> }) {
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.login(key);
      await onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <h1>Outfit Picker</h1>
      <p className="muted">This closet is private.</p>
      <form onSubmit={submit}>
        <label>Login key
          <input type="password" autoComplete="current-password" value={key} onChange={(e) => setKey(e.target.value)} required />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy || !key.trim()}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
      <p><a href="/demo/">Try the demo with a made-up closet</a></p>
    </main>
  );
}
