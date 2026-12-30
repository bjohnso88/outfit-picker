import { useState } from "react";
import type { Item } from "../../shared/items";
import { api, photoUrl, prepareImage } from "../api";

const AT_ONCE = 3;

export function Add({ drafts, reload }: { drafts: Item[]; reload: () => Promise<void> }) {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);

  async function addAll(files: File[]) {
    if (!files.length) return;
    const found = new Set<string>();
    setProblems([]);
    setProgress({ done: 0, total: files.length });
    const queue = [...files];
    const worker = async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        try {
          const { item, ai_message } = await api.addPhoto(await prepareImage(file));
          if (ai_message) found.add(ai_message);
          // The photo is already saved, so a failed picture only loses the picture.
          await api.makePicture(item.id).catch((err: Error) => found.add(err.message));
        } catch (err) {
          found.add(`${file.name} wasn't added. ${(err as Error).message}`);
        }
        setProgress((p) => p && { ...p, done: p.done + 1 });
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    await reload();
    setProblems([...found]);
    setProgress(null);
  }

  return (
    <>
      <h1>Add clothes</h1>
      <p className="muted">One item per photo, laid flat or on a hanger. Pick as many photos as you like. Each one goes to Claude, which suggests the details, and to Google's Gemini, which makes a clean store-style picture for about 4 cents.</p>
      <label className={progress ? "button primary disabled" : "button primary"}>
        {progress ? `Adding ${progress.done} of ${progress.total}…` : "Choose photos"}
        <input type="file" accept="image/*" multiple className="visually-hidden" disabled={!!progress}
          onChange={(e) => { void addAll([...(e.target.files ?? [])]); e.target.value = ""; }} />
      </label>
      {progress && <p className="muted" role="status">Keep this screen open until it finishes.</p>}
      {problems.map((p) => <p key={p} className="error" role="alert">{p}</p>)}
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
