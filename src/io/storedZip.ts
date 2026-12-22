/**
 * A zip file put together from finished Blobs, for files too big to hold in memory twice. The entries
 * are stored, not compressed (audio hardly shrinks), so the zip is only a list of the Blobs with small
 * headers between them: nothing is copied, and the browser may keep the Blobs on disk. Entries stay
 * under 4 GB in all (no ZIP64).
 */

const TABLE = /* @__PURE__ */ (() => {
  // Four tables: four bytes at a time.
  const t = new Uint32Array(1024);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  for (let n = 256; n < 1024; n++) t[n] = (t[n - 256] >>> 8) ^ t[t[n - 256] & 255];
  return t;
})();

/** The CRC-32 of `data`, carrying on from the CRC of what came before it. */
export function crc32(data: Uint8Array, before = 0): number {
  let c = ~before;
  const fours = data.length - (data.length % 4);
  let i = 0;
  for (; i < fours; i += 4) {
    c ^= data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24);
    c = TABLE[768 + (c & 255)] ^ TABLE[512 + ((c >>> 8) & 255)] ^ TABLE[256 + ((c >>> 16) & 255)] ^ TABLE[c >>> 24];
  }
  for (; i < data.length; i++) c = TABLE[(c ^ data[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

export interface StoredFile {
  name: string;
  data: Blob;
  /** crc32() of the whole of `data`. */
  crc: number;
}

/** The date and time as zip files keep them (local time, to two seconds, from 1980). */
function dosTime(d: Date): number {
  return (((Math.max(1980, d.getFullYear()) - 1980) << 25) | ((d.getMonth() + 1) << 21) | (d.getDate() << 16) | (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) >>> 0;
}

export function storedZip(files: StoredFile[], when = new Date()): Blob {
  const time = dosTime(when);
  const parts: BlobPart[] = [];
  const directory: BlobPart[] = [];
  let at = 0;
  let directorySize = 0;
  for (const { name, data, crc } of files) {
    const bytes = new Uint8Array(new TextEncoder().encode(name));
    // What a file's own header and its entry in the directory share.
    const about = (view: DataView, o: number) => {
      view.setUint16(o, 20, true); // needs zip 2.0
      view.setUint16(o + 2, 0x800, true); // the name is UTF-8
      view.setUint32(o + 6, time, true); // after the method, 0: stored
      view.setUint32(o + 10, crc, true);
      view.setUint32(o + 14, data.size, true);
      view.setUint32(o + 18, data.size, true);
      view.setUint16(o + 22, bytes.length, true);
    };
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    about(local, 4);
    parts.push(local, bytes, data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    about(entry, 6);
    entry.setUint32(42, at, true);
    directory.push(entry, bytes);
    at += 30 + bytes.length + data.size;
    directorySize += 46 + bytes.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, at, true);
  return new Blob([...parts, ...directory, end], { type: 'application/zip' });
}
