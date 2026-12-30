use std::collections::BTreeMap;

use openidea_plugin::Error;

use crate::card::{CARD_MS, Card, Cards};
use crate::page::{FromPage, card_message, muted_message, none_message, plain_title};
use crate::screen::Screen;
use crate::settings::Settings;
use crate::shortcut::{Shortcut, carded};
use crate::store::{Store, read, write};
use crate::texts::text;
use crate::tracker::{CARD_KEY, mute, not_read, not_written, shortcut_key, warn};

const NOT_SHOWN: &str = "card not shown";

struct Left {
    id: u64,
    ms: u32,
}

#[derive(Default)]
pub struct LiveCard {
    left: BTreeMap<String, Left>,
}

impl LiveCard {
    pub fn present(&mut self, store: &impl Store, screen: &impl Screen, window: &str, card: &Card, settings: Settings) {
        let message = first_message(card, settings);
        if let Err(error) = screen.set_live(true).and_then(|()| screen.post(&message)) {
            warn(&format!("{NOT_SHOWN}: {error}"));
            self.end(store, screen, window, stored_cards(store));
        }
    }

    pub fn answer(
        &mut self,
        store: &impl Store,
        screen: &impl Screen,
        window: &str,
        message: FromPage,
        settings: Settings,
    ) {
        match message {
            FromPage::Ready => self.ready(store, screen, window, settings),
            FromPage::Shown { id } => self.shown(store, window, id),
            FromPage::Left { id, ms } => self.remember(window, id, ms),
            FromPage::Mute { id } => answer_page(screen, &muted_message(id, mute_live(store, window, id))),
            FromPage::Closed { id } => self.closed(store, screen, window, id),
            FromPage::Unreadable => self.refused(store, screen, window),
        }
    }

    pub fn mute_last(&mut self, store: &impl Store, screen: &impl Screen, window: &str) -> Result<String, Error> {
        let not_saved = || Error::Failed(text("mute.error"));
        let cards = stored_cards(store).ok_or_else(not_saved)?;
        let Some(action) = cards.last_shown.clone() else { return Ok(text("mute.none")) };
        let ends_here = cards.live.get(window).is_some_and(|card| card.action == action);
        let shortcut = mute_everywhere(store, cards, &action).ok_or_else(not_saved)?;
        if ends_here {
            self.left.remove(window);
            take_down(screen);
        }
        Ok(text("a11y.muted").replace("{title}", plain_title(shortcut.title())))
    }

    fn ready(&mut self, store: &impl Store, screen: &impl Screen, window: &str, settings: Settings) {
        let cards = stored_cards(store);
        let live = cards.as_ref().filter(|_| settings.cards).and_then(|cards| cards.live.get(window));
        let Some(message) = live.and_then(|card| self.next_message(window, card, settings)) else {
            answer_page(screen, &none_message());
            return self.end(store, screen, window, cards);
        };
        if let Err(error) = screen.post(&message) {
            warn(&format!("{NOT_SHOWN}: {error}"));
            self.end(store, screen, window, cards);
        }
    }

    fn next_message(&self, window: &str, card: &Card, settings: Settings) -> Option<String> {
        match self.left.get(window).filter(|left| left.id == card.at_ms) {
            Some(Left { ms: 0, .. }) => None,
            Some(Left { ms, .. }) => Some(card_message(card, *ms, false)),
            None if card.shown => Some(card_message(card, CARD_MS, false)),
            None => Some(first_message(card, settings)),
        }
    }

    fn shown(&mut self, store: &impl Store, window: &str, id: u64) {
        if self.left.get(window).is_some_and(|left| left.id == id) {
            return;
        }
        let Some((cards, card)) = live_card(store, window, id) else { return };
        self.remember(window, id, CARD_MS);
        if card.shown {
            return;
        }
        save_cards(store, &cards.shown(window, id));
        if card.motion {
            mark_carded(store, &card);
        }
    }

    fn remember(&mut self, window: &str, id: u64, ms: u32) {
        self.left.insert(window.to_owned(), Left { id, ms: ms.min(CARD_MS) });
    }

