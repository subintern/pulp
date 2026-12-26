//! What a blackout has to reach outside the page's own drawing: the objects of the annotations it
//! took, the files attached, and the removed words wherever else the file holds them. The finished
//! file is not read again here: `lib/leaks.ts` does that, and shares nothing with this.

use std::borrow::Cow;
use std::collections::HashSet;
use std::ops::Range;

use reader_ops::edit::content;
use reader_ops::edit::redact::RedactReport;
use reader_ops::pdf::{Data, Dict, EditDoc, Obj, Ref, StreamObj};
use serde::Serialize;
use unicode_normalization::UnicodeNormalization;

/// What a reader or a search uses in place of the drawn text.
const ALT: [&[u8]; 3] = [b"ActualText", b"Alt", b"E"];
/// Strings that are never words of the document: font tables, colours, a default appearance.
const NO_WORDS: [&[u8]; 6] = [b"Registry", b"Ordering", b"CharSet", b"FontFamily", b"DA", b"Indexed"];
/// Streams under these keys are drawing instructions or font data.
const NO_TEXT: [&[u8]; 12] =
    [b"Contents", b"CharProcs", b"Indexed", b"ToUnicode", b"Encoding", b"CIDToGIDMap", b"CIDSet", b"FontFile", b"FontFile2", b"FontFile3", b"JBIG2Globals", b"DestOutputProfile"];

/// A letter or digit as it is compared: small, without its accent, a joined "fi" as two.
#[derive(Clone)]
struct Unit {
    c: char,
    at: Range<usize>,
    /// What stands between it and the one before: nothing, one comma, or anything else (a space).
    gap: Option<char>,
}

struct Term {
    given: String,
    /// Its letters and digits, each with whether something stands before it.
    units: Vec<(char, bool)>,
    /// Long enough to know it by its letters alone, however they are spaced or grouped.
    loose: bool,
    /// Found inside a longer word too. Shorter terms, and ordinary words in a row, are not.
    inside: bool,
}

/// The words to look for.
pub struct Words {
    terms: Vec<Term>,
    /// Under three letters or digits: such a word stands in too much unrelated text to look for.
    pub short: Vec<String>,
}

/// A place outside the page's drawing that held one of the words.
#[derive(Serialize, PartialEq)]
pub struct Found {
    term: String,
    place: String,
}

fn unseen(c: char) -> bool {
    matches!(c, '\u{ad}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}') || c.is_control() && !c.is_whitespace()
}

fn accent(c: char) -> bool {
    matches!(c, '\u{300}'..='\u{36f}')
}

/// A letter or digit, or a sign that belongs to one (Indian scripts).
fn in_word(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '\u{900}'..='\u{963}' | '\u{966}'..='\u{dff}')
}

fn units(text: &str) -> impl Iterator<Item = Unit> + Clone + '_ {
    text.char_indices()
        .filter(|(_, c)| !unseen(*c))
        .flat_map(|(i, c)| std::iter::once(c).nfkd().flat_map(char::to_lowercase).map(move |f| (i..i + c.len_utf8(), if f == 'ς' { 'σ' } else { f })))
        .filter(|(_, c)| !accent(*c))
        .scan(None, |gap, (at, c)| {
            let unit = in_word(c).then(|| Unit { c, at, gap: gap.take() });
            if unit.is_none() {
                *gap = Some(if gap.is_none() && c == ',' { ',' } else { ' ' });
            }
            Some(unit)
        })
        .flatten()
}

/// Whether two neighbours are one word or one number. "500" is no word of "15000" or "1,500".
fn joined(a: char, gap: Option<char>, b: char) -> bool {
    gap.is_none() || gap == Some(',') && a.is_ascii_digit() && b.is_ascii_digit()
}

impl Term {
    fn new(given: &str) -> Term {
        let units: Vec<(char, bool)> = units(given).map(|u| (u.c, u.gap.is_some())).collect();
        let loose = units.len() >= 6;
        let inside = loose && (!given.trim().contains(char::is_whitespace) || units.iter().any(|(c, _)| c.is_ascii_digit()));
        Term { given: given.to_string(), units, loose, inside }
    }

