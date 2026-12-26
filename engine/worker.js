// Runs the text engine away from the page. Plain messages in and out; the page
// ends this worker to cancel. Served as it is from public/pdf-text/.

import init, { add_face, edit_lines, page_lines, remove_areas, terms_left } from "./pulp_pdf.js";

const ready = init({ module_or_path: new URL("./pulp_pdf_bg.wasm", import.meta.url) });
const FAMILIES = ["LiberationSans", "LiberationSerif", "LiberationMono", "Carlito", "Caladea"];
const STYLES = ["Regular", "Bold", "Italic", "BoldItalic"];

/** Look-alike fonts for letters the file's own fonts lack. 1.6 MB, so only when one is needed. */
let faces;
function loadFaces() {
  faces ??= Promise.all(
    FAMILIES.flatMap((f) => STYLES.map((s) => `${f}-${s}.ttf.z`)).map(async (file) => {
      const res = await fetch(new URL(`./faces/${file}`, import.meta.url));
      if (!res.ok) throw new Error(`failed to load ${file}`);
      add_face(file, new Uint8Array(await res.arrayBuffer()));
    })
  );
  faces.catch(() => (faces = undefined));
  return faces;
}

const jobs = {
  lines: ({ bytes, page }) => JSON.parse(page_lines(bytes, page)),
  edit: async ({ bytes, edits }) => {
    const list = JSON.stringify(edits);
    let out;
    try {
      out = edit_lines(bytes, list);
    } catch (e) {
      if (faces || !/font/.test(e.message)) throw e;
      await loadFaces();
      out = edit_lines(bytes, list);
    }
    return { report: JSON.parse(out.report), bytes: out.take() };
  },
  remove: ({ bytes, areas, terms }) => {
    const out = remove_areas(bytes, JSON.stringify(areas), JSON.stringify(terms));
    return { report: JSON.parse(out.report), bytes: out.take() };
  },
  left: ({ bytes, terms }) => JSON.parse(terms_left(bytes, JSON.stringify(terms))),
};

onmessage = async ({ data: { id, job, args } }) => {
  try {
    await ready;
    const result = await jobs[job](args);
    postMessage({ id, result }, result.bytes ? [result.bytes.buffer] : []);
  } catch (e) {
    postMessage({ id, error: e.message || String(e) });
  }
};
