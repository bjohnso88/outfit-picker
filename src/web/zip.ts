// Makes a plain zip with no compression, since photos are already compressed.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (const b of bytes) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

/** Fields as [value, bytes], little-endian. */
function pack(fields: [number, 2 | 4][]): Uint8Array<ArrayBuffer> {
  const out = new DataView(new ArrayBuffer(fields.reduce((n, [, size]) => n + size, 0)));
  let at = 0;
  for (const [value, size] of fields) {
    if (size === 2) out.setUint16(at, value, true);
    else out.setUint32(at, value, true);
    at += size;
  }
  return new Uint8Array(out.buffer);
}

/** shortcut: no zip64, so it's limited to 4 GB and 65,535 files, far more than a closet. */
export class Zip {
  #parts: (Blob | Uint8Array<ArrayBuffer>)[] = [];
  #index: (Blob | Uint8Array<ArrayBuffer>)[] = [];
  #size = 0;
  #count = 0;

  async add(name: string, content: Blob) {
    const path = new TextEncoder().encode(name);
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    // Version 2.0, UTF-8 names, stored as is.
    const shared: [number, 2 | 4][] = [
      [20, 2], [0x0800, 2], [0, 2], [time, 2], [date, 2], [crc32(new Uint8Array(await content.arrayBuffer())), 4], [content.size, 4], [content.size, 4], [path.length, 2], [0, 2],
    ];
    this.#index.push(pack([[0x02014b50, 4], [20, 2], ...shared, [0, 2], [0, 2], [0, 2], [0, 4], [this.#size, 4]]), path);
    this.#parts.push(pack([[0x04034b50, 4], ...shared]), path, content);
    this.#size += 30 + path.length + content.size;
    this.#count++;
  }

  finish(): Blob {
    const index = new Blob(this.#index);
    return new Blob([...this.#parts, index, pack([[0x06054b50, 4], [0, 2], [0, 2], [this.#count, 2], [this.#count, 2], [index.size, 4], [this.#size, 4], [0, 2]])], { type: "application/zip" });
  }
}

/** Reads a zip made by the class above. Anything compressed or damaged is refused. */
export async function readZip(file: Blob): Promise<Map<string, Blob>> {
  const bad = () => new Error("That isn't a backup from this app, or it's damaged.");
  const view = async (from: number, to: number) => {
    if (from < 0 || to > file.size) throw bad();
    return new DataView(await file.slice(from, to).arrayBuffer());
  };
  const end = await view(file.size - 22, file.size);
  if (end.getUint32(0, true) !== 0x06054b50) throw bad();
  const start = end.getUint32(16, true);
  const index = await view(start, start + end.getUint32(12, true));
  const files = new Map<string, Blob>();
  for (let at = 0, n = end.getUint16(10, true); n > 0; n--) {
    if (at + 46 > index.byteLength || index.getUint32(at, true) !== 0x02014b50 || index.getUint16(at + 10, true) !== 0) throw bad();
    const [crc, size, nameLength, from] = [index.getUint32(at + 16, true), index.getUint32(at + 24, true), index.getUint16(at + 28, true), index.getUint32(at + 42, true)];
    if (at + 46 + nameLength > index.byteLength) throw bad();
    const name = new TextDecoder().decode(new Uint8Array(index.buffer, at + 46, nameLength));
    const data = from + 30 + nameLength;
    const bytes = new Uint8Array((await view(data, data + size)).buffer);
    if (crc32(bytes) !== crc) throw bad();
    files.set(name, file.slice(data, data + size));
    at += 46 + nameLength;
  }
  return files;
}