    /// Where `text` holds it (byte offsets).
    fn places(&self, text: &str) -> Vec<Range<usize>> {
        let mut out = Vec::new();
        let mut all = units(text);
        let mut before = None;
        while let Some(first) = all.next() {
            let cut = self.inside || !before.is_some_and(|b| joined(b, first.gap, first.c));
            if cut
                && first.c == self.units[0].0
                && let Some(end) = self.end(&first, all.clone())
            {
                let accents: usize = text[end..].chars().take_while(|c| accent(*c)).map(char::len_utf8).sum();
                out.push(first.at.start..end + accents);
            }
            before = Some(first.c);
        }
        out
    }

    fn end(&self, first: &Unit, mut rest: impl Iterator<Item = Unit>) -> Option<usize> {
        let (mut last, mut end) = (first.c, first.at.end);
        for &(c, apart) in &self.units[1..] {
            let u = rest.next().filter(|u| u.c == c && (self.loose || u.gap.is_some() == apart))?;
            (last, end) = (u.c, u.at.end);
        }
        (self.inside || !rest.next().is_some_and(|u| joined(last, u.gap, u.c))).then_some(end)
    }
}

/// Other ways to read `text`: an address with its %40 decoded, marked-up text without its tags.
fn readings(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    if text.contains(['%', '+']) {
        let b = text.as_bytes();
        let mut plain = Vec::with_capacity(b.len());
        let mut i = 0;
        while i < b.len() {
            let code = (b[i] == b'%').then(|| text.get(i + 1..i + 3)).flatten().and_then(|h| u8::from_str_radix(h, 16).ok());
            plain.push(code.unwrap_or(if b[i] == b'+' { b' ' } else { b[i] }));
            i += if code.is_some() { 3 } else { 1 };
        }
        out.push(String::from_utf8_lossy(&plain).into_owned());
    }
    if text.contains('<') {
        let mut tag = false;
        let bare = text.chars().filter(|&c| {
            let shown = !tag && c != '<';
            tag = c == '<' || tag && c != '>';
            shown
        });
        out.push(bare.collect::<String>().replace("&amp;", "&"));
    }
    out
}

/// The letters a PDF's own one-byte text has where Latin-1 has none.
const OWN: [char; 33] = [
    '•', '†', '‡', '…', '—', '–', 'ƒ', '⁄', '‹', '›', '−', '‰', '„', '“', '”', '‘', '’', '‚', '™', 'ﬁ', 'ﬂ', 'Ł', 'Œ', 'Š', 'Ÿ', 'Ž', 'ı', 'ł', 'œ', 'š', 'ž', '\u{9f}', '€',
];

fn decode(b: &[u8]) -> String {
    // between two escapes stands the language, not text
    let wide = |b: &[u8], of: fn([u8; 2]) -> u16| -> String {
        String::from_utf16_lossy(&b.chunks_exact(2).map(|c| of([c[0], c[1]])).collect::<Vec<_>>()).split('\u{1b}').step_by(2).collect()
    };
    match b {
        [0xfe, 0xff, rest @ ..] => wide(rest, u16::from_be_bytes),
        [0xff, 0xfe, rest @ ..] => wide(rest, u16::from_le_bytes),
        [0xef, 0xbb, 0xbf, rest @ ..] => String::from_utf8_lossy(rest).into_owned(),
        _ => std::str::from_utf8(b).map_or_else(|_| b.iter().map(|&c| if (0x80..=0xa0).contains(&c) { OWN[c as usize - 0x80] } else { c as char }).collect(), String::from),
    }
}

fn encode(s: &str) -> Vec<u8> {
    if s.is_ascii() { s.as_bytes().to_vec() } else { [0xfe, 0xff].into_iter().chain(s.encode_utf16().flat_map(u16::to_be_bytes)).collect() }
}

/// "D:20261226183500": a day somebody blacked out is not this one.
fn is_date(s: &[u8]) -> bool {
    s.starts_with(b"D:") && s.get(2).is_some_and(u8::is_ascii_digit)
}

