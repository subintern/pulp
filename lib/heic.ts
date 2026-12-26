// iPhone photos (HEIC) in browsers that cannot open them. The decoder is loaded
// from the CDN only when such a photo arrives; the photo itself stays here.

import { loadScript } from "@/lib/cdn";
import { originals } from "@/lib/files";

const DECODER = "https://cdn.jsdelivr.net/npm/heic-to@1.3.0/dist/iife/heic-to.js";

type HeicTo = (options: { blob: Blob; type: string; quality: number }) => Promise<Blob>;

export const isHeic = (f: File) => /^image\/hei[cf]/.test(f.type) || /\.hei[cf]$/i.test(f.name);

export async function readable(file: File): Promise<File> {
  if (!isHeic(file)) return file;
  try {
    (await createImageBitmap(file)).close();
    return file; // Safari opens HEIC by itself
  } catch {
    const convert = await loadScript<HeicTo>(DECODER, "HeicTo", "sha256-AkzuiCnhVGHjiJRIxeUbb5etVNRODSSF6JlDSpnCKh8=");
    const jpg = await convert({ blob: file, type: "image/jpeg", quality: 0.92 });
    const copy = new File([jpg], file.name.replace(/\.hei[cf]$/i, ".jpg"), { type: "image/jpeg" });
    originals.set(copy, file);
    return copy;
  }
}