    fn closed(&mut self, store: &impl Store, screen: &impl Screen, window: &str, id: u64) {
        let cards = stored_cards(store);
        let live = cards.as_ref().and_then(|cards| cards.live.get(window));
        if live.is_none_or(|card| card.at_ms == id) {
            self.end(store, screen, window, cards);
        }
    }

    fn refused(&mut self, store: &impl Store, screen: &impl Screen, window: &str) {
        let cards = stored_cards(store);
        if cards.as_ref().is_some_and(|cards| cards.live.contains_key(window)) {
            warn("card refused by the page");
        }
        self.end(store, screen, window, cards);
    }

    fn end(&mut self, store: &impl Store, screen: &impl Screen, window: &str, cards: Option<Cards>) {
        self.left.remove(window);
        if let Some(cards) = cards.filter(|cards| cards.live.contains_key(window)) {
            save_cards(store, &cards.without(window));
        }
        take_down(screen);
    }
}

fn first_message(card: &Card, settings: Settings) -> String {
    card_message(card, CARD_MS, card.motion && !settings.reduce_motion)
}

fn answer_page(screen: &impl Screen, message: &str) {
    if let Err(error) = screen.post(message) {
        warn(&format!("card page not answered: {error}"));
    }
}

fn take_down(screen: &impl Screen) {
    if let Err(error) = screen.set_live(false) {
        warn(&format!("card not taken down: {error}"));
    }
}

fn stored_cards(store: &impl Store) -> Option<Cards> {
    match read::<Cards>(store, CARD_KEY) {
        Ok(cards) => Some(cards.unwrap_or_default()),
        Err(failure) => {
            warn(&not_read("card", &failure));
            None
        }
    }
}

fn live_card(store: &impl Store, window: &str, id: u64) -> Option<(Cards, Card)> {
    let cards = stored_cards(store)?;
    let card = cards.live.get(window).filter(|card| card.at_ms == id)?.clone();
    Some((cards, card))
}

fn save_cards(store: &impl Store, cards: &Cards) {
    if let Err(error) = write(store, CARD_KEY, cards) {
        warn(&not_written("card", &error));
    }
}

fn mark_carded(store: &impl Store, card: &Card) {
    let key = shortcut_key(&card.action);
    match read::<Shortcut>(store, &key) {
        Ok(Some(shortcut)) => {
            if let Err(error) = write(store, &key, &carded(shortcut, &card.keys)) {
                warn(&not_written("shortcut", &error));
            }
        }
        Ok(None) => {}
        Err(failure) => warn(&not_read("shortcut", &failure)),
    }
}

fn mute_live(store: &impl Store, window: &str, id: u64) -> bool {
    live_card(store, window, id).is_some_and(|(cards, card)| mute_everywhere(store, cards, &card.action).is_some())
}