impl Words {
    pub fn new(given: &[String]) -> Words {
        let (terms, short) = given.iter().filter(|g| !g.trim().is_empty()).map(|g| Term::new(g)).partition::<Vec<_>, _>(|t| t.units.len() > 2);
        Words { terms, short: short.into_iter().map(|t| t.given).collect() }
    }

    /// Which of the words `text` holds.
    fn held(&self, text: &str) -> Vec<usize> {
        if self.terms.is_empty() {
            return Vec::new();
        }
        let other = readings(text);
        (0..self.terms.len()).filter(|&t| std::iter::once(text).chain(other.iter().map(String::as_str)).any(|x| !self.terms[t].places(x).is_empty())).collect()
    }

    /// `text` with a "█" for each of the words; for all of it when a word is written in another way.
    fn blot(&self, text: &str) -> String {
        // every place first: a name taken out of an address would leave the rest of the address
        let mut places: Vec<Range<usize>> = self.terms.iter().flat_map(|t| t.places(text)).collect();
        places.sort_by_key(|at| at.start);
        let mut out = String::with_capacity(text.len());
        let mut done = 0;
        for at in places {
            if at.start >= done {
                out.push_str(&text[done..at.start]);
                out.push('█');
            }
            done = done.max(at.end);
        }
        out.push_str(&text[done..]);
        if self.held(&out).is_empty() { out } else { "█".into() }
    }
}

/// The pages' annotations: page, object, dictionary. One written straight into the page's list
/// becomes an object of its own first.
fn annots(doc: &mut EditDoc) -> Vec<(usize, Ref, Dict)> {
    let mut out = Vec::new();
    for (p, page) in doc.pages().into_iter().enumerate() {
        let Some(mut pd) = doc.get_dict(page) else { continue };
        let Some(Obj::Array(mut list)) = doc.dget(&pd, b"Annots") else { continue };
        let mut moved = false;
        for a in &mut list {
            if matches!(a, Obj::Dict(_)) {
                *a = Obj::Ref(doc.add(a.clone()));
                moved = true;
            }
            if let Some(r) = a.as_ref()
                && let Some(d) = doc.get_dict(r)
            {
                out.push((p, r, d));
            }
        }
        if moved {
            pd.set("Annots", Obj::Array(list));
            doc.set(page, Obj::Dict(pd));
        }
    }
    out
}

/// The annotations before a removal. The popups lose their /Parent until [`taken`]: the engine
/// would take every comment that has a popup, and leave the popup of the one it should take.
pub struct Before {
    annots: Vec<Ref>,
    popups: Vec<(Ref, Obj)>,
}

pub fn before(doc: &mut EditDoc) -> Before {
    let mut b = Before { annots: Vec::new(), popups: Vec::new() };
    for (_, r, mut d) in annots(doc) {
        if d.name(b"Subtype") == Some(b"Popup")
            && let Some(parent) = d.remove(b"Parent")
        {
            b.popups.push((r, parent));
            doc.set(r, Obj::Dict(d));
        }
        b.annots.push(r);
    }
    b
}

/// The objects of the annotations that went: with their popups, and with the form fields that have
/// no place left on a page. A field that has one loses its value.
pub fn taken(doc: &mut EditDoc, before: Before, report: &mut RedactReport) -> HashSet<Ref> {
    let left: HashSet<Ref> = annots(doc).into_iter().map(|(_, r, _)| r).collect();
    let mut gone: HashSet<Ref> = before.annots.into_iter().filter(|r| !left.contains(r)).collect();
    for (r, parent) in before.popups {
        if parent.as_ref().is_some_and(|p| gone.contains(&p)) {
            gone.insert(r);
        } else if let Some(mut d) = doc.get_dict(r) {
            d.set("Parent", parent);
            doc.set(r, Obj::Dict(d));
        }
    }
    let widgets: Vec<Dict> = gone.iter().filter_map(|r| doc.get_dict(*r)).filter(|d| d.name(b"Subtype") == Some(b"Widget")).collect();
    for mut below in widgets {
        for _ in 0..32 {
            let Some(r) = below.get(b"Parent").and_then(Obj::as_ref) else { break };
            let Some(mut field) = doc.get_dict(r) else { break };
            let kids = match doc.dget(&field, b"Kids") {
                Some(Obj::Array(k)) => k,
                _ => vec![],
            };
            if kids.iter().all(|k| k.as_ref().is_some_and(|k| gone.contains(&k))) {
                gone.insert(r);
            } else if empty_field(doc, &mut field) {
                report.fields_cleared += 1;
                doc.set(r, Obj::Dict(field.clone()));
            }
            below = field;
        }
    }
    gone
}

