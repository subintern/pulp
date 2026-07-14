// pdfjs ships no types for the worker entrypoint. We import it purely for its
// side effect (populating globalThis.pdfjsWorker so `bun build --compile` can
// bundle the fake worker), so an opaque module declaration is enough.
declare module "pdfjs-dist/legacy/build/pdf.worker.mjs";
