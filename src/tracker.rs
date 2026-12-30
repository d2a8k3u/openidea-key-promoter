use std::collections::{BTreeMap, BTreeSet};

use openidea_plugin::{Error, Event, LogLevel, host};

use crate::card::{Card, Cards, allowed};
use crate::event::{Use, counted_use};
use crate::shortcut::{Cue, Moment, Shortcut, muted, record};
use crate::store::{ReadError, Store, read, write};
use crate::week::index_at;

pub(crate) const CARD_KEY: &str = "card";

#[derive(Default)]
pub struct Tracker {
    card_unreadable_since_ms: Option<u64>,
}

struct CardSlot {
    open: bool,
    intro: bool,
    cards: Cards,
    failure: Option<ReadError>,
}

struct Counted<'a> {
    shortcuts: BTreeMap<&'a str, Shortcut>,
    card: Option<Card>,
}

impl Tracker {
    pub fn track(
        &mut self,
        store: &impl Store,
        events: &[Event],
        window: &str,
        now_ms: u64,
        cards_on: bool,
    ) -> Option<Card> {
        let uses: Vec<Use<'_>> = events.iter().filter_map(use_in).collect();
        if uses.is_empty() {
            return None;
        }
        let slot = self.card_slot(store, now_ms, cards_on);
        let Counted { shortcuts, mut card } = counted(known_shortcuts(store, &uses), &uses, &slot, now_ms);
        for (action, shortcut) in &shortcuts {
            if let Err(error) = write(store, &shortcut_key(action), shortcut) {
                warn(&not_written("shortcut", &error));
                card = card.filter(|card| card.action != *action);
            }
        }
        let written =
            card.map(|card| write(store, CARD_KEY, &slot.cards.with(window, card.clone())).map(|()| card)).transpose();
        let card_warning = written
            .as_ref()
            .err()
            .map(|error| not_written("card", error))
            .or_else(|| slot.failure.map(|failure| not_read("card", &failure)));
        if let Some(message) = card_warning {
            warn(&message);
        }
        written.ok().flatten()
    }

    fn card_slot(&mut self, store: &impl Store, now_ms: u64, cards_on: bool) -> CardSlot {
        match read::<Cards>(store, CARD_KEY) {
            Ok(stored) => {
                self.card_unreadable_since_ms = None;
                let cards = stored.unwrap_or_default();
                let open = cards_on && allowed(cards.at_ms, now_ms);
                CardSlot { open, intro: cards.last_shown.is_none(), cards, failure: None }
            }
            Err(ReadError::Unreadable) => {
                let since_ms = *self.card_unreadable_since_ms.get_or_insert(now_ms);
                let open = cards_on && allowed(Some(since_ms), now_ms);
                CardSlot { open, intro: false, cards: Cards::default(), failure: Some(ReadError::Unreadable) }
            }
            Err(failure) => CardSlot { open: false, intro: false, cards: Cards::default(), failure: Some(failure) },
        }
    }
}

pub fn mute(store: &impl Store, action: &str) -> Result<Shortcut, Error> {
    let key = shortcut_key(action);
    match read(store, &key) {
        Ok(Some(shortcut)) => {
            let silenced = muted(shortcut);
            write(store, &key, &silenced).map(|()| silenced)
        }
        Ok(None) => Err(Error::NotFound("shortcut".to_owned())),
        Err(ReadError::Host(error)) => Err(error),
        Err(failure @ ReadError::Unreadable) => Err(Error::Failed(not_read("shortcut", &failure))),
    }
}

pub(crate) fn warn(message: &str) {
    host::log(LogLevel::Warn, message);
}

fn not_read(kind: &str, failure: &ReadError) -> String {
    format!("{kind} not read: {failure}")
}

fn not_written(kind: &str, error: &Error) -> String {
    format!("{kind} not written: {error}")
}

fn use_in(event: &Event) -> Option<Use<'_>> {
    match event {
        Event::ActionPerformed(performed) => counted_use(performed),
        _ => None,
    }
}

fn shortcut_key(action: &str) -> String {
    format!("shortcut:{action}")
}