/// Take a field's value, and the look of the widgets that draw it: readers draw them again, empty.
fn empty_field(doc: &mut EditDoc, field: &mut Dict) -> bool {
    if [b"V".as_slice(), b"DV", b"RV", b"I"].iter().filter(|k| field.remove(k).is_some()).count() == 0 {
        return false;
    }
    field.remove(b"AP");
    field.remove(b"AS");
    if let Some(Obj::Array(kids)) = doc.dget(field, b"Kids") {
        for k in kids.iter().filter_map(Obj::as_ref) {
            if let Some(mut w) = doc.get_dict(k).filter(|w| !w.has(b"T")) {
                w.remove(b"AP");
                w.remove(b"AS");
                doc.set(k, Obj::Dict(w));
            }
        }
    }
    true
}

/// The text an annotation's appearances draw, the forms inside them included. `page` is a page of
/// `scratch` to read them through.
fn drawn(scratch: &mut EditDoc, page: Ref, annot: &Dict) -> String {
    let mut forms: Vec<Ref> = Vec::new();
    if let Some(Obj::Dict(ap)) = scratch.dget(annot, b"AP") {
        for (_, look) in ap.iter() {
            match scratch.resolve(look) {
                Obj::Dict(states) => forms.extend(states.iter().filter_map(|(_, s)| s.as_ref())),
                _ => forms.extend(look.as_ref()),
            }
        }
    }
    let was = scratch.get(page);
    let mut seen = HashSet::new();
    let mut text = String::new();
    while let Some(form) = forms.pop() {
        if !seen.insert(form) {
            continue;
        }
        let Some(Obj::Stream(s)) = scratch.get(form) else { continue };
        if !s.dict.has(b"BBox") {
            continue;
        }
        let mut pd = Dict::new();
        pd.set("Type", Obj::name(b"Page"));
        pd.set("MediaBox", s.dict.get(b"BBox").cloned().unwrap_or(Obj::Null));
        pd.set("Contents", form);
        if let Some(res) = s.dict.get(b"Resources") {
            pd.set("Resources", res.clone());
            if let Some(Obj::Dict(x)) = scratch.resolve(res).as_dict().and_then(|r| scratch.dget(r, b"XObject")) {
                forms.extend(x.iter().filter_map(|(_, o)| o.as_ref()));
            }
        }
        scratch.set(page, Obj::Dict(pd));
        for l in crate::lines(scratch, 0).unwrap_or_default() {
            text.push_str(&l.text);
            text.push('\n');
        }
    }
    if let Some(was) = was {
        scratch.set(page, was);
    }
    text
}

struct Sweep<'a> {
    doc: &'a mut EditDoc,
    words: &'a Words,
    gone: HashSet<Ref>,
    /// Whether files were attached; they went.
    files: bool,
    seen: HashSet<Ref>,
    /// Objects to visit, with the key they hang under and what to call the place.
    next: Vec<(Ref, Vec<u8>, Cow<'static, str>)>,
    place: Cow<'static, str>,
    /// In an annotation, whose place says more than the key does.
    annot: bool,
    found: Vec<Found>,
}

/// What to call the part of a file under a key; reads on from "is still".
fn part(key: &[u8]) -> Option<&'static str> {
    Some(match key {
        b"Outlines" => "in a bookmark",
        b"AcroForm" => "in a form field",
        b"StructTreeRoot" | b"ActualText" | b"Alt" => "in the text for screen readers",
        b"JavaScript" | b"JS" => "in a script",
        b"Dests" => "in a link target",
        b"OCProperties" => "in a layer name",
        b"Metadata" => "in the document properties",
        b"PieceInfo" => "in data left by another program",
        _ => return None,
    })
}

