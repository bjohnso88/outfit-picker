// Finds the product picture behind a store link. Only ever fetches what the owner pasted, with no cookies or login.
export class LinkError extends Error {}

const MAX_PAGE = 4_000_000;
const MAX_IMAGE = 12_000_000;
const SCREENSHOT = "Save the picture or take a screenshot, and add that instead.";

/** Public web addresses only: no IP addresses, local names, ports or passwords. */
export function publicUrl(text: string, base?: string): URL | null {
  const url = URL.parse(text.trim(), base);
  if (!url || !/^https?:$/.test(url.protocol) || url.port || url.username || url.password) return null;
  return /^([a-z0-9-]+\.)+[a-z][a-z0-9-]*$/i.test(url.hostname) && !/\.(local|localhost|internal|test|home|lan)$/i.test(url.hostname) ? url : null;
}

/** Follows redirects by hand so each stop gets the same check. */
async function open(start: URL, accept: string): Promise<{ res: Response; url: URL }> {
  let url = start;
  for (let hop = 0; hop < 6; hop++) {
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(12_000), headers: { Accept: accept, "User-Agent": "OutfitPicker/1.0 (link preview)" } })
      .catch(() => { throw new LinkError(`Couldn't open that page. ${SCREENSHOT}`); });
    const next = res.status >= 300 && res.status < 400 && res.headers.get("Location");
    if (!next) {
      if (res.ok) return { res, url };
      if (res.status === 429) throw new LinkError(`That store is turning apps away right now. Try again in a minute. Or: ${SCREENSHOT}`);
      throw new LinkError(res.status === 404 || res.status === 410 ? "That page doesn't exist anymore." : `That store doesn't let apps open its pages. ${SCREENSHOT}`);
    }
    const to = publicUrl(next, url.href);
    if (!to) break;
    url = to;
  }
  throw new LinkError(`Couldn't open that page. ${SCREENSHOT}`);
}

/** Stops reading at the limit instead of trusting the size a site claims. */
async function read(res: Response, max: number): Promise<Uint8Array | null> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > max) return null;
    chunks.push(chunk);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

const isImage = (res: Response) => /^image\/(jpeg|png|webp|avif|gif)\b/i.test(res.headers.get("Content-Type") ?? "");

/** The picture a store offers for link previews, which is nearly always the product. */
async function previewImage(html: Uint8Array): Promise<string | null> {
  const found: (string | null)[] = [null, null, null];
  const take = (rank: number, attr: string) => ({ element(el: Element) { found[rank] ??= el.getAttribute(attr)?.trim() || null; } });
  await new HTMLRewriter()
    .on('meta[property="og:image"], meta[property="og:image:secure_url"], meta[name="og:image"]', take(0, "content"))
    .on('meta[name="twitter:image"], meta[property="twitter:image"], meta[name="twitter:image:src"]', take(1, "content"))
    .on('link[rel="image_src"]', take(2, "href"))
    .transform(new Response(html as BodyInit)).arrayBuffer();
  // Attributes come back as written, so undo the one entity that breaks addresses.
  return found.find((f) => f)?.replaceAll("&amp;", "&") ?? null;
}

export async function pictureFrom(link: string): Promise<{ bytes: Uint8Array; type: string }> {
  const start = publicUrl(link);
  if (!start) throw new LinkError("That doesn't look like a web link. Copy the full address, starting with https://.");
  let { res, url } = await open(start, "text/html,image/*;q=0.9");
  if (!isImage(res)) {
    const html = await read(res, MAX_PAGE);
    const image = html && await previewImage(html);
    const at = image ? publicUrl(image, url.href) : null;
    if (!at) throw new LinkError(`Couldn't find a picture on that page. ${SCREENSHOT}`);
    ({ res, url } = await open(at, "image/*"));
    if (!isImage(res)) throw new LinkError(`Couldn't find a picture on that page. ${SCREENSHOT}`);
  }
  const bytes = await read(res, MAX_IMAGE);
  if (!bytes) throw new LinkError(`That picture is too big. ${SCREENSHOT}`);
  return { bytes, type: res.headers.get("Content-Type")!.split(";")[0] };
}
