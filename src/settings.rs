use crate::tracker::warn;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Settings {
    pub cards: bool,
    pub reduce_motion: bool,
}

pub fn settings_from(read: impl Fn(&str) -> Option<bool>) -> Settings {
    let setting = |key: &str, quiet_side: bool| {
        read(key).unwrap_or_else(|| {
            warn(&format!("setting {key} not read"));
            quiet_side
        })
    };
    Settings { cards: setting("cards", false), reduce_motion: setting("reduceMotion", true) }
}

#[cfg(test)]
mod tests {
    use openidea_plugin::LogLevel;
    use openidea_plugin::mock::MockHost;

    use super::*;

    #[test]
    fn unreadable_settings_choose_the_quiet_side() {
        let without_cards = |key: &str| (key != "cards").then_some(false);
        let without_motion = |key: &str| (key != "reduceMotion").then_some(true);
        let warning = |key: &str| (LogLevel::Warn, format!("setting {key} not read"));

        let host = MockHost::install();
        assert_eq!(settings_from(without_cards), Settings { cards: false, reduce_motion: false });
        assert_eq!(host.logs(), [warning("cards")]);

        let host = MockHost::install();
        assert_eq!(settings_from(without_motion), Settings { cards: true, reduce_motion: true });
        assert_eq!(host.logs(), [warning("reduceMotion")]);
    }

    #[test]
    fn readable_settings_pass_through() {
        let host = MockHost::install();

        for (cards, reduce_motion) in [(true, false), (false, true)] {
            let read = |key: &str| Some(if key == "cards" { cards } else { reduce_motion });

            assert_eq!(settings_from(read), Settings { cards, reduce_motion });
        }
        assert!(host.logs().is_empty());
    }
}
