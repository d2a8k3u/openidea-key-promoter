use key_promoter::KeyPromoter;
use openidea_plugin::mock::MockHost;
use openidea_plugin::views::{ViewEvent, Views};
use openidea_plugin::{ActionPerformed, ActionSource, ContextValue, Error, Event, LogLevel, NotificationLevel, Plugin};
use serde_json::{Value, json};

const START_MS: u64 = 1_798_416_000_000;
const CARD_GAP_MS: u64 = 30_000;
const WITHOUT_PROJECT_READ: [&str; 2] = ["events.input", "storage"];

struct Ide {
    host: MockHost,
    plugin: KeyPromoter,
    seen: usize,
}

impl Ide {
    fn start() -> Self {
        Self::on(MockHost::install())
    }

    fn on(host: MockHost) -> Self {
        host.set_setting("cards", "true");
        host.set_setting("reduceMotion", "false");
        Self { host, plugin: KeyPromoter::default(), seen: 0 }
    }

    fn restart(&mut self) {
        self.plugin = KeyPromoter::default();
    }

    fn act(&mut self, action: &str, title: &str, source: ActionSource, now_ms: u64) {
        let performed = ActionPerformed {
            action: action.to_owned(),
            title: title.to_owned(),
            source,
            shortcut: Some("⇧⌘O".to_owned()),
        };
        self.plugin.events_at(&[Event::ActionPerformed(performed)], &self.host.invocation(), now_ms);
    }

    fn click_go_to_file(&mut self, now_ms: u64) {
        self.act("file.open", "Go to File…", ActionSource::Menu, now_ms);
    }

    fn press_go_to_file(&mut self, now_ms: u64) {
        self.act("file.open", "Go to File…", ActionSource::Keyboard, now_ms);
    }

    fn stored_go_to_file(&self) -> Value {
        serde_json::from_str(&self.host.storage()["shortcut:file.open"]).expect("shortcut is readable")
    }

    fn page_says(&mut self, view: &str, message: &str) -> Result<(), Error> {
        self.plugin.handle(view, ViewEvent::Message(message.to_owned()), &self.host.invocation())
    }

    fn card_page_says(&mut self, message: Value) {
        assert_eq!(self.page_says("card", &message.to_string()), Ok(()));
    }

    fn posted(&mut self) -> Vec<Value> {
        let messages = self.host.view_messages();
        let new = messages[self.seen..].iter().map(|(view, message)| {
            assert_eq!(view, "card");
            serde_json::from_str(message).expect("message is JSON")
        });
        let new = new.collect();
        self.seen = messages.len();
        new
    }

    fn posted_one(&mut self, message_type: &str) -> Value {
        match self.posted().as_slice() {
            [message] if message["type"] == json!(message_type) => message["card"].clone(),
            other => panic!("one {message_type} message expected, got {other:?}"),
        }
    }

    fn posted_card(&mut self) -> Value {
        self.posted_one("card")
    }

    fn card_page_paints(&mut self, card: &Value) {
        self.card_page_says(json!({ "type": "shown", "id": card["id"] }));
        self.card_page_says(json!({ "type": "left", "id": card["id"], "ms": 3_500 }));
    }

    fn card_until_its_end(&mut self) -> Value {
        let card = self.posted().first().map_or(Value::Null, |message| message["card"].clone());
        if !card.is_null() {
            self.card_page_says(json!({ "type": "shown", "id": card["id"] }));
            self.card_page_says(json!({ "type": "closed", "id": card["id"], "reason": "time" }));
        }
        card
    }

    fn card_is_up(&self) -> bool {
        self.host.context_keys().get("card") == Some(&ContextValue::Flag(true))
    }

    fn run(&mut self, command: &str) -> Result<Option<String>, Error> {
        self.plugin.run_command(command, &self.host.invocation(), None)
    }
}