fn mute_everywhere(store: &impl Store, cards: Cards, action: &str) -> Option<Shortcut> {
    let shortcut = match mute(store, action) {
        Ok(shortcut) => shortcut,
        Err(error) => {
            warn(&format!("shortcut not muted: {error}"));
            return None;
        }
    };
    if cards.live.values().any(|card| card.action == action) {
        save_cards(store, &cards.without_action(action));
    }
    Some(shortcut)
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use openidea_plugin::mock::MockHost;
    use openidea_plugin::{ActionPerformed, ActionSource, Event};
    use serde_json::{Value, json};

    use super::*;
    use crate::store::fake::FakeStore;
    use crate::tracker::Tracker;

    const HERE: &str = "window-a";
    const ELSEWHERE: &str = "window-b";
    const NOW_MS: u64 = 1_798_416_000_000;
    const LATER_MS: u64 = NOW_MS + 30_000;
    const SHOW: Settings = Settings { cards: true, reduce_motion: false };
    const OPEN: &str = "file.open";
    const SAVE: &str = "file.save";
    const SHORTCUT_OPEN: &str = "shortcut:file.open";

    #[derive(Clone, Debug, PartialEq)]
    enum Did {
        Live(bool),
        Post(Value),
    }

    #[derive(Default)]
    struct FakeScreen {
        done: RefCell<Vec<Did>>,
        fails: Option<fn(&Did) -> bool>,
    }

    impl FakeScreen {
        fn failing(fails: fn(&Did) -> bool) -> Self {
            Self { fails: Some(fails), ..Self::default() }
        }

        fn does(&self, act: Did) -> Result<(), Error> {
            let failed = self.fails.is_some_and(|fails| fails(&act));
            self.done.borrow_mut().push(act);
            if failed { Err(Error::Failed("window is gone".to_owned())) } else { Ok(()) }
        }

        fn taken(&self) -> Vec<Did> {
            self.done.take()
        }

        fn card(&self) -> (Value, Value) {
            match self.taken().as_slice() {
                [Did::Post(message)] => (message["card"]["remainingMs"].clone(), message["card"]["motion"].clone()),
                other => panic!("one card expected, got {other:?}"),
            }
        }
    }

    impl Screen for FakeScreen {
        fn set_live(&self, live: bool) -> Result<(), Error> {
            self.does(Did::Live(live))
        }

        fn post(&self, message: &str) -> Result<(), Error> {
            self.does(Did::Post(serde_json::from_str(message).expect("message is JSON")))
        }
    }

    fn none_and_down() -> [Did; 2] {
        [Did::Post(json!({ "type": "none" })), Did::Live(false)]
    }

    fn muted(id: u64, ok: bool) -> Did {
        Did::Post(json!({ "type": "muted", "id": id, "ok": ok }))
    }

    fn click(store: &FakeStore, window: &str, action: &str, now_ms: u64) -> Card {
        let clicked = Event::ActionPerformed(ActionPerformed {
            action: action.to_owned(),
            title: "Go to File…".to_owned(),
            source: ActionSource::Menu,
            shortcut: Some("⇧⌘O".to_owned()),
        });
        Tracker::default().track(store, &[clicked], window, None, now_ms, true).expect("click earns a card")
    }

    fn clicked() -> (FakeStore, Card) {
        let store = FakeStore::default();
        let card = click(&store, HERE, OPEN, NOW_MS);
        (store, card)
    }

    fn painted() -> (FakeStore, LiveCard) {
        let (store, _) = clicked();
        let mut live = LiveCard::default();
        live.answer(&store, &FakeScreen::default(), HERE, FromPage::Shown { id: NOW_MS }, SHOW);
        (store, live)
    }

    fn windows(store: &FakeStore) -> Vec<String> {
        store.cards().live.into_keys().collect()
    }

    fn warnings(host: &MockHost) -> Vec<String> {
        host.logs().into_iter().map(|(_, message)| message).collect()
    }

    fn keep(store: &FakeStore, cards: &Cards) {
        write(store, "card", cards).expect("cards are stored");
    }

    fn is_set(store: &FakeStore, action: &str, field: &str) -> bool {
        let stored = store.value(&format!("shortcut:{action}")).expect("shortcut is stored");
        serde_json::from_str::<Value>(&stored).expect("shortcut is JSON")[field] == json!(true)
    }

    fn is_carded(store: &FakeStore, action: &str) -> bool {
        is_set(store, action, "carded")
    }

    fn is_muted(store: &FakeStore, action: &str) -> bool {
        is_set(store, action, "muted")
    }

    #[test]
    fn first_card_is_posted_then_answered_on_ready() {
        for (settings, motion) in [(SHOW, true), (Settings { reduce_motion: true, ..SHOW }, false)] {
            let (store, card) = clicked();
            let (screen, mut live) = (FakeScreen::default(), LiveCard::default());

            assert_eq!(store.calls_of(|| live.present(&store, &screen, HERE, &card, settings)), 0);
            let presented = screen.taken();
            assert_eq!(store.calls_of(|| live.answer(&store, &screen, HERE, FromPage::Ready, settings)), 1);
            let answered = screen.taken();

            let [Did::Live(true), Did::Post(message)] = presented.as_slice() else { panic!("{presented:?}") };
            assert_eq!(message["card"]["id"], json!(NOW_MS));
            assert_eq!(message["card"]["remainingMs"], json!(4_000));
            assert_eq!(message["card"]["motion"], json!(motion));
            assert_eq!(answered, [Did::Post(message.clone())]);
        }
    }

    #[test]
    fn popup_return_gives_the_time_left_without_motion() {
        let (store, mut live) = painted();
        let screen = FakeScreen::default();
        let mut calls_for = |message| store.calls_of(|| live.answer(&store, &screen, HERE, message, SHOW));

        assert_eq!(calls_for(FromPage::Left { id: NOW_MS, ms: 1_500 }), 0);
        assert_eq!(calls_for(FromPage::Ready), 1);
        assert_eq!(screen.card(), (json!(1_500), json!(false)));

        assert_eq!(calls_for(FromPage::Shown { id: NOW_MS }), 0);
        assert_eq!(screen.taken(), []);

        calls_for(FromPage::Left { id: NOW_MS, ms: 4_001 });
        calls_for(FromPage::Ready);
        assert_eq!(screen.card(), (json!(4_000), json!(false)));

        calls_for(FromPage::Left { id: NOW_MS, ms: 0 });
        calls_for(FromPage::Ready);
        assert_eq!(screen.taken(), none_and_down());
        assert!(windows(&store).is_empty());
    }

    #[test]
    fn card_waits_through_an_unload() {
        let screen = FakeScreen::default();
        let (store, _) = clicked();

        LiveCard::default().answer(&store, &screen, HERE, FromPage::Ready, SHOW);
        assert_eq!(screen.card(), (json!(4_000), json!(true)));

        let (store, _) = painted();
        let mut live = LiveCard::default();
        live.answer(&store, &screen, HERE, FromPage::Ready, SHOW);
        assert_eq!(screen.card(), (json!(4_000), json!(false)));
        let shown_again = store.calls_of(|| live.answer(&store, &screen, HERE, FromPage::Shown { id: NOW_MS }, SHOW));
        assert_eq!(shown_again, 1);
    }

    #[test]
    fn newer_card_ignores_the_time_left_of_the_older_one() {
        let screen = FakeScreen::default();
        let (store, mut live) = painted();
        live.answer(&store, &screen, HERE, FromPage::Left { id: NOW_MS, ms: 1_500 }, SHOW);
        click(&store, HERE, SAVE, LATER_MS);

        live.answer(&store, &screen, HERE, FromPage::Ready, SHOW);
        assert_eq!(screen.card(), (json!(4_000), json!(true)));

        live.answer(&store, &screen, HERE, FromPage::Shown { id: LATER_MS }, SHOW);
        assert_eq!((store.cards().last_shown.as_deref(), is_carded(&store, SAVE)), (Some(SAVE), true));
    }

    #[test]
    fn painted_card_uses_up_motion_and_intro() {
        let screen = FakeScreen::default();
        let shown = |store: &FakeStore, live: &mut LiveCard, id: u64| {
            store.calls_of(|| live.answer(store, &screen, HERE, FromPage::Shown { id }, SHOW))
        };

        let (store, _) = clicked();
        let mut live = LiveCard::default();
        assert_eq!(shown(&store, &mut live, NOW_MS - 1), 1);
        assert_eq!((store.cards().last_shown, is_carded(&store, OPEN)), (None, false));

        assert_eq!(shown(&store, &mut live, NOW_MS), 4);
        assert_eq!((store.cards().last_shown.as_deref(), is_carded(&store, OPEN)), (Some(OPEN), true));

        let (store, card) = clicked();
        keep(&store, &store.cards().with(HERE, Card { motion: false, ..card }));
        assert_eq!(shown(&store, &mut LiveCard::default(), NOW_MS), 2);
        assert!(!is_carded(&store, OPEN));
        assert_eq!(screen.taken(), []);
    }

    #[test]
    fn painted_card_stays_when_it_cannot_be_saved() {
        let host = MockHost::install();
        let (store, _) = clicked();
        let store = FakeStore { failing_set: Some("card"), ..store };
        let (screen, mut live) = (FakeScreen::default(), LiveCard::default());

        live.answer(&store, &screen, HERE, FromPage::Shown { id: NOW_MS }, SHOW);
        assert_eq!(screen.taken(), []);
        assert_eq!(warnings(&host), ["card not written: disk error"]);

        live.answer(&store, &screen, HERE, FromPage::Ready, SHOW);
        assert_eq!(screen.card(), (json!(4_000), json!(false)));
    }

    #[test]
    fn mute_answers_only_what_was_saved() {
        let mute = |store: &FakeStore, id: u64| {
            let (host, screen) = (MockHost::install(), FakeScreen::default());
            let message = FromPage::Mute { id };
            let calls = store.calls_of(|| LiveCard::default().answer(store, &screen, HERE, message, SHOW));
            (calls, screen.taken(), warnings(&host))
        };
        let (store, _) = clicked();

        let (calls, answer, logged) = mute(&store, NOW_MS - 1);
        assert_eq!((calls, answer, logged.len()), (1, vec![muted(NOW_MS - 1, false)], 0));
        assert!(!is_muted(&store, OPEN));

        let store = FakeStore { failing_set: Some(SHORTCUT_OPEN), ..store };
        let (_, answer, logged) = mute(&store, NOW_MS);
        assert_eq!((answer, logged), (vec![muted(NOW_MS, false)], vec!["shortcut not muted: disk error".to_owned()]));
        assert_eq!(windows(&store), [HERE]);

        let store = FakeStore { failing_set: Some("card"), ..store };
        let (_, answer, logged) = mute(&store, NOW_MS);
        assert_eq!((answer, logged), (vec![muted(NOW_MS, true)], vec!["card not written: disk error".to_owned()]));
        assert!(is_muted(&store, OPEN));

        let (store, _) = clicked();
        let (calls, answer, logged) = mute(&store, NOW_MS);
        assert_eq!((calls, answer, logged.len()), (4, vec![muted(NOW_MS, true)], 0));
        assert!(is_muted(&store, OPEN) && windows(&store).is_empty());
    }

    #[test]
    fn closed_card_never_comes_back() {
        let host = MockHost::install();
        let screen = FakeScreen::default();
        let (store, mut live) = painted();
        let closed = FromPage::Closed { id: NOW_MS };

        assert_eq!(store.calls_of(|| live.answer(&store, &screen, HERE, closed, SHOW)), 2);
        assert_eq!(screen.taken(), [Did::Live(false)]);
        live.answer(&store, &screen, HERE, FromPage::Ready, SHOW);
        assert_eq!(screen.taken(), none_and_down());

        click(&store, HERE, SAVE, LATER_MS);
        live.answer(&store, &screen, HERE, closed, SHOW);
        assert_eq!((screen.taken(), windows(&store)), (vec![], vec![HERE.to_owned()]));

        let store = FakeStore { failing_set: Some("card"), ..store };
        live.answer(&store, &screen, HERE, FromPage::Closed { id: LATER_MS }, SHOW);
        assert_eq!(screen.taken(), [Did::Live(false)]);
        assert_eq!(warnings(&host), ["card not written: disk error"]);
    }

    #[test]
    fn refused_card_leaves_one_log_line() {
        let host = MockHost::install();
        let screen = FakeScreen::default();
        let (store, _) = clicked();
        let mut live = LiveCard::default();

        for _ in 0..2 {
            live.answer(&store, &screen, HERE, FromPage::Unreadable, SHOW);
            assert_eq!(screen.taken(), [Did::Live(false)]);
        }

        assert_eq!(warnings(&host), ["card refused by the page"]);
        assert_eq!((windows(&store), store.cards().last_shown), (vec![], None));
        assert!(!is_carded(&store, OPEN));
    }

    #[test]
    fn failed_screen_takes_the_overlay_down() {
        let raising: fn(&Did) -> bool = |did| *did == Did::Live(true);
        let posting: fn(&Did) -> bool = |did| matches!(did, Did::Post(_));
        let everything: fn(&Did) -> bool = |_| true;
        let not_shown = "card not shown: window is gone";
        let not_down = "card not taken down: window is gone";

        for (fails, expected) in
            [(raising, vec![not_shown]), (posting, vec![not_shown]), (everything, vec![not_shown, not_down])]
        {
            let (store, card) = clicked();
            let (host, screen) = (MockHost::install(), FakeScreen::failing(fails));
            LiveCard::default().present(&store, &screen, HERE, &card, SHOW);

            assert_eq!(screen.taken().last(), Some(&Did::Live(false)));
            assert_eq!(
                (windows(&store), warnings(&host)),
                (vec![], expected.iter().map(ToString::to_string).collect())
            );
            assert_eq!(store.shortcut(OPEN).misses(), 1);
        }

        for (fails, expected) in [(posting, vec![not_shown]), (everything, vec![not_shown, not_down])] {
            let (store, _) = clicked();
            let (host, screen) = (MockHost::install(), FakeScreen::failing(fails));
            LiveCard::default().answer(&store, &screen, HERE, FromPage::Ready, SHOW);

            assert_eq!(screen.taken().last(), Some(&Did::Live(false)));
            assert_eq!(
                (windows(&store), warnings(&host)),
                (vec![], expected.iter().map(ToString::to_string).collect())
            );
        }
    }

    #[test]
    fn cards_off_or_unreadable_answers_none() {
        let host = MockHost::install();
        let ready = |store: &FakeStore, settings: Settings| {
            let screen = FakeScreen::default();
            LiveCard::default().answer(store, &screen, HERE, FromPage::Ready, settings);
            screen.taken()
        };

        let (store, _) = clicked();
        assert_eq!(ready(&store, Settings { cards: false, ..SHOW }), none_and_down());
        assert_eq!((windows(&store), is_carded(&store, OPEN)), (vec![], false));
        assert!(warnings(&host).is_empty());

        let (store, _) = clicked();
        let store = FakeStore { failing_get: Some("card"), ..store };
        assert_eq!(ready(&store, SHOW), none_and_down());
        let store = FakeStore::holding("card", "not json");
        assert_eq!(ready(&store, SHOW), none_and_down());
        assert_eq!(store.value("card").as_deref(), Some("not json"));
        assert_eq!(warnings(&host), ["card not read: disk error", "card not read: unreadable"]);
    }

    #[test]
    fn command_mutes_the_last_painted_card() {
        let screen = FakeScreen::default();
        let (store, _) = clicked();
        let before = store.values.borrow().clone();
        let nothing_shown = LiveCard::default().mute_last(&store, &screen, HERE);
        assert_eq!(nothing_shown, Ok("No card has been shown yet.".to_owned()));
        assert_eq!((store.values.borrow().clone(), screen.taken()), (before, vec![]));

        let (store, mut live) = painted();
        let waiting = Card { at_ms: LATER_MS, shown: false, ..store.cards().live[HERE].clone() };
        keep(&store, &store.cards().with(ELSEWHERE, waiting));
        let mute_calls = |live: &mut LiveCard| {
            store.calls_of(|| assert_eq!(live.mute_last(&store, &screen, HERE), Ok("Go to File muted".to_owned())))
        };
        assert_eq!(mute_calls(&mut live), 4);
        assert_eq!(screen.taken(), [Did::Live(false)]);
        assert!(is_muted(&store, OPEN));
        live.answer(&store, &screen, ELSEWHERE, FromPage::Ready, SHOW);
        assert_eq!(screen.taken(), none_and_down());

        click(&store, HERE, SAVE, LATER_MS + 30_000);
        assert_eq!(mute_calls(&mut live), 3);
        assert_eq!((screen.taken(), windows(&store)), (vec![], vec![HERE.to_owned()]));
    }

    #[test]
    fn failed_command_reports_nothing_as_muted() {
        let refused = Err(Error::Failed("Could not save this. Try again.".to_owned()));
        let mute_last = |store: &FakeStore| {
            let (host, screen) = (MockHost::install(), FakeScreen::default());
            (LiveCard::default().mute_last(store, &screen, HERE), screen.taken(), warnings(&host))
        };
        let (store, _) = painted();

        let store = FakeStore { failing_set: Some(SHORTCUT_OPEN), ..store };
        assert_eq!(mute_last(&store), (refused.clone(), vec![], vec!["shortcut not muted: disk error".to_owned()]));
        assert_eq!(windows(&store), [HERE]);

        let store = FakeStore { failing_get: Some("card"), failing_set: None, ..store };
        assert_eq!(mute_last(&store), (refused, vec![], vec!["card not read: disk error".to_owned()]));
        assert!(!is_muted(&store, OPEN));
    }
}
