use serde::Deserialize;
use serde_json::{Map, Value, json};

use crate::card::{CARD_MS, Card};
use crate::keys::strokes_of;
use crate::shortcut::GOAL;
use crate::texts::texts;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum FromPage {
    Ready,
    Shown { id: u64 },
    Left { id: u64, ms: u32 },
    Mute { id: u64 },
    Closed { id: u64 },
    Unreadable,
}

pub fn from_page(message: &str) -> Option<FromPage> {
    let fields: Map<String, Value> = serde_json::from_str(message).ok()?;
    FromPage::deserialize(Value::Object(fields)).ok()
}

pub fn card_message(card: &Card, remaining_ms: u32, motion: bool) -> String {
    message_with("card", card, remaining_ms, motion)
}

pub fn pressed_message(card: &Card, motion: bool) -> String {
    message_with("pressed", card, CARD_MS, motion)
}

fn message_with(message_type: &str, card: &Card, remaining_ms: u32, motion: bool) -> String {
    let split = strokes_of(&card.keys);
    json!({
        "type": message_type,
        "card": {
            "id": card.at_ms,
            "kind": card.kind,
            "title": plain_title(&card.title),
            "strokes": split.strokes,
            "joiner": split.joiner,
            "misses": card.misses,
            "streak": card.streak,
            "goal": GOAL,
            "intro": card.intro,
            "motion": motion,
            "remainingMs": remaining_ms,
            "strings": texts(),
        },
    })
    .to_string()
}

pub fn none_message() -> String {
    json!({ "type": "none" }).to_string()
}

pub fn muted_message(id: u64, ok: bool) -> String {
    json!({ "type": "muted", "id": id, "ok": ok }).to_string()
}

pub fn plain_title(title: &str) -> &str {
    title.strip_suffix('…').unwrap_or(title)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TIP: &str = r#"{"kind":"tip","action":"file.open","title":"Go to File…","keys":"⇧⌘O","misses":4,"streak":0,"motion":true,"intro":false,"at_ms":1798416000000}"#;

    fn tip() -> Card {
        serde_json::from_str(TIP).expect("card is readable")
    }

    fn parsed(message: &str) -> Value {
        serde_json::from_str(message).expect("message is JSON")
    }

    #[test]
    fn card_message_carries_everything_the_page_needs() {
        let expected = json!({
            "type": "card",
            "card": {
                "id": 1_798_416_000_000_u64,
                "kind": "tip",
                "title": "Go to File",
                "strokes": [["⇧", "⌘", "O"]],
                "joiner": false,
                "misses": 4,
                "streak": 0,
                "goal": 5,
                "intro": false,
                "motion": true,
                "remainingMs": 4000,
                "strings": parsed(include_str!("../locales/en.json")),
            },
        });

        assert_eq!(parsed(&card_message(&tip(), 4_000, true)), expected);
    }

    #[test]
    fn motion_and_time_left_come_from_the_caller() {
        let card = Card { intro: true, ..tip() };

        let message = parsed(&card_message(&card, 1_500, false));

        assert_eq!(message["card"]["motion"], json!(false));
        assert_eq!(message["card"]["remainingMs"], json!(1500));
        assert_eq!(message["card"]["intro"], json!(true));
    }

    #[test]
    fn pressed_message_has_the_card_fields() {
        for motion in [true, false] {
            let pressed = parsed(&pressed_message(&tip(), motion));

            assert_eq!(pressed["type"], json!("pressed"));
            assert_eq!(pressed["card"], parsed(&card_message(&tip(), 4_000, motion))["card"]);
        }
    }

    #[test]
    fn title_loses_one_trailing_ellipsis() {
        let table = [("Go to File…", "Go to File"), ("Wait……", "Wait…"), ("Save", "Save"), ("…", "")];
        for (title, plain) in table {
            assert_eq!(plain_title(title), plain);
        }
    }

    #[test]
    fn title_reaches_the_page_unchanged() {
        for title in ["<img onerror=x>", r#"{keys} "quoted""#] {
            let card = Card { title: title.to_owned(), ..tip() };

            assert_eq!(parsed(&card_message(&card, 4_000, true))["card"]["title"], json!(title));
        }
    }

    #[test]
    fn page_messages_are_read() {
        for (message, expected) in [
            (r#"{"type":"ready"}"#, FromPage::Ready),
            (r#"{"type":"shown","id":1798416000000}"#, FromPage::Shown { id: 1_798_416_000_000 }),
            (r#"{"type":"left","id":7,"ms":4294967295}"#, FromPage::Left { id: 7, ms: u32::MAX }),
            (r#"{"type":"mute","id":7}"#, FromPage::Mute { id: 7 }),
            (r#"{"type":"closed","id":7,"reason":"time"}"#, FromPage::Closed { id: 7 }),
            (r#"{"type":"unreadable"}"#, FromPage::Unreadable),
        ] {
            assert_eq!(from_page(message), Some(expected), "{message}");
        }
    }

    #[test]
    fn other_messages_are_refused() {
        for message in [
            "",
            "{",
            "null",
            "[]",
            r#"["ready"]"#,
            r#"{"type":"party"}"#,
            r#"{"type":"shown"}"#,
            r#"{"type":"shown","id":"7"}"#,
            r#"{"type":"left","id":7,"ms":1500.5}"#,
            r#"{"type":"left","id":7,"ms":-1}"#,
            r#"{"type":"left","id":7,"ms":4294967296}"#,
        ] {
            assert_eq!(from_page(message), None, "{message}");
        }
    }

    #[test]
    fn answers_have_their_shape() {
        assert_eq!(parsed(&none_message()), json!({ "type": "none" }));
        assert_eq!(parsed(&muted_message(7, false)), json!({ "type": "muted", "id": 7, "ok": false }));
    }
}
