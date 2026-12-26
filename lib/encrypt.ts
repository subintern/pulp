// PDF encryption — Standard Security Handler, revision 3 (128-bit RC4).
// pdf-lib cannot encrypt, so this implements the handler by hand on top of
// pdf-lib's object model: MD5 + RC4 in plain JS, then an /Encrypt dict is
// registered in the trailer. Ported from the reference site's pdf-utils
// bundle (logic identical, re-expressed in TypeScript).
//
// RC4-128 is what the PDF spec's R3 handler uses; it deters casual opening,
// not a determined attacker. Fine for the "password my PDF" use case.

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFRawStream,
  PDFString,
} from "pdf-lib";

// --- md5 (RFC 1321) over Uint8Array ---------------------------------------

const S_TABLE = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5,
  9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11,
  16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10,
  15, 21,
];

const K_TABLE = new Uint32Array([
  3614090360, 3905402710, 606105819, 3250441966, 4118548399, 1200080426,
  2821735955, 4249261313, 1770035416, 2336552879, 4294925233, 2304563134,
  1804603682, 4254626195, 2792965006, 1236535329, 4129170786, 3225465664,
  643717713, 3921069994, 3593408605, 38016083, 3634488961, 3889429448,
  568446438, 3275163606, 4107603335, 1163531501, 2850285829, 4243563512,
  1735328473, 2368359562, 4294588738, 2272392833, 1839030562, 4259657740,
  2763975236, 1272893353, 4139469664, 3200236656, 681279174, 3936430074,
  3572445317, 76029189, 3654602809, 3873151461, 530742520, 3299628645,
  4096336452, 1126891415, 2878612391, 4237533241, 1700485571, 2399980690,
  4293915773, 2240044497, 1873313359, 4264355552, 2734768916, 1309151649,
  4149444226, 3174756917, 718787259, 3951481745,
]);