impl Sweep<'_> {
    fn note(&mut self, held: &[usize]) {
        for &t in held {
            let f = Found { term: self.words.terms[t].given.clone(), place: self.place.to_string() };
            if !self.found.contains(&f) {
                self.found.push(f);
            }
        }
    }

    /// The text of a value: a string, a name, a stream, or an array of them.
    fn text(&self, o: &Obj) -> String {
        match self.doc.resolve(o) {
            Obj::Str(s) | Obj::Name(s) => decode(&s),
            Obj::Array(a) => a.iter().map(|x| self.text(x)).collect::<Vec<_>>().join("\n"),
            Obj::Stream(s) => self.doc.stream_decoded(&s).map(|b| decode(&b)).unwrap_or_default(),
            _ => String::new(),
        }
    }

    fn visit(&mut self, r: Ref, place: impl Into<Cow<'static, str>>) {
        self.next.push((r, Vec::new(), place.into()));
        while let Some((r, key, place)) = self.next.pop() {
            self.place = place;
            if let Some(mut o) = self.doc.get(r)
                && self.value(&mut o, &key)
            {
                self.doc.set(r, o);
            }
        }
    }

    /// Whether `o`, a structure element's child, stands for an annotation that went.
    fn stands_for_gone(&self, o: &Obj) -> bool {
        !self.gone.is_empty() && self.doc.resolve(o).as_dict().is_some_and(|d| d.get(b"Obj").and_then(Obj::as_ref).is_some_and(|r| self.gone.contains(&r)))
    }

    /// Whether an entry goes whole: it points at an annotation that went, or it is a web address or
    /// a formatted text with one of the words, which cannot lose a part.
    fn drops(&mut self, o: &Obj, key: &[u8], under: &[u8]) -> bool {
        // what an attached file holds cannot be looked through, so none stays
        if matches!(key, b"AF" | b"EF" | b"EmbeddedFiles" | b"Collection") {
            self.files |= key == b"EF" || self.doc.resolve(o).as_dict().is_some_and(|d| d.has(b"Kids") || self.doc.dget(d, b"Names").is_some_and(|n| n.as_array().is_some_and(|n| !n.is_empty())));
            return true;
        }
        if o.as_ref().is_some_and(|r| self.gone.contains(&r)) || key == b"K" && self.stands_for_gone(o) {
            return true;
        }
        let whole = match key {
            b"RC" | b"RV" => self.text(o),
            b"Dest" | b"D" | b"SD" => match self.doc.resolve(o) {
                Obj::Name(target) => decode(&target),
                _ => return false,
            },
            _ if matches!(key, b"A" | b"PA" | b"Next" | b"OpenAction") || under == b"AA" => match self.doc.resolve(o).as_dict() {
                Some(a) if a.name(b"S") == Some(b"URI") => a.get(b"URI").map(|u| self.text(u)).unwrap_or_default(),
                _ => return false,
            },
            _ => return false,
        };
        let held = self.words.held(&whole);
        self.note(&held);
        !held.is_empty()
    }

    /// Look through a value, and what it points at later. True when it was changed.
    fn value(&mut self, o: &mut Obj, key: &[u8]) -> bool {
        match o {
            Obj::Ref(r) => {
                if self.seen.insert(*r) {
                    self.next.push((*r, key.to_vec(), self.place.clone()));
                }
                false
            }
            Obj::Str(s) if !NO_WORDS.contains(&key) && !is_date(s) => {
                let text = decode(s);
                let held = self.words.held(&text);
                self.note(&held);
                if held.is_empty() {
                    return false;
                }
                *s = encode(&self.words.blot(&text));
                true
            }
            Obj::Array(a) => {
                let key = if a.first().and_then(Obj::as_name) == Some(b"Indexed") { b"Indexed" } else { key };
                let had = a.len();
                a.retain(|x| !self.drops(x, key, b""));
                let dropped = a.len() != had;
                a.iter_mut().fold(dropped, |changed, x| self.value(x, key) | changed)
            }
            Obj::Dict(d) => self.dict(d, key),
            Obj::Stream(s) => {
                let changed = self.dict(&mut s.dict, key);
                if self.words.terms.is_empty() {
                    return changed;
                }
                if key == b"Contents" || s.dict.has(b"BBox") {
                    return self.properties(s) | changed;
                }
                let kind = s.dict.name(b"Subtype").or(s.dict.name(b"Type"));
                if NO_TEXT.contains(&key)
                    || matches!(kind, Some(b"Image" | b"Type1C" | b"CIDFontType0C" | b"OpenType" | b"CMap" | b"XRef" | b"ObjStm"))
                    || [b"Length1".as_slice(), b"FunctionType", b"ShadingType", b"N"].iter().any(|k| s.dict.has(k))
                {
                    return changed;
                }
                let held = self.words.held(&self.doc.stream_decoded(s).map(|b| decode(&b)).unwrap_or_default());
                self.note(&held);
                if held.is_empty() {
                    return changed;
                }
                *o = Obj::Null;
                true
            }
            _ => false,
        }
    }

    fn dict(&mut self, d: &mut Dict, key: &[u8]) -> bool {
        let bereft = d.get(b"K").is_some_and(|k| match self.doc.resolve(k) {
            Obj::Array(a) => a.iter().any(|x| self.stands_for_gone(x)),
            k => self.stands_for_gone(&k),
        });
        if bereft {
            self.unname(d);
        }
        let had = d.0.len();
        d.0.retain(|(k, v)| !self.drops(v, k, key));
        // the names of link targets are free text too
        if key == b"Dests" && ![b"Names".as_slice(), b"Kids"].iter().any(|k| d.has(k)) {
            d.0.retain(|(k, _)| {
                let held = self.words.held(&decode(k));
                self.note(&held);
                held.is_empty()
            });
        }
        let mut changed = bereft || d.0.len() != had;
        let widget = d.name(b"Subtype") == Some(b"Widget");
        if widget || [b"FT".as_slice(), b"T", b"Kids"].iter().any(|k| d.has(k)) {
            let value: String = [b"V".as_slice(), b"DV"].iter().filter_map(|k| d.get(k)).map(|v| self.text(v) + "\n").collect();
            let held = self.words.held(&value);
            self.note(&held);
            if !held.is_empty() {
                changed |= empty_field(self.doc, d);
            }
        }
        // the signature no longer fits the changed file, but its certificate names who signed
        let signature = d.has(b"ByteRange");
        if signature
            && let Some(Obj::Str(s)) = d.get(b"Contents")
        {
            let held = self.words.held(&decode(s).replace('\0', "").replace(char::is_control, " "));
            self.note(&held);
            if !held.is_empty() {
                d.remove(b"Contents");
                changed = true;
            }
        }
        let mut said = false;
        for (k, v) in &mut d.0 {
            if signature && k == b"Contents" {
                continue;
            }
            let place = part(k).filter(|_| !self.annot).map(|p| std::mem::replace(&mut self.place, p.into()));
            let under = if matches!(key, b"AP" | b"CharProcs" | b"AA") { key } else { k.as_slice() };
            let new = self.value(v, under);
            said |= new && k == b"Contents";
            changed |= new;
            if let Some(p) = place {
                self.place = p;
            }
        }
        // a text box draws its words as well: readers draw it again from what is left
        if said && d.name(b"Subtype") == Some(b"FreeText") {
            d.remove(b"AP");
        }
        changed
    }

    /// A structure element that lost an annotation: what it and those around it say in its place goes.
    fn unname(&mut self, element: &mut Dict) {
        ALT.iter().chain(&[b"T".as_slice()]).for_each(|k| drop(element.remove(k)));
        let mut up = element.get(b"P").and_then(Obj::as_ref);
        for _ in 0..64 {
            let Some(r) = up else { break };
            let Some(mut e) = self.doc.get_dict(r) else { break };
            if ALT.iter().filter(|k| e.remove(k).is_some()).count() > 0 {
                self.doc.set(r, Obj::Dict(e.clone()));
            }
            up = e.get(b"P").and_then(Obj::as_ref);
        }
    }

    /// The words in the properties written into a page's or a form's drawing instructions.
    fn properties(&mut self, s: &mut StreamObj) -> bool {
        let Some(data) = self.doc.stream_decoded(s) else { return false };
        let has_text = |rest: &[u8]| rest.windows(2).take(4096).take_while(|w| *w != b">>").any(|w| matches!(w[0], b'(' | b'<'));
        if !(0..data.len()).any(|i| data[i..].starts_with(b"<<") && has_text(&data[i + 2..])) {
            return false;
        }
        let (mut ops, complete) = content::parse_complete(&data);
        if !complete {
            return false;
        }
        let place = std::mem::replace(&mut self.place, "in the text for screen readers".into());
        let mut changed = false;
        for d in ops.iter_mut().flat_map(|op| &mut op.operands).filter_map(|o| if let Obj::Dict(d) = o { Some(d) } else { None }) {
            d.0.retain(|(_, v)| {
                let held = self.words.held(&self.text(v));
                self.note(&held);
                changed |= !held.is_empty();
                held.is_empty()
            });
        }
        self.place = place;
        if changed {
            s.dict.remove(b"Filter");
            s.dict.remove(b"DecodeParms");
            s.data = Data::Bytes(content::encode(&ops).into());
        }
        changed
    }
}

