use std::collections::BTreeMap;

use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};

use crate::card::{CARD_MS, Card};
use crate::keys::strokes_of;
use crate::shortcut::{GOAL, List, Shortcut, weekly_totals};
use crate::texts::texts;
use crate::week::{Week, start_ms};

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

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum FromOverview {
    Ready,
    Mute { action: String },
    Unmute { action: String },
    Reset,
    Unreadable,
}

pub fn from_page<T: DeserializeOwned>(message: &str) -> Option<T> {
    let fields: Map<String, Value> = serde_json::from_str(message).ok()?;
    T::deserialize(Value::Object(fields)).ok()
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

pub fn overview_message(shortcuts: &BTreeMap<String, Shortcut>, current_week: u32, motion: bool) -> String {
    let rows_of = |list: List| -> Vec<Value> {
        shortcuts
            .iter()
            .filter(|(_, shortcut)| shortcut.list() == list)
            .map(|(action, shortcut)| row_of(action, shortcut))
            .collect()
    };
    json!({
        "type": "overview",
        "strings": texts(),
        "goal": GOAL,
        "motion": motion,
        "weeks": weekly_totals(shortcuts.values(), current_week).each_ref().map(week_of),
        "missed": rows_of(List::Missed),
        "learned": rows_of(List::Learned),
        "muted": rows_of(List::Muted),
    })
    .to_string()
}

fn week_of(week: &Week) -> Value {
    json!({
        "startMs": start_ms(week.index),
        "keys": week.keys,
        "total": u64::from(week.keys) + u64::from(week.clicks),
    })
}

fn row_of(action: &str, shortcut: &Shortcut) -> Value {
    let split = strokes_of(shortcut.keys());
    json!({
        "action": action,
        "title": plain_title(shortcut.title()),
        "strokes": split.strokes,
        "joiner": split.joiner,
        "misses": shortcut.misses(),
        "streak": shortcut.streak(),
    })
}

pub fn drawable(action: &str, shortcut: &Shortcut) -> bool {
    !action.is_empty()
        && !plain_title(shortcut.title()).is_empty()
        && !strokes_of(shortcut.keys()).strokes.is_empty()
        && shortcut.streak() <= GOAL
}

pub fn changed_message() -> String {
    json!({ "type": "changed" }).to_string()
}

pub fn plain_title(title: &str) -> &str {
    title.strip_suffix('…').unwrap_or(title)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shortcut::muted;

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
            assert_eq!(from_page::<FromPage>(message), None, "{message}");
        }
    }

    #[test]
    fn overview_page_messages_are_read() {
        let action = || "file.open".to_owned();
        for (message, expected) in [
            (r#"{"type":"ready"}"#, FromOverview::Ready),
            (r#"{"type":"mute","action":"file.open"}"#, FromOverview::Mute { action: action() }),
            (r#"{"type":"unmute","action":"file.open"}"#, FromOverview::Unmute { action: action() }),
            (r#"{"type":"reset"}"#, FromOverview::Reset),
            (r#"{"type":"unreadable"}"#, FromOverview::Unreadable),
        ] {
            assert_eq!(from_page(message), Some(expected), "{message}");
        }

        for message in
            [r#"{"type":"mute"}"#, r#"{"type":"unmute","action":7}"#, r#"["reset"]"#, "{", r#"{"type":"party"}"#]
        {
            assert_eq!(from_page::<FromOverview>(message), None, "{message}");
        }
        assert_eq!(from_page::<FromPage>(r#"{"type":"reset"}"#), None);
    }

    fn stored(value: Value) -> Shortcut {
        serde_json::from_value(value).expect("shortcut is readable")
    }

    fn learning(title: &str, keys: &str, streak: u8) -> Shortcut {
        stored(json!({
            "title": title,
            "keys": keys,
            "misses": 4,
            "streak": streak,
            "phase": { "learning": { "scheduled": 4, "tip_waiting": false } },
            "muted": false,
            "praised": true,
            "carded": true,
            "weeks": [{ "index": 2974, "keys": 14, "clicks": 6 }],
        }))
    }

    #[test]
    fn overview_message_is_the_contract() {
        let learned = stored(json!({
            "title": "Save All",
            "keys": "Ctrl+K, Ctrl+S",
            "misses": 2,
            "streak": 5,
            "phase": { "learned": { "clicks": 0 } },
            "muted": false,
            "praised": true,
            "carded": true,
            "weeks": [{ "index": 2973, "keys": u32::MAX, "clicks": u32::MAX }],
        }));
        let shortcuts = BTreeMap::from([
            ("file.open".to_owned(), learning("Go to File…", "⇧⌘O", 1)),
            ("file.saveAll".to_owned(), learned),
            ("view.zoom".to_owned(), muted(learning("Zoom", "⌘K ⌘Z", 0))),
        ]);

        let expected = json!({
            "type": "overview",
            "strings": parsed(include_str!("../locales/en.json")),
            "goal": 5,
            "motion": false,
            "weeks": [
                { "startMs": 1_794_182_400_000_u64, "keys": 0, "total": 0 },
                { "startMs": 1_794_787_200_000_u64, "keys": 0, "total": 0 },
                { "startMs": 1_795_392_000_000_u64, "keys": 0, "total": 0 },
                { "startMs": 1_795_996_800_000_u64, "keys": 0, "total": 0 },
                { "startMs": 1_796_601_600_000_u64, "keys": 0, "total": 0 },
                { "startMs": 1_797_206_400_000_u64, "keys": 0, "total": 0 },
                { "startMs": 1_797_811_200_000_u64, "keys": 4_294_967_295_u64, "total": 8_589_934_590_u64 },
                { "startMs": 1_798_416_000_000_u64, "keys": 14, "total": 20 },
            ],
            "missed": [{
                "action": "file.open",
                "title": "Go to File",
                "strokes": [["⇧", "⌘", "O"]],
                "joiner": false,
                "misses": 4,
                "streak": 1,
            }],
            "learned": [{
                "action": "file.saveAll",
                "title": "Save All",
                "strokes": [["Ctrl", "K"], ["Ctrl", "S"]],
                "joiner": true,
                "misses": 2,
                "streak": 5,
            }],
            "muted": [{
                "action": "view.zoom",
                "title": "Zoom",
                "strokes": [["⌘", "K"], ["⌘", "Z"]],
                "joiner": false,
                "misses": 4,
                "streak": 0,
            }],
        });
        assert_eq!(parsed(&overview_message(&shortcuts, 2974, false)), expected);
    }

    #[test]
    fn only_drawable_shortcuts_become_rows() {
        let table = [
            ("a", "Save", "⌘S", 5, true),
            ("a", "Save", "⌘S", 6, false),
            ("", "Save", "⌘S", 5, false),
            ("a", "…", "⌘S", 5, false),
            ("a", "Save", "", 5, false),
        ];

        for (action, title, keys, streak, is_row) in table {
            let shortcut = learning(title, keys, streak);
            assert_eq!(drawable(action, &shortcut), is_row, "{action:?} {title:?} {keys:?} {streak}");
        }
    }

    #[test]
    fn answers_have_their_shape() {
        assert_eq!(parsed(&none_message()), json!({ "type": "none" }));
        assert_eq!(parsed(&muted_message(7, false)), json!({ "type": "muted", "id": 7, "ok": false }));
        assert_eq!(parsed(&changed_message()), json!({ "type": "changed" }));
    }
}
