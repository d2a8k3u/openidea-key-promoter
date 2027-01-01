use std::collections::BTreeMap;

use openidea_plugin::Error;

use crate::card::{CARD_MS, Card, Cards};
use crate::page::{FromPage, card_message, muted_message, none_message, plain_title, pressed_message};
use crate::screen::Screen;
use crate::settings::Settings;
use crate::shortcut::{Shortcut, carded};
use crate::store::{Store, read, write};
use crate::texts::text;
use crate::tracker::{CARD_KEY, forget_shortcuts, mute, not_read, not_written, shortcut_key, warn};

const NOT_SHOWN: &str = "card not shown";

struct Posted {
    id: u64,
    left_ms: Option<u32>,
}

#[derive(Default)]
pub struct LiveCard {
    posted: BTreeMap<String, Posted>,
}

impl LiveCard {
    pub fn on_screen(&self, window: &str) -> Option<u64> {
        self.posted.get(window).map(|posted| posted.id)
    }

    pub fn present(&mut self, store: &impl Store, screen: &impl Screen, window: &str, card: &Card, settings: Settings) {
        self.remember(window, Posted { id: card.at_ms, left_ms: None });
        let message =
            if card.shown { pressed_message(card, !settings.reduce_motion) } else { first_message(card, settings) };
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
            FromPage::Shown { id } => shown(store, window, id),
            FromPage::Left { id, ms } => self.left(window, id, ms),
            FromPage::Mute { id } => self.mute(store, screen, window, id),
            FromPage::Closed { id } => self.closed(store, screen, window, id),
            FromPage::Unreadable => self.refused(store, screen, window),
        }
    }

    pub fn mute_last(&mut self, store: &impl Store, screen: &impl Screen, window: &str) -> Result<String, Error> {
        let not_saved = || Error::Failed(text("mute.error"));
        let cards = stored_cards(store).ok_or_else(not_saved)?;
        let Some(action) = cards.last_shown_for(window).map(str::to_owned) else { return Ok(text("mute.none")) };
        let shortcut = self.mute_and_end(store, screen, window, cards, &action).ok_or_else(not_saved)?;
        Ok(text("a11y.muted").replace("{title}", plain_title(shortcut.title())))
    }

    pub fn mute_action(
        &mut self,
        store: &impl Store,
        screen: &impl Screen,
        window: &str,
        action: &str,
    ) -> Option<Shortcut> {
        let cards = stored_cards(store).unwrap_or_default();
        self.mute_and_end(store, screen, window, cards, action)
    }

    pub fn reset(&mut self, store: &impl Store, screen: &impl Screen, _window: &str) {
        if let Err(error) = store.delete(CARD_KEY) {
            return warn(&format!("card not deleted: {error}"));
        }
        self.posted.clear();
        take_down(screen);
        if let Err(error) = forget_shortcuts(store) {
            warn(&format!("shortcuts not deleted: {error}"));
        }
    }

    fn mute_and_end(
        &mut self,
        store: &impl Store,
        screen: &impl Screen,
        window: &str,
        cards: Cards,
        action: &str,
    ) -> Option<Shortcut> {
        let ends_here = cards.live.get(window).is_some_and(|card| card.action == action);
        let shortcut = mute_everywhere(store, cards, action)?;
        if ends_here {
            self.posted.remove(window);
            take_down(screen);
        }
        Some(shortcut)
    }

    fn ready(&mut self, store: &impl Store, screen: &impl Screen, window: &str, settings: Settings) {
        let cards = stored_cards(store);
        let live = cards.as_ref().filter(|_| settings.cards).and_then(|cards| cards.live.get(window));
        let message = live.and_then(|card| {
            let left_ms = self.time_left(window, card.at_ms);
            self.remember(window, Posted { id: card.at_ms, left_ms });
            next_message(card, left_ms, settings)
        });
        let Some(message) = message else {
            answer_page(screen, &none_message());
            return self.end(store, screen, window, cards);
        };
        if let Err(error) = screen.post(&message) {
            warn(&format!("{NOT_SHOWN}: {error}"));
            self.end(store, screen, window, cards);
        }
    }

    fn time_left(&self, window: &str, id: u64) -> Option<u32> {
        self.posted.get(window).filter(|posted| posted.id == id)?.left_ms
    }

    fn remember(&mut self, window: &str, posted: Posted) {
        self.posted.insert(window.to_owned(), posted);
    }

    fn left(&mut self, window: &str, id: u64, ms: u32) {
        if self.on_screen(window) == Some(id) {
            self.remember(window, Posted { id, left_ms: Some(ms.min(CARD_MS)) });
        }
    }

    fn mute(&mut self, store: &impl Store, screen: &impl Screen, window: &str, id: u64) {
        let ok = mute_live(store, window, id);
        if ok {
            self.posted.remove(window);
        }
        answer_page(screen, &muted_message(id, ok));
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
        self.posted.remove(window);
        if let Some(cards) = cards.filter(|cards| cards.live.contains_key(window)) {
            save_cards(store, &cards.without(window));
        }
        take_down(screen);
    }
}

