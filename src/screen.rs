use openidea_plugin::{Error, Invocation, host};

use crate::card::window_key;
use crate::tracker::warn;

pub(crate) const CARD_VIEW: &str = "card";

const CARD_CONTEXT: &str = "card";

pub trait Screen {
    fn set_live(&self, live: bool) -> Result<(), Error>;
    fn post(&self, message: &str) -> Result<(), Error>;
}

pub struct HostScreen;

impl Screen for HostScreen {
    fn set_live(&self, live: bool) -> Result<(), Error> {
        host::set_context(CARD_CONTEXT, live)
    }

    fn post(&self, message: &str) -> Result<(), Error> {
        host::post_view_message(CARD_VIEW, message)
    }
}

pub fn window_of(ctx: &Invocation) -> String {
    let root = ctx.project().and_then(|project| match project.root() {
        Ok(root) => Some(root),
        Err(error) => {
            warn(&format!("project root not read: {error}"));
            None
        }
    });
    window_key(root.as_deref())
}
