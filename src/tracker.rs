use std::collections::{BTreeMap, BTreeSet};

use openidea_plugin::{Error, Event, LogLevel, host};

use crate::card::{Card, Cards, allowed};
use crate::event::{Use, Way, counted_use};
use crate::page::drawable;
use crate::shortcut::{CardKind, Cue, GOAL, Moment, Shortcut, muted, record, unmuted};
use crate::store::{ReadError, Store, read, write};
use crate::week::index_at;

pub(crate) const CARD_KEY: &str = "card";
const SHORTCUT_PREFIX: &str = "shortcut:";

#[derive(Default)]
pub struct Tracker {
    card_unreadable_since_ms: Option<u64>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Tracked {
    pub card: Option<Card>,
    pub counted: bool,
}

struct CardSlot {
    card_allowed: bool,
    tip_allowed: bool,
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
        on_screen: Option<u64>,
        now_ms: u64,
        cards_on: bool,
    ) -> Tracked {
        let uses: Vec<Use<'_>> = events.iter().filter_map(use_in).collect();
        if uses.is_empty() {
            return Tracked::default();
        }
        let slot = self.card_slot(store, now_ms, cards_on);
        let visible = slot.cards.live.get(window).filter(|card| Some(card.at_ms) == on_screen).cloned();
        let Counted { shortcuts, mut card } = counted(known_shortcuts(store, &uses), &uses, &slot, visible, now_ms);
        let mut any_written = false;
        for (action, shortcut) in &shortcuts {
            match write(store, &shortcut_key(action), shortcut) {
                Ok(()) => any_written = true,
                Err(error) => {
                    warn(&not_written("shortcut", &error));
                    card = card.filter(|card| card.action != *action);
                }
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
        Tracked { card: written.ok().flatten(), counted: any_written }
    }

    fn card_slot(&mut self, store: &impl Store, now_ms: u64, cards_on: bool) -> CardSlot {
        match read::<Cards>(store, CARD_KEY) {
            Ok(stored) => {
                self.card_unreadable_since_ms = None;
                let cards = stored.unwrap_or_default();
                CardSlot {
                    card_allowed: cards_on,
                    tip_allowed: cards_on && allowed(cards.at_ms, now_ms),
                    intro: cards.last_shown.is_none(),
                    cards,
                    failure: None,
                }
            }
            Err(ReadError::Unreadable) => {
                let since_ms = *self.card_unreadable_since_ms.get_or_insert(now_ms);
                let replaceable = cards_on && allowed(Some(since_ms), now_ms);
                CardSlot::without_cards(replaceable, ReadError::Unreadable)
            }
            Err(failure) => CardSlot::without_cards(false, failure),
        }
    }
}

impl CardSlot {
    fn without_cards(replaceable: bool, failure: ReadError) -> Self {
        Self {
            card_allowed: replaceable,
            tip_allowed: replaceable,
            intro: false,
            cards: Cards::default(),
            failure: Some(failure),
        }
    }
}

pub fn mute(store: &impl Store, action: &str) -> Result<Shortcut, Error> {
    change(store, action, muted)
}

pub fn unmute(store: &impl Store, action: &str) -> Result<Shortcut, Error> {
    change(store, action, unmuted)
}

fn change(store: &impl Store, action: &str, changed: fn(Shortcut) -> Shortcut) -> Result<Shortcut, Error> {
    let key = shortcut_key(action);
    match read(store, &key) {
        Ok(Some(shortcut)) => {
            let shortcut = changed(shortcut);
            write(store, &key, &shortcut).map(|()| shortcut)
        }
        Ok(None) => Err(Error::NotFound("shortcut".to_owned())),
        Err(ReadError::Host(error)) => Err(error),
        Err(failure @ ReadError::Unreadable) => Err(Error::Failed(not_read("shortcut", &failure))),
    }
}

pub fn stored_shortcuts(store: &impl Store) -> Option<BTreeMap<String, Shortcut>> {
    let keys = match store.keys(SHORTCUT_PREFIX) {
        Ok(keys) => keys,
        Err(error) => {
            warn(&not_read("shortcuts", &ReadError::Host(error)));
            return None;
        }
    };
    let shortcuts: BTreeMap<String, Shortcut> = keys.iter().filter_map(|key| listed(store, key)).collect();
    let none_readable = shortcuts.is_empty() && !keys.is_empty();
    (!none_readable).then_some(shortcuts)
}

fn listed(store: &impl Store, key: &str) -> Option<(String, Shortcut)> {
    let action = key.strip_prefix(SHORTCUT_PREFIX)?;
    let failure = match read::<Shortcut>(store, key) {
        Ok(None) => return None,
        Ok(Some(shortcut)) if drawable(action, &shortcut) => return Some((action.to_owned(), shortcut)),
        Ok(Some(_)) => ReadError::Unreadable,
        Err(failure) => failure,
    };
    warn(&not_read("shortcut", &failure));
    None
}

pub fn forget_shortcuts(store: &impl Store) -> Result<(), Error> {
    let mut outcome = Ok(());
    for key in store.keys(SHORTCUT_PREFIX)? {
        outcome = store.delete(&key).and(outcome);
    }
    outcome
}

pub(crate) fn warn(message: &str) {
    host::log(LogLevel::Warn, message);
}

pub(crate) fn not_read(kind: &str, failure: &ReadError) -> String {
    format!("{kind} not read: {failure}")
}

pub(crate) fn not_written(kind: &str, error: &Error) -> String {
    format!("{kind} not written: {error}")
}

fn use_in(event: &Event) -> Option<Use<'_>> {
    match event {
        Event::ActionPerformed(performed) => counted_use(performed),
        _ => None,
    }
}

pub(crate) fn shortcut_key(action: &str) -> String {
    format!("{SHORTCUT_PREFIX}{action}")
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
    visible: Option<Card>,
    now_ms: u64,
) -> Counted<'a> {
    let week = index_at(now_ms);
    let mut current = visible;
    let mut changed = false;
    for used in uses {
        let Some(shortcut) = known.get_mut(used.action) else { continue };
        let on_card = current.as_ref().is_some_and(|card| card.action == used.action);
        let at = Moment { week, card_allowed: slot.card_allowed, tip_allowed: slot.tip_allowed && !changed, on_card };
        let Some(recorded) = record(shortcut.take(), used, at) else { continue };
        if let Some(cue) = recorded.cue {
            let next = card_of(used, &recorded.shortcut, cue, slot.intro, now_ms);
            current = Some(match current.take() {
                Some(card) if on_card && used.way == Way::Keys => card.pressed(next),
                _ => next,
            });
            changed = true;
        }
        *shortcut = Some(recorded.shortcut);
    }
    let shortcuts = known.into_iter().filter_map(|(action, shortcut)| Some((action, shortcut?))).collect();
    Counted { shortcuts, card: current.filter(|_| changed) }
}

