//! What pulp must get right, on a real two-page form: an edit that stays put.

use pulp_pdf::Edit;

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
