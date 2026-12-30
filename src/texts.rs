use std::collections::BTreeMap;

const ENGLISH: &str = include_str!("../locales/en.json");

pub fn texts() -> BTreeMap<String, String> {
    serde_json::from_str(ENGLISH).expect("bundled texts are a flat object of strings")
}
