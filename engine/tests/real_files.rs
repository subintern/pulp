//! The two things pulp must get right, on a real two-page form: an edit that stays put, and a
//! removal that is final.

use pulp_pdf::{Area, Edit};

const FORM: &[u8] = include_bytes!("data/intake-form.pdf");

fn page(bytes: &[u8]) -> Vec<serde_json::Value> {
    pulp_pdf::page_lines(bytes, 0).unwrap().as_array().unwrap().clone()
}

fn all_text(bytes: &[u8]) -> String {
    page(bytes).iter().map(|r| r["text"].as_str().unwrap()).collect::<Vec<_>>().join("\n")
}

fn find(words: &str) -> serde_json::Value {
    page(FORM).into_iter().find(|r| r["text"].as_str().unwrap().contains(words)).expect("the line")
}

#[test]
fn an_edited_line_is_the_only_line_that_changes() {
    let run = find("Asha Rao");
    let text = run["text"].as_str().unwrap().replace("Asha Rao", "Meera Iyer");
    let done = pulp_pdf::edit(FORM, vec![Edit { page: 0, index: run["id"].as_u64().unwrap() as usize, text }]).unwrap();
    assert_eq!(all_text(&done.bytes), all_text(FORM).replace("Asha Rao", "Meera Iyer"));
}

#[test]
fn removed_text_is_gone_from_the_saved_file() {
    let r: Vec<f64> = find("98480")["rect"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
    let areas = vec![Area { page: 0, rects: vec![[r[0], r[1], r[2], r[3]]] }];
    let saved = pulp_pdf::remove(FORM, areas, &["98480 00000".to_owned()]).unwrap().bytes;
    let text = all_text(&saved);
    assert!(!text.contains("98480"), "the number is still in the page text");
    assert!(text.contains("Asha Rao"), "a neighbouring line was lost");
    assert!(!saved.windows(5).any(|w| w == b"98480"), "the number is still in the raw bytes");
}
