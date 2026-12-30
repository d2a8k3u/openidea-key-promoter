use serde::{Deserialize, Serialize};

use crate::shortcut::CardKind;

pub const CARD_GAP_MS: u64 = 30_000;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Card {
    pub kind: CardKind,
    pub action: String,
    pub title: String,
    pub keys: String,
    pub misses: u32,
    pub streak: u8,
    pub motion: bool,
    pub intro: bool,
    pub at_ms: u64,
}

pub fn allowed(last_card_ms: Option<u64>, now_ms: u64) -> bool {
    last_card_ms.and_then(|last_ms| now_ms.checked_sub(last_ms)).is_none_or(|elapsed_ms| elapsed_ms >= CARD_GAP_MS)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn card_is_allowed_again_after_30_seconds() {
        let last_ms = 1_798_416_000_000;

        assert!(allowed(None, last_ms));
        assert!(!allowed(Some(last_ms), last_ms + 29_999));
        assert!(allowed(Some(last_ms), last_ms + 30_000));
        assert!(allowed(Some(last_ms), last_ms - 1));
    }

    #[test]
    fn card_shape_is_the_contract() {
        let card = Card {
            kind: CardKind::Tip,
            action: "file.open".to_owned(),
            title: "Go to File…".to_owned(),
            keys: "⇧⌘O".to_owned(),
            misses: 4,
            streak: 0,
            motion: true,
            intro: false,
            at_ms: 1_798_416_000_000,
        };

        assert_eq!(
            serde_json::to_string(&card).expect("card is writable"),
            r#"{"kind":"tip","action":"file.open","title":"Go to File…","keys":"⇧⌘O","misses":4,"streak":0,"motion":true,"intro":false,"at_ms":1798416000000}"#
        );
    }
}
