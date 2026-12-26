//! What pulp asks of the engine: the lines of text on a page, new words for some of them, and areas
//! removed for good. Bytes in, bytes out; nothing is kept between calls.
//!
//! Pages count from 0. Rectangles are `[x0, y0, x1, y1]` in points on the page as shown.

use std::sync::Arc;

use reader_ops::Bytes;
use reader_ops::edit::{PageGeom, content, redact, text};
use reader_ops::pdf::{EditDoc, Obj, Ref, SaveMode, SaveOptions, Source};
use serde::Deserialize;
use serde_json::{Value, json};

mod sweep;

#[derive(Deserialize)]
pub struct Edit {
    pub page: usize,
    pub index: usize,
    pub text: String,
}

#[derive(Deserialize)]
pub struct Area {
    pub page: usize,
    pub rects: Vec<[f64; 4]>,
}

/// The new file, and what to tell the visitor about it (JSON).
pub struct Done {
    pub bytes: Vec<u8>,
    pub report: Value,
}

fn open(bytes: &[u8]) -> Result<EditDoc, String> {
    let source = Source::open(Arc::new(Bytes::Owned(bytes.to_vec())), None, 0).map_err(|e| e.to_string())?;
    Ok(EditDoc::open(Arc::new(source)))
}

/// A rewrite, never an appended update: an update would leave the old page content in the file.
fn save(doc: &EditDoc) -> Result<Vec<u8>, String> {
    let options = SaveOptions { mode: SaveMode::Rewrite, new_file: true, ..SaveOptions::default() };
    doc.to_bytes(&options).map_err(|e| e.to_string())
}

/// A line as a reader sees it. PDFs often store one in many pieces, down to single letters.
#[derive(Clone)]
struct Line {
    runs: Vec<usize>,
    /// Where each run starts in the text (byte offsets).
    starts: Vec<usize>,
    text: String,
    rect: [f64; 4],
    size: f64,
    fonts: Vec<String>,
    blocked: Option<String>,
}

fn lines(doc: &EditDoc, page: usize) -> Result<Vec<Line>, String> {
    let mut out: Vec<Line> = Vec::new();
    for r in text::runs(doc, page).map_err(|e| e.to_string())? {
        let [x0, y0, x1, y1] = r.rect;
        if let Some(l) = out.last_mut() {
            let gap = x0 - l.rect[2];
            let level = (y1 - l.rect[3]).abs() < l.size * 0.2 && (r.size - l.size).abs() < l.size * 0.2;
            if level && gap > -l.size * 0.3 && gap < l.size * 1.2 {
                if gap > l.size * 0.15 && !l.text.ends_with(char::is_whitespace) && !r.text.starts_with(char::is_whitespace) {
                    l.text.push(' ');
                }
                l.runs.push(r.index);
                l.starts.push(l.text.len());
                l.text.push_str(&r.text);
                l.rect = [l.rect[0].min(x0), l.rect[1].min(y0), l.rect[2].max(x1), l.rect[3].max(y1)];
                l.fonts.push(r.font);
                l.blocked = l.blocked.take().or(r.blocked);
                continue;
            }
        }
        out.push(Line { runs: vec![r.index], starts: vec![0], text: r.text, rect: r.rect, size: r.size, fonts: vec![r.font], blocked: r.blocked });
    }
    out.retain(|l| !l.text.trim().is_empty());
    Ok(out)
}

/// The lines of a page: `id` is what [`edit`] takes.
pub fn page_lines(bytes: &[u8], page: usize) -> Result<Value, String> {
    Ok(lines(&open(bytes)?, page)?
        .iter()
        .map(|l| json!({ "id": l.runs[0], "text": l.text, "rect": l.rect, "size": l.size, "font": l.fonts[0], "pieces": l.runs.len(), "blocked": l.blocked }))
        .collect())
}

/// Set one line. Kept as close to the original as the engine manages: as a run, else as a
/// one-line block with its styles, else the changed end of the line in the style it starts in.
fn set_line(doc: &mut EditDoc, page: usize, line: &Line, new: &str) -> Result<(text::Setting, &'static str), String> {
    if line.runs.len() == 1 {
        return Ok((text::edit(doc, page, line.runs[0], new).map_err(|e| e.to_string())?, "run"));
    }
    if let Ok(set) = text::edit_block(doc, page, &[line.rect], new, text::Grow::Overlap) {
        return Ok((set, "block"));
    }
    let same = line.text.char_indices().zip(new.chars()).find(|((_, a), b)| a != b).map_or(line.text.len().min(new.len()), |((i, _), _)| i);
    // the piece the first change falls in, or the last one when text was only added
    let first = line.starts.iter().rposition(|&s| s <= same).unwrap_or(0);
    let before = doc.clone();
    let set = (|| {
        for &run in line.runs[first + 1..].iter().rev() {
            text::edit(doc, page, run, "")?;
        }
        text::edit(doc, page, line.runs[first], &new[line.starts[first]..])
    })();
    match set {
        Ok(set) => Ok((set, "tail")),
        Err(e) => {
            *doc = before;
            Err(e.to_string())
        }
    }
}

