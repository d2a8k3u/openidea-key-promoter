use key_promoter::KeyPromoter;
use key_promoter::card::{Card, Cards, window_key};
use key_promoter::shortcut::CardKind;
use key_promoter::store::HostStore;
use key_promoter::tracker::Tracker;
use openidea_plugin::mock::MockHost;
use openidea_plugin::{ActionPerformed, ActionSource, Event, LogLevel, Plugin};
use serde_json::{Value, json};

const START_MS: u64 = 1_798_416_000_000;
const CARD_GAP_MS: u64 = 30_000;

fn open_file(source: ActionSource) -> Event {
    Event::ActionPerformed(ActionPerformed {
        action: "file.open".to_owned(),
        title: "Go to File…".to_owned(),
        source,
        shortcut: Some("⇧⌘O".to_owned()),
    })
}

fn stored_card(host: &MockHost) -> Card {
    let cards: Cards = serde_json::from_str(&host.storage()["card"]).expect("cards are readable");
    cards.live[&window_key(None)].clone()
}

fn track(tracker: &mut Tracker, events: &[Event], now_ms: u64) {
    tracker.track(&HostStore, events, &window_key(None), None, now_ms, true);
}

fn stored_counts(host: &MockHost) -> (Value, Value, Value) {
    let shortcut: Value = serde_json::from_str(&host.storage()["shortcut:file.open"]).expect("shortcut is readable");
    (shortcut["misses"].clone(), shortcut["streak"].clone(), shortcut["phase"].clone())
}

#[test]
fn click_to_learned_and_back() {
    let host = MockHost::install();
    let mut tracker = Tracker::default();

    track(&mut tracker, &[open_file(ActionSource::Menu)], START_MS);
    let tip = stored_card(&host);
    assert_eq!((tip.kind, tip.title.as_str(), tip.keys.as_str()), (CardKind::Tip, "Go to File…", "⇧⌘O"));
    assert_eq!((tip.misses, tip.motion, tip.intro, tip.at_ms), (1, true, true, START_MS));

    let kinds: Vec<CardKind> = (1..=5)
        .map(|nth| {
            track(&mut tracker, &[open_file(ActionSource::Keyboard)], START_MS + nth * CARD_GAP_MS);
            stored_card(&host).kind
        })
        .collect();
    assert_eq!(kinds, [CardKind::Praise, CardKind::Praise, CardKind::Praise, CardKind::Praise, CardKind::Learned]);
    assert_eq!(stored_card(&host).streak, 5);
    assert_eq!(stored_counts(&host), (json!(1), json!(5), json!({"learned": {"clicks": 0}})));

    let mut tracker_after_unload = Tracker::default();
    let after_unload_ms = START_MS + 6 * CARD_GAP_MS;
    track(&mut tracker_after_unload, &[open_file(ActionSource::Menu)], after_unload_ms);
    assert_eq!(stored_counts(&host), (json!(2), json!(0), json!({"learned": {"clicks": 1}})));

    let two_clicks = [open_file(ActionSource::Menu), open_file(ActionSource::Menu)];
    track(&mut tracker_after_unload, &two_clicks, after_unload_ms);
    let restarted = json!({"learning": {"scheduled": 0, "tip_waiting": false}});
    assert_eq!(stored_counts(&host), (json!(4), json!(0), restarted));
    assert_eq!(stored_card(&host).kind, CardKind::Learned);
    assert!(host.logs().is_empty());
}

#[test]
fn denied_storage_is_logged() {
    let host = MockHost::install().with_capabilities(&["events.input"]);

    track(&mut Tracker::default(), &[open_file(ActionSource::Menu)], START_MS);

    assert!(host.storage().is_empty());
    let denied = |kind| (LogLevel::Warn, format!("{kind} not read: permission denied: storage is not granted"));
    assert_eq!(host.logs(), [denied("shortcut"), denied("card")]);
}

#[test]
fn plugin_records_a_click_from_the_ide() {
    let host = MockHost::install();
    host.set_project_root(None);
    host.set_setting("cards", "true");

    KeyPromoter::default().handle_events(&[open_file(ActionSource::Toolbar)], &host.invocation());

    assert_eq!(host.storage().into_keys().collect::<Vec<_>>(), ["card", "shortcut:file.open"]);
    assert!(stored_card(&host).at_ms > 0);
}