#[test]
fn a_card_from_click_to_learned() {
    let mut ide = Ide::start();

    ide.act("file.open", "Go to File…", ActionSource::Menu, START_MS);
    let tip = ide.posted_card();
    assert_eq!((&tip["kind"], &tip["intro"], &tip["motion"]), (&json!("tip"), &json!(true), &json!(true)));
    assert!(ide.card_is_up());
    ide.card_page_says(json!({ "type": "ready" }));
    assert_eq!(ide.posted_card(), tip);
    ide.card_page_says(json!({ "type": "shown", "id": START_MS }));
    ide.card_page_says(json!({ "type": "mute", "id": START_MS }));
    assert_eq!(ide.posted(), [json!({ "type": "muted", "id": START_MS, "ok": true })]);
    ide.card_page_says(json!({ "type": "closed", "id": START_MS, "reason": "mute" }));
    assert!(!ide.card_is_up());

    ide.restart();
    ide.act("file.open", "Go to File…", ActionSource::Menu, START_MS + CARD_GAP_MS);
    assert_eq!((ide.posted(), &ide.stored_go_to_file()["misses"]), (vec![], &json!(2)));
    assert!(!ide.card_is_up());

    ide.act("file.save", "Save", ActionSource::Menu, START_MS + 2 * CARD_GAP_MS);
    assert_eq!(ide.card_until_its_end()["intro"], json!(false));
    let kinds: Vec<Value> = (3..8)
        .map(|nth| {
            ide.act("file.save", "Save", ActionSource::Keyboard, START_MS + nth * CARD_GAP_MS);
            ide.card_until_its_end()["kind"].clone()
        })
        .collect();
    assert_eq!(kinds, [json!("praise"), Value::Null, Value::Null, Value::Null, json!("learned")]);
    assert!(ide.host.logs().is_empty());
}

#[test]
fn a_visible_card_counts_its_keys_up_to_learned() {
    let mut ide = Ide::start();
    ide.click_go_to_file(START_MS);
    let tip = ide.posted_card();
    ide.card_page_says(json!({ "type": "ready" }));
    assert_eq!(ide.posted_card(), tip);
    ide.card_page_paints(&tip);

    let presses = [("praise", 1), ("praise", 2), ("praise", 3), ("praise", 4), ("learned", 5), ("learned", 5)];
    for (pressed_ms, (kind, streak)) in (START_MS + 1_000..).step_by(1_000).zip(presses) {
        ide.press_go_to_file(pressed_ms);
        let card = ide.posted_one("pressed");
        assert_eq!((&card["kind"], &card["streak"]), (&json!(kind), &json!(streak)));
        assert_eq!((&card["id"], &card["remainingMs"]), (&json!(pressed_ms), &json!(4_000)));
        assert_eq!((&card["intro"], ide.card_is_up()), (&json!(true), true));
        ide.card_page_paints(&card);
    }
    ide.card_page_says(json!({ "type": "closed", "id": START_MS + 6_000, "reason": "time" }));
    assert!(!ide.card_is_up());

    ide.restart();
    ide.press_go_to_file(START_MS + 2 * CARD_GAP_MS);
    assert_eq!((ide.posted(), ide.card_is_up()), (vec![], false));
    let uses = &ide.stored_go_to_file()["weeks"][0];
    assert_eq!((&uses["clicks"], &uses["keys"]), (&json!(1), &json!(7)));
    assert!(ide.host.logs().is_empty());
}

#[test]
fn presses_stay_in_their_window_and_respect_the_switch() {
    let mut ide = Ide::start();
    ide.host.set_project_root(Some("/work/shop"));
    ide.click_go_to_file(START_MS);
    let in_shop = ide.posted_card();
    ide.card_page_paints(&in_shop);

    ide.host.set_project_root(Some("/work/blog"));
    ide.press_go_to_file(START_MS + 1_000);
    assert_eq!(ide.posted_card()["id"], json!(START_MS + 1_000));
    ide.host.set_project_root(Some("/work/shop"));
    ide.card_page_says(json!({ "type": "ready" }));
    let after_other_press = ide.posted_card();
    assert_eq!((&after_other_press["id"], &after_other_press["kind"]), (&in_shop["id"], &json!("tip")));

    let pressed_ms = START_MS + 2_000;
    ide.press_go_to_file(pressed_ms);
    let pressed = ide.posted_one("pressed");
    assert_eq!((&pressed["id"], &pressed["streak"]), (&json!(pressed_ms), &json!(2)));

    ide.host.set_setting("cards", "false");
    ide.press_go_to_file(pressed_ms + 1_000);
    assert_eq!((ide.posted(), &ide.stored_go_to_file()["streak"]), (vec![], &json!(3)));

    ide.host.set_setting("cards", "true");
    ide.act("file.save", "Save", ActionSource::Menu, pressed_ms + CARD_GAP_MS - 1_000);
    assert!(ide.posted().is_empty());
    ide.act("file.save", "Save", ActionSource::Menu, pressed_ms + CARD_GAP_MS);
    assert_eq!(ide.posted_card()["title"], json!("Save"));
    assert!(ide.host.logs().is_empty());
}