fn known_shortcuts<'a>(store: &impl Store, uses: &[Use<'a>]) -> BTreeMap<&'a str, Option<Shortcut>> {
    let actions: BTreeSet<&str> = uses.iter().map(|used| used.action).collect();
    let known = |action| match read(store, &shortcut_key(action)) {
        Ok(shortcut) => Some((action, shortcut)),
        Err(failure) => {
            warn(&not_read("shortcut", &failure));
            None
        }
    };
    actions.into_iter().filter_map(known).collect()
}

fn counted<'a>(
    mut known: BTreeMap<&'a str, Option<Shortcut>>,
    uses: &[Use<'a>],
    slot: &CardSlot,
    now_ms: u64,
) -> Counted<'a> {
    let week = index_at(now_ms);
    let mut card = None;
    for used in uses {
        let Some(shortcut) = known.get_mut(used.action) else { continue };
        let at = Moment { week, card_allowed: slot.open && card.is_none() };
        let Some(recorded) = record(shortcut.take(), used, at) else { continue };
        if let Some(cue) = recorded.cue {
            card = Some(card_of(used, &recorded.shortcut, cue, slot.intro, now_ms));
        }
        *shortcut = Some(recorded.shortcut);
    }
    let shortcuts = known.into_iter().filter_map(|(action, shortcut)| Some((action, shortcut?))).collect();
    Counted { shortcuts, card }
}

