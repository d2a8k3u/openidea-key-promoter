use openidea_plugin::{ActionPerformed, ActionSource};

const NEVER_COUNTED: [&str; 3] = ["app.quit", "window.next", "window.previous"];
const RUN_BY_MOUSE_BUTTONS_AS_KEYBOARD: [&str; 2] = ["navigate.back", "navigate.forward"];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Way {
    Click,
    Keys,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Use<'a> {
    pub action: &'a str,
    pub title: &'a str,
    pub keys: &'a str,
    pub way: Way,
}

pub fn counted_use(event: &ActionPerformed) -> Option<Use<'_>> {
    let action = event.action.as_str();
    let keys = event.shortcut.as_deref()?;
    let way = way_of(event.source)?;
    if NEVER_COUNTED.contains(&action) || (way == Way::Keys && RUN_BY_MOUSE_BUTTONS_AS_KEYBOARD.contains(&action)) {
        return None;
    }
    Some(Use { action, title: &event.title, keys, way })
}

fn way_of(source: ActionSource) -> Option<Way> {
    match source {
        ActionSource::Keyboard => Some(Way::Keys),
        ActionSource::Menu | ActionSource::Toolbar | ActionSource::ContextMenu | ActionSource::Search => {
            Some(Way::Click)
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn performed(action: &str, source: ActionSource, shortcut: Option<&str>) -> ActionPerformed {
        ActionPerformed {
            action: action.to_owned(),
            title: "Title".to_owned(),
            source,
            shortcut: shortcut.map(str::to_owned),
        }
    }

    fn way_of_run(action: &str, source: ActionSource) -> Option<Way> {
        counted_use(&performed(action, source, Some("⌘S"))).map(|counted| counted.way)
    }

    #[test]
    fn keyboard_run_is_a_key_use() {
        let event = ActionPerformed {
            action: "file.save".to_owned(),
            title: "Save".to_owned(),
            source: ActionSource::Keyboard,
            shortcut: Some("⌘S".to_owned()),
        };

        assert_eq!(counted_use(&event), Some(Use { action: "file.save", title: "Save", keys: "⌘S", way: Way::Keys }));
    }

    #[test]
    fn menu_toolbar_context_menu_and_search_runs_are_clicks() {
        for source in [ActionSource::Menu, ActionSource::Toolbar, ActionSource::ContextMenu, ActionSource::Search] {
            assert_eq!(way_of_run("file.save", source), Some(Way::Click), "{source:?}");
        }
    }

    #[test]
    fn run_without_shortcut_is_not_counted() {
        for source in [ActionSource::Menu, ActionSource::Keyboard] {
            assert_eq!(counted_use(&performed("file.save", source, None)), None, "{source:?}");
        }
    }

    #[test]
    fn run_the_ide_started_is_not_counted() {
        assert_eq!(way_of_run("file.save", ActionSource::Other), None);
    }

    #[test]
    fn quit_and_window_cycling_are_never_counted() {
        for action in ["app.quit", "window.next", "window.previous"] {
            for source in [ActionSource::Menu, ActionSource::Keyboard, ActionSource::Toolbar] {
                assert_eq!(way_of_run(action, source), None, "{action} {source:?}");
            }
        }
    }

    #[test]
    fn mouse_back_and_forward_are_not_key_uses() {
        for action in ["navigate.back", "navigate.forward"] {
            assert_eq!(way_of_run(action, ActionSource::Keyboard), None, "{action}");
        }
    }

    #[test]
    fn clicked_back_and_forward_are_clicks() {
        for action in ["navigate.back", "navigate.forward"] {
            assert_eq!(way_of_run(action, ActionSource::Menu), Some(Way::Click), "{action}");
        }
    }
}