#[test]
fn mute_works_after_a_press() {
    let mut ide = Ide::start();
    ide.click_go_to_file(START_MS);
    let tip = ide.posted_card();
    ide.card_page_paints(&tip);
    let pressed_ms = START_MS + 1_000;
    ide.press_go_to_file(pressed_ms);
    let pressed = ide.posted_one("pressed");
    ide.card_page_paints(&pressed);

    for (id, ok) in [(START_MS, false), (pressed_ms, true)] {
        ide.card_page_says(json!({ "type": "mute", "id": id }));
        assert_eq!(ide.posted(), [json!({ "type": "muted", "id": id, "ok": ok })]);
        assert_eq!(ide.stored_go_to_file()["muted"], json!(ok));
    }
    ide.card_page_says(json!({ "type": "closed", "id": pressed_ms, "reason": "mute" }));
    assert!(!ide.card_is_up());

    ide.click_go_to_file(pressed_ms + CARD_GAP_MS);
    assert_eq!((ide.posted(), ide.card_is_up()), (vec![], false));
    assert_eq!(ide.stored_go_to_file()["misses"], json!(2));
    assert!(ide.host.logs().is_empty());
}

#[test]
fn two_projects_keep_their_own_cards() {
    let mut ide = Ide::start();
    ide.host.set_project_root(Some("/work/shop"));
    ide.act("file.open", "Go to File…", ActionSource::Menu, START_MS);
    let in_shop = ide.posted_card();
    ide.host.set_project_root(Some("/work/blog"));
    ide.act("file.save", "Save", ActionSource::Menu, START_MS + CARD_GAP_MS);
    let in_blog = ide.posted_card();

    ide.card_page_says(json!({ "type": "ready" }));
    assert_eq!(ide.posted_card(), in_blog);
    ide.host.set_project_root(Some("/work/shop"));
    ide.card_page_says(json!({ "type": "ready" }));
    assert_eq!(ide.posted_card(), in_shop);
    assert!(ide.host.logs().is_empty());
    assert!(ide.host.storage().iter().all(|(key, value)| !key.contains("/work") && !value.contains("/work")));
}

#[test]
fn unknown_project_still_gets_a_card() {
    let mut ide = Ide::on(MockHost::install().with_capabilities(&WITHOUT_PROJECT_READ));
    ide.host.set_project_root(Some("/work/shop"));

    ide.act("file.open", "Go to File…", ActionSource::Menu, START_MS);

    assert_eq!(ide.posted_card()["title"], json!("Go to File"));
    let denied = "project root not read: permission denied: project.read is not granted";
    assert_eq!(ide.host.logs(), [(LogLevel::Warn, denied.to_owned())]);
}

#[test]
fn cards_off_counts_without_a_card() {
    let mut ide = Ide::start();
    ide.host.set_setting("cards", "false");

    ide.act("file.open", "Go to File…", ActionSource::Menu, START_MS);

    assert_eq!(ide.host.storage().into_keys().collect::<Vec<_>>(), ["shortcut:file.open"]);
    assert!(ide.posted().is_empty() && !ide.card_is_up());
}

#[test]
fn mute_command_shows_one_notification() {
    let mut ide = Ide::start();

    for (nth, expected) in ["No card has been shown yet.", "Go to File muted"].into_iter().enumerate() {
        assert_eq!(ide.run("mute-last"), Ok(None));
        let notifications = ide.host.notifications();
        assert_eq!(notifications.len(), nth + 1);
        let last = &notifications[nth];
        assert_eq!((last.title.as_str(), last.body.as_str()), ("Key Promoter", expected));
        assert!(matches!(last.level, NotificationLevel::Info));

        ide.act("file.open", "Go to File…", ActionSource::Menu, START_MS);
        ide.card_page_says(json!({ "type": "shown", "id": START_MS }));
    }

    assert!(matches!(ide.run("unmute-all"), Err(Error::NotFound(_))));
    assert_eq!(ide.host.notifications().len(), 2);
}

#[test]
fn strange_page_message_is_logged_and_ignored() {
    let mut ide = Ide::start();
    ide.act("file.open", "Go to File…", ActionSource::Menu, START_MS);
    ide.posted();
    let stored = ide.host.storage();

    assert_eq!(ide.page_says("card", "{"), Ok(()));
    assert_eq!(ide.host.logs(), [(LogLevel::Warn, "card page message not understood".to_owned())]);

    let unreadable = json!({ "type": "unreadable" }).to_string();
    assert!(matches!(ide.page_says("overview", &unreadable), Err(Error::NotFound(_))));
    let ctx = ide.host.invocation();
    assert!(matches!(ide.plugin.render("card", None, &ctx), Err(Error::NotFound(_))));
    assert_eq!(ide.plugin.handle("card", ViewEvent::Select("row".to_owned()), &ctx), Ok(()));

    assert_eq!((ide.host.logs().len(), ide.posted(), ide.host.storage()), (1, vec![], stored));
    assert!(ide.card_is_up());
}
