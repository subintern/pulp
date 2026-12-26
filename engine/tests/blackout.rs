//! What was blacked out must be nowhere in the new file, and nothing else may go with it. Small
//! invented files; [`everything`] reads every object of the result, not only what a page shows.

use std::sync::Arc;

use pulp_pdf::{Area, Done};
use reader_ops::pdf::{EditDoc, Obj, Ref, Source};
use serde_json::{Value, json};

/// A PDF of `objects`, numbered from 1; the first is the catalog, the second the properties.
fn pdf(objects: &[String]) -> Vec<u8> {
    let mut out = String::from("%PDF-1.7\n");
    let mut at = Vec::new();
    for (i, o) in objects.iter().enumerate() {
        at.push(out.len());
        out += &format!("{} 0 obj\n{o}\nendobj\n", i + 1);
    }
    let xref = out.len();
    out += &format!("xref\n0 {}\n0000000000 65535 f \n", at.len() + 1);
    at.iter().for_each(|a| out += &format!("{a:010} 00000 n \n"));
    out += &format!("trailer\n<< /Size {} /Root 1 0 R /Info 2 0 R >>\nstartxref\n{xref}\n%%EOF\n", at.len() + 1);
    out.into_bytes()
}

fn stream(dict: &str, data: &str) -> String {
    format!("<< {dict} /Length {} >>\nstream\n{data}\nendstream", data.len())
}

/// Two pages (objects 4 and 5) with a line of text each, at 72, 700. `more` starts at object 9.
fn file(catalog: &str, info: &str, annots: [&str; 2], text: [&str; 2], more: &[String]) -> Vec<u8> {
    let page = |i: usize| {
        format!("<< /Type /Page /Parent 3 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 8 0 R >> >> /Contents {} 0 R /Annots [{}] >>", 6 + i, annots[i])
    };
    let content = |i: usize| stream("", &format!("BT /F1 12 Tf 72 700 Td ({}) Tj ET", text[i]));
    let mut objects = vec![
        format!("<< /Type /Catalog /Pages 3 0 R {catalog} >>"),
        format!("<< {info} >>"),
        "<< /Type /Pages /Kids [4 0 R 5 0 R] /Count 2 >>".into(),
        page(0),
        page(1),
        content(0),
        content(1),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".into(),
    ];
    objects.extend_from_slice(more);
    pdf(&objects)
}

/// An annotation's place over the line of text.
const OVER: &str = "/Rect [72 696 200 712]";
/// One far from it.
const AWAY: &str = "/Rect [72 100 200 116]";

fn black_out(bytes: &[u8], terms: &[&str]) -> Done {
    let line = Area { page: 0, rects: vec![[70.0, 78.0, 220.0, 98.0]] };
    pulp_pdf::remove(bytes, vec![line], &terms.iter().map(|t| t.to_string()).collect::<Vec<_>>()).unwrap()
}

