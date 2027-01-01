use crate::live::LiveCard;
use crate::page::{FromOverview, overview_message};
use crate::screen::Screen;
use crate::store::Store;
use crate::tracker::{stored_shortcuts, unmute, warn};
use crate::week::index_at;

pub fn answer(
    live: &mut LiveCard,
    store: &impl Store,
    screen: &impl Screen,
    window: &str,
    message: FromOverview,
    now_ms: u64,
    motion: bool,
) -> Option<String> {
    match message {
        FromOverview::Ready => {}
        FromOverview::Mute { action } => {
            live.mute_action(store, screen, window, &action);
        }
        FromOverview::Unmute { action } => {
            if let Err(error) = unmute(store, &action) {
                warn(&format!("shortcut not unmuted: {error}"));
            }
        }
        FromOverview::Reset => live.reset(store, screen, window),
        FromOverview::Unreadable => {
            warn("overview refused by the page");
            return None;
        }
    }
    let shortcuts = stored_shortcuts(store)?;
    Some(overview_message(&shortcuts, index_at(now_ms), motion))
}

#[cfg(test)]
mod tests {
    use openidea_plugin::mock::MockHost;
    use openidea_plugin::{ActionPerformed, ActionSource, Error, Event};
    use serde_json::{Value, json};

    use super::*;
    use crate::store::fake::FakeStore;
    use crate::tracker::Tracker;

    const WINDOW: &str = "window-a";
    const NOW_MS: u64 = 1_798_416_000_000;
    const OPEN: &str = "file.open";
    const SAVE: &str = "file.save";
    const ZOOM: &str = "view.zoom";
    const SHORTCUT_OPEN: &str = "shortcut:file.open";

    struct NoScreen;

    impl Screen for NoScreen {
        fn set_live(&self, _live: bool) -> Result<(), Error> {
            Ok(())
        }

        fn post(&self, _message: &str) -> Result<(), Error> {
            Ok(())
        }
    }

    struct Desk {
        host: MockHost,
        store: FakeStore,
        live: LiveCard,
    }

    impl Desk {
        fn with_clicks_on(actions: &[&str]) -> Self {
            let clicks: Vec<Event> = actions
                .iter()
                .map(|action| {
                    Event::ActionPerformed(ActionPerformed {
                        action: (*action).to_owned(),
                        title: "Title".to_owned(),
                        source: ActionSource::Menu,
                        shortcut: Some("⇧⌘O".to_owned()),
                    })
                })
                .collect();
            let store = FakeStore::default();
            Tracker::default().track(&store, &clicks, WINDOW, None, NOW_MS, true);
            Self { host: MockHost::install(), store, live: LiveCard::default() }
        }

        fn asks(&mut self, message: FromOverview) -> Option<Value> {
            let answer = answer(&mut self.live, &self.store, &NoScreen, WINDOW, message, NOW_MS, false)?;
            Some(serde_json::from_str(&answer).expect("message is JSON"))
        }

        fn lists_after(&mut self, message: FromOverview) -> [Vec<String>; 3] {
            let overview = self.asks(message).expect("an overview is sent");
            assert_eq!((&overview["type"], &overview["motion"]), (&json!("overview"), &json!(false)));
            ["missed", "learned", "muted"].map(|list| {
                let rows = overview[list].as_array().expect("a list has rows");
                rows.iter().map(|row| row["action"].as_str().expect("a row has an action").to_owned()).collect()
            })
        }

        fn calls_of(&mut self, message: FromOverview) -> usize {
            self.store.calls.set(0);
            assert!(self.asks(message).is_some());
            self.store.calls.get()
        }

        fn warnings(&self) -> Vec<String> {
            self.host.logs().into_iter().map(|(_, message)| message).collect()
        }
    }

    fn mute(action: &str) -> FromOverview {
        FromOverview::Mute { action: action.to_owned() }
    }

