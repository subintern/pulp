//! Changes to lines that a PDF stores in pieces, on small invented pages.

use pulp_pdf::Edit;
use serde_json::Value;

const REGULAR: &str = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
const BOLD: &str = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";

/// One page that draws `content`; `more` are objects from number 7 on, `page` more of the page's keys.
fn pdf(content: &str, page: &str, more: &[&str]) -> Vec<u8> {
    let mut objects = vec![
        "<< /Type /Catalog /Pages 2 0 R /Outlines 7 0 R >>".to_string(),
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".into(),
        format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents 6 0 R /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> {page} >>"),
        REGULAR.into(),
        BOLD.into(),
        format!("<< /Length {} >>\nstream\n{content}\nendstream", content.len()),
    ];
    objects.extend(more.iter().map(|o| o.to_string()));
    let mut out = "%PDF-1.7\n".to_string();
    let mut at = Vec::new();
    for (i, o) in objects.iter().enumerate() {
        at.push(out.len());
        out += &format!("{} 0 obj\n{o}\nendobj\n", i + 1);
    }
    let start = out.len();
    out += &format!("xref\n0 {}\n0000000000 65535 f \n", at.len() + 1);
    for a in &at {
        out += &format!("{a:010} 00000 n \n");
    }
    out += &format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n", at.len() + 1);
    out.into_bytes()
}

fn lines(bytes: &[u8]) -> Vec<Value> {
    pulp_pdf::page_lines(bytes, 0).unwrap().as_array().unwrap().clone()
}

fn texts(bytes: &[u8]) -> Vec<String> {
    lines(bytes).iter().map(|l| l["text"].as_str().unwrap().trim_end().to_string()).collect()
}

fn change(bytes: &[u8], to: &[(&str, &str)]) -> Result<pulp_pdf::Done, String> {
    let found = lines(bytes);
    let id = |old: &str| found.iter().find(|l| l["text"].as_str().unwrap().trim() == old).unwrap_or_else(|| panic!("{old} in {found:?}"))["id"].as_u64().unwrap() as usize;
    pulp_pdf::edit(bytes, to.iter().map(|(old, new)| Edit { page: 0, index: id(old), text: new.to_string() }).collect())
}

/// The runs in the content of the finished file: font, text and where each starts.
fn runs(bytes: &[u8]) -> Vec<(String, String, f64)> {
    use reader_ops::{Bytes, edit::text, pdf::{EditDoc, Source}};
    let doc = EditDoc::open(std::sync::Arc::new(Source::open(std::sync::Arc::new(Bytes::Owned(bytes.to_vec())), None, 0).unwrap()));
    text::runs(&doc, 0).unwrap().into_iter().filter(|r| !r.text.is_empty()).map(|r| (r.font, r.text, (r.rect[0] * 10.0).round() / 10.0)).collect()
}

#[test]
fn a_word_beside_two_changed_lines_stays() {
    let raised = pdf("BT /F1 9 Tf 1 0 0 1 50 200 Tm (Area 50 m) Tj /F1 5 Tf 1 0 0 1 95 204 Tm (2) Tj /F1 9 Tf 1 0 0 1 98 200 Tm ( of land) Tj ET", "", &[]);
    assert_eq!(texts(&raised), ["Area 50 m", "2", "of land"].map(|s| if s == "of land" { " of land" } else { s }));
    let done = change(&raised, &[("2", ""), ("Area 50 m", "Area 60 m")]).unwrap();
    let all: String = texts(&done.bytes).concat();
    assert!(all.starts_with("Area 60 m") && all.ends_with(" of land"), "{all}");
}

