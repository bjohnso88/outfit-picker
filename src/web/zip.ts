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
