// Takes pages out of a PDF into a new one, and nothing of the pages left behind.
// A page leads to others in many ways: contents links, the group a form field is
// in, a signature, one list of pictures for the whole file. The copier follows
// them all, and what it brings along stays in the saved file, unseen.

import { arrayAsString, decodePDFRawStream, PDFArray, PDFDict, PDFHexString, PDFName, PDFObjectCopier, PDFPage, PDFRawStream, PDFRef, PDFString, type PDFContext, type PDFDocument, type PDFObject, type PDFPageLeaf } from "pdf-lib";

const name = (s: string) => PDFName.of(s);
/** /Name in a page's instructions, ended by the white space and signs PDF knows */
const NAME = /\/([^\x00\t\n\f\r /[\]()<>{}%]+)/g;

/** These objects and all that hang below them, down one key. */
function below(context: PDFContext, from: PDFObject[], key: string): PDFRef[] {
  const found = new Set(from);
  for (const o of found) {
    const at = context.lookup(o); // what is added here gets its turn too
    if (at instanceof PDFArray) at.asArray().forEach((k) => found.add(k));
    else if (at instanceof PDFDict && at.has(name(key))) found.add(at.get(name(key))!);
  }
  return [...found].filter((o) => o instanceof PDFRef);
}

/**
 * Many PDFs keep the pictures of all pages in one list. Leaves a page, or a
 * drawing with a list of its own, only what its instructions name.
 */
function onlyNamed(holder: PDFDict, resources: PDFObject | undefined, contents: PDFObject | undefined) {
  if (!(resources instanceof PDFDict)) return;
  const { context } = holder;
  const used = new Set<PDFName>();
  const read = (content: PDFObject | undefined) => {
    const at = context.lookup(content);
    if (at instanceof PDFArray) at.asArray().forEach(read);
    else if (at instanceof PDFRawStream) for (const m of arrayAsString(decodePDFRawStream(at).decode()).matchAll(NAME)) used.add(name(m[1]));
  };
  const mine = resources.clone();
  try {
    read(contents);
    // letters drawn by instructions, and drawings without a list, use this one
    for (const f of resources.lookupMaybe(name("Font"), PDFDict)?.values() ?? []) {
      const font = context.lookup(f);
      if (font instanceof PDFDict && !font.has(name("Resources"))) font.lookupMaybe(name("CharProcs"), PDFDict)?.values().forEach(read);
    }
    const drawings = resources.lookupMaybe(name("XObject"), PDFDict);
    for (const n of used) {
      const x = drawings?.lookup(n);
      if (x instanceof PDFRawStream && x.dict.get(name("Subtype")) === name("Form") && !x.dict.has(name("Resources"))) read(x);
    }
    for (const kind of ["XObject", "Pattern", "Properties"]) {
      const list = resources.lookupMaybe(name(kind), PDFDict);
      if (!list) continue;
      const kept = context.obj({});
      for (const [n, value] of list.entries()) if (used.has(n)) kept.set(n, value);
      mine.set(name(kind), kept);
    }
  } catch {
    return; // instructions that cannot be read: a missing picture would be worse
  }
  holder.set(name("Resources"), mine);
}