fn card_of(used: &Use<'_>, shortcut: &Shortcut, cue: Cue, intro: bool, now_ms: u64) -> Card {
    Card {
        kind: cue.kind,
        action: used.action.to_owned(),
        title: used.title.to_owned(),
        keys: used.keys.to_owned(),
        misses: shortcut.misses(),
        streak: if cue.kind == CardKind::Learned { GOAL } else { shortcut.streak() },
        motion: cue.motion,
        intro,
        at_ms: now_ms,
        shown: false,
    }
}

#[cfg(test)]
mod tests {
    use openidea_plugin::mock::MockHost;
    use openidea_plugin::{ActionPerformed, ActionSource};

    use super::*;
    use crate::shortcut::weekly_totals;
    use crate::store::fake::FakeStore;
    use crate::week::Week;

    const WINDOW: &str = "window-a";
    const OTHER_WINDOW: &str = "window-b";
    const NOW_MS: u64 = 1_798_416_000_000;
    const MS_PER_WEEK: u64 = 604_800_000;
    const LONGEST_KEY_BYTES: usize = 256;

    impl FakeStore {
        fn card(&self) -> Option<Card> {
            self.cards().live.remove(WINDOW)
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

    fn paint(store: &FakeStore, id: u64) {
        write(store, "card", &store.cards().shown(WINDOW, id)).expect("cards are stored");
    }

    fn missed_a() -> FakeStore {
        let store = FakeStore::default();
        Tracker::default()
            .track(&store, &[click("a")], WINDOW, None, NOW_MS, true)
            .card
            .expect("first click earns a tip");
        store
    }

    fn press_a(store: &FakeStore, on_screen: Option<u64>, now_ms: u64) -> Option<Card> {
        Tracker::default().track(store, &[keys("a")], WINDOW, on_screen, now_ms, true).card
    }

    fn last_card_one_by_one(store: &FakeStore, events: &[Event]) -> Option<Card> {
        let mut tracker = Tracker::default();
        events.iter().fold(None, |last: Option<Card>, event| {
            let on_screen = last.as_ref().map(|card| card.at_ms);
            tracker.track(store, std::slice::from_ref(event), WINDOW, on_screen, NOW_MS, true).card.or(last)
        })
    }

    #[test]
    fn a_press_changes_the_card_on_screen() {
        let store = missed_a();
        paint(&store, NOW_MS);

        for (nth, kind) in
            (1_u8..).zip([CardKind::Praise, CardKind::Praise, CardKind::Praise, CardKind::Praise, CardKind::Learned])
        {
            let pressed_ms = NOW_MS + u64::from(nth);
            let card = press_a(&store, Some(pressed_ms - 1), pressed_ms).expect("a press changes the card");
            assert_eq!((card.kind, card.streak, card.at_ms), (kind, nth, pressed_ms));
            assert!(card.shown && card.intro, "press {nth}");
            assert_eq!(store.card(), Some(card));
        }

        let two_clicks = [click("a"), click("a")];
        assert_eq!(
            Tracker::default().track(&store, &two_clicks, WINDOW, Some(NOW_MS + 5), NOW_MS + 6, true).card,
            None
        );
        let learned = press_a(&store, Some(NOW_MS + 5), NOW_MS + 7).expect("a press changes the card");
        assert_eq!((learned.kind, learned.streak, store.shortcut("a").streak()), (CardKind::Learned, 5, 1));
    }

    #[test]
    fn a_tip_waits_30_seconds_after_a_press() {
        for on_screen in [Some(NOW_MS), None] {
            let store = missed_a();
            let pressed_ms = NOW_MS + 10_000;
            let praise = press_a(&store, on_screen, pressed_ms);
            assert_eq!(praise.map(|card| (card.kind, card.at_ms)), Some((CardKind::Praise, pressed_ms)));

            let click_b_after =
                |ms| Tracker::default().track(&store, &[click("b")], WINDOW, None, pressed_ms + ms, true).card;
            assert_eq!(click_b_after(29_999), None, "after {on_screen:?}");
            let tip = click_b_after(30_000).map(|card| (card.kind, card.action, card.misses));
            assert_eq!(tip, Some((CardKind::Tip, "b".to_owned(), 2)), "after {on_screen:?}");
        }
    }

    #[test]
    fn only_the_card_on_screen_reacts() {
        let later_ms = NOW_MS + 40_000;
        for (other_uses, on_screen) in [(vec![], None), (vec![], Some(NOW_MS)), (vec![click("b")], Some(later_ms))] {
            let store = missed_a();
            press_a(&store, None, NOW_MS + 1).expect("first key use is praised");
            Tracker::default().track(&store, &other_uses, WINDOW, None, later_ms, true);
            let entry = store.card();

            for nth in 2..=4 {
                assert_eq!(press_a(&store, on_screen, later_ms + nth), None, "use {nth} with {on_screen:?}");
            }

            assert_eq!(store.card(), entry);
            assert_eq!(store.shortcut("a").streak(), 4);
        }
    }

    #[test]
    fn a_press_updates_a_waiting_card() {
        let store = missed_a();

        press_a(&store, Some(NOW_MS), NOW_MS + 1);
        let card = press_a(&store, Some(NOW_MS + 1), NOW_MS + 2).expect("a press changes the card");

        assert_eq!((card.kind, card.streak), (CardKind::Praise, 2));
        assert_eq!((card.shown, card.motion, card.intro), (false, true, true));
        assert_eq!(store.card(), Some(card));
    }

    #[test]
    fn a_card_that_is_no_press_starts_as_not_shown() {
        for (used, kind) in [(click("a"), CardKind::Tip), (keys("b"), CardKind::Praise)] {
            let store = missed_a();
            Tracker::default().track(&store, &[click("a"), click("b")], WINDOW, None, NOW_MS, true);
            paint(&store, NOW_MS);

            let next = Tracker::default().track(&store, &[used], WINDOW, Some(NOW_MS), NOW_MS + 30_000, true).card;

            assert_eq!(next.map(|card| (card.kind, card.shown, card.intro)), Some((kind, false, false)));
        }
    }

    #[test]
    fn the_last_card_of_a_batch_wins() {
        let (click_a, keys_a, click_b, keys_b) = (click("a"), keys("a"), click("b"), keys("b"));
        let both_missed = [&click_b, &click_a];
        let table = [
            (vec![], vec![&click_a, &keys_a], ("a", CardKind::Praise, 1), ("a", 1)),
            (vec![&click_a], vec![&keys_a; 3], ("a", CardKind::Praise, 3), ("a", 3)),
            ([&both_missed[..], &[&keys_a]].concat(), vec![&keys_a, &keys_b], ("b", CardKind::Praise, 1), ("a", 2)),
            (
                [&both_missed[..], &[&keys_b, &keys_a]].concat(),
                vec![&keys_a, &keys_b],
                ("a", CardKind::Praise, 2),
                ("b", 2),
            ),
            ([&both_missed[..], &[&keys_a; 4]].concat(), vec![&keys_a, &keys_b], ("b", CardKind::Praise, 1), ("a", 5)),
        ];

        for (case, (before, batch, expected, (counted, streak))) in table.into_iter().enumerate() {
            let [before, batch] = [before, batch].map(|uses| uses.into_iter().cloned().collect::<Vec<Event>>());
            let store = FakeStore::default();
            Tracker::default().track(&store, &before, WINDOW, None, NOW_MS, true);

            let card = Tracker::default()
                .track(&store, &batch, WINDOW, Some(NOW_MS), NOW_MS + 1, true)
                .card
                .expect("the batch earns a card");

            assert_eq!((card.action.as_str(), card.kind, card.streak), expected, "case {case}");
            assert_eq!(store.card(), Some(card), "case {case}");
            assert_eq!(store.shortcut(counted).streak(), streak, "case {case}");
        }
    }

    #[test]
    fn every_short_batch_equals_one_by_one() {
        let uses = [click("a"), keys("a"), click("b"), keys("b")];

        for order in 0..uses.len().pow(5) {
            let events: Vec<Event> =
                (0..5).map(|place| uses[order / uses.len().pow(place) % uses.len()].clone()).collect();
            let (batched, one_by_one) = (FakeStore::default(), FakeStore::default());

            let card = Tracker::default().track(&batched, &events, WINDOW, None, NOW_MS, true).card;

            assert_eq!(card, last_card_one_by_one(&one_by_one, &events), "{events:?}");
            assert_eq!(batched.values, one_by_one.values, "{events:?}");
        }
    }

    #[test]
    fn a_press_only_counts_when_cards_are_off_or_muted() {
        for (cards_on, is_muted) in [(false, false), (true, true)] {
            let store = missed_a();
            if is_muted {
                mute(&store, "a").expect("shortcut is known");
            }
            let entry = store.card();

            for nth in 1..=2 {
                let pressed =
                    Tracker::default().track(&store, &[keys("a")], WINDOW, Some(NOW_MS), NOW_MS + nth, cards_on);
                assert_eq!(pressed.card, None, "cards on: {cards_on}");
            }

            assert_eq!((store.card(), store.shortcut("a").streak()), (entry, 2));
        }
    }

    #[test]
    fn keys_in_another_window_leave_the_card_alone() {
        let store = missed_a();
        let tip = store.card();

        let elsewhere = Tracker::default().track(&store, &[keys("a")], OTHER_WINDOW, None, NOW_MS + 1, true).card;
        assert_eq!(elsewhere.as_ref().map(|card| (card.kind, card.streak)), Some((CardKind::Praise, 1)));
        assert_eq!((store.card(), store.cards().live.remove(OTHER_WINDOW)), (tip, elsewhere.clone()));

        let here = press_a(&store, Some(NOW_MS), NOW_MS + 2);
        assert_eq!(here.map(|card| (card.kind, card.streak)), Some((CardKind::Praise, 2)));
        assert_eq!(store.cards().live.remove(OTHER_WINDOW), elsewhere);
    }

    #[test]
    fn failed_write_of_a_press_returns_no_card() {
        for (failing, kind) in [("shortcut:a", "shortcut"), ("card", "card")] {
            let host = MockHost::install();
            let store = FakeStore { failing_set: Some(failing), ..missed_a() };
            let entry = store.card();

            assert_eq!(press_a(&store, Some(NOW_MS), NOW_MS + 1), None);

            assert_eq!(store.card(), entry);
            assert_eq!(warnings(&host), [format!("{kind} not written: disk error")]);
        }
    }

    #[test]
    fn one_event_takes_four_calls_however_much_is_stored() {
        let calls_with_stored = |count: usize, uses: &[Event]| {
            let store = FakeStore::default();
            let twice_missed: Vec<Event> =
                (0..count).flat_map(|n| [click(&format!("action.{n}")), click(&format!("action.{n}"))]).collect();
            Tracker::default().track(&store, &twice_missed, WINDOW, None, NOW_MS, true);
            assert_eq!(store.values.borrow().len(), count + 1);
            let next_card_ms = NOW_MS + 30_000;
            let calls = store.calls_of(|| {
                Tracker::default().track(&store, uses, WINDOW, Some(NOW_MS), next_card_ms, true);
            });
            assert_eq!(store.card().map(|card| card.at_ms), Some(next_card_ms));
            assert_eq!((store.listings.get(), store.deletions.get()), (0, 0));
            let listing_calls = store.calls_of(|| {
                assert_eq!(stored_shortcuts(&store).map(|shortcuts| shortcuts.len()), Some(count));
            });
            assert_eq!((listing_calls, store.listings.get()), (count + 1, 1));
            calls
        };

        let one = [click("action.0")];
        let three = [click("action.0"), click("action.1"), click("action.2")];
        let press = [keys("action.0")];
        let calls = [calls_with_stored(1, &one), calls_with_stored(1_000, &one), calls_with_stored(1_000, &three)];
        let press_calls = [calls_with_stored(1, &press), calls_with_stored(1_000, &press)];

        println!("storage calls: 1 stored {}, 1,000 stored {}, 3 actions {}", calls[0], calls[1], calls[2]);
        println!("storage calls of a press: 1 stored {}, 1,000 stored {}", press_calls[0], press_calls[1]);
        assert_eq!(calls, [4, 4, 8]);
        assert_eq!(press_calls, [4, 4]);
    }

    #[test]
    fn batch_without_counted_events_touches_nothing() {
        let store = FakeStore::default();

        let calls = store.calls_of(|| {
            let mut tracker = Tracker::default();
            tracker.track(&store, &[autosave(), Event::Timer("tick".to_owned())], WINDOW, None, NOW_MS, true);
            tracker.track(&store, &[], WINDOW, None, NOW_MS, true);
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

        let card = Tracker::default().track(&batched, &events, WINDOW, None, NOW_MS, true).card;

        assert_eq!(card, last_card_one_by_one(&one_by_one, &events));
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
            Tracker::default().track(&store, &events, WINDOW, None, NOW_MS + week * MS_PER_WEEK, true);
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
        Tracker::default().track(&store, &[click("a"), click("a")], WINDOW, None, NOW_MS, true);
        let before = store.value("shortcut:a");
        let store = FakeStore { failing_get: Some("shortcut:a"), ..store };

        Tracker::default().track(&store, &[click("a"), click("b"), click("a")], WINDOW, None, NOW_MS + 30_000, true);

        assert_eq!(store.value("shortcut:a"), before);
        assert_eq!(store.shortcut("b").misses(), 1);
        assert_eq!(store.card().map(|card| card.action), Some("b".to_owned()));
        assert_eq!(warnings(&host), ["shortcut not read: disk error"]);
    }

    #[test]
    fn unreadable_shortcut_is_left_as_is() {
        let host = MockHost::install();
        let store = FakeStore::holding("shortcut:a", "not json");

        Tracker::default().track(&store, &[click("a"), click("b")], WINDOW, None, NOW_MS, true);

        assert_eq!(store.value("shortcut:a").as_deref(), Some("not json"));
        assert_eq!(store.shortcut("b").misses(), 1);
        assert_eq!(store.card().map(|card| card.action), Some("b".to_owned()));
        assert_eq!(warnings(&host), ["shortcut not read: unreadable"]);
    }

    #[test]
    fn failed_shortcut_write_shows_no_card() {
        let host = MockHost::install();
        let store = FakeStore { failing_set: Some("shortcut:a"), ..FakeStore::default() };

        Tracker::default().track(&store, &[click("a"), click("b")], WINDOW, None, NOW_MS, true);

        assert_eq!(store.card(), None);
        assert_eq!(store.shortcut("b").misses(), 1);
        assert_eq!(warnings(&host), ["shortcut not written: disk error"]);
    }

    #[test]
    fn failed_write_of_another_shortcut_keeps_the_card() {
        let host = MockHost::install();
        let store = FakeStore { failing_set: Some("shortcut:b"), ..FakeStore::default() };

        let returned = Tracker::default().track(&store, &[click("a"), click("b")], WINDOW, None, NOW_MS, true).card;

        assert_eq!(returned.as_ref().map(|card| card.action.as_str()), Some("a"));
        assert_eq!(store.card(), returned);
        assert_eq!(warnings(&host), ["shortcut not written: disk error"]);
    }

    #[test]
    fn failed_card_read_counts_without_a_card() {
        let host = MockHost::install();
        let store = FakeStore { failing_get: Some("card"), ..FakeStore::default() };

        Tracker::default().track(&store, &[click("a"), keys("a")], WINDOW, None, NOW_MS, true);

        assert_eq!((store.shortcut("a").misses(), store.shortcut("a").streak()), (1, 1));
        assert_eq!(store.value("card"), None);
        assert_eq!(warnings(&host), ["card not read: disk error"]);

        let store = FakeStore { failing_get: None, ..store };
        Tracker::default().track(&store, &[click("a")], WINDOW, None, NOW_MS, true);
        assert_eq!(store.card().map(|card| card.misses), Some(2));
    }

    #[test]
    fn unreadable_card_stays_quiet_for_30_seconds() {
        let host = MockHost::install();
        let store = FakeStore::holding("card", "not json");
        let mut tracker = Tracker::default();

        for elapsed_ms in [0, 29_999] {
            tracker.track(&store, &[click("a"), keys("a")], WINDOW, None, NOW_MS + elapsed_ms, true);
            assert_eq!(store.value("card").as_deref(), Some("not json"), "after {elapsed_ms} ms");
        }
        tracker.track(&store, &[click("a")], WINDOW, None, NOW_MS + 30_000, true);
        assert_eq!(store.card().map(|card| (card.misses, card.intro)), Some((3, false)));

        tracker.track(&store, &[click("a")], WINDOW, None, NOW_MS + 60_000, true);
        store.set("card", "not json").expect("value is stored");
        tracker.track(&store, &[click("b")], WINDOW, None, NOW_MS + 90_000, true);
        assert_eq!(store.value("card").as_deref(), Some("not json"));
        assert_eq!(warnings(&host), ["card not read: unreadable"; 4]);
    }

    #[test]
    fn failed_card_write_keeps_the_count() {
        let host = MockHost::install();
        let store = FakeStore { failing_set: Some("card"), ..FakeStore::default() };

        Tracker::default().track(&store, &[click("a")], WINDOW, None, NOW_MS, true);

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
                tracker.track(store, &[secret(), secret()], WINDOW, None, batch_ms, true);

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

        tracker.track(&store, &[click("a"), click("b")], WINDOW, None, NOW_MS, true);
        let first = store.card().expect("a card is stored");
        tracker.track(&store, &[click("b")], WINDOW, None, NOW_MS + 30_000, true);
        let second = store.card().expect("a card is stored");

        assert_eq!((first.action.as_str(), first.at_ms, first.intro), ("a", NOW_MS, true));
        assert_eq!((second.action.as_str(), second.misses, second.intro), ("b", 2, true));
    }

    #[test]
    fn card_is_returned_only_after_both_writes() {
        let _host = MockHost::install();
        let track_click =
            |store: &FakeStore| Tracker::default().track(store, &[click("a")], WINDOW, None, NOW_MS, true).card;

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
            Tracker::default()
                .track(&store, &[click("a"), click("a")], WINDOW, None, now_ms, true)
                .card
                .map(|card| card.intro)
        };

        assert_eq!([intro_at(NOW_MS), intro_at(NOW_MS + 30_000)], [Some(true); 2]);

        paint(&store, NOW_MS + 30_000);
        for (action, now_ms) in [("b", NOW_MS + 60_000), ("c", NOW_MS + 90_000)] {
            let next = Tracker::default().track(&store, &[click(action)], WINDOW, None, now_ms, true).card;
            assert_eq!(next.map(|card| card.intro), Some(false), "card of {action}");
        }
    }

    #[test]
    fn cards_off_counts_and_lets_the_tip_wait() {
        let store = FakeStore::default();
        let mut tracker = Tracker::default();

        assert_eq!(tracker.track(&store, &[click("a")], WINDOW, None, NOW_MS, false).card, None);
        assert_eq!((store.value("card"), store.shortcut("a").misses()), (None, 1));

        let tip = tracker.track(&store, &[click("a")], WINDOW, None, NOW_MS, true).card;
        assert_eq!(tip.map(|card| (card.kind, card.misses)), Some((CardKind::Tip, 2)));

        assert_eq!(tracker.track(&store, &[keys("a")], WINDOW, None, NOW_MS + 30_000, false).card, None);
        assert_eq!(tracker.track(&store, &[keys("a")], WINDOW, None, NOW_MS + 60_000, true).card, None);
        assert_eq!(store.shortcut("a").streak(), 2);
    }

    #[test]
    fn cards_off_leaves_an_unreadable_card_as_is() {
        let _host = MockHost::install();
        let store = FakeStore::holding("card", "not json");
        let mut tracker = Tracker::default();

        for now_ms in [NOW_MS, NOW_MS + 30_000] {
            assert_eq!(tracker.track(&store, &[click("a")], WINDOW, None, now_ms, false).card, None);
        }

        assert_eq!(store.value("card").as_deref(), Some("not json"));
        assert_eq!(store.shortcut("a").misses(), 2);
    }

    #[test]
    fn two_windows_keep_their_own_cards() {
        let store = FakeStore::default();
        let mut tracker = Tracker::default();
        let mut live_after = |action: &str, window: &str, now_ms: u64| {
            tracker.track(&store, &[click(action)], window, None, now_ms, true);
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
        Tracker::default().track(&store, &[click("a"), click("a")], WINDOW, None, NOW_MS, true);
        let first_card = store.card();

        assert_eq!(mute(&store, "a"), Ok(store.shortcut("a")));
        Tracker::default().track(&store, &[click("a")], WINDOW, None, NOW_MS + 30_000, true);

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
    fn unmute_refuses_unknown_and_unreadable_shortcuts() {
        let store = FakeStore::holding("shortcut:a", "not json");
        assert!(matches!(unmute(&store, "macro.Secret plan"), Err(Error::NotFound(what)) if !what.contains("Secret")));
        assert!(matches!(unmute(&store, "a"), Err(Error::Failed(_))));
        assert_eq!(*store.values.borrow(), BTreeMap::from([("shortcut:a".to_owned(), "not json".to_owned())]));

        let store = missed_a();
        let heard = store.shortcut("a");
        let silenced = mute(&store, "a").expect("shortcut is known");
        let failing = FakeStore { failing_set: Some("shortcut:a"), ..store };
        assert!(unmute(&failing, "a").is_err());
        assert_eq!(failing.shortcut("a"), silenced);

        let store = FakeStore { failing_set: None, ..failing };
        let calls = store.calls_of(|| assert_eq!(unmute(&store, "a"), Ok(heard.clone())));
        assert_eq!((calls, store.shortcut("a")), (2, heard));
    }

    #[test]
    fn counted_means_written() {
        let _host = MockHost::install();
        let counted = |store: &FakeStore, used: Event, cards_on: bool| {
            Tracker::default().track(store, &[used], WINDOW, None, NOW_MS, cards_on).counted
        };
        let full = FakeStore { failing_set: Some("shortcut:a"), ..FakeStore::default() };

        assert!(counted(&FakeStore::default(), click("a"), true));
        assert!(counted(&FakeStore::default(), click("a"), false));
        assert!(!counted(&FakeStore::default(), keys("a"), true));
        assert!(!counted(&full, click("a"), true));
    }

    #[test]
    fn unreadable_entries_are_left_out() {
        let host = MockHost::install();
        let store = missed_a();
        let nameless = performed("macro.Secret plan", "…", ActionSource::Menu);
        Tracker::default().track(&store, &[nameless], WINDOW, None, NOW_MS, true);
        store.set("shortcut:broken", "not json").expect("value is stored");
        let before = store.values.borrow().clone();
        assert_eq!(before.len(), 4);

        let listed = stored_shortcuts(&store);

        assert_eq!(listed, Some(BTreeMap::from([("a".to_owned(), store.shortcut("a"))])));
        assert_eq!(warnings(&host), ["shortcut not read: unreadable"; 2]);
        assert_eq!(*store.values.borrow(), before);
    }

    #[test]
    fn no_list_is_not_an_empty_list() {
        let host = MockHost::install();
        let listing_fails = FakeStore { failing_keys: Some("shortcut:"), ..missed_a() };
        let none_readable = FakeStore::holding("shortcut:a", "not json");
        let nothing_stored = FakeStore::holding("card", "not json");

        assert_eq!(stored_shortcuts(&listing_fails), None);
        assert_eq!(stored_shortcuts(&none_readable), None);
        assert_eq!(stored_shortcuts(&nothing_stored), Some(BTreeMap::new()));
        assert_eq!(warnings(&host), ["shortcuts not read: disk error", "shortcut not read: unreadable"]);
    }

    #[test]
    fn forgetting_goes_on_after_a_failure() {
        let host = MockHost::install();
        let store = FakeStore { failing_delete: Some("shortcut:a"), ..missed_a() };
        for (key, value) in [("shortcut:b", "not json"), ("shortcut:c", "{}"), ("shortcuts", "other")] {
            store.set(key, value).expect("value is stored");
        }
        let stored_keys = |store: &FakeStore| store.values.borrow().keys().cloned().collect::<Vec<_>>();
        let disk_error = || Err(Error::Failed("disk error".to_owned()));

        let calls = store.calls_of(|| assert_eq!(forget_shortcuts(&store), disk_error()));
        assert_eq!(calls, 4);
        assert_eq!(stored_keys(&store), ["card", "shortcut:a", "shortcuts"]);

        let store = FakeStore { failing_delete: None, failing_keys: Some("shortcut:"), ..store };
        assert_eq!(forget_shortcuts(&store), disk_error());
        assert_eq!(stored_keys(&store), ["card", "shortcut:a", "shortcuts"]);

        let store = FakeStore { failing_keys: None, ..store };
        assert_eq!(forget_shortcuts(&store), Ok(()));
        assert_eq!(stored_keys(&store), ["card", "shortcuts"]);
        assert_eq!(warnings(&host), Vec::<String>::new());
    }

    #[test]
    fn time_zero_counts() {
        let store = FakeStore::default();

        Tracker::default().track(&store, &[click("a")], WINDOW, None, 0, true);

        let shortcut = store.shortcut("a");
        assert_eq!(shortcut.misses(), 1);
        assert_eq!(weekly_totals([&shortcut], 0)[7], Week { index: 0, keys: 0, clicks: 1 });
    }
}
