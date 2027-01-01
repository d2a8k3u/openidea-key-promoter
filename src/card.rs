use std::cmp::Reverse;
use std::collections::BTreeMap;
use std::hash::{DefaultHasher, Hash, Hasher};

use serde::{Deserialize, Serialize};

use crate::shortcut::CardKind;

pub const CARD_GAP_MS: u64 = 30_000;
pub const CARD_MS: u32 = 4_000;
pub const LIVE_MAX: usize = 8;

const NO_PROJECT: &str = "no-project";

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
    #[serde(default)]
    pub shown: bool,
}

impl Card {
    pub fn pressed(self, next: Card) -> Card {
        Card { shown: self.shown, intro: self.intro, ..next }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Cards {
    pub at_ms: Option<u64>,
    pub last_shown: Option<String>,
    pub live: BTreeMap<String, Card>,
}

impl Cards {
    pub fn with(self, window: &str, card: Card) -> Cards {
        let mut others: Vec<(String, Card)> = self.live.into_iter().filter(|(other, _)| other != window).collect();
        others.sort_by_key(|(_, other)| Reverse(other.at_ms));
        others.truncate(LIVE_MAX - 1);
        let at_ms = Some(card.at_ms);
        Cards { at_ms, live: others.into_iter().chain([(window.to_owned(), card)]).collect(), ..self }
    }

    pub fn shown(self, window: &str, id: u64) -> Cards {
        let Some(action) = self.live.get(window).filter(|card| card.at_ms == id).map(|card| card.action.clone()) else {
            return self;
        };
        let after_painting = |(other, card): (String, Card)| {
            let card = if other == window { Card { shown: true, ..card } } else { repeating_nothing_of(&action, card) };
            (other, card)
        };
        Cards { live: self.live.into_iter().map(after_painting).collect(), last_shown: Some(action), ..self }
    }

    pub fn last_shown_for(&self, window: &str) -> Option<&str> {
        let on_screen = self.live.get(window).filter(|card| card.shown).map(|card| card.action.as_str());
        on_screen.or(self.last_shown.as_deref())
    }

    pub fn without(self, window: &str) -> Cards {
        self.keeping(|other, _| other != window)
    }

    pub fn without_action(self, action: &str) -> Cards {
        self.keeping(|_, card| card.action != action)
    }

    fn keeping(self, stays: impl Fn(&str, &Card) -> bool) -> Cards {
        Cards { live: self.live.into_iter().filter(|(window, card)| stays(window, card)).collect(), ..self }
    }
}

fn repeating_nothing_of(painted_action: &str, card: Card) -> Card {
    Card { intro: false, motion: card.motion && card.action != painted_action, ..card }
}

pub fn window_key(root: Option<&str>) -> String {
    root.map_or_else(|| NO_PROJECT.to_owned(), |root| format!("{:016x}", hash_of(root)))
}

fn hash_of(root: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    root.hash(&mut hasher);
    hasher.finish()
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

    fn waiting(action: &str, at_ms: u64) -> Card {
        Card {
            kind: CardKind::Tip,
            action: action.to_owned(),
            title: "Go to File…".to_owned(),
            keys: "⇧⌘O".to_owned(),
            misses: 4,
            streak: 0,
            motion: true,
            intro: true,
            at_ms,
            shown: false,
        }
    }

    fn live(cards: &[(&str, Card)]) -> Cards {
        Cards {
            at_ms: cards.iter().map(|(_, card)| card.at_ms).max(),
            last_shown: None,
            live: cards.iter().map(|(window, card)| ((*window).to_owned(), card.clone())).collect(),
        }
    }

    fn windows(cards: &Cards) -> Vec<&str> {
        cards.live.keys().map(String::as_str).collect()
    }

    #[test]
    fn m1_card_loads_as_last_card_time() {
        let m1 = r#"{"kind":"tip","action":"file.open","title":"Go to File…","keys":"⇧⌘O","misses":4,"streak":0,"motion":true,"intro":false,"at_ms":1798416000000}"#;

        let cards: Cards = serde_json::from_str(m1).expect("M1 card is readable");

        assert_eq!(cards, Cards { at_ms: Some(1_798_416_000_000), last_shown: None, live: BTreeMap::new() });
    }

    #[test]
    fn stored_cards_are_the_contract() {
        let stored = r#"{"at_ms":1798416000000,"last_shown":"file.save","live":{"no-project":{"kind":"tip","action":"file.open","title":"Go to File…","keys":"⇧⌘O","misses":4,"streak":0,"motion":true,"intro":true,"at_ms":1798416000000,"shown":true}}}"#;
        let card = Card { shown: true, ..waiting("file.open", 1_798_416_000_000) };
        let cards = Cards { last_shown: Some("file.save".to_owned()), ..live(&[("no-project", card)]) };

        assert_eq!(serde_json::to_string(&cards).expect("cards are writable"), stored);
        assert_eq!(serde_json::from_str::<Cards>(stored).expect("cards are readable"), cards);
    }

    #[test]
    fn ninth_window_drops_the_oldest_card() {
        let eight = ["h", "a", "b", "c", "d", "e", "f", "g"]
            .iter()
            .zip(100..)
            .fold(Cards::default(), |cards, (window, at_ms)| cards.with(window, waiting("file.open", at_ms)));
        assert_eq!(windows(&eight), ["a", "b", "c", "d", "e", "f", "g", "h"]);

        for ninth_ms in [108, 1] {
            let nine = eight.clone().with("i", waiting("file.open", ninth_ms));

            assert_eq!(windows(&nine), ["a", "b", "c", "d", "e", "f", "g", "i"], "ninth at {ninth_ms}");
            assert_eq!(nine.at_ms, Some(ninth_ms));
        }
    }

    #[test]
    fn painted_card_takes_intro_and_motion_from_waiting_ones() {
        let (a, b, c) = (waiting("file.open", 1), waiting("file.open", 2), waiting("file.save", 3));

        let painted = live(&[("a", a.clone()), ("b", b.clone()), ("c", c.clone())]).shown("a", 1);

        let expected = live(&[
            ("a", Card { shown: true, ..a }),
            ("b", Card { intro: false, motion: false, ..b }),
            ("c", Card { intro: false, ..c }),
        ]);
        assert_eq!(painted, Cards { last_shown: Some("file.open".to_owned()), ..expected });
    }

    #[test]
    fn shown_with_an_old_id_changes_nothing() {
        let cards = live(&[("a", waiting("file.open", 2)), ("b", waiting("file.open", 1))]);

        for (window, id) in [("a", 1), ("closed", 2)] {
            assert_eq!(cards.clone().shown(window, id), cards, "window {window}");
        }
        assert_ne!(cards.clone().shown("a", 2), cards);
    }

    #[test]
    fn muting_ends_the_card_in_every_window() {
        let cards = Cards {
            last_shown: Some("file.save".to_owned()),
            ..live(&[("a", waiting("file.open", 1)), ("b", waiting("file.save", 2)), ("c", waiting("file.open", 3))])
        };

        let muted = cards.clone().without_action("file.open");
        let closed = cards.without("c");

        assert_eq!((windows(&muted), windows(&closed)), (vec!["b"], vec!["a", "b"]));
        for left in [muted, closed] {
            assert_eq!((left.at_ms, left.last_shown.as_deref()), (Some(3), Some("file.save")));
        }
    }

    #[test]
    fn pressed_card_keeps_shown_and_intro() {
        let praise = Card { kind: CardKind::Praise, streak: 1, motion: false, ..waiting("file.open", 2) };

        for (shown, intro) in [(true, false), (false, true)] {
            let before = Card { shown, intro, ..waiting("file.open", 1) };
            let next = Card { shown: !shown, intro: !intro, ..praise.clone() };

            assert_eq!(before.pressed(next), Card { shown, intro, ..praise.clone() });
        }
    }

    #[test]
    fn window_key_hides_the_path() {
        let (shop, blog) = (window_key(Some("/work/shop")), window_key(Some("/work/blog")));

        assert_ne!(shop, blog);
        assert_eq!(shop, window_key(Some("/work/shop")));
        assert!(shop.len() == 16 && shop.chars().all(|digit| digit.is_ascii_hexdigit()), "{shop}");
        assert_eq!(window_key(None), "no-project");
    }
}
