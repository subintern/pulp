//! A page's content as operations, and which of them draw each run of text the engine lists. The
//! engine changes one run at a time; moving the ones beside it takes the content itself.

use std::ops::Range;

use reader_ops::edit::content::{Operation, parse_spans, splice};
use reader_ops::edit::text;
use reader_ops::pdf::write::deflate;
use reader_ops::pdf::{Data, Dict, EditDoc, Obj, Ref, StreamObj};

/// Operations to put in place of a range of them (an empty range: before it).
pub type Change = (Range<usize>, Vec<Operation>);

pub struct Page {
    pub id: Ref,
    pub found: Vec<text::Run>,
    pub ops: Vec<Operation>,
    /// The operations that draw each run in `found`, and whether it is drawn invisibly.
    pub runs: Vec<Range<usize>>,
    pub hidden: Vec<bool>,
    /// Turned by a quarter: its lines run up or down the page as shown.
    pub turned: bool,
    bytes: Vec<u8>,
    spans: Vec<Range<usize>>,
}

pub fn shows(op: &Operation) -> bool {
    matches!(op.operator.as_str(), "Tj" | "TJ" | "'" | "\"")
}

pub fn dict(doc: &EditDoc, of: &Dict, key: &[u8]) -> Dict {
    doc.dget(of, key).and_then(|o| o.as_dict().cloned()).unwrap_or_default()
}

pub fn resources(doc: &EditDoc, page: Ref) -> Dict {
    doc.inherited(page, b"Resources").and_then(|o| doc.resolve(&o).as_dict().cloned()).unwrap_or_default()
}

fn content(doc: &EditDoc, page: Ref) -> Result<Vec<u8>, String> {
    let parts = match doc.key(page, b"Contents").map(|c| doc.resolve(&c)) {
        Some(Obj::Array(a)) => a,
        Some(o) => vec![o],
        None => vec![],
    };
    let mut out = Vec::new();
    for part in parts {
        if let Obj::Stream(s) = doc.resolve(&part) {
            out.extend(doc.stream_decoded(&s).ok_or("a content stream does not decode")?);
            out.push(b'\n');
        }
    }
    Ok(out)
}

/// What decides whether text shows, and the font size.
#[derive(Clone, Copy)]
struct State {
    size: f64,
    mode: f64,
    clear: bool,
}

impl Page {
    pub fn read(doc: &EditDoc, page: usize) -> Result<Page, String> {
        let id = doc.page(page).map_err(|e| e.to_string())?;
        let found = text::runs(doc, page).map_err(|e| e.to_string())?;
        let bytes = content(doc, id)?;
        let (ops, spans, _) = parse_spans(&bytes);

        let looks = dict(doc, &resources(doc, id), b"ExtGState");
        let mut state = State { size: 0.0, mode: 0.0, clear: false };
        let mut saved = Vec::new();
        let mut drawn: Vec<(usize, State)> = Vec::new();
        for (i, op) in ops.iter().enumerate() {
            let number = |k: usize| op.operands.get(k).and_then(Obj::as_f64).unwrap_or(0.0);
            match op.operator.as_str() {
                "q" => saved.push(state),
                "Q" => state = saved.pop().unwrap_or(state),
                "Tf" => state.size = number(1),
                "Tr" => state.mode = number(0),
                "gs" => {
                    let look = op.operands.first().and_then(Obj::as_name).map(|n| dict(doc, &looks, n)).unwrap_or_default();
                    if let Some(alpha) = doc.dget(&look, b"ca").and_then(|a| a.as_f64()) {
                        state.clear = alpha == 0.0;
                    }
                }
                _ if shows(op) => drawn.push((i, state)),
                _ => {}
            }
        }

        // The engine takes text with only a font change of the same size in between as one run,
        // unless it cannot change a part of it.
        let join = |blocked: &dyn Fn(usize) -> bool| {
            let mut runs: Vec<(Range<usize>, State)> = Vec::new();
            for (k, &(i, state)) in drawn.iter().enumerate() {
                if let Some((run, first)) = runs.last_mut() {
                    let same = |size: f64| (size - first.size).abs() <= 1e-3 * first.size.abs().max(1.0);
                    let near = ops[run.end..i].iter().all(|o| o.operator == "Tf" && o.operands.get(1).and_then(Obj::as_f64).is_some_and(same));
                    if near && same(state.size) && matches!(ops[i].operator.as_str(), "Tj" | "TJ") && !blocked(k - 1) && !blocked(k) {
                        run.end = i + 1;
                        continue;
                    }
                }
                runs.push((i..i + 1, state));
            }
            runs
        };
        let mut runs = join(&|_| false);
        if runs.len() != found.len() {
            // with a mark before each, the engine lists them one by one
            let marks: Vec<Change> = drawn.iter().map(|&(i, _)| (i..i, vec![Operation::new("MP", vec![Obj::name(b"pulp")])])).collect();
            let mut apart = doc.clone();
            write(&mut apart, id, &splice(&bytes, &spans, &marks))?;
            let each = text::runs(&apart, page).map_err(|e| e.to_string())?;
            runs = join(&|k| each.get(k).is_none_or(|r| r.blocked.is_some()));
        }
        if runs.len() != found.len() {
            return Err("the text on this page cannot be told apart".into());
        }
        let hidden = runs.iter().map(|(_, s)| s.mode == 3.0 || (s.clear && s.mode == 0.0)).collect();
        let turned = doc.inherited(id, b"Rotate").and_then(|r| doc.resolve(&r).as_f64()).is_some_and(|r| r % 180.0 != 0.0);
        Ok(Page { id, turned, found, ops, runs: runs.into_iter().map(|(r, _)| r).collect(), hidden, bytes, spans })
    }

    /// Writes this page into `doc` with `changes`, which stand in the page's order.
    pub fn write(&self, doc: &mut EditDoc, changes: &[Change]) -> Result<(), String> {
        write(doc, self.id, &splice(&self.bytes, &self.spans, changes))
    }
}

/// The operations of a page as it is now.
pub fn operations(doc: &EditDoc, page: Ref) -> Result<Vec<Operation>, String> {
    Ok(parse_spans(&content(doc, page)?).0)
}

fn write(doc: &mut EditDoc, page: Ref, content: &[u8]) -> Result<(), String> {
    let mut dict = Dict::new();
    dict.set("Filter", Obj::name(b"FlateDecode"));
    let stream = doc.add(Obj::Stream(Box::new(StreamObj { dict, data: Data::Bytes(deflate(content, 6).into()) })));
    let mut page_dict = doc.get_dict(page).ok_or("the page is missing")?;
    page_dict.set("Contents", Obj::Ref(stream));
    doc.set(page, Obj::Dict(page_dict));
    Ok(())
}