/// All edits or none; `index` is a line's `id`. Within a page they are made from the last line to
/// the first, so one that changes the number of runs does not move the ones still to come.
pub fn edit(bytes: &[u8], mut edits: Vec<Edit>) -> Result<Done, String> {
    let mut doc = open(bytes)?;
    edits.sort_by_key(|e| std::cmp::Reverse((e.page, e.index)));
    let mut how = Vec::new();
    for e in &edits {
        let fail = |why: String| json!({ "page": e.page, "id": e.index, "why": why }).to_string();
        let line = lines(&doc, e.page)?.into_iter().find(|l| l.runs[0] == e.index).ok_or_else(|| fail("there is no such line".into()))?;
        let (set, way) = set_line(&mut doc, e.page, &line, &e.text).map_err(fail)?;
        let other: Vec<Value> = set.fallbacks.iter().map(|f| json!({ "font": f.font, "chars": f.chars.iter().collect::<String>() })).collect();
        how.push(json!({ "page": e.page, "id": e.index, "way": way, "otherFonts": other }));
    }
    Ok(Done { bytes: save(&doc)?, report: json!({ "edits": how }) })
}

/// The text each page draws past its own edges. No viewer shows it, but copying a page gives it out.
fn beyond(doc: &EditDoc) -> Vec<(usize, Vec<[f64; 4]>)> {
    const EDGE: f64 = 0.5;
    let readable = |page: Ref| {
        let parts = match doc.key(page, b"Contents").map(|c| doc.resolve(&c)) {
            Some(Obj::Array(parts)) => parts,
            Some(one) => vec![one],
            None => vec![],
        };
        let mut all = Vec::new();
        for part in parts {
            if let Obj::Stream(s) = doc.resolve(&part) {
                all.extend(doc.stream_decoded(&s).unwrap_or_default());
                all.push(b'\n');
            }
        }
        content::parse_complete(&all).1
    };
    let mut out = Vec::new();
    for (p, page) in doc.pages().into_iter().enumerate() {
        let (w, h) = PageGeom::of(doc, page).size();
        let [x0, y0, x1, y1] = text::runs(doc, p)
            .unwrap_or_default()
            .iter()
            .fold([0.0, 0.0, w, h], |a, r| [r.rect[0].min(a[0]), r.rect[1].min(a[1]), r.rect[2].max(a[2]), r.rect[3].max(a[3])]);
        // one area a side: cutting a drawing around many takes the engine very long
        let mut rects = vec![[x0, y0, -EDGE, y1], [w + EDGE, y0, x1, y1], [x0, y0, x1, -EDGE], [x0, h + EDGE, x1, y1]];
        rects.retain(|r| r[0] < r[2] && r[1] < r[3]);
        // a page that cannot be read to its end would lose what follows
        if !rects.is_empty() && readable(page) {
            out.push((p, rects));
        }
    }
    out
}

/// Take out everything under the areas and paint them black, the text past the pages' edges, the
/// attached files, and the terms out of every other place that holds them. The report's `cleared`
/// names those places, `files` says whether files were attached.
pub fn remove(bytes: &[u8], areas: Vec<Area>, terms: &[String]) -> Result<Done, String> {
    let mut doc = open(bytes)?;
    let areas: Vec<(usize, Vec<[f64; 4]>)> = areas.into_iter().map(|a| (a.page, a.rects)).collect();
    let images = redact::images_under(&doc, &areas).map_err(|e| e.to_string())?;
    let words = sweep::Words::new(terms);
    let before = sweep::before(&mut doc);
    // The engine gets no terms: it would match them inside longer words and numbers.
    let mut report = redact::redact(&mut doc, &areas, &images, Some([0.0, 0.0, 0.0]), &[], true).map_err(|e| e.to_string())?;
    let beyond = beyond(&doc);
    redact::redact(&mut doc, &beyond, &[], None, &[], false).map_err(|e| e.to_string())?;
    let gone = sweep::taken(&mut doc, before, &mut report);
    let (cleared, files) = sweep::sweep(&mut doc, &words, gone);
    report.short_terms = words.short;
    let mut report = serde_json::to_value(&report).map_err(|e| e.to_string())?;
    report["cleared"] = json!(cleared);
    report["files"] = json!(files);
    Ok(Done { bytes: save(&doc)?, report })
}

#[cfg(target_arch = "wasm32")]
mod web {
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen]
    pub struct Output {
        bytes: Vec<u8>,
        report: String,
    }

    #[wasm_bindgen]
    impl Output {
        /// Hands the file over; a second call gets nothing.
        pub fn take(&mut self) -> Vec<u8> {
            std::mem::take(&mut self.bytes)
        }
        #[wasm_bindgen(getter)]
        pub fn report(&self) -> String {
            self.report.clone()
        }
    }

    fn out(done: Result<super::Done, String>) -> Result<Output, JsError> {
        done.map(|d| Output { bytes: d.bytes, report: d.report.to_string() }).map_err(|e| JsError::new(&e))
    }

    fn read<T: serde::de::DeserializeOwned>(json: &str) -> Result<T, JsError> {
        serde_json::from_str(json).map_err(|e| JsError::new(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn page_lines(bytes: &[u8], page: usize) -> Result<String, JsError> {
        super::page_lines(bytes, page).map(|v| v.to_string()).map_err(|e| JsError::new(&e))
    }

    #[wasm_bindgen]
    pub fn edit_lines(bytes: &[u8], edits: &str) -> Result<Output, JsError> {
        out(super::edit(bytes, read(edits)?))
    }

    #[wasm_bindgen]
    pub fn remove_areas(bytes: &[u8], areas: &str, terms: &str) -> Result<Output, JsError> {
        out(super::remove(bytes, read(areas)?, &read::<Vec<String>>(terms)?))
    }

    /// One of the look-alike faces an edit falls back to, compressed as it is shipped. True once
    /// all of them are in.
    #[wasm_bindgen]
    pub fn add_face(file: &str, packed: Vec<u8>) -> bool {
        super::text::add_bundled(file, packed)
    }
}