/// All strings, names and decoded streams of a file, object by object.
fn everything(bytes: &[u8]) -> String {
    fn add(doc: &EditDoc, o: &Obj, out: &mut String) {
        match o {
            Obj::Str(s) if s.starts_with(&[0xfe, 0xff]) => *out += &String::from_utf16_lossy(&s[2..].chunks(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect::<Vec<_>>()),
            Obj::Str(s) | Obj::Name(s) => *out += &String::from_utf8_lossy(s),
            Obj::Array(a) => a.iter().for_each(|x| add(doc, x, out)),
            Obj::Dict(d) => d.iter().for_each(|(k, v)| {
                *out += &format!("/{} ", String::from_utf8_lossy(k));
                add(doc, v, out);
            }),
            Obj::Stream(s) => {
                add(doc, &Obj::Dict(s.dict.clone()), out);
                *out += &String::from_utf8_lossy(&doc.stream_decoded(s).unwrap());
            }
            _ => {}
        }
        out.push('\n');
    }
    let doc = EditDoc::open(Arc::new(Source::open(Arc::new(reader_ops::Bytes::Owned(bytes.to_vec())), None, 0).unwrap()));
    let mut out = String::new();
    for num in 1..=doc.source(0).max_object_number() {
        if let Some(o) = doc.get(Ref { src: 0, num, gn: 0 }) {
            add(&doc, &o, &mut out);
        }
    }
    out
}

fn places(list: &Value) -> Vec<&str> {
    list.as_array().unwrap().iter().map(|f| f["place"].as_str().unwrap()).collect()
}

#[test]
fn an_email_goes_with_its_links_on_every_page() {
    let mail = "ravi.kumar@example.in";
    let bytes = file(
        "/StructTreeRoot 9 0 R /MarkInfo << /Marked true >>",
        "",
        ["10 0 R", "11 0 R"],
        [mail, "Write to us"],
        &[
            "<< /Type /StructTreeRoot /K 12 0 R >>".into(),
            format!("<< /Type /Annot /Subtype /Link {OVER} /StructParent 0 /Contents (Mail to Ravi) /A << /S /URI /URI (mailto:{mail}) >> >>"),
            format!("<< /Type /Annot /Subtype /Link {OVER} /A 13 0 R >>"),
            "<< /Type /StructElem /S /Link /P 9 0 R /Pg 4 0 R /Alt (Mail to Ravi) /K [<< /Type /OBJR /Obj 10 0 R >>] >>".into(),
            "<< /S /URI /URI (mailto:Ravi.Kumar%40example.in?subject=Hello) >>".into(),
        ],
    );
    let done = black_out(&bytes, &[mail]);
    let all = everything(&done.bytes);
    assert!(!all.to_lowercase().contains("ravi"), "{all}");
    assert!(all.contains("Write to us"));
    assert_eq!(done.report["cleared"], json!([{ "term": mail, "place": "in a link on page 2" }]));
}

#[test]
fn a_blacked_out_form_field_takes_its_value_along() {
    let look = |text: &str| stream("/Type /XObject /Subtype /Form /BBox [0 0 128 16] /Resources << /Font << /F1 8 0 R >> >>", &format!("BT /F1 12 Tf 2 4 Td ({text}) Tj ET"));
    let bytes = file(
        "/AcroForm << /Fields [9 0 R 11 0 R 13 0 R] /CO [9 0 R 11 0 R] >> /StructTreeRoot 15 0 R",
        "",
        ["9 0 R 12 0 R 13 0 R", ""],
        ["", ""],
        &[
            format!("<< /Type /Annot /Subtype /Widget /FT /Tx /T (one) /TU (Name of Ravi) /V (Ravi Kumar) {OVER} /AP << /N 10 0 R >> >>"),
            look("Ravi Kumar"),
            "<< /FT /Tx /T (two) /V (Ravi Kumar) /DV (Ravi Kumar) /Kids [12 0 R] >>".into(),
            format!("<< /Type /Annot /Subtype /Widget /Parent 11 0 R {OVER} /AP << /N 10 0 R >> >>"),
            format!("<< /Type /Annot /Subtype /Widget /FT /Tx /T (three) /V (Meera Iyer) {AWAY} /AP << /N 14 0 R >> >>"),
            look("Meera Iyer"),
            "<< /Type /StructTreeRoot /K [<< /Type /StructElem /S /Form /P 15 0 R /K << /Type /OBJR /Obj 9 0 R >> >>] >>".into(),
        ],
    );
    // by hand, so without a word to look for
    let done = black_out(&bytes, &[]);
    let all = everything(&done.bytes);
    assert!(!all.contains("Ravi"), "{all}");
    assert_eq!(all.matches("Meera Iyer").count(), 2, "{all}");
}

#[test]
fn a_blacked_out_comment_takes_its_popup_along_and_no_other_comment() {
    let bytes = file(
        "",
        "",
        ["9 0 R 10 0 R 11 0 R 12 0 R", ""],
        ["Ravi Kumar", ""],
        &[
            format!("<< /Type /Annot /Subtype /Highlight {OVER} /T (Asha) /Contents (Ravi Kumar, PAN ABCPK1234F checked) /Popup 10 0 R >>"),
            "<< /Type /Annot /Subtype /Popup /Rect [400 100 500 200] /Parent 9 0 R >>".into(),
            format!("<< /Type /Annot /Subtype /Text {AWAY} /T (Asha) /Contents (Ask for the second page) /Popup 12 0 R >>"),
            "<< /Type /Annot /Subtype /Popup /Rect [400 300 500 400] /Parent 11 0 R >>".into(),
        ],
    );
    let all = everything(&black_out(&bytes, &[]).bytes);
    assert!(!all.contains("ABCPK1234F") && !all.contains("Ravi"), "{all}");
    assert!(all.contains("Ask for the second page"), "{all}");
    // the other popup, and the /Parent of it and of the two pages
    assert_eq!((all.matches("/Subtype Popup").count(), all.matches("/Parent").count()), (1, 3), "{all}");
}

#[test]
fn only_whole_words_go() {
    let bytes = file(
        "/AcroForm << /Fields [9 0 R 10 0 R] >> /Outlines 11 0 R",
        "/Title (Rent 1,500 or 15000)",
        ["9 0 R 10 0 R 13 0 R", ""],
        ["500", ""],
        &[
            format!("<< /Type /Annot /Subtype /Widget /FT /Tx /T (rent) /V (Rs 15000 per month) {AWAY} >>"),
            format!("<< /Type /Annot /Subtype /Widget /FT /Tx /T (fee) /V (Rs 500 once) {AWAY} >>"),
            "<< /Type /Outlines /First 12 0 R /Last 12 0 R /Count 1 >>".into(),
            "<< /Title (Chapter 1 Programme) /Parent 11 0 R /Dest [4 0 R /Fit] >>".into(),
            format!("<< /Type /Annot /Subtype /Text {AWAY} /Contents (Ram paid 500 of 2500) >>"),
        ],
    );
    let done = black_out(&bytes, &["500", "ram", "42"]);
    let all = everything(&done.bytes);
    for kept in ["Rent 1,500 or 15000", "Rs 15000 per month", "Chapter 1 Programme", "█ paid █ of 2500"] {
        assert!(all.contains(kept), "{kept}: {all}");
    }
    assert!(!all.contains("Rs 500 once"), "{all}");
    assert_eq!(places(&done.report["cleared"]), ["in a form field on page 1", "in a comment on page 1", "in a comment on page 1"]);
    assert_eq!(done.report["short_terms"], json!(["42"]));
}

#[test]
fn the_words_are_found_and_taken_out_wherever_they_hang() {
    let form = "/Type /XObject /Subtype /Form /BBox [0 0 200 20]";
    let bytes = file(
        "/Metadata 9 0 R /Outlines 10 0 R /PieceInfo << /Tool << /Private 12 0 R >> >> /Names << /JavaScript << /Names [(a) 13 0 R] >> /Dests << /Names [(Ravi Kumar) [4 0 R /Fit]] >> >> \
         /OCProperties << /OCGs [14 0 R] /D << /Order [14 0 R] >> >> /StructTreeRoot << /K << /S /P /ActualText (Ravi Kumar) >> >>",
        "/Author (Ravi   KUMAR)",
        ["", "15 0 R << /Type /Annot /Subtype /Text /Rect [0 0 9 9] /RC (<p>Ravi <b>Kumar</b></p>) >>"],
        ["Ravi Kumar", ") Tj /Span << /ActualText (Ravi Kumar) >> BDC (Statement) Tj EMC ("],
        &[
            stream("/Type /Metadata /Subtype /XML", "<dc:creator>Ravi Kumar</dc:creator>"),
            "<< /Type /Outlines /First 11 0 R /Last 11 0 R /Count 1 >>".into(),
            "<< /Title <FEFF00520061007600690020004B0075006D00610072> /Parent 10 0 R >>".into(),
            stream("", "draft for Ravi Kumar"),
            "<< /S /JavaScript /JS (app.alert\\('Ravi Kumar'\\)) >>".into(),
            "<< /Type /OCG /Name (Ravi Kumar) >>".into(),
            format!("<< /Type /Annot /Subtype /Stamp {OVER} /AP << /N 16 0 R >> >>"),
            stream(&format!("{form} /Resources << /XObject << /X 17 0 R >> >>"), "/X Do"),
            stream(&format!("{form} /Resources << /Font << /F1 8 0 R >> >>"), "BT /F1 12 Tf (Ravi Ku) Tj (mar) Tj ET"),
            "(Ravi Kumar in an object nothing points at)".into(),
        ],
    );
    let everywhere = [
        "in a stamp on page 2",
        "in a comment on page 2",
        "in the text for screen readers",
        "in the document properties",
        "in a bookmark",
        "in data left by another program",
        "in a script",
        "in a link target",
        "in a layer name",
    ];
    let sorted = |list: &Value| {
        let mut p: Vec<String> = places(list).into_iter().map(String::from).collect();
        p.sort();
        p
    };
    let done = black_out(&bytes, &["Ravi Kumar"]);
    let mut want = everywhere.map(String::from).to_vec();
    want.sort();
    assert_eq!(sorted(&done.report["cleared"]), want);
    let all = everything(&done.bytes);
    assert!(!all.contains("Ravi") && !all.contains("KUMAR"), "{all}");
    assert!(all.contains("Statement"), "{all}");
}

#[test]
fn a_name_marked_with_its_address_leaves_no_part_of_the_address() {
    let bytes = file("", "/Author (zoe.kranz@example.org) /Subject (Zoe Kranz)", ["", ""], ["Kranz", ""], &[]);
    let all = everything(&black_out(&bytes, &["Kranz", "zoe.kranz@example.org"]).bytes);
    assert!(!all.contains("zoe.") && !all.contains("example.org") && all.contains("Zoe █"), "{all}");
}

#[test]
fn other_spellings_of_a_word_go_too() {
    let bytes = file(
        "/Outlines 9 0 R /StructTreeRoot << /K [<< /S /P /E (4821-7730\\2401195) >> << /S /P /Alt (482177301195) >> << /S /P /T <FEFF004B0072006100AD006E007A0065006C> >>] >>",
        "/Title (\\227koda) /Subject <FEFF0053030C006B006F00640061> /Keywords <FEFFFB0100670061006E> /Author (DrKranzel) /ModDate (D:20260101120000)",
        ["", ""],
        ["Name", ") Tj /Artifact << /Type /Pagination /Contents (Kranzel) >> BDC (Page) Tj EMC ("],
        &["<< /Type /Outlines /First 10 0 R /Last 10 0 R /Count 1 >>".into(), "<< /Title <FEFF001B0065006E001B004B00720061006E007A0065006C> /Parent 9 0 R >>".into()],
    );
    let done = black_out(&bytes, &["Kranzel", "\u{160}koda", "figan", "4821 7730 1195", "20260101"]);
    let all = everything(&done.bytes).to_lowercase();
    for gone in ["kra", "zel", "koda", "gan", "7730", "482177"] {
        assert!(!all.contains(gone), "{gone}: {all}");
    }
    for kept in ["d:20260101120000", "/title █", "dr█", "page"] {
        assert!(all.contains(kept), "{kept}: {all}");
    }
}

#[test]
fn attached_files_go_and_the_text_stays() {
    let bytes = file(
        "/Names << /EmbeddedFiles << /Names [(a.txt) 9 0 R] >> >> /AF [9 0 R] /Collection << /View /T >>",
        "",
        ["", "11 0 R"],
        ["Ravi", "Statement"],
        &[
            "<< /Type /Filespec /F (a.txt) /EF << /F 10 0 R >> >>".into(),
            stream("/Type /EmbeddedFile", "Ravi in a file"),
            format!("<< /Type /Annot /Subtype /FileAttachment {AWAY} /FS 9 0 R >>"),
        ],
    );
    let done = black_out(&bytes, &["Ravi"]);
    let all = everything(&done.bytes);
    assert!(!all.contains("a.txt") && !all.contains("Ravi") && !all.contains("/Collection"), "{all}");
    assert!(all.contains("Statement"), "{all}");
    assert_eq!(done.report["files"], json!(true));
    assert_eq!(black_out(&file("", "", ["", ""], ["Ravi", ""], &[]), &["Ravi"]).report["files"], json!(false));
}

#[test]
fn text_past_the_edge_of_a_page_goes_and_the_page_keeps_its_own() {
    let bytes = file("", "", ["", ""], ["Ravi", "Statement) Tj 628 0 Td (outside Ravi) Tj -628 200 Td (above) Tj 0 -780 Td (Last line"], &[]);
    let all = everything(&black_out(&bytes, &["Ravi"]).bytes);
    assert!(!all.contains("outside") && !all.contains("Ravi") && !all.contains("above"), "{all}");
    assert!(all.contains("Statement") && all.contains("Last line"), "{all}");
}
