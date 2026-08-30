// Shared headless pdf.js runtime.
//
// pdfjs's legacy build can extract text without a DOM. Installing
// @napi-rs/canvas also gives it the DOMMatrix/ImageData/Path2D primitives it
// needs to render pages under Bun.

/**
 * pdfjs emits optional-canvas diagnostics through console.log while modules
 * load. Keep stdout available exclusively for Pulp's command output.
 */
export async function offStdout<T>(fn: () => Promise<T>): Promise<T> {
  const log = console.log;
  console.log = (...args: unknown[]) => {
    const embeddedCanvas = (
      globalThis as typeof globalThis & {
        __PULP_CANVAS_NATIVE_BINDING__?: unknown;
      }
    ).__PULP_CANVAS_NATIVE_BINDING__;
    const message = typeof args[0] === "string" ? args[0] : "";

    // pdf.js always tries createRequire("@napi-rs/canvas") while loading in
    // Node-compatible runtimes. That resolution cannot see Bun's embedded
    // filesystem, even though the compile wrapper has already supplied the
    // exact native binding and its globals. Suppress only that known false
    // warning; preserve every other diagnostic on stderr.
    if (embeddedCanvas && message.includes('Cannot load "@napi-rs/canvas" package')) return;
    console.error(...args);
  };
  try {
    return await fn();
  } finally {
    console.log = log;
  }
}

let canvasPromise: Promise<typeof import("@napi-rs/canvas")> | null = null;
let pdfjsPromise: Promise<typeof import("pdfjs-dist/legacy/build/pdf.mjs")> | null = null;

export async function warmNativeRuntime() {
  if (!canvasPromise) {
    canvasPromise = import("@napi-rs/canvas");
    canvasPromise.catch(() => {
      canvasPromise = null;
    });
  }
  const canvas = await canvasPromise;
  Object.assign(globalThis, {
    DOMMatrix: globalThis.DOMMatrix ?? canvas.DOMMatrix,
    ImageData: globalThis.ImageData ?? canvas.ImageData,
    Path2D: globalThis.Path2D ?? canvas.Path2D,
  });
  return canvas;
}

export async function loadHeadlessPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = offStdout(async () => {
      // Load the native module once, sequentially, before pdf.js. Concurrent
      // first-time imports of the same N-API addon can crash Bun during module
      // initialization. Supplying the globals also guarantees pdf.js and the
      // rendering context use the exact same constructors.
      await warmNativeRuntime();
      // The static worker import is load-bearing for `bun build --compile`.
      // It populates the fake-worker path inside the compiled executable.
      const [lib] = await Promise.all([
        import("pdfjs-dist/legacy/build/pdf.mjs"),
        import("pdfjs-dist/legacy/build/pdf.worker.mjs"),
      ]);
      return lib;
    });
    pdfjsPromise.catch(() => {
      pdfjsPromise = null;
    });
  }
  return await pdfjsPromise;
}

export async function openPdf(bytes: Uint8Array, password?: string) {
  const lib = await loadHeadlessPdfjs();
  return await lib.getDocument({
    data: new Uint8Array(bytes),
    password,
    useSystemFonts: true,
    isEvalSupported: false,
    verbosity: 0,
  }).promise;
}
