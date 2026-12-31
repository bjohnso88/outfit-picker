import { useState, type FormEvent } from "react";
import type { Item } from "../../shared/items";
import { api, photoUrl, prepareImage } from "../api";

const AT_ONCE = 3;

/** Something to add, and how to get its picture. */
interface Source { name: string; load: () => Promise<Blob> }

export function Add({ drafts, reload }: { drafts: Item[]; reload: () => Promise<void> }) {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [links, setLinks] = useState("");

  /** Returns the ones that weren't added. */
  async function addAll(sources: Source[]): Promise<Source[]> {
    if (!sources.length) return [];
    const found = new Set<string>();
    const failed: Source[] = [];
    setProblems([]);
    setProgress({ done: 0, total: sources.length });
    const queue = [...sources];
    const worker = async () => {
      for (let source = queue.shift(); source; source = queue.shift()) {
        try {
          const { ai_message } = await api.addPhoto(await prepareImage(await source.load(), source.name));
          if (ai_message) found.add(ai_message);
        } catch (err) {
          failed.push(source);
          found.add(`${source.name} wasn't added. ${(err as Error).message}`);
        }
        setProgress((p) => p && { ...p, done: p.done + 1 });
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    await reload();
    setProblems([...found]);
    setProgress(null);
    return failed;
  }

  async function addLinks(e: FormEvent) {
    e.preventDefault();
    const urls = [...new Set(links.split(/\s+/).filter(Boolean))];
    const failed = await addAll(urls.map((url) => ({ name: url, load: () => api.linkPicture(url) })));
    setLinks(failed.map((f) => f.name).join("\n"));
  }

  return (
    <>
      <h1>Add clothes</h1>
      <p className="muted">One item per picture. Photos, screenshots and pictures saved from a store all work, and you can pick several at once. Crop screenshots to just the item first. Each picture goes to Claude, which suggests the details.</p>
      <label className={progress ? "button primary disabled" : "button primary"}>
        {progress ? `Adding ${progress.done} of ${progress.total}…` : "Choose pictures"}
        <input type="file" accept="image/*" multiple className="visually-hidden" disabled={!!progress}
          onChange={(e) => { void addAll([...(e.target.files ?? [])].map((file) => ({ name: file.name, load: async () => file }))); e.target.value = ""; }} />
      </label>
      {progress && <p className="muted" role="status">Keep this screen open until it finishes.</p>}
      {problems.map((p) => <p key={p} className="error problem" role="alert">{p}</p>)}
      <h2>From a store link</h2>
      <form onSubmit={addLinks}>
        <label>Links, one per line
          <textarea rows={3} value={links} required placeholder="https://" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => setLinks(e.target.value)} />
        </label>
        <button disabled={!!progress || !links.trim()}>Add from links</button>
      </form>
      <p className="muted">Uses the store's main picture, so check the color on the review screen. Many big stores block this. If so, press and hold the picture on their site, save it to Photos, and choose it above.</p>
      {drafts.length > 0 && (
        <>
          <h2>Needs review</h2>
          <div className="grid">
            {drafts.map((i) => (
              <a key={i.id} className="card" href={`#/item/${i.id}`}>
                <img src={photoUrl(i)} alt="" loading="lazy" />
                <span className="name">{i.name || "Needs details"}</span>
                <span className="muted">Tap to review</span>
              </a>
            ))}
          </div>
        </>
      )}
    </>
  );
}