fn first_message(card: &Card, settings: Settings) -> String {
    card_message(card, CARD_MS, card.motion && !settings.reduce_motion)
}

fn next_message(card: &Card, left_ms: Option<u32>, settings: Settings) -> Option<String> {
    match left_ms {
        Some(0) => None,
        Some(ms) => Some(card_message(card, ms, false)),
        None if card.shown => Some(card_message(card, CARD_MS, false)),
        None => Some(first_message(card, settings)),
    }
}

fn shown(store: &impl Store, window: &str, id: u64) {
    let Some((cards, card)) = live_card(store, window, id).filter(|(_, card)| !card.shown) else { return };
    save_cards(store, &cards.shown(window, id));
    if card.motion {
        mark_carded(store, &card);
    }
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
                [Did::Post(message)] if message["type"] == json!("card") => {
                    (message["card"]["remainingMs"].clone(), message["card"]["motion"].clone())
                }
                other => panic!("one card expected, got {other:?}"),
            }
        }

        fn presented(&self, message_type: &str) -> Value {
            match self.taken().as_slice() {
                [Did::Live(true), Did::Post(message)] if message["type"] == json!(message_type) => {
                    message["card"].clone()
                }
                other => panic!("one message of type {message_type} expected, got {other:?}"),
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

    fn performed(action: &str, source: ActionSource) -> Event {
        Event::ActionPerformed(ActionPerformed {
            action: action.to_owned(),
            title: "Go to File…".to_owned(),
            source,
            shortcut: Some("⇧⌘O".to_owned()),
        })
    }

    fn click(store: &FakeStore, window: &str, action: &str, now_ms: u64) -> Card {
        let clicked = performed(action, ActionSource::Menu);
        Tracker::default().track(store, &[clicked], window, None, now_ms, true).card.expect("click earns a card")
    }

    fn clicked() -> (FakeStore, Card) {
        let store = FakeStore::default();
        let card = click(&store, HERE, OPEN, NOW_MS);
        (store, card)
    }

    fn painted() -> (FakeStore, LiveCard) {
        let Desk { store, live, .. } = Desk::painted();
        (store, live)
    }

    struct Desk {
        store: FakeStore,
        screen: FakeScreen,
        live: LiveCard,
        settings: Settings,
    }

    impl Desk {
        fn waiting() -> Self {
            let (store, _) = clicked();
            let mut desk = Self { store, screen: FakeScreen::default(), live: LiveCard::default(), settings: SHOW };
            desk.hears(FromPage::Ready);
            desk.screen.taken();
            desk
        }

        fn painted() -> Self {
            let mut desk = Self::waiting();
            desk.hears(FromPage::Shown { id: NOW_MS });
            desk
        }

        fn with_cards_in_two_windows() -> Self {
            let mut desk = Self::painted();
            desk.uses(ELSEWHERE, SAVE, ActionSource::Menu, LATER_MS);
            desk.screen.presented("card");
            desk
        }

        fn mutes(&mut self, action: &str) -> bool {
            self.live.mute_action(&self.store, &self.screen, HERE, action).is_some()
        }

        fn resets(&mut self) {
            self.live.reset(&self.store, &self.screen, HERE);
        }

        fn hears(&mut self, message: FromPage) {
            self.live.answer(&self.store, &self.screen, HERE, message, self.settings);
        }

        fn uses(&mut self, window: &str, action: &str, source: ActionSource, now_ms: u64) {
            let events = [performed(action, source)];
            let on_screen = self.live.on_screen(window);
            if let Some(card) = Tracker::default().track(&self.store, &events, window, on_screen, now_ms, true).card {
                self.live.present(&self.store, &self.screen, window, &card, self.settings);
            }
        }

        fn press(&mut self, now_ms: u64) {
            self.uses(HERE, OPEN, ActionSource::Keyboard, now_ms);
        }

        fn calls_of(&mut self, act: impl FnOnce(&mut Self)) -> usize {
            self.store.calls.set(0);
            act(self);
            self.store.calls.get()
        }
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

        let stored = store.values.borrow().clone();
        assert_eq!(calls_for(FromPage::Shown { id: NOW_MS }), 1);
        assert_eq!((screen.taken(), store.values.borrow().clone()), (vec![], stored));
        calls_for(FromPage::Ready);
        assert_eq!(screen.card(), (json!(1_500), json!(false)));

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
        live.answer(&store, &screen, HERE, FromPage::Left { id: NOW_MS, ms: 1_500 }, SHOW);
        assert_eq!(live.on_screen(HERE), None);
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

        live.answer(&store, &screen, HERE, FromPage::Ready, SHOW);
        screen.taken();
        live.answer(&store, &screen, HERE, FromPage::Shown { id: NOW_MS }, SHOW);
        assert_eq!(screen.taken(), []);
        assert_eq!(warnings(&host), ["card not written: disk error"]);

        live.answer(&store, &screen, HERE, FromPage::Left { id: NOW_MS, ms: 3_500 }, SHOW);
        live.answer(&store, &screen, HERE, FromPage::Ready, SHOW);
        assert_eq!(screen.card(), (json!(3_500), json!(false)));
    }

    #[test]
    fn a_press_changes_the_painted_card() {
        for (settings, motion) in [(SHOW, true), (Settings { reduce_motion: true, ..SHOW }, false)] {
            let mut desk = Desk { settings, ..Desk::painted() };
            assert!(is_carded(&desk.store, OPEN));

            for (nth, kind) in (1_u64..).zip(["praise", "praise", "praise", "praise", "learned"]) {
                let id = NOW_MS + nth;
                assert_eq!(desk.calls_of(|desk| desk.press(id)), 4);

                let card = desk.screen.presented("pressed");
                assert_eq!((&card["id"], &card["kind"], &card["streak"]), (&json!(id), &json!(kind), &json!(nth)));
                assert_eq!((&card["remainingMs"], &card["motion"]), (&json!(4_000), &json!(motion)));
                assert_eq!(card["intro"], json!(true));
                assert_eq!(desk.calls_of(|desk| desk.hears(FromPage::Shown { id })), 1);
            }
        }
    }

    #[test]
    fn a_press_starts_the_time_again() {
        let mut desk = Desk::painted();
        let left_before_the_press = FromPage::Left { id: NOW_MS, ms: 1_500 };
        desk.hears(left_before_the_press);

        desk.press(NOW_MS + 1);
        desk.screen.presented("pressed");
        assert_eq!(desk.calls_of(|desk| desk.hears(FromPage::Ready)), 1);
        assert_eq!(desk.screen.card(), (json!(4_000), json!(false)));

        desk.hears(left_before_the_press);
        desk.hears(FromPage::Ready);
        assert_eq!(desk.screen.card(), (json!(4_000), json!(false)));
    }

    #[test]
    fn a_press_brings_back_a_card_without_time() {
        let mut desk = Desk::painted();
        desk.hears(FromPage::Left { id: NOW_MS, ms: 0 });

        desk.press(NOW_MS + 1);
        desk.screen.presented("pressed");
        desk.hears(FromPage::Ready);

        assert_eq!(desk.screen.card(), (json!(4_000), json!(false)));
    }

    #[test]
    fn left_before_shown_still_marks_the_card_painted() {
        let mut desk = Desk::waiting();

        desk.hears(FromPage::Left { id: NOW_MS, ms: 3_500 });
        desk.hears(FromPage::Shown { id: NOW_MS });

        let cards = desk.store.cards();
        assert_eq!((cards.live[HERE].shown, cards.last_shown.as_deref()), (true, Some(OPEN)));
        assert!(is_carded(&desk.store, OPEN));
        desk.hears(FromPage::Ready);
        assert_eq!(desk.screen.card(), (json!(3_500), json!(false)));

        desk.press(NOW_MS + 1);
        desk.screen.presented("pressed");
        assert_eq!(desk.live.mute_last(&desk.store, &desk.screen, HERE), Ok("Go to File muted".to_owned()));
        assert!(is_muted(&desk.store, OPEN));
        assert_eq!(desk.live.on_screen(HERE), None);
    }

    #[test]
    fn messages_of_the_state_before_a_press_change_nothing() {
        let mut desk = Desk::painted();
        let pressed_ms = NOW_MS + 1;
        desk.press(pressed_ms);
        desk.screen.presented("pressed");
        let stored = desk.store.values.borrow().clone();

        for message in [FromPage::Closed { id: NOW_MS }, FromPage::Shown { id: NOW_MS }, FromPage::Mute { id: NOW_MS }]
        {
            desk.hears(message);
        }
        assert_eq!(desk.screen.taken(), [muted(NOW_MS, false)]);
        assert_eq!((desk.store.values.borrow().clone(), desk.live.on_screen(HERE)), (stored, Some(pressed_ms)));

        desk.hears(FromPage::Mute { id: pressed_ms });
        assert_eq!(desk.screen.taken(), [muted(pressed_ms, true)]);
        assert!(is_muted(&desk.store, OPEN));
        assert_eq!(desk.live.on_screen(HERE), None);
    }

    #[test]
    fn a_gone_card_only_counts() {
        const GONE_MS: u64 = LATER_MS + 1;
        let closed: fn(&mut Desk) = |desk| desk.hears(FromPage::Closed { id: NOW_MS + 1 });
        let restarted: fn(&mut Desk) = |desk| desk.live = LiveCard::default();
        let replaced: fn(&mut Desk) = |desk| desk.uses(HERE, SAVE, ActionSource::Menu, GONE_MS);

        for (how, goes) in [("closed", closed), ("restarted", restarted), ("replaced", replaced)] {
            let mut desk = Desk::painted();
            desk.press(NOW_MS + 1);
            desk.screen.presented("pressed");
            goes(&mut desk);
            desk.screen.taken();

            for nth in 2..=4_u8 {
                desk.press(GONE_MS + u64::from(nth));
                assert_eq!(desk.screen.taken(), [], "{how}, use {nth}");
                assert_eq!(desk.store.shortcut(OPEN).streak(), nth, "{how}");
            }
            desk.press(GONE_MS + 5);
            let learned = desk.screen.presented("card");
            assert_eq!((&learned["kind"], &learned["streak"]), (&json!("learned"), &json!(5)), "{how}");
        }
    }

    #[test]
    fn a_new_instance_knows_the_card_after_ready() {
        let mut desk = Desk { live: LiveCard::default(), ..Desk::painted() };

        desk.hears(FromPage::Ready);
        assert_eq!(desk.screen.card(), (json!(4_000), json!(false)));
        desk.press(NOW_MS + 1);

        assert_eq!(desk.screen.presented("pressed")["streak"], json!(1));
    }

    #[test]
    fn a_waiting_card_goes_out_in_its_latest_state() {
        let mut desk = Desk::waiting();

        for nth in 1..=2 {
            desk.press(NOW_MS + nth);
            let card = desk.screen.presented("card");
            assert_eq!((&card["id"], &card["streak"]), (&json!(NOW_MS + nth), &json!(nth)));
            assert_eq!((&card["motion"], &card["intro"]), (&json!(true), &json!(true)));
        }
    }

    #[test]
    fn each_window_knows_its_own_card() {
        let mut desk = Desk::painted();
        let on_screen = |desk: &Desk| [HERE, ELSEWHERE].map(|window| desk.live.on_screen(window));

        desk.uses(ELSEWHERE, SAVE, ActionSource::Menu, LATER_MS);
        desk.screen.presented("card");
        assert_eq!(on_screen(&desk), [Some(NOW_MS), Some(LATER_MS)]);

        desk.uses(ELSEWHERE, SAVE, ActionSource::Keyboard, LATER_MS + 1);
        assert_eq!(desk.screen.presented("card")["id"], json!(LATER_MS + 1));
        assert_eq!(on_screen(&desk), [Some(NOW_MS), Some(LATER_MS + 1)]);

        desk.hears(FromPage::Left { id: LATER_MS + 1, ms: 0 });
        desk.hears(FromPage::Ready);
        assert_eq!(desk.screen.card(), (json!(4_000), json!(false)));
        assert_eq!(on_screen(&desk), [Some(NOW_MS), Some(LATER_MS + 1)]);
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

        let host = MockHost::install();
        let mut desk = Desk { screen: FakeScreen::failing(posting), ..Desk::painted() };
        desk.press(NOW_MS + 1);

        let done = desk.screen.taken();
        let [Did::Live(true), Did::Post(message), Did::Live(false)] = done.as_slice() else { panic!("{done:?}") };
        assert_eq!(message["type"], json!("pressed"));
        assert_eq!((windows(&desk.store), warnings(&host)), (vec![], vec![not_shown.to_owned()]));
        assert_eq!((desk.live.on_screen(HERE), desk.store.shortcut(OPEN).streak()), (None, 1));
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
    fn command_mutes_the_card_of_its_own_window() {
        let mut desk = Desk::with_cards_in_two_windows();
        desk.live.answer(&desk.store, &desk.screen, ELSEWHERE, FromPage::Shown { id: LATER_MS }, SHOW);

        let outcome = desk.live.mute_last(&desk.store, &desk.screen, HERE);

        assert_eq!(outcome, Ok("Go to File muted".to_owned()));
        assert_eq!((is_muted(&desk.store, OPEN), is_muted(&desk.store, SAVE)), (true, false));
        assert_eq!((desk.screen.taken(), windows(&desk.store)), (vec![Did::Live(false)], vec![ELSEWHERE.to_owned()]));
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

    #[test]
    fn muting_an_action_ends_its_card() {
        for mut desk in [Desk::painted(), Desk::waiting()] {
            let waiting = Card { at_ms: LATER_MS, shown: false, ..desk.store.cards().live[HERE].clone() };
            keep(&desk.store, &desk.store.cards().with(ELSEWHERE, waiting));

            assert_eq!(desk.calls_of(|desk| assert!(desk.mutes(OPEN))), 4);
            assert_eq!((desk.screen.taken(), desk.live.on_screen(HERE)), (vec![Did::Live(false)], None));
            assert!(is_muted(&desk.store, OPEN));
            for window in [HERE, ELSEWHERE] {
                desk.live.answer(&desk.store, &desk.screen, window, FromPage::Ready, SHOW);
                assert_eq!(desk.screen.taken(), none_and_down(), "{window}");
            }
        }

        let mut desk = Desk::painted();
        desk.uses(HERE, SAVE, ActionSource::Menu, LATER_MS);
        desk.screen.presented("card");
        let card_of_save = desk.store.cards();

        assert!(desk.mutes(OPEN) && is_muted(&desk.store, OPEN));
        assert_eq!((desk.screen.taken(), desk.store.cards()), (vec![], card_of_save));
        assert_eq!(desk.live.on_screen(HERE), Some(LATER_MS));
    }

    #[test]
    fn muting_works_while_the_card_is_unreadable() {
        let host = MockHost::install();
        let mut desk = Desk::painted();
        desk.store.set("card", "not json").expect("value is stored");

        assert!(desk.mutes(OPEN) && is_muted(&desk.store, OPEN));

        assert_eq!((desk.store.value("card").as_deref(), desk.screen.taken()), (Some("not json"), vec![]));
        assert_eq!(warnings(&host), ["card not read: unreadable"]);
    }

    #[test]
    fn reset_forgets_everything() {
        let mut desk = Desk::with_cards_in_two_windows();
        for (key, value) in [("shortcut:broken", "not json"), ("other", "kept")] {
            desk.store.set(key, value).expect("value is stored");
        }

        desk.resets();

        assert_eq!(*desk.store.values.borrow(), BTreeMap::from([("other".to_owned(), "kept".to_owned())]));
        assert_eq!(desk.screen.taken(), [Did::Live(false)]);
        assert_eq!([HERE, ELSEWHERE].map(|window| desk.live.on_screen(window)), [None; 2]);
        let nothing_shown = desk.live.mute_last(&desk.store, &desk.screen, HERE);
        assert_eq!(nothing_shown, Ok("No card has been shown yet.".to_owned()));

        desk.uses(HERE, OPEN, ActionSource::Menu, LATER_MS + 1);
        let tip = desk.screen.presented("card");
        assert_eq!((&tip["kind"], &tip["misses"]), (&json!("tip"), &json!(1)));
        assert_eq!((&tip["intro"], &tip["motion"]), (&json!(true), &json!(true)));
    }

    #[test]
    fn reset_stops_when_the_card_cannot_be_deleted() {
        let host = MockHost::install();
        let mut desk = Desk::painted();
        desk.store.failing_delete = Some("card");
        let stored = desk.store.values.borrow().clone();

        assert_eq!(desk.calls_of(Desk::resets), 1);

        assert_eq!((desk.store.values.borrow().clone(), desk.screen.taken()), (stored, vec![]));
        assert_eq!(desk.live.on_screen(HERE), Some(NOW_MS));
        assert_eq!(warnings(&host), ["card not deleted: disk error"]);
    }

    #[test]
    fn reset_can_be_finished_later() {
        let host = MockHost::install();
        let mut desk = Desk::with_cards_in_two_windows();
        let left = |desk: &Desk| desk.store.values.borrow().keys().cloned().collect::<Vec<_>>();

        desk.store.failing_delete = Some(SHORTCUT_OPEN);
        desk.resets();
        assert_eq!(left(&desk), [SHORTCUT_OPEN]);
        assert_eq!(warnings(&host), ["shortcuts not deleted: disk error"]);

        desk.store.failing_delete = None;
        desk.resets();
        assert_eq!((left(&desk).len(), warnings(&host).len()), (0, 1));
    }

    #[test]
    fn a_card_in_another_window_leaves_after_a_reset() {
        let mut desk = Desk::with_cards_in_two_windows();
        desk.resets();
        desk.screen.taken();

        for (message, reads, done) in [
            (FromPage::Shown { id: LATER_MS }, 1, vec![]),
            (FromPage::Left { id: LATER_MS, ms: 1_500 }, 0, vec![]),
            (FromPage::Closed { id: LATER_MS }, 1, vec![Did::Live(false)]),
        ] {
            let calls =
                desk.calls_of(|desk| desk.live.answer(&desk.store, &desk.screen, ELSEWHERE, message, desk.settings));
            assert_eq!((calls, desk.screen.taken()), (reads, done), "{message:?}");
            assert!(desk.store.values.borrow().is_empty(), "{message:?}");
        }
    }
}
