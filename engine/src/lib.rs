//! What pulp asks of the engine: the lines of text on a page, and new words for some of them. Bytes
//! in, bytes out; nothing is kept between calls.
//!
//! Pages count from 0. Rectangles are `[x0, y0, x1, y1]` in points on the page as shown.

mod page;

use std::collections::HashSet;
use std::ops::Range;
use std::sync::Arc;

use page::{Change, Page};
use reader_ops::Bytes;
use reader_ops::edit::content::Operation;
use reader_ops::edit::text;
use reader_ops::pdf::{Dict, EditDoc, Obj, Ref, SaveMode, SaveOptions, Source};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
pub struct Edit {
    pub page: usize,
    pub index: usize,
    pub text: String,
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
struct Line {
    runs: Vec<usize>,
    /// Where each run stands in the text (bytes); a space that is only a gap belongs to none.
    spans: Vec<Range<usize>>,
    text: String,
    rect: [f64; 4],
    size: f64,
    font: String,
    blocked: Option<String>,
    hidden: bool,
}

fn lines(page: &Page) -> Vec<Line> {
    let mut out: Vec<Line> = Vec::new();
    for (r, &hidden) in page.found.iter().zip(&page.hidden) {
        if r.text.is_empty() {
            continue;
        }
        let [x0, _, _, y1] = r.rect;
        if let Some(l) = out.last_mut() {
            let gap = x0 - l.rect[2];
            let level = (y1 - l.rect[3]).abs() < l.size * 0.2 && (r.size - l.size).abs() < l.size * 0.2;
            if level && hidden == l.hidden && gap > -l.size * 0.3 && gap < l.size * 1.2 {
                if gap > l.size * 0.15 && !l.text.ends_with(char::is_whitespace) && !r.text.starts_with(char::is_whitespace) {
                    l.text.push(' ');
                }
                l.runs.push(r.index);
                l.spans.push(l.text.len()..l.text.len() + r.text.len());
                l.text.push_str(&r.text);
                l.rect = around(l.rect, r.rect);
                l.blocked = l.blocked.take().or(r.blocked.clone());
                continue;
            }
        }
        out.push(Line { runs: vec![r.index], spans: vec![0..r.text.len()], text: r.text.clone(), rect: r.rect, size: r.size, font: r.font.clone(), blocked: r.blocked.clone(), hidden });
    }
    out.retain(|l| !l.text.trim().is_empty());
    out
}

fn around(a: [f64; 4], b: [f64; 4]) -> [f64; 4] {
    [a[0].min(b[0]), a[1].min(b[1]), a[2].max(b[2]), a[3].max(b[3])]
}

/// The lines of a page: `id` is what [`edit`] takes; `hidden` ones are written but do not show.
pub fn page_lines(bytes: &[u8], page: usize) -> Result<Value, String> {
    Ok(lines(&Page::read(&open(bytes)?, page)?)
        .iter()
        .map(|l| json!({ "id": l.runs[0], "text": l.text, "rect": l.rect, "size": l.size, "font": l.font, "pieces": l.runs.len(), "blocked": l.blocked, "hidden": l.hidden }))
        .collect())
}

/// What is different in `new`: parts of `old`, and what goes there instead. Word by word where the
/// words can be paired, so that what stands between two changes stays as it is.
fn changes(old: &str, new: &str) -> Vec<(Range<usize>, String)> {
    let gaps = |s: &str| s.split(|c: char| !c.is_whitespace()).filter(|g| !g.is_empty()).map(str::to_string).collect::<Vec<_>>();
    let words = |s: &str| s.split_whitespace().map(|w| (w.as_ptr() as usize - s.as_ptr() as usize, w.to_string())).collect::<Vec<_>>();
    let (a, b) = (words(old), words(new));
    let pairs = if a.len() == b.len() && gaps(old) == gaps(new) {
        a.into_iter().zip(b).map(|((at, a), (_, b))| (at, a, b)).collect()
    } else {
        vec![(0, old.to_string(), new.to_string())]
    };
    pairs
        .into_iter()
        .filter(|(_, a, b)| a != b)
        .map(|(at, a, b)| {
            let head: usize = a.chars().zip(b.chars()).take_while(|(x, y)| x == y).map(|(x, _)| x.len_utf8()).sum();
            let tail: usize = a[head..].chars().rev().zip(b[head..].chars().rev()).take_while(|(x, y)| x == y).map(|(x, _)| x.len_utf8()).sum();
            (at + head..at + a.len() - tail, b[head..b.len() - tail].to_string())
        })
        .collect()
}

/// The words of a line that a change takes away, as they stood.
fn lost(old: &str, changed: &[(Range<usize>, String)], new: &str) -> Vec<String> {
    let mut parts: Vec<Range<usize>> = Vec::new();
    for (at, _) in changed {
        let start = old[..at.start].rfind(char::is_whitespace).map_or(0, |i| i + old[i..].chars().next().map_or(1, char::len_utf8));
        let end = old[at.end..].find(char::is_whitespace).map_or(old.len(), |i| at.end + i);
        match parts.last_mut() {
            Some(p) if old[p.end.min(start)..start].trim().is_empty() => p.end = end.max(p.end),
            _ => parts.push(start..end),
        }
    }
    let new = simple(new);
    let mut parts: Vec<String> = parts.into_iter().map(|p| old[p].trim_matches(|c: char| !c.is_alphanumeric()).to_string()).collect();
    // A title may hold just the surname from a changed full name.
    parts.extend(parts.iter().flat_map(|p| p.split_whitespace()).filter(|w| w.chars().count() >= 2).map(str::to_string).collect::<Vec<_>>());
    parts.retain(|p| !p.is_empty() && !holds(&new, &simple(p)));
    parts
}

fn simple(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// Whether `text` has `words` in it, not as a part of longer ones.
fn holds(text: &str, words: &str) -> bool {
    text.match_indices(words).any(|(i, w)| !text[..i].ends_with(char::is_alphanumeric) && !text[i + w.len()..].starts_with(char::is_alphanumeric))
}

/// Which of `words` the file still holds outside its pages' content: title, bookmarks, notes, tags.
fn left(doc: &EditDoc, mut words: Vec<String>) -> Vec<String> {
    words.sort();
    words.dedup();
    let wanted: Vec<String> = words.iter().map(|w| simple(w)).collect();
    let mut there = vec![false; words.len()];
    let mut look = |text: &str| {
        let text = simple(text);
        for (is, w) in there.iter_mut().zip(&wanted) {
            *is = *is || holds(&text, w);
        }
    };
    let mut seen = HashSet::new();
    let mut todo: Vec<Obj> = if words.is_empty() { vec![] } else { doc.root().into_iter().chain(doc.info_ref()).map(Obj::Ref).collect() };
    while let Some(o) = todo.pop() {
        match o {
            Obj::Ref(r) if seen.insert(r) => todo.extend(doc.get(r)),
            Obj::Array(a) => todo.extend(a),
            Obj::Dict(d) => todo.extend(d.iter().map(|(_, v)| v.clone())),
            Obj::Stream(s) => {
                if s.dict.name(b"Type") == Some(b"Metadata") {
                    look(&String::from_utf8_lossy(&doc.stream_decoded(&s).unwrap_or_default()));
                }
                todo.extend(s.dict.iter().map(|(_, v)| v.clone()));
            }
            Obj::Str(b) => match b.as_slice() {
                [0xfe, 0xff, b @ ..] => look(&String::from_utf16_lossy(&b.chunks_exact(2).map(|p| u16::from_be_bytes([p[0], p[1]])).collect::<Vec<_>>())),
                [0xef, 0xbb, 0xbf, b @ ..] => look(&String::from_utf8_lossy(b)),
                b => look(&b.iter().map(|&c| c as char).collect::<String>()),
            },
            _ => {}
        }
    }
    let found: Vec<_> = words.into_iter().zip(there).filter_map(|(w, is)| is.then_some(w)).collect();
    found.iter().filter(|w| !found.iter().any(|phrase| phrase.len() > w.len() && holds(&simple(phrase), &simple(w)))).cloned().collect()
}

/// Letters that change their shape or place with the ones beside them, or run from right to left.
/// The engine would set them one by one as they were typed, which misspells the word.
fn joins(c: char) -> bool {
    let script = matches!(c as u32,
        0x0590..=0x0dff | 0x0f00..=0x109f | 0x1780..=0x18af | 0x1a20..=0x1aaf | 0x1b00..=0x1c4f | 0xa840..=0xa8ff | 0xa930..=0xa9df
        | 0xaa00..=0xaa7f | 0xaae0..=0xaaff | 0xabc0..=0xabff | 0xfb1d..=0xfdff | 0xfe70..=0xfefc | 0x10a00..=0x11fff);
    script && !c.is_numeric() && !matches!(c, '।' | '॥')
}

impl Line {
    /// The first and the last piece a change touches. A letter added where two pieces meet goes to
    /// the word it was added to.
    fn touched(&self, at: &Range<usize>, new: &str) -> (usize, usize) {
        if at.is_empty() {
            let begins = !new.ends_with(char::is_whitespace) && self.text[..at.start].chars().next_back().is_none_or(char::is_whitespace);
            if !begins && let Some(k) = self.spans.iter().rposition(|s| s.start < at.start && at.start <= s.end) {
                return (k, k);
            }
        }
        let first = self.spans.iter().rposition(|s| s.start <= at.start).unwrap_or(0);
        let last = self.spans.iter().position(|s| s.end >= at.end).map_or(self.spans.len() - 1, |l| l.max(first));
        // nothing but whole pieces taken away
        if new.is_empty() && at.start == self.spans[first].start && last > first && at.end == self.spans[last].start {
            return (first, last - 1);
        }
        (first, last)
    }

    /// Of the places where the same letters can be taken away, the one that touches fewest pieces:
    /// “a [b ]c” is as good as “a[ b] c”.
    fn best(&self, mut at: Range<usize>, new: &str) -> Range<usize> {
        let pieces = |at: &Range<usize>| {
            let (first, last) = self.touched(at, new);
            last - first
        };
        let mut best = at.clone();
        while new.is_empty()
            && !at.is_empty()
            && let Some(c) = self.text[..at.start].chars().next_back()
            && self.text[..at.end].ends_with(c)
        {
            at = at.start - c.len_utf8()..at.end - c.len_utf8();
            if pieces(&at) <= pieces(&best) {
                best = at.clone();
            }
        }
        best
    }
}

/// Puts the numbers into TJ operators that bring each piece from where it is to its `goal`: `at`
/// says where they are with the numbers so far.
fn settle(goal: &[f64], size: f64, mut at: impl FnMut(&[f64]) -> Result<Vec<f64>, String>) -> Result<Vec<f64>, String> {
    let off = |now: &[f64]| now.iter().zip(goal).any(|(x, g)| (x - g).abs() > 0.05);
    let from = at(&vec![0.0; goal.len()])?;
    if !off(&from) {
        return Ok(vec![0.0; goal.len()]);
    }
    let mut set: Vec<f64> = from.iter().zip(goal).map(|(x, g)| (x - g) * 1000.0 / size).collect();
    let mut now = at(&set)?;
    if off(&now) {
        // stretched text: one unit is not a thousandth of the size
        for (i, n) in set.iter_mut().enumerate().filter(|(i, _)| now[*i] != from[*i]) {
            *n *= (goal[i] - from[i]) / (now[i] - from[i]);
        }
        now = at(&set)?;
    }
    if off(&now) { Err("the words beside it would move".into()) } else { Ok(set) }
}

/// Changes one part of a line. The pieces it touches become one, in the style of the first; those
/// after it keep their own style and follow, a column further on only as far as it must. Everything
/// else on the page stays where it is, or the change is refused. Returns by how much the runs after
/// it are renumbered.
fn set_part(doc: &mut EditDoc, page: usize, line: &mut Line, at: Range<usize>, new: &str) -> Result<(text::Setting, isize), String> {
    let (first, last) = line.touched(&at, new);
    let text = [&line.text[line.spans[first].start..at.start.max(line.spans[first].start)], new, &line.text[at.end.min(line.spans[last].end)..line.spans[last].end]].concat();
    let was = Page::read(doc, page)?;
    let (head, tail) = (line.runs[first], line.runs[last]);
    let own = was.runs[head].clone();
    let end = was.runs[tail].end;
    let moved: Vec<usize> = line.runs[last + 1..].to_vec();

    // The engine sets the words with no text after them on the page: it refuses a change that
    // moves any, and what follows is put back below.
    let mut next = doc.clone();
    let rest: Vec<Change> = (own.end..was.ops.len()).filter(|&i| page::shows(&was.ops[i])).map(|i| (i..i + 1, vec![])).collect();
    was.write(&mut next, &rest)?;
    let after = was.ops.len() - own.end - rest.len();
    let setting = text::edit(&mut next, page, head, &text).map_err(|e| e.to_string())?;
    let mut set = page::operations(&next, was.id)?;
    set.truncate(set.len() - after);
    set.drain(..own.start);

    let mut base: Vec<Change> = untag(&mut next, &was, own.start, end)?;
    base.push((own, set));
    for i in line.runs[first + 1..=last].iter().flat_map(|&r| was.runs[r].clone()).filter(|&i| page::shows(&was.ops[i])) {
        if !matches!(was.ops[i].operator.as_str(), "Tj" | "TJ") {
            return Err("a piece of this line starts a line of its own".into());
        }
        base.push((i..i + 1, vec![]));
    }

    let gap = |n: f64| if n == 0.0 { vec![] } else { vec![Operation::new("TJ", vec![Obj::Array(vec![Obj::Real(n)])])] };
    // The page with `pen` after the changed words and `by` before each piece that follows them.
    let build = |pen: f64, by: &[f64]| -> Result<(EditDoc, Vec<text::Run>), String> {
        let mut all = base.clone();
        all.push((end..end, gap(pen)));
        for (&r, &n) in moved.iter().zip(by) {
            all.push((was.runs[r].start..was.runs[r].start, gap(n)));
            all.push((was.runs[r].end..was.runs[r].end, gap(-n)));
        }
        all.sort_by_key(|(r, _)| (r.start, r.end));
        let mut made = next.clone();
        was.write(&mut made, &all)?;
        let found = text::runs(&made, page).map_err(|e| e.to_string())?;
        Ok((made, found))
    };
    // Every other run by its old number, as it is in `found`.
    let filled = |r: &&text::Run| !r.text.is_empty();
    let others: Vec<&text::Run> = was.found.iter().filter(filled).filter(|r| r.index < head || r.index > tail).collect();
    let place = others.iter().filter(|r| r.index < head).count();
    let pair = |found: &[text::Run]| -> Result<Vec<text::Run>, String> {
        let mut now: Vec<text::Run> = found.iter().filter(filled).cloned().collect();
        if !text.is_empty() && place < now.len() {
            let written = now.remove(place);
            if written.text.split_whitespace().ne(text.split_whitespace()) {
                return Err("the new words would not read as typed".into());
            }
        }
        let same = now.len() == others.len() && now.iter().zip(&others).all(|(a, b)| a.text == b.text);
        if same { Ok(now) } else { Err("other words on the page would change".into()) }
    };

    // First everything that follows the changed words back to where it was …
    let along = usize::from(was.turned);
    let (_, found) = build(0.0, &[])?;
    let shifted = pair(&found)?.iter().zip(&others).position(|(a, b)| b.index > tail && (a.rect[along] - b.rect[along]).abs() > 0.02);
    let pen = match shifted {
        Some(k) => settle(&[others[k].rect[along]], line.size, |n| Ok(vec![pair(&build(n[0], &[])?.1)?[k].rect[along]]))?[0],
        None => 0.0,
    };
    // … then the rest of this line along with the new end of them.
    let mut before = tail;
    let mut new_end = if text.is_empty() { was.found[head].rect[0] } else { found[head].rect[2] };
    let goal: Vec<f64> = moved
        .iter()
        .map(|&r| {
            let [x0, _, x1, _] = was.found[r].rect;
            let space = x0 - was.found[before].rect[2];
            // wider than a word space (without a space that says so) is the next column
            let word = was.found[before].text.ends_with(char::is_whitespace) || was.found[r].text.starts_with(char::is_whitespace);
            let x = if space < line.size * if word { 0.6 } else { 0.35 } {
                new_end + space
            } else if new_end > x0 + 0.05 {
                return Err(format!("runs into “{}”", was.found[r].text.trim()));
            } else {
                x0
            };
            (before, new_end) = (r, x + x1 - x0);
            Ok(x)
        })
        .collect::<Result<_, String>>()?;
    let places: Vec<usize> = moved.iter().filter_map(|&r| others.iter().position(|o| o.index == r)).collect();
    let by = settle(&goal, line.size, |by| {
        let now = pair(&build(pen, by)?.1)?;
        Ok(places.iter().map(|&k| now[k].rect[0]).collect())
    })?;
    let (made, found) = build(pen, &by)?;
    for (k, (a, b)) in pair(&found)?.iter().zip(&others).enumerate() {
        let x = places.iter().position(|&p| p == k).map_or(b.rect[0], |i| goal[i]);
        if (a.rect[0] - x).abs() > 0.1 || (a.rect[1] - b.rect[1]).abs() > 0.1 {
            return Err("the words beside it would move".into());
        }
    }
    *doc = made;

    let by = found.len() as isize - was.found.len() as isize;
    for r in &mut line.runs[last + 1..] {
        *r = r.wrapping_add_signed(by);
    }
    line.runs.drain(first + 1..=last);
    let start = line.spans[first].start;
    let old_end = line.spans[last].end;
    line.text.replace_range(start..old_end, &text);
    for s in &mut line.spans[last + 1..] {
        *s = s.start - old_end + start + text.len()..s.end - old_end + start + text.len();
    }
    line.spans.drain(first + 1..=last);
    line.spans[first] = start..start + text.len();
    if text.is_empty() {
        line.runs.remove(first);
        line.spans.remove(first);
    }
    Ok((setting, by))
}

/// Takes the text for readers and copying (`ActualText`) off everything that holds the operations
/// from `start` to `end`: it still says the old words.
fn untag(doc: &mut EditDoc, page: &Page, start: usize, end: usize) -> Result<Vec<Change>, String> {
    let mut open: Vec<usize> = Vec::new();
    let mut around: Vec<usize> = Vec::new();
    for (i, op) in page.ops[..end].iter().enumerate() {
        if i == start {
            around.clone_from(&open);
        }
        match op.operator.as_str() {
            "BDC" | "BMC" => {
                open.push(i);
                if i > start {
                    around.push(i);
                }
            }
            "EMC" => _ = open.pop(),
            _ => {}
        }
    }
    let mut out = Vec::new();
    for i in around {
        let Some(of) = page.ops[i].operands.get(1) else { continue };
        let mut resources = page::resources(doc, page.id);
        let mut named = page::dict(doc, &resources, b"Properties");
        let Some(tag) = of.as_name().map_or_else(|| of.as_dict().cloned(), |n| Some(page::dict(doc, &named, n))) else { continue };
        if let Some(id) = tag.get(b"MCID").and_then(Obj::as_f64) {
            untag_parents(doc, page.id, id as usize);
        }
        if !tag.has(b"ActualText") {
            continue;
        }
        let mut kept = Dict::new();
        for (k, v) in tag.iter().filter(|(k, v)| k != b"ActualText" && v.as_ref().is_none()) {
            kept.set(k, v.clone());
        }
        out.push((i..i + 1, vec![Operation::new("BDC", vec![page.ops[i].operands[0].clone(), Obj::Dict(kept)])]));
        if let Some(n) = of.as_name()
            && page.ops.iter().filter(|o| o.operands.get(1).and_then(Obj::as_name) == Some(n)).count() == 1
        {
            named.remove(n);
            resources.set("Properties", Obj::Dict(named));
            let mut own = doc.get_dict(page.id).ok_or("the page is missing")?;
            own.set("Resources", Obj::Dict(resources));
            doc.set(page.id, Obj::Dict(own));
        }
    }
    Ok(out)
}

/// The same for the document's tags that hold piece `id` of a page.
fn untag_parents(doc: &mut EditDoc, page: Ref, id: usize) {
    let Some(key) = doc.key(page, b"StructParents").and_then(|k| doc.resolve(&k).as_f64()) else { return };
    let tags = page::dict(doc, &doc.catalog().unwrap_or_default(), b"StructTreeRoot");
    let mut seen = HashSet::new();
    let mut todo: Vec<Obj> = tags.get(b"ParentTree").cloned().into_iter().collect();
    let mut tag = None;
    while let Some(node) = todo.pop() {
        if node.as_ref().is_some_and(|r| !seen.insert(r)) {
            continue;
        }
        let Some(node) = doc.resolve(&node).as_dict().cloned() else { continue };
        if let Some(Obj::Array(pairs)) = doc.dget(&node, b"Nums")
            && let Some(p) = pairs.chunks_exact(2).find(|p| p[0].as_f64() == Some(key))
        {
            tag = doc.resolve(&p[1]).as_array().and_then(|a| a.get(id)?.as_ref());
            break;
        }
        if let Some(Obj::Array(kids)) = doc.dget(&node, b"Kids") {
            todo.extend(kids);
        }
    }
    while let Some(r) = tag.filter(|r| seen.insert(*r)) {
        let Some(mut d) = doc.get_dict(r) else { break };
        tag = d.get(b"P").and_then(Obj::as_ref);
        if d.remove(b"ActualText").is_some() {
            doc.set(r, Obj::Dict(d));
        }
    }
}

/// How far two boxes lie over each other, across and down.
fn over(a: [f64; 4], b: [f64; 4]) -> [f64; 2] {
    [a[2].min(b[2]) - a[0].max(b[0]), a[3].min(b[3]) - a[1].max(b[1])]
}

/// The words a changed line now runs into, if it did not before (`old`, its box as it was).
fn hit(page: &Page, line: &Line, old: [f64; 4], new: [f64; 4]) -> Option<String> {
    // along the line and across it; on a page turned a quarter the text runs down
    let (along, across) = if page.turned { (1, 0) } else { (0, 1) };
    let high = |r: [f64; 4]| r[across + 2] - r[across];
    let meets = |a: [f64; 4], b: [f64; 4]| {
        let o = over(a, b);
        o[along] > 0.05 && o[across] > high(a).min(high(b)) * 0.5
    };
    let other = page.found.iter().zip(&page.hidden).find(|(r, hidden)| {
        !**hidden && !line.runs.contains(&r.index) && !r.text.trim().is_empty() && meets(new, r.rect) && !meets(old, r.rect)
    });
    other.map(|(r, _)| r.text.trim().to_string())
}

/// All edits or none; `index` is a line's `id`. A page's lines are worked out once, before the first
/// edit: with a word gone, the pieces around it can look like one line. They are changed from the
/// last to the first, so one that changes the number of runs does not move the ones still to come.
pub fn edit(bytes: &[u8], mut edits: Vec<Edit>) -> Result<Done, String> {
    let mut doc = open(bytes)?;
    edits.sort_by_key(|e| std::cmp::Reverse((e.page, e.index)));
    let mut how = Vec::new();
    let mut gone = Vec::new();
    for group in edits.chunk_by(|a, b| a.page == b.page) {
        let page = group[0].page;
        let mut found = lines(&Page::read(&doc, page)?);
        let mut done: Vec<(&Edit, Line)> = Vec::new();
        let fail = |e: &Edit, why: String| json!({ "page": page, "id": e.index, "why": why }).to_string();
        for e in group {
            let k = found.iter().position(|l| l.runs[0] == e.index).ok_or_else(|| fail(e, "there is no such line".into()))?;
            let mut line = found.swap_remove(k);
            let old = line.text.clone();
            // spaces at the end are not shown for typing
            let new = if e.text.trim().is_empty() { String::new() } else { [e.text.trim_end(), &old[old.trim_end().len()..]].concat() };
            let changed = changes(&old, &new);
            let mut hard: Vec<char> = changed.iter().flat_map(|(_, s)| s.chars()).filter(|&c| joins(c)).collect();
            hard.sort();
            hard.dedup();
            if !hard.is_empty() {
                return Err(fail(e, format!("{} would be misspelt", hard.iter().map(|c| format!("“{c}”")).collect::<Vec<_>>().join(", "))));
            }
            gone.extend(lost(&old, &changed, &new));
            let mut other = Vec::new();
            for (at, new) in changed.into_iter().rev() {
                let at = line.best(at, &new);
                let (set, by) = set_part(&mut doc, page, &mut line, at, &new).map_err(|why| fail(e, why))?;
                other.extend(set.fallbacks.iter().map(|f| json!({ "font": f.font, "chars": f.chars.iter().collect::<String>() })));
                for r in done.iter_mut().flat_map(|(_, l)| &mut l.runs) {
                    *r = r.wrapping_add_signed(by);
                }
            }
            how.push(json!({ "page": page, "id": e.index, "otherFonts": other }));
            done.push((e, line));
        }
        let now = Page::read(&doc, page)?;
        let (width, height) = reader_ops::edit::PageGeom::of(&doc, now.id).size();
        for (e, line) in &done {
            let mut bounds = None;
            let mut written = String::new();
            for &index in &line.runs {
                let r = now.found.get(index).ok_or_else(|| fail(e, "a word would be lost".into()))?;
                written.push_str(&r.text);
                if !r.text.trim().is_empty() {
                    bounds = Some(bounds.map_or(r.rect, |b| around(b, r.rect)));
                }
            }
            // A gap between runs may represent a space. Every other character must survive.
            let letters = |c: &char| !c.is_whitespace();
            if written.chars().filter(letters).ne(e.text.chars().filter(letters)) {
                return Err(fail(e, "the new words would not read as typed".into()));
            }
            let Some(rect) = bounds else { continue };
            if rect[0] < -0.05 || rect[1] < -0.05 || rect[2] > width + 0.05 || rect[3] > height + 0.05 {
                return Err(fail(e, "the new text would go off the page".into()));
            }
            if let Some(words) = hit(&now, line, line.rect, rect) {
                return Err(fail(e, format!("runs into “{words}”")));
            }
        }
    }
    Ok(Done { bytes: save(&doc)?, report: json!({ "edits": how, "left": left(&doc, gone) }) })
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

    #[wasm_bindgen]
    pub fn page_lines(bytes: &[u8], page: usize) -> Result<String, JsError> {
        super::page_lines(bytes, page).map(|v| v.to_string()).map_err(|e| JsError::new(&e))
    }

    #[wasm_bindgen]
    pub fn edit_lines(bytes: &[u8], edits: &str) -> Result<Output, JsError> {
        let edits = serde_json::from_str(edits).map_err(|e| JsError::new(&e.to_string()))?;
        super::edit(bytes, edits).map(|d| Output { bytes: d.bytes, report: d.report.to_string() }).map_err(|e| JsError::new(&e))
    }

    /// One of the look-alike faces an edit falls back to, compressed as it is shipped. True once
    /// all of them are in.
    #[wasm_bindgen]
    pub fn add_face(file: &str, packed: Vec<u8>) -> bool {
        super::text::add_bundled(file, packed)
    }
}
