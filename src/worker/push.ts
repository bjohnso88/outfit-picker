// Web Push with no libraries: VAPID (ES256 JWT) + aes128gcm payload encryption (RFC 8291). Ported from Dump.
const te = new TextEncoder();

const enc = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const dec = (str: string) => Uint8Array.from(atob(str.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

export interface Sub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

async function vapidHeader(endpoint: string, env: Env) {
  const pub = dec(env.VAPID_PUBLIC_KEY);
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", d: env.VAPID_PRIVATE_KEY, x: enc(pub.slice(1, 33)), y: enc(pub.slice(33, 65)) },
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = enc(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = enc(te.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://outfitpicker.bixjohnson.com" })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, te.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${enc(sig)}, k=${env.VAPID_PUBLIC_KEY}`;
}

export async function encrypt(sub: Sub, text: string) {
  const uaPub = dec(sub.keys.p256dh);
  const as = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const asPub = new Uint8Array((await crypto.subtle.exportKey("raw", as.publicKey)) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm, as.privateKey, 256));

  const ikm = await hkdf(dec(sub.keys.auth), shared, concat(te.encode("WebPush: info\0"), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, concat(te.encode(text), new Uint8Array([2]))));
  return concat(salt, new Uint8Array([0, 0, 0x10, 0]), new Uint8Array([asPub.length]), asPub, ct);
}

/** Sends to every saved device and forgets the ones that are gone. Returns how many accepted it. */
export async function sendToAll(env: Env, msg: { title: string; body: string }): Promise<number> {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return 0;
  const { results } = await env.DB.prepare("SELECT endpoint, json FROM subs").all<{ endpoint: string; json: string }>();
  let sent = 0;
  for (const row of results) {
    try {
      const res = await fetch(row.endpoint, {
        method: "POST",
        headers: { Authorization: await vapidHeader(row.endpoint, env), TTL: "14400", Urgency: "normal", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream" },
        body: await encrypt(JSON.parse(row.json), JSON.stringify(msg)),
      });
      if (res.ok) sent++;
      else console.error(`Push refused by ${new URL(row.endpoint).host}: ${res.status} ${(await res.text()).slice(0, 200)}`);
      if (res.status === 404 || res.status === 410) await env.DB.prepare("DELETE FROM subs WHERE endpoint = ?").bind(row.endpoint).run();
    } catch (err) {
      console.error("Push failed:", err);
    }
  }
  return sent;
}