fn card_of(used: &Use<'_>, shortcut: &Shortcut, cue: Cue, intro: bool, now_ms: u64) -> Card {
    Card {
        kind: cue.kind,
        action: used.action.to_owned(),
        title: used.title.to_owned(),
        keys: used.keys.to_owned(),
        misses: shortcut.misses(),
        streak: shortcut.streak(),
        motion: cue.motion,
        intro,
        at_ms: now_ms,
        shown: false,
    }
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};

    use openidea_plugin::mock::MockHost;
    use openidea_plugin::{ActionPerformed, ActionSource};

    use super::*;
    use crate::shortcut::{CardKind, weekly_totals};
    use crate::week::Week;

    const WINDOW: &str = "window-a";
    const OTHER_WINDOW: &str = "window-b";
    const NOW_MS: u64 = 1_798_416_000_000;
    const MS_PER_WEEK: u64 = 604_800_000;
    const LONGEST_KEY_BYTES: usize = 256;

    #[derive(Default)]
    struct FakeStore {
        values: RefCell<BTreeMap<String, String>>,
        calls: Cell<usize>,
        failing_get: Option<&'static str>,
        failing_set: Option<&'static str>,
    }

    impl FakeStore {
        fn holding(key: &str, value: &str) -> Self {
            Self { values: RefCell::new(BTreeMap::from([(key.to_owned(), value.to_owned())])), ..Self::default() }
        }

        fn value(&self, key: &str) -> Option<String> {
            self.values.borrow().get(key).cloned()
        }

        fn cards(&self) -> Cards {
            read(self, "card").expect("cards are readable").unwrap_or_default()
        }

        fn card(&self) -> Option<Card> {
            self.cards().live.remove(WINDOW)
        }

        fn shortcut(&self, action: &str) -> Shortcut {
            read(self, &format!("shortcut:{action}")).expect("shortcut is readable").expect("shortcut is stored")
        }

        fn calls_of(&self, act: impl FnOnce()) -> usize {
            self.calls.set(0);
            act();
            self.calls.get()
        }

        fn answer(&self, key: &str, failing: Option<&str>) -> Result<(), Error> {
            self.calls.set(self.calls.get() + 1);
            if failing == Some(key) { Err(Error::Failed("disk error".to_owned())) } else { Ok(()) }
        }
    }

    impl Store for FakeStore {
        fn get(&self, key: &str) -> Result<Option<String>, Error> {
            self.answer(key, self.failing_get)?;
            Ok(self.value(key))
        }

        fn set(&self, key: &str, value: &str) -> Result<(), Error> {
            self.answer(key, self.failing_set)?;
            self.values.borrow_mut().insert(key.to_owned(), value.to_owned());
            Ok(())
        }
    }

    fn performed(action: &str, title: &str, source: ActionSource) -> Event {
        Event::ActionPerformed(ActionPerformed {
            action: action.to_owned(),
            title: title.to_owned(),
            source,
            shortcut: Some("⇧⌘O".to_owned()),
        })
    }

    fn click(action: &str) -> Event {
        performed(action, "Title", ActionSource::Menu)
    }

    fn keys(action: &str) -> Event {
        performed(action, "Title", ActionSource::Keyboard)
    }

    fn autosave() -> Event {
        performed("file.save", "Save", ActionSource::Other)
    }

    #[test]
    fn one_event_takes_four_calls_however_much_is_stored() {
        let calls_with_stored = |count: usize, clicked: &[Event]| {
            let store = FakeStore::default();
            let twice_missed: Vec<Event> =
                (0..count).flat_map(|n| [click(&format!("action.{n}")), click(&format!("action.{n}"))]).collect();
            Tracker::default().track(&store, &twice_missed, WINDOW, NOW_MS, true);
            assert_eq!(store.values.borrow().len(), count + 1);
            let next_card_ms = NOW_MS + 30_000;
            let calls = store.calls_of(|| {
                Tracker::default().track(&store, clicked, WINDOW, next_card_ms, true);
            });
            assert_eq!(store.card().map(|card| card.at_ms), Some(next_card_ms));
            calls
        };

        let one = [click("action.0")];
        let three = [click("action.0"), click("action.1"), click("action.2")];
        let calls = [calls_with_stored(1, &one), calls_with_stored(1_000, &one), calls_with_stored(1_000, &three)];

        println!("storage calls: 1 stored {}, 1,000 stored {}, 3 actions {}", calls[0], calls[1], calls[2]);
        assert_eq!(calls, [4, 4, 8]);
    }

    #[test]
    fn batch_without_counted_events_touches_nothing() {
        let store = FakeStore::default();

        let calls = store.calls_of(|| {
            let mut tracker = Tracker::default();
            tracker.track(&store, &[autosave(), Event::Timer("tick".to_owned())], WINDOW, NOW_MS, true);
            tracker.track(&store, &[], WINDOW, NOW_MS, true);
        });

        assert_eq!(calls, 0);
    }

    #[test]
    fn batch_of_500_equals_one_by_one() {
        let events: Vec<Event> = (0..500)
            .map(|n| match n {
                _ if n % 11 == 0 => autosave(),
                _ if n % 3 == 0 => click(&format!("action.{}", n % 20)),
                _ => keys(&format!("action.{}", n % 20)),
            })
            .collect();
        let (batched, one_by_one) = (FakeStore::default(), FakeStore::default());

        Tracker::default().track(&batched, &events, WINDOW, NOW_MS, true);
        let mut tracker = Tracker::default();
        for event in &events {
            tracker.track(&one_by_one, std::slice::from_ref(event), WINDOW, NOW_MS, true);
        }

        assert_eq!(batched.values.borrow().len(), 21);
        assert_eq!(batched.values, one_by_one.values);
    }

    #[test]
    fn thousand_shortcuts_with_eight_weeks_fit_in_4_mib() {
        let store = FakeStore::default();
        let longest_id = LONGEST_KEY_BYTES - "shortcut:".len();
        let events: Vec<Event> = (0..1_000)
            .flat_map(|n| {
                let action = format!("{n:0>longest_id$}");
                [ActionSource::Menu, ActionSource::Keyboard].map(|source| performed(&action, &action, source))
            })
            .collect();

        for week in 0..8 {
            Tracker::default().track(&store, &events, WINDOW, NOW_MS + week * MS_PER_WEEK, true);
        }

        let values = store.values.borrow();
        let bytes: usize = values.iter().map(|(key, value)| key.len() + value.len()).sum();
        println!("{} values take {bytes} bytes", values.len());
        assert_eq!(values.len(), 1_001);
        assert!(values.iter().filter(|(key, _)| *key != "card").all(|(_, value)| value.matches("index").count() == 8));
        assert!(bytes <= 4 * 1024 * 1024, "{bytes} bytes");
    }

    fn warnings(host: &MockHost) -> Vec<String> {
        host.logs()
            .into_iter()
            .map(|(level, message)| {
                assert_eq!(level, LogLevel::Warn);
                message
            })
            .collect()
    }

    #[test]
    fn failed_shortcut_read_changes_nothing() {
        let host = MockHost::install();
        let store = FakeStore::default();
        Tracker::default().track(&store, &[click("a"), click("a")], WINDOW, NOW_MS, true);
        let before = store.value("shortcut:a");
        let store = FakeStore { failing_get: Some("shortcut:a"), ..store };

        Tracker::default().track(&store, &[click("a"), click("b"), click("a")], WINDOW, NOW_MS + 30_000, true);

        assert_eq!(store.value("shortcut:a"), before);
        assert_eq!(store.shortcut("b").misses(), 1);
        assert_eq!(store.card().map(|card| card.action), Some("b".to_owned()));
        assert_eq!(warnings(&host), ["shortcut not read: disk error"]);
    }

    #[test]
    fn unreadable_shortcut_is_left_as_is() {
        let host = MockHost::install();
        let store = FakeStore::holding("shortcut:a", "not json");

        Tracker::default().track(&store, &[click("a"), click("b")], WINDOW, NOW_MS, true);

        assert_eq!(store.value("shortcut:a").as_deref(), Some("not json"));
        assert_eq!(store.shortcut("b").misses(), 1);
        assert_eq!(store.card().map(|card| card.action), Some("b".to_owned()));
        assert_eq!(warnings(&host), ["shortcut not read: unreadable"]);
    }

    #[test]
    fn failed_shortcut_write_shows_no_card() {
        let host = MockHost::install();
        let store = FakeStore { failing_set: Some("shortcut:a"), ..FakeStore::default() };

        Tracker::default().track(&store, &[click("a"), click("b")], WINDOW, NOW_MS, true);

        assert_eq!(store.card(), None);
        assert_eq!(store.shortcut("b").misses(), 1);
        assert_eq!(warnings(&host), ["shortcut not written: disk error"]);
    }

    #[test]
    fn failed_write_of_another_shortcut_keeps_the_card() {
        let host = MockHost::install();
        let store = FakeStore { failing_set: Some("shortcut:b"), ..FakeStore::default() };

        let returned = Tracker::default().track(&store, &[click("a"), click("b")], WINDOW, NOW_MS, true);

        assert_eq!(returned.as_ref().map(|card| card.action.as_str()), Some("a"));
        assert_eq!(store.card(), returned);
        assert_eq!(warnings(&host), ["shortcut not written: disk error"]);
    }

    #[test]
    fn failed_card_read_counts_without_a_card() {
        let host = MockHost::install();
        let store = FakeStore { failing_get: Some("card"), ..FakeStore::default() };

        Tracker::default().track(&store, &[click("a")], WINDOW, NOW_MS, true);

        assert_eq!(store.shortcut("a").misses(), 1);
        assert_eq!(store.value("card"), None);
        assert_eq!(warnings(&host), ["card not read: disk error"]);

        let store = FakeStore { failing_get: None, ..store };
        Tracker::default().track(&store, &[click("a")], WINDOW, NOW_MS, true);
        assert_eq!(store.card().map(|card| card.misses), Some(2));
    }

    #[test]
    fn unreadable_card_stays_quiet_for_30_seconds() {
        let host = MockHost::install();
        let store = FakeStore::holding("card", "not json");
        let mut tracker = Tracker::default();

        for elapsed_ms in [0, 29_999] {
            tracker.track(&store, &[click("a")], WINDOW, NOW_MS + elapsed_ms, true);
            assert_eq!(store.value("card").as_deref(), Some("not json"), "after {elapsed_ms} ms");
        }
        tracker.track(&store, &[click("a")], WINDOW, NOW_MS + 30_000, true);
        assert_eq!(store.card().map(|card| (card.misses, card.intro)), Some((3, false)));

        tracker.track(&store, &[click("a")], WINDOW, NOW_MS + 60_000, true);
        store.set("card", "not json").expect("value is stored");
        tracker.track(&store, &[click("b")], WINDOW, NOW_MS + 90_000, true);
        assert_eq!(store.value("card").as_deref(), Some("not json"));
        assert_eq!(warnings(&host), ["card not read: unreadable"; 4]);
    }

    #[test]
    fn failed_card_write_keeps_the_count() {
        let host = MockHost::install();
        let store = FakeStore { failing_set: Some("card"), ..FakeStore::default() };

        Tracker::default().track(&store, &[click("a")], WINDOW, NOW_MS, true);

        assert_eq!(store.shortcut("a").misses(), 1);
        assert_eq!(warnings(&host), ["card not written: disk error"]);
    }

    #[test]
    fn log_names_neither_action_title_nor_value() {
        const SHORTCUT: &str = "shortcut:macro.Secret plan";
        const VALUE: &str = r#""Secret plan""#;
        let failing_get = |key| FakeStore { failing_get: Some(key), ..FakeStore::default() };
        let failing_set = |key| FakeStore { failing_set: Some(key), ..FakeStore::default() };
        let stores = [
            failing_get(SHORTCUT),
            FakeStore::holding(SHORTCUT, VALUE),
            failing_set(SHORTCUT),
            failing_get("card"),
            FakeStore::holding("card", VALUE),
            FakeStore { failing_set: Some("card"), ..FakeStore::holding("card", VALUE) },
        ];
        let secret = || performed("macro.Secret plan", "Secret plan", ActionSource::Menu);

        for (case, store) in stores.iter().enumerate() {
            let mut tracker = Tracker::default();
            for batch_ms in [NOW_MS, NOW_MS + 30_000] {
                let host = MockHost::install();
                tracker.track(store, &[secret(), secret()], WINDOW, batch_ms, true);

                let lines = warnings(&host);
                assert_eq!(lines.len(), 1, "case {case}: {lines:?}");
                assert!(!lines[0].contains("Secret") && !lines[0].contains("macro"), "case {case}: {lines:?}");
            }
        }
    }

    #[test]
    fn second_tip_of_a_batch_waits() {
        let store = FakeStore::default();
        let mut tracker = Tracker::default();

        tracker.track(&store, &[click("a"), click("b")], WINDOW, NOW_MS, true);
        let first = store.card().expect("a card is stored");
        tracker.track(&store, &[click("b")], WINDOW, NOW_MS + 30_000, true);
        let second = store.card().expect("a card is stored");

        assert_eq!((first.action.as_str(), first.at_ms, first.intro), ("a", NOW_MS, true));
        assert_eq!((second.action.as_str(), second.misses, second.intro), ("b", 2, true));
    }

    #[test]
    fn card_is_returned_only_after_both_writes() {
        let _host = MockHost::install();
        let track_click = |store: &FakeStore| Tracker::default().track(store, &[click("a")], WINDOW, NOW_MS, true);

        let store = FakeStore::default();
        let returned = track_click(&store);
        assert_eq!(returned.as_ref().map(|card| (card.at_ms, card.shown)), Some((NOW_MS, false)));
        assert_eq!(returned, store.card());

        for failing in ["shortcut:a", "card"] {
            let store = FakeStore { failing_set: Some(failing), ..FakeStore::default() };
            assert_eq!(track_click(&store), None, "{failing} not written");
        }
    }

    #[test]
    fn intro_stays_until_a_card_was_painted() {
        let store = FakeStore::default();
        let intro_at = |now_ms| {
            Tracker::default().track(&store, &[click("a"), click("a")], WINDOW, now_ms, true).map(|card| card.intro)
        };

        assert_eq!([intro_at(NOW_MS), intro_at(NOW_MS + 30_000)], [Some(true); 2]);

        write(&store, "card", &store.cards().shown(WINDOW, NOW_MS + 30_000)).expect("cards are stored");
        for (action, now_ms) in [("b", NOW_MS + 60_000), ("c", NOW_MS + 90_000)] {
            let next = Tracker::default().track(&store, &[click(action)], WINDOW, now_ms, true);
            assert_eq!(next.map(|card| card.intro), Some(false), "card of {action}");
        }
    }

    #[test]
    fn cards_off_counts_and_lets_the_tip_wait() {
        let store = FakeStore::default();
        let mut tracker = Tracker::default();

        assert_eq!(tracker.track(&store, &[click("a")], WINDOW, NOW_MS, false), None);
        assert_eq!((store.value("card"), store.shortcut("a").misses()), (None, 1));

        let tip = tracker.track(&store, &[click("a")], WINDOW, NOW_MS, true);
        assert_eq!(tip.map(|card| (card.kind, card.misses)), Some((CardKind::Tip, 2)));

        assert_eq!(tracker.track(&store, &[keys("a")], WINDOW, NOW_MS + 30_000, false), None);
        assert_eq!(tracker.track(&store, &[keys("a")], WINDOW, NOW_MS + 60_000, true), None);
        assert_eq!(store.shortcut("a").streak(), 2);
    }

    #[test]
    fn cards_off_leaves_an_unreadable_card_as_is() {
        let _host = MockHost::install();
        let store = FakeStore::holding("card", "not json");
        let mut tracker = Tracker::default();

        for now_ms in [NOW_MS, NOW_MS + 30_000] {
            assert_eq!(tracker.track(&store, &[click("a")], WINDOW, now_ms, false), None);
        }

        assert_eq!(store.value("card").as_deref(), Some("not json"));
        assert_eq!(store.shortcut("a").misses(), 2);
    }

    #[test]
    fn two_windows_keep_their_own_cards() {
        let store = FakeStore::default();
        let mut tracker = Tracker::default();
        let mut live_after = |action: &str, window: &str, now_ms: u64| {
            tracker.track(&store, &[click(action)], window, now_ms, true);
            store.cards().live.into_iter().map(|(window, card)| (window, card.action)).collect::<Vec<_>>()
        };
        let entry = |window: &str, action: &str| (window.to_owned(), action.to_owned());

        live_after("a", WINDOW, NOW_MS);
        let both = live_after("b", OTHER_WINDOW, NOW_MS + 30_000);
        let replaced = live_after("c", WINDOW, NOW_MS + 60_000);

        assert_eq!(both, [entry(WINDOW, "a"), entry(OTHER_WINDOW, "b")]);
        assert_eq!(replaced, [entry(WINDOW, "c"), entry(OTHER_WINDOW, "b")]);
    }

    #[test]
    fn muted_shortcut_stays_muted_for_a_new_instance() {
        let store = FakeStore::default();
        Tracker::default().track(&store, &[click("a"), click("a")], WINDOW, NOW_MS, true);
        let first_card = store.card();

        assert_eq!(mute(&store, "a"), Ok(store.shortcut("a")));
        Tracker::default().track(&store, &[click("a")], WINDOW, NOW_MS + 30_000, true);

        assert_eq!(store.shortcut("a").misses(), 3);
        assert_eq!(store.card(), first_card);
    }

    #[test]
    fn mute_refuses_unknown_and_unreadable_shortcuts() {
        let store = FakeStore::holding("shortcut:a", "not json");

        assert!(matches!(mute(&store, "macro.Secret plan"), Err(Error::NotFound(what)) if !what.contains("Secret")));
        assert!(matches!(mute(&store, "a"), Err(Error::Failed(_))));
        assert_eq!(*store.values.borrow(), BTreeMap::from([("shortcut:a".to_owned(), "not json".to_owned())]));
    }

    #[test]
    fn time_zero_counts() {
        let store = FakeStore::default();

        Tracker::default().track(&store, &[click("a")], WINDOW, 0, true);

        let shortcut = store.shortcut("a");
        assert_eq!(shortcut.misses(), 1);
        assert_eq!(weekly_totals([&shortcut], 0)[7], Week { index: 0, keys: 0, clicks: 1 });
    }
}
