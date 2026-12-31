import type { Command, Mirrors } from "../shared/commands";
import type { Favorite, Item, ItemFields, Settings, Wear, WearStats } from "../shared/items";
import type { Place, Today, TripDay } from "../shared/picks";
import type { Backup, Favorite, Item, ItemFields, Settings, Wear, WearStats } from "../shared/items";
import type { Place, Today } from "../shared/picks";

export interface PickInput {
  locked: number[];
  formality?: number;
  fresh?: boolean;
  weather?: { temp: number; wet: boolean } | null;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function send(path: string, method: string, body?: unknown): Promise<Response> {
  try {
    return await fetch(`/api${path}`, {
      method,
      body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Couldn't reach the server. Check your connection.");
  }
}

async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await send(path, method, body);
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null) as (T & { message?: string }) | null;
  if (!res.ok || !data) throw new ApiError(res.status, data?.message ?? `Something went wrong (HTTP ${res.status}).`);
  return data;
}

export const api = {
  login: (key: string) => request<void>("/login", "POST", { key }),
  logout: () => request<void>("/logout", "POST"),
  items: () => request<Item[]>("/items"),
  addPhoto: (photo: Blob) => request<{ item: Item; ai_message: string | null }>("/items", "POST", photo),
  linkPicture: async (url: string) => {
    const res = await send("/items/link", "POST", { url });
    if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => null) as { message?: string } | null)?.message ?? `Something went wrong (HTTP ${res.status}).`);
    return res.blob();
  },
  saveItem: (id: number, fields: ItemFields) => request<Item>(`/items/${id}`, "PUT", fields),
  makePicture: (id: number) => request<Item>(`/items/${id}/picture`, "POST"),
  choosePicture: (id: number, key: string) => request<Item>(`/items/${id}/picture`, "PUT", { key }),
  deleteItem: (id: number) => request<void>(`/items/${id}`, "DELETE"),
  washed: (ids: number[]) => request<void>("/items/washed", "POST", { ids }),
  needsWash: (id: number) => request<void>("/items/dirty", "POST", { ids: [id] }),
  favorites: () => request<Favorite[]>("/favorites"),
  addFavorite: (item_ids: number[]) => request<Favorite[]>("/favorites", "POST", { item_ids }),
  removeFavorite: (id: number) => request<Favorite[]>(`/favorites/${id}`, "DELETE"),
  disliked: () => request<number[][]>("/favorites/disliked"),
  allowLook: (item_ids: number[]) => request<void>("/favorites/allow", "POST", { item_ids }),
  stats: () => request<WearStats>("/wears/stats"),
  wears: () => request<Wear[]>("/wears"),
  wore: (worn_on: string, item_ids: number[]) => request<{ dirty_ids: number[] }>("/wears", "POST", { worn_on, item_ids }),
  deleteWear: (id: number) => request<void>(`/wears/${id}`, "DELETE"),
  backup: () => request<Backup>("/backup"),
  restorePhoto: (key: string, photo: Blob) => request<void>(`/backup/photos/${encodeURIComponent(key)}`, "PUT", photo),
  restore: (data: Blob) => request<void>("/backup", "POST", data),
  settings: () => request<Settings>("/settings"),
  saveSettings: (change: Partial<Pick<Settings, "ai_cap_cents" | "style" | "runs" | "push_time">> & { place?: Place }) => request<void>("/settings", "PUT", change),
  places: (q: string) => request<Place[]>(`/settings/places?q=${encodeURIComponent(q)}`),
  makeCalendarKey: () => request<{ token: string }>("/settings/calendar", "POST"),
  removeCalendarKey: () => request<void>("/settings/calendar", "DELETE"),
  tripWeather: (place: Place, start: string, end: string) => request<TripDay[]>("/settings/trip-weather", "POST", { place, start, end }),
  savePush: (sub: PushSubscriptionJSON) => request<void>("/settings/push", "POST", sub),
  testPush: () => request<{ sent: number }>("/settings/push/test", "POST"),
  today: () => request<Today>(`/today?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`),
  pick: (input: PickInput) => request<Today>("/today/pick", "POST", input),
  command: (command: Command) => request<Today>("/today/command", "POST", command),
  mirrors: () => request<Mirrors>("/mirrors"),
  pairMirror: (code: string) => request<void>("/mirrors", "POST", { code }),
  removeMirror: (id: string) => request<void>(`/mirrors/${id}`, "DELETE"),
  addEvent: (title: string, start: string | null) => request<Today>("/today/events", "POST", { title, start }),
  removeEvent: (id: number) => request<Today>(`/today/events/${id}`, "DELETE"),
};

export const photoUrl = (item: Pick<Item, "photo_key">) => `/api/photos/${item.photo_key}`;

/** Local calendar date (YYYY-MM-DD), not UTC: logging at 9 pm counts for today. */
export function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** "18:30" in the phone's own style, like 6:30 PM. */
export const prettyTime = (t: string) => new Date(`2000-01-01T${t}`).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** Shrinks and re-encodes on the phone, which also strips the photo's GPS location. Never falls back to the original. */
export async function prepareImage(file: Blob, name: string): Promise<Blob> {
  const failed = new Error(`Couldn't read ${name}. Try a different picture.`);
  const bmp = await createImageBitmap(file).catch(() => { throw failed; });
  const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const draw = canvas.getContext("2d")!;
  draw.fillStyle = "#fff"; // store pictures are often see-through, which would turn black
  draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(failed)), "image/jpeg", 0.85));
}
