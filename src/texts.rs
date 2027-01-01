use std::collections::BTreeMap;

const ENGLISH: &str = include_str!("../locales/en.json");

pub fn texts() -> BTreeMap<String, String> {
    serde_json::from_str(ENGLISH).expect("bundled texts are a flat object of strings")
}

pub(crate) fn text(id: &str) -> String {
    texts().remove(id).unwrap_or_else(|| id.to_owned())
}
