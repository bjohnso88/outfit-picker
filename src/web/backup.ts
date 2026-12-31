import type { Item } from "../shared/items";
import { api, localDate, photoUrl } from "./api";
import { readZip, Zip } from "./zip";

/** Built on the phone, one photo at a time, so a big closet never has to fit through the server at once. */
export async function makeBackup(onProgress: (done: number, total: number) => void): Promise<{ file: File; skipped: number }> {
  const data = await api.backup();
  const zip = new Zip();
  await zip.add("closet.json", new Blob([JSON.stringify(data, null, 2)]));
  const photos = data.items.flatMap((i: Item) => [...new Set([i.original_key, i.photo_key, i.store_key])].filter((key) => key !== null).map((key) => ({ key, name: `${i.id} ${i.name.replace(/[^\p{L}\p{N} '&-]/gu, "")}`.trim() })));
  let skipped = 0;
  for (const [n, { key, name }] of photos.entries()) {
    onProgress(n, photos.length);
    const res = await fetch(photoUrl({ photo_key: key }));
    // Deleted since the list was made. Anything else means the backup would have holes, so stop.
    if (res.status === 404) skipped++;
    else if (!res.ok) throw new Error(`Couldn't download the photos (HTTP ${res.status}). Try again.`);
    else await zip.add(`photos/${name} ${key}`, await res.blob());
  }
  return { file: new File([zip.finish()], `closet-backup-${localDate()}.zip`, { type: "application/zip" }), skipped };
}

/** The share sheet is how an app on an iPhone Home Screen saves to Files. Must run from a tap. */
export async function saveFile(file: File) {
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file] }).catch((err: Error) => { if (err.name !== "AbortError") throw err; });
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** Photos go up first and the closet last, so a dropped connection leaves the closet empty and it can be tried again. */
export async function loadBackup(file: File, onProgress: (done: number, total: number) => void) {
  if ((await api.items()).length) throw new Error("A backup can only be loaded into an empty closet, so it can't mix up what's already here.");
  const files = await readZip(file);
  const data = files.get("closet.json");
  if (!data) throw new Error("That isn't a backup from this app.");
  const photos = [...files].filter(([name]) => name.startsWith("photos/"));
  for (const [n, [name, photo]] of photos.entries()) {
    onProgress(n, photos.length);
    await api.restorePhoto(name.split(" ").at(-1)!, photo);
  }
  await api.restore(data);
}