#[test]
fn a_change_keeps_the_style_and_the_column_of_the_rest() {
    let bold = pdf("BT 1 0 0 1 50 200 Tm /F1 9 Tf (Pay ) Tj 0 g /F2 9 Tf (500) Tj 0 g /F1 9 Tf ( by ) Tj 0 g /F2 9 Tf (Friday) Tj 0 g /F1 9 Tf ( noon) Tj ET", "", &[]);
    let done = change(&bold, &[("Pay 500 by Friday noon", "Pay 5000 by Monday noon")]).unwrap();
    assert_eq!(texts(&done.bytes), ["Pay 5000 by Monday noon"]);
    let fonts: Vec<_> = runs(&done.bytes).into_iter().map(|(f, t, _)| (f, t)).collect();
    let is = |f: &str, t: &str| (f.to_string(), t.to_string());
    assert_eq!(fonts, [is("Helvetica", "Pay "), is("Helvetica-Bold", "5000"), is("Helvetica", " by "), is("Helvetica-Bold", "Monday"), is("Helvetica", " noon")]);

    let row = pdf("BT /F1 9 Tf 1 0 0 1 50 200 Tm (10.00) Tj 1 0 0 1 82 200 Tm (18%) Tj 1 0 0 1 110 200 Tm (1,200.00) Tj ET", "", &[]);
    let done = change(&row, &[("10.00 18% 1,200.00", "10.00 8% 1,300.00")]).unwrap();
    assert_eq!(runs(&done.bytes).into_iter().map(|(_, t, x)| (t, x)).collect::<Vec<_>>(), [("10.00".to_string(), 50.0), ("8%".to_string(), 82.0), ("1,300.00".to_string(), 110.0)]);
}

#[test]
fn a_line_that_would_run_into_the_next_words_is_refused() {
    let row = pdf("BT /F1 9 Tf 1 0 0 1 50 200 Tm (Rent) Tj 1 0 0 1 90 200 Tm (4,500.00) Tj ET", "", &[]);
    assert!(change(&row, &[("Rent", "Rent and water")]).err().unwrap().contains("runs into “4,500.00”"));
    assert_eq!(texts(&change(&row, &[("Rent", "Lease")]).unwrap().bytes), ["Lease", "4,500.00"]);
    let edge = pdf("BT /F1 12 Tf 320 200 Td (Rent) Tj 0 -25 Td (Other) Tj ET", "/CropBox [0 0 355 300]", &[]);
    assert!(change(&edge, &[("Rent", "Rent and water"), ("Other", "Paid")]).err().unwrap().contains("off the page"));
    let next = pdf("BT /F1 9 Tf 1 0 0 1 50 200 Tm (10.00) Tj 1 0 0 1 82 200 Tm (18%) Tj ET", "", &[]);
    assert!(change(&next, &[("10.00 18%", "1000000.00 18%")]).err().unwrap().contains("runs into"));
}

#[test]
fn the_copied_text_goes_with_the_old_words_and_the_rest_is_named() {
    let tagged = pdf(
        "/P << /MCID 0 >> BDC BT /F1 9 Tf 50 200 Td /Span << /ActualText (Offer for Asha Rao) >> BDC (Offer for Asha Rao) Tj EMC ET EMC",
        "/StructParents 0",
        &["<< /Type /Outlines /First 8 0 R /Last 8 0 R /Count 1 >>", "<< /Title (Offer for Asha Rao) /Parent 7 0 R /Dest [3 0 R /Fit] >>"],
    );
    let done = change(&tagged, &[("Offer for Asha Rao", "Offer for Meera Iyer")]).unwrap();
    assert_eq!(done.report["left"], serde_json::json!(["Asha Rao"]));
    let partial = pdf("BT /F1 9 Tf 50 200 Td (Offer for Asha Rao) Tj ET", "/Annots [7 0 R]", &["<< /Type /Annot /Subtype /Text /Contents (Rao) /Rect [1 2 3 4] >>"]);
    let done = change(&partial, &[("Offer for Asha Rao", "Offer for Meera Iyer")]).unwrap();
    assert_eq!(done.report["left"], serde_json::json!(["Rao"]));
    let hidden = pdf("BT /F1 9 Tf 3 Tr 50 200 Td (Behind) Tj 0 Tr 0 -20 Td (In front) Tj ET", "", &[]);
    assert_eq!(lines(&hidden).iter().map(|l| l["hidden"].as_bool().unwrap()).collect::<Vec<_>>(), [true, false]);
}