export function md5(input: string | Uint8Array): Uint8Array {
  const data = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let a0 = 1732584193;
  let b0 = 4023233417;
  let c0 = 2562383102;
  let d0 = 271733878;

  const len = data.length;
  const bitLen = len * 8;
  const padded = (len + 9 + 63) & -64;
  const buf = new Uint8Array(padded);
  buf.set(data);
  buf[len] = 128;
  const dv = new DataView(buf.buffer);
  dv.setUint32(padded - 8, bitLen, true);
  dv.setUint32(padded - 4, 0, true);

  for (let off = 0; off < padded; off += 64) {
    const M = new Uint32Array(buf.buffer, off, 16);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number, g: number;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K_TABLE[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      B = (B + ((F << S_TABLE[i]) | (F >>> (32 - S_TABLE[i])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, a0, true);
  ov.setUint32(4, b0, true);
  ov.setUint32(8, c0, true);
  ov.setUint32(12, d0, true);
  return out;
}

// --- RC4 -------------------------------------------------------------------

export class RC4 {
  private s = new Uint8Array(256);
  private i = 0;
  private j = 0;

  constructor(key: Uint8Array) {
    for (let n = 0; n < 256; n++) this.s[n] = n;
    let t = 0;
    for (let n = 0; n < 256; n++) {
      t = (t + this.s[n] + key[n % key.length]) & 255;
      [this.s[n], this.s[t]] = [this.s[t], this.s[n]];
    }
  }

  process(data: Uint8Array): Uint8Array {
    const out = new Uint8Array(data.length);
    for (let n = 0; n < data.length; n++) {
      this.i = (this.i + 1) & 255;
      this.j = (this.j + this.s[this.i]) & 255;
      [this.s[this.i], this.s[this.j]] = [this.s[this.j], this.s[this.i]];
      out[n] = data[n] ^ this.s[(this.s[this.i] + this.s[this.j]) & 255];
    }
    return out;
  }
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// --- PDF standard security handler (Algorithm 3.2/3.3/3.4, R3) -------------

// The spec's 32-byte password padding string.
const PAD = new Uint8Array([
  40, 191, 78, 94, 78, 117, 138, 65, 100, 0, 78, 86, 255, 250, 1, 8, 46, 46,
  0, 182, 208, 104, 62, 128, 47, 12, 169, 254, 100, 83, 105, 122,
]);

function padPassword(pw: string): Uint8Array {
  const bytes = new TextEncoder().encode(pw);
  const out = new Uint8Array(32);
  if (bytes.length >= 32) {
    out.set(bytes.slice(0, 32));
  } else {
    out.set(bytes);
    out.set(PAD.slice(0, 32 - bytes.length), bytes.length);
  }
  return out;
}

function computeEncryptionKey(
  userPw: string,
  ownerKey: Uint8Array,
  permissions: number,
  idBytes: Uint8Array
): Uint8Array {
  const padded = padPassword(userPw);
  const input = new Uint8Array(padded.length + ownerKey.length + 4 + idBytes.length);
  let o = 0;
  input.set(padded, o); o += padded.length;
  input.set(ownerKey, o); o += ownerKey.length;
  input[o++] = permissions & 255;
  input[o++] = (permissions >> 8) & 255;
  input[o++] = (permissions >> 16) & 255;
  input[o++] = (permissions >> 24) & 255;
  input.set(idBytes, o);
  let key = md5(input);
  for (let i = 0; i < 50; i++) key = md5(key.slice(0, 16));
  return key.slice(0, 16);
}

function computeOwnerKey(ownerPw: string | null, userPw: string): Uint8Array {
  const padded = padPassword(ownerPw || userPw);
  let key = md5(padded);
  for (let i = 0; i < 50; i++) key = md5(key);
  const userPadded = padPassword(userPw);
  let value: Uint8Array = new Uint8Array(userPadded);
  for (let i = 0; i < 20; i++) {
    const iterKey = new Uint8Array(key.length);
    for (let k = 0; k < key.length; k++) iterKey[k] = key[k] ^ i;
    value = new RC4(iterKey.slice(0, 16)).process(value);
  }
  return value;
}

function computeUserKey(key: Uint8Array, idBytes: Uint8Array): Uint8Array {
  const input = new Uint8Array(PAD.length + idBytes.length);
  input.set(PAD);
  input.set(idBytes, PAD.length);
  const digest = md5(input);
  let value = new RC4(key).process(digest);
  for (let i = 1; i <= 19; i++) {
    const iterKey = new Uint8Array(key.length);
    for (let k = 0; k < key.length; k++) iterKey[k] = key[k] ^ i;
    value = new RC4(iterKey).process(value);
  }
  const out = new Uint8Array(32);
  out.set(value);
  out.set(new Uint8Array(16), 16);
  return out;
}

function encryptObject(
  data: Uint8Array,
  objNum: number,
  gen: number,
  key: Uint8Array
): Uint8Array {
  const extended = new Uint8Array(key.length + 5);
  extended.set(key);
  extended[key.length] = objNum & 255;
  extended[key.length + 1] = (objNum >> 8) & 255;
  extended[key.length + 2] = (objNum >> 16) & 255;
  extended[key.length + 3] = gen & 255;
  extended[key.length + 4] = (gen >> 8) & 255;
  const objKey = md5(extended);
  return new RC4(objKey.slice(0, Math.min(key.length + 5, 16))).process(data);
}

/** pdf-lib keeps the spaces and line breaks a hex string may have, and would read them as digits. */
function stringBytes(s: PDFString | PDFHexString): Uint8Array {
  return (s instanceof PDFHexString ? PDFHexString.of(s.asString().replace(/[^\da-f]/gi, "")) : s).asBytes();
}

function encryptStringsInObject(
  obj: PDFObject,
  objNum: number,
  gen: number,
  key: Uint8Array
): PDFObject {
  // Ciphertext is arbitrary bytes. Hex digits inside a literal (...) string
  // would decrypt as twice as many bytes, corrupting titles and form values.
  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    return PDFHexString.of(bytesToHex(encryptObject(stringBytes(obj), objNum, gen, key)));
  }
  if (obj instanceof PDFDict) {
    const signature = obj.has(PDFName.of("ByteRange"));
    for (const [name, value] of obj.entries()) {
      if (signature && name === PDFName.of("Contents")) continue; // the standard leaves these bytes as they are
      const encrypted = encryptStringsInObject(value, objNum, gen, key);
      if (encrypted !== value) obj.set(name, encrypted);
    }
  } else if (obj instanceof PDFArray) {
    for (let i = 0; i < obj.size(); i++) {
      const value = obj.get(i);
      const encrypted = encryptStringsInObject(value, objNum, gen, key);
      if (encrypted !== value) obj.set(i, encrypted);
    }
  }
  return obj;
}

export async function encryptPdf(
  bytes: Uint8Array,
  userPassword: string,
  ownerPassword: string | null = null
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, {
    updateMetadata: false,
  });
  const context = doc.context;
  const trailer = context.trailerInfo as { ID?: unknown; Encrypt?: unknown };

  // Reuse the document ID if present, else mint one — it salts the key.
  let idBytes: Uint8Array;
  const first = trailer.ID instanceof PDFArray ? trailer.ID.get(0) : null;
  if (first instanceof PDFString || first instanceof PDFHexString) {
    idBytes = stringBytes(first);
  } else {
    idBytes = new Uint8Array(16);
    crypto.getRandomValues(idBytes);
    const idHex = PDFHexString.of(bytesToHex(idBytes));
    trailer.ID = context.obj([idHex, PDFHexString.of(bytesToHex(idBytes))]);
  }

  const permissions = 4294967292; // all bits set except reserved — full access once opened
  const ownerKey = computeOwnerKey(ownerPassword, userPassword);
  const key = computeEncryptionKey(userPassword, ownerKey, permissions, idBytes);
  const userKey = computeUserKey(key, idBytes);

  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    const objNum = ref.objectNumber;
    const gen = ref.generationNumber || 0;
    if (obj instanceof PDFDict) {
      const filter = obj.get(PDFName.of("Filter"));
      if (filter && filter.toString() === "/Standard") continue;
    }
    if (obj instanceof PDFRawStream) {
      (obj as unknown as { contents: Uint8Array }).contents = encryptObject(
        obj.contents,
        objNum,
        gen,
        key
      );
      encryptStringsInObject(obj.dict, objNum, gen, key);
      continue;
    }
    const encrypted = encryptStringsInObject(obj, objNum, gen, key);
    if (encrypted !== obj) context.assign(ref, encrypted);
  }

  const encryptDict = context.obj({
    Filter: PDFName.of("Standard"),
    V: PDFNumber.of(2),
    R: PDFNumber.of(3),
    Length: PDFNumber.of(128),
    P: PDFNumber.of(permissions),
    O: PDFHexString.of(bytesToHex(ownerKey)),
    U: PDFHexString.of(bytesToHex(userKey)),
  });
  trailer.Encrypt = context.register(encryptDict);

  return await doc.save({ useObjectStreams: false });
}
