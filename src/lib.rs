pub mod card;
pub mod event;
pub mod keys;
pub mod live;
pub mod overview;
pub mod page;
pub mod screen;
pub mod settings;
pub mod shortcut;
pub mod store;
pub mod texts;
pub mod tracker;
pub mod week;

use std::time::{SystemTime, UNIX_EPOCH};

use openidea_plugin::views::{View, ViewEvent, Viewport, Views};
use openidea_plugin::{Error, Event, Invocation, NotificationLevel, Plugin, host, register_plugin};

use crate::live::LiveCard;
use crate::page::{FromOverview, FromPage, changed_message, from_page};
use crate::screen::{CARD_VIEW, HostScreen, OVERVIEW_VIEW, post_overview, window_of};
use crate::settings::settings_from;
use crate::store::HostStore;
use crate::texts::text;
use crate::tracker::{Tracker, warn};

const MUTE_LAST: &str = "mute-last";

#[derive(Default)]
pub struct KeyPromoter {
    tracker: Tracker,
    live: LiveCard,
}

impl KeyPromoter {
    pub fn events_at(&mut self, events: &[Event], ctx: &Invocation, now_ms: u64) {
        let settings = settings_from(host::setting_bool);
        let window = window_of(ctx);
        let on_screen = self.live.on_screen(&window);
        let tracked = self.tracker.track(&HostStore, events, &window, on_screen, now_ms, settings.cards);
        if let Some(card) = tracked.card {
            self.live.present(&HostStore, &HostScreen, &window, &card, settings);
        }
        if tracked.counted {
            post_overview(&changed_message());
        }
    }

    fn card_page_says(&mut self, message: &str, ctx: &Invocation) {
        let Some(message) = from_page::<FromPage>(message) else {
            return warn("card page message not understood");
        };
        let settings = settings_from(host::setting_bool);
        self.live.answer(&HostStore, &HostScreen, &window_of(ctx), message, settings);
        if matches!(message, FromPage::Mute { .. }) {
            post_overview(&changed_message());
        }
    }

    fn overview_page_says(&mut self, message: &str, ctx: &Invocation) {
        let Some(message) = from_page::<FromOverview>(message) else {
            return warn("overview page message not understood");
        };
        let motion = !settings_from(host::setting_bool).reduce_motion;
        let window = window_of(ctx);
        let answered = overview::answer(&mut self.live, &HostStore, &HostScreen, &window, message, unix_ms(), motion);
        if let Some(overview) = answered {
            post_overview(&overview);
        }
    }
}

impl Plugin for KeyPromoter {
    fn run_command(&mut self, id: &str, ctx: &Invocation, _arg: Option<&str>) -> Result<Option<String>, Error> {
        if id != MUTE_LAST {
            return Err(Error::NotFound(format!("command {id}")));
        }
        let outcome = self.live.mute_last(&HostStore, &HostScreen, &window_of(ctx))?;
        host::notify(NotificationLevel::Info, &text("card.title"), &outcome);
        post_overview(&changed_message());
        Ok(None)
    }

    fn handle_events(&mut self, events: &[Event], ctx: &Invocation) {
        self.events_at(events, ctx, unix_ms());
    }
}

impl Views for KeyPromoter {
    fn render(&mut self, view: &str, _viewport: Option<Viewport>, _ctx: &Invocation) -> Result<View, Error> {
        Err(unknown_view(view))
    }

    fn handle(&mut self, view: &str, event: ViewEvent, ctx: &Invocation) -> Result<(), Error> {
        match (view, event) {
            (CARD_VIEW, ViewEvent::Message(message)) => self.card_page_says(&message, ctx),
            (OVERVIEW_VIEW, ViewEvent::Message(message)) => self.overview_page_says(&message, ctx),
            (CARD_VIEW | OVERVIEW_VIEW, _) => {}
            _ => return Err(unknown_view(view)),
        }
        Ok(())
    }
}

fn unknown_view(view: &str) -> Error {
    Error::NotFound(format!("view {view}"))
}

fn unix_ms() -> u64 {
    let since_epoch = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    u64::try_from(since_epoch.as_millis()).unwrap_or(u64::MAX)
}

register_plugin!(KeyPromoter, views);