/** Gives back a function that copies pages (from 0) of `src` into another document. Uses up `src`. */
export function pagesFrom(src: PDFDocument): (into: PDFDocument, wanted: number[]) => PDFPage[] {
  const { context, catalog } = src;
  const pages = src.getPages();
  const nothing = context.obj({});

  // each page with its notes and form fields, and the groups these fields are in
  const own = pages.map(({ ref, node }) => {
    node.delete(name("B")); // an article runs on over other pages
    const mine = new Set<PDFObject>([ref]);
    const notes = node.lookup(name("Annots"));
    for (const note of notes instanceof PDFArray ? notes.asArray() : []) {
      let at: PDFObject | undefined = note;
      while (at && !mine.has(at)) {
        mine.add(at);
        const dict: PDFObject | undefined = context.lookup(at);
        at = dict instanceof PDFDict ? dict.get(name("Parent")) : undefined;
      }
    }
    return mine;
  });
  const form = catalog.lookup(name("AcroForm"));
  const fields = form instanceof PDFDict ? form.get(name("Fields")) : undefined;
  const all = below(context, [...own.flatMap((mine) => [...mine]), ...(fields ? [fields] : [])], "Kids");
  const roots = context.lookup(fields);
  const children = new Map<PDFObject, PDFObject[]>();
  for (const ref of all) {
    const field = context.lookup(ref);
    const kids = field instanceof PDFDict && field.lookup(name("Kids"));
    if (kids instanceof PDFArray) children.set(ref, kids.asArray());
  }

  // the whole document, and its text a second time for screen readers
  const spoken = catalog.get(name("StructTreeRoot"));
  const { Root } = context.trailerInfo;
  for (const ref of [...below(context, spoken ? [spoken] : [], "K"), Root]) if (ref instanceof PDFRef) context.assign(ref, nothing);

  let trimmed = false;
  return (into, wanted) => {
    if (!trimmed && new Set(wanted).size < pages.length) {
      trimmed = true;
      for (const [, o] of context.enumerateIndirectObjects()) if (o instanceof PDFRawStream) onlyNamed(o.dict, o.dict.lookup(name("Resources")), o);
      for (const { node } of pages) onlyNamed(node, context.lookup(node.getInheritableAttribute(name("Resources"))), node.lookup(name("Contents")));
    }
    const mine = new Set(wanted.flatMap((n) => [...own[n]]));
    const others = all.filter((ref) => !mine.has(ref)).map((ref) => [ref, context.lookup(ref)] as const);
    for (const [ref] of others) context.assign(ref, nothing);
    const copier = PDFObjectCopier.for(context, into.context);
    // by reference, so that a link to another kept page finds it
    const copied = wanted.map((n) => {
      const ref = copier.copy(pages[n].ref);
      return PDFPage.of(into.context.lookup(ref) as PDFPageLeaf, ref, into);
    });
    // A widget alone can still look filled but readers cannot edit it without the form tree.
    const kept = roots instanceof PDFArray ? roots.asArray().filter((r) => mine.has(r)) : [];
    if (kept.length && form instanceof PDFDict) {
      const target = into.catalog.getOrCreateAcroForm().dict;
      const list = target.lookup(name("Fields"), PDFArray);
      for (const key of ["DA", "NeedAppearances"]) {
        const value = form.get(name(key));
        if (value && !target.has(name(key))) target.set(name(key), copier.copy(value));
      }
      // Default appearances need fonts, not the shared list of every page's pictures.
      const resources = form.lookup(name("DR"));
      const fonts = resources instanceof PDFDict && resources.lookup(name("Font"));
      if (fonts instanceof PDFDict) {
        if (!target.has(name("DR"))) target.set(name("DR"), into.context.obj({ Font: {} }));
        const dest = target.lookup(name("DR"), PDFDict).lookup(name("Font"), PDFDict);
        for (const [key, font] of fonts.entries()) if (!dest.has(key)) dest.set(key, copier.copy(font));
      }
      for (const [ref, kids] of children) {
        if (!mine.has(ref)) continue;
        const group = into.context.lookup(copier.copy(ref), PDFDict);
        group.set(name("Kids"), into.context.obj(kids.filter((kid) => mine.has(kid)).map((kid) => copier.copy(kid))));
      }
      // Two copies of the same form must not share answers when someone edits the result.
      const title = (ref: PDFObject) => {
        const t = into.context.lookup(ref, PDFDict).lookup(name("T"));
        return t instanceof PDFString || t instanceof PDFHexString ? t.decodeText() : "";
      };
      const taken = new Set(list.asArray().map(title));
      for (const root of kept) {
        const ref = copier.copy(root);
        const original = title(ref);
        if (original && taken.has(original)) {
          let i = 2;
          while (taken.has(`${original} (${i})`)) i++;
          into.context.lookup(ref, PDFDict).set(name("T"), PDFHexString.fromText(`${original} (${i})`));
        }
        taken.add(title(ref));
        list.push(ref);
      }
    }
    for (const [ref, o] of others) if (o) context.assign(ref, o);
    return copied;
  };
}
