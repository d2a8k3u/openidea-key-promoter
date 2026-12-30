pub mod card;
pub mod event;
pub mod keys;
pub mod page;
pub mod shortcut;
pub mod store;
pub mod texts;
pub mod tracker;
pub mod week;

use std::time::{SystemTime, UNIX_EPOCH};

use openidea_plugin::{Error, Event, Invocation, Plugin, register_plugin};

use crate::card::window_key;
use crate::store::HostStore;
use crate::tracker::Tracker;

#[derive(Default)]
pub struct KeyPromoter {
    tracker: Tracker,
}

impl Plugin for KeyPromoter {
    fn run_command(&mut self, id: &str, _ctx: &Invocation, _arg: Option<&str>) -> Result<Option<String>, Error> {
        Err(Error::NotFound(format!("command {id}")))
    }

    fn handle_events(&mut self, events: &[Event], _ctx: &Invocation) {
        self.tracker.track(&HostStore, events, &window_key(None), unix_ms(), true);
    }
}

fn unix_ms() -> u64 {
    let since_epoch = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    u64::try_from(since_epoch.as_millis()).unwrap_or(u64::MAX)
}

register_plugin!(KeyPromoter);
