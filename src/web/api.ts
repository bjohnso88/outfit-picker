import type { Item, ItemFields, Settings, Wear } from "../shared/items";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Couldn't reach the server. Check your connection.");
  }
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
  saveItem: (id: number, fields: ItemFields) => request<Item>(`/items/${id}`, "PUT", fields),
  deleteItem: (id: number) => request<void>(`/items/${id}`, "DELETE"),
  washed: (ids: number[]) => request<void>("/items/washed", "POST", { ids }),
  wears: () => request<Wear[]>("/wears"),
  wore: (worn_on: string, item_ids: number[]) => request<{ dirty_ids: number[] }>("/wears", "POST", { worn_on, item_ids }),
  deleteWear: (id: number) => request<void>(`/wears/${id}`, "DELETE"),
  settings: () => request<Settings>("/settings"),
  setCap: (ai_cap_cents: number) => request<void>("/settings", "PUT", { ai_cap_cents }),
};

export const photoUrl = (item: Item) => `/api/photos/${item.photo_key}`;

/** Local calendar date (YYYY-MM-DD), not UTC: logging at 9 pm counts for today. */
export function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Shrinks and re-encodes on the phone, which also strips the photo's GPS location. Never falls back to the original. */
export async function prepareImage(file: File): Promise<Blob> {
  const failed = new Error(`Couldn't read ${file.name}. Try a different photo.`);
  const bmp = await createImageBitmap(file).catch(() => { throw failed; });
  const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(failed)), "image/jpeg", 0.85));
}