    fn unmute(action: &str) -> FromOverview {
        FromOverview::Unmute { action: action.to_owned() }
    }

    fn lists(missed: &[&str], muted: &[&str]) -> [Vec<String>; 3] {
        [missed, &[], muted].map(|actions| actions.iter().map(ToString::to_string).collect())
    }

    #[test]
    fn every_request_gets_a_new_overview() {
        let mut desk = Desk::with_clicks_on(&[OPEN, SAVE]);
        let overview = desk.asks(FromOverview::Ready).expect("an overview is sent");
        assert_eq!(overview["weeks"][7], json!({ "startMs": NOW_MS, "keys": 0, "total": 2 }));

        assert_eq!(desk.lists_after(FromOverview::Ready), lists(&[OPEN, SAVE], &[]));
        assert_eq!(desk.lists_after(mute(OPEN)), lists(&[SAVE], &[OPEN]));
        assert_eq!(desk.lists_after(unmute(OPEN)), lists(&[OPEN, SAVE], &[]));
        assert_eq!(desk.warnings(), Vec::<String>::new());

        desk.store.failing_set = Some(SHORTCUT_OPEN);
        assert_eq!(desk.lists_after(mute(OPEN)), lists(&[OPEN, SAVE], &[]));
        desk.store.failing_set = None;
        desk.lists_after(mute(OPEN));
        desk.store.failing_set = Some(SHORTCUT_OPEN);
        assert_eq!(desk.lists_after(unmute(OPEN)), lists(&[SAVE], &[OPEN]));
        desk.store.failing_delete = Some("card");
        assert_eq!(desk.lists_after(FromOverview::Reset), lists(&[SAVE], &[OPEN]));
        let failures = ["shortcut not muted: disk error", "shortcut not unmuted: disk error"];
        assert_eq!(desk.warnings(), [&failures[..], &["card not deleted: disk error"]].concat());

        desk.store.failing_delete = None;
        assert_eq!(desk.lists_after(FromOverview::Reset), lists(&[], &[]));
    }

    #[test]
    fn a_stale_request_adds_nothing() {
        let mut desk = Desk::with_clicks_on(&[OPEN]);
        let stored = desk.store.values.borrow().clone();

        for request in [mute("macro.Secret plan"), unmute("macro.Secret plan")] {
            assert_eq!(desk.lists_after(request), lists(&[OPEN], &[]));
            assert_eq!(*desk.store.values.borrow(), stored);
        }
        assert_eq!(desk.warnings().len(), 2);
        assert!(desk.warnings().iter().all(|line| !line.contains("Secret")));

        desk.lists_after(FromOverview::Reset);
        assert_eq!(desk.lists_after(mute(OPEN)), lists(&[], &[]));
        assert!(desk.store.values.borrow().is_empty());
    }

    #[test]
    fn without_readable_storage_nothing_is_sent() {
        let mut desk = Desk::with_clicks_on(&[OPEN]);

        desk.store.calls.set(0);
        assert_eq!(desk.asks(FromOverview::Unreadable), None);
        assert_eq!((desk.store.calls.get(), desk.warnings()), (0, vec!["overview refused by the page".to_owned()]));

        desk.store.failing_keys = Some("shortcut:");
        assert_eq!(desk.asks(FromOverview::Ready), None);
        assert_eq!(desk.warnings()[1..], ["shortcuts not read: disk error"]);
    }

    #[test]
    fn calls_of_each_request() {
        let mut desk = Desk::with_clicks_on(&[OPEN, SAVE, ZOOM]);
        assert!(desk.store.cards().live[WINDOW].action == OPEN);

        let calls =
            [FromOverview::Ready, mute(OPEN), unmute(OPEN), FromOverview::Reset].map(|message| desk.calls_of(message));

        assert_eq!(calls, [4, 4 + 4, 2 + 4, 2 + 3 + 1]);
        assert_eq!(desk.store.deletions.get(), 3 + 1);
    }
}
