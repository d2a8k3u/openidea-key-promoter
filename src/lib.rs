pub mod card;
pub mod event;
pub mod shortcut;
pub mod week;

use openidea_plugin::{Error, Invocation, Plugin, register_plugin};

#[derive(Default)]
pub struct KeyPromoter;

impl Plugin for KeyPromoter {
    fn run_command(&mut self, id: &str, _ctx: &Invocation, _arg: Option<&str>) -> Result<Option<String>, Error> {
        Err(Error::NotFound(format!("command {id}")))
    }
}

register_plugin!(KeyPromoter);
