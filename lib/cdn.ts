// Lazy-load a heavy dependency from a CDN, only when the tool that needs it
// actually opens. This is the pattern the reference site uses to offer dozens
// of tools without bloating the initial bundle (tesseract, mammoth, pdfmake…).
//
// Important for pulp's promise: only the *code* comes from the CDN. No file
// bytes are ever sent — OCR/recognition still runs entirely on-device. If we
// ever want zero third-party requests at all, these can be self-hosted under
// public/ and the URLs swapped; the call sites don't change.

const loaded = new Map<string, Promise<unknown>>();

/**
 * Inject a UMD script tag once and resolve to a global it defines.
 * @param src   CDN URL of the script
 * @param global name of the window global it exposes (e.g. "Tesseract")
 */
export function loadScript<T = unknown>(src: string, global: string, integrity: string): Promise<T> {
  if (loaded.has(src)) return loaded.get(src) as Promise<T>;
  const p = new Promise<T>((resolve, reject) => {
    const el = document.createElement("script");
    el.crossOrigin = "anonymous";
    el.integrity = integrity;
    el.referrerPolicy = "no-referrer";
    el.src = src;
    el.async = true;
    el.onload = () => {
      const g = (window as unknown as Record<string, unknown>)[global];
      if (g) resolve(g as T);
      else reject(new Error(`${global} not found after loading ${src}`));
    };
    el.onerror = () => reject(new Error(`failed to load ${src}`));
    document.head.appendChild(el);
  });
  loaded.set(src, p);
  p.catch(() => loaded.delete(src)); // a later try can succeed after an offline first visit
  return p;
}