/// Take the words out of everything that is not page drawing, and everything in `gone` and every
/// attached file out of the document. Gives the places where the words were found, and whether
/// files were attached.
pub fn sweep(doc: &mut EditDoc, words: &Words, gone: HashSet<Ref>) -> (Vec<Found>, bool) {
    let notes: Vec<(usize, Ref, Dict)> = annots(doc).into_iter().filter(|(_, r, _)| !gone.contains(r)).collect();
    let pages = doc.pages();
    let seen = pages.iter().copied().chain(notes.iter().map(|n| n.1)).collect();
    let mut s = Sweep { doc, words, gone, files: false, seen, next: Vec::new(), place: "".into(), annot: true, found: Vec::new() };
    for (_, r, _) in notes.iter().filter(|n| n.2.name(b"Subtype") == Some(b"FileAttachment")) {
        s.gone.insert(*r);
        s.files = true;
    }
    let place = |page: usize, d: &Dict| {
        let kind = match d.name(b"Subtype") {
            Some(b"Link") => "a link",
            Some(b"Widget") => "a form field",
            Some(b"Stamp") => "a stamp",
            Some(b"FreeText") => "a text box",
            _ => "a comment",
        };
        format!("in {kind} on page {}", page + 1)
    };
    // What they draw comes first: a stamp with one of the words goes whole.
    if !words.terms.is_empty()
        && let Some(&page) = pages.first()
        && notes.iter().any(|(_, _, d)| d.has(b"AP"))
    {
        let mut scratch = s.doc.clone();
        for (p, r, d) in notes.iter().filter(|(_, _, d)| d.has(b"AP")) {
            let held = words.held(&drawn(&mut scratch, page, d));
            s.place = place(*p, d).into();
            s.note(&held);
            if held.is_empty() {
                continue;
            }
            if matches!(d.name(b"Subtype"), Some(b"Widget" | b"FreeText")) {
                let mut d = d.clone();
                d.remove(b"AP");
                d.remove(b"AS");
                s.doc.set(*r, Obj::Dict(d));
            } else {
                s.gone.insert(*r);
            }
        }
    }
    for (p, r, d) in &notes {
        if !s.gone.contains(r) {
            s.visit(*r, place(*p, d));
        }
    }
    s.annot = false;
    for (p, r) in pages.iter().enumerate() {
        s.visit(*r, format!("in the hidden data of page {}", p + 1));
    }
    if let Some(r) = s.doc.info_ref() {
        s.seen.insert(r);
        s.visit(r, "in the document properties");
    }
    if let Some(r) = s.doc.root() {
        s.seen.insert(r);
        s.visit(r, "in the hidden data of the file");
    }
    for r in std::mem::take(&mut s.gone) {
        s.doc.set(r, Obj::Null);
    }
    (s.found, s.files)
}
