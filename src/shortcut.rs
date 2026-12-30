use serde::{Deserialize, Serialize};

use crate::event::{Use, Way};
use crate::week::{WEEKS_KEPT, Week, counted};

pub const GOAL: u8 = 5;

const FIRST_TIPS: [u32; 3] = [1, 3, 10];
const REPEAT_EVERY: u32 = 25;
const CLICKS_THAT_END_LEARNED: u8 = 3;
const RESTARTED: Phase = Phase::Learning { scheduled: 0, tip_waiting: false };

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Shortcut {
    title: String,
    keys: String,
    misses: u32,
    streak: u8,
    phase: Phase,
    muted: bool,
    praised: bool,
    carded: bool,
    weeks: Vec<Week>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Learning { scheduled: u32, tip_waiting: bool },
    Learned { clicks: u8 },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum List {
    Missed,
    Learned,
    Muted,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CardKind {
    Tip,
    Praise,
    Learned,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cue {
    pub kind: CardKind,
    pub motion: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Moment {
    pub week: u32,
    pub card_allowed: bool,
    pub tip_allowed: bool,
    pub on_card: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Recorded {
    pub shortcut: Shortcut,
    pub cue: Option<Cue>,
}

impl Shortcut {
    fn unused(used: &Use<'_>) -> Self {
        Self {
            title: used.title.to_owned(),
            keys: used.keys.to_owned(),
            misses: 0,
            streak: 0,
            phase: RESTARTED,
            muted: false,
            praised: false,
            carded: false,
            weeks: Vec::new(),
        }
    }

    pub fn title(&self) -> &str {
        &self.title
    }

    pub fn keys(&self) -> &str {
        &self.keys
    }

    pub fn misses(&self) -> u32 {
        self.misses
    }

    pub fn streak(&self) -> u8 {
        self.streak
    }

    pub fn list(&self) -> List {
        match self.phase {
            _ if self.muted => List::Muted,
            Phase::Learned { .. } => List::Learned,
            Phase::Learning { .. } => List::Missed,
        }
    }
}

pub fn muted(shortcut: Shortcut) -> Shortcut {
    let phase = match shortcut.phase {
        Phase::Learning { scheduled, .. } => Phase::Learning { scheduled, tip_waiting: false },
        learned @ Phase::Learned { .. } => learned,
    };
    Shortcut { muted: true, phase, ..shortcut }
}

pub fn unmuted(shortcut: Shortcut) -> Shortcut {
    Shortcut { muted: false, ..shortcut }
}

pub fn carded(shortcut: Shortcut, keys: &str) -> Shortcut {
    Shortcut { carded: shortcut.carded || shortcut.keys == keys, ..shortcut }
}

pub fn weekly_totals<'a>(
    shortcuts: impl IntoIterator<Item = &'a Shortcut>,
    current_week: u32,
) -> [Week; WEEKS_KEPT as usize] {
    let weeks: Vec<&Week> =
        shortcuts.into_iter().filter(|shortcut| !shortcut.muted).flat_map(|shortcut| &shortcut.weeks).collect();
    std::array::from_fn(|slot| {
        let weeks_ago = WEEKS_KEPT - 1 - slot as u32;
        current_week.checked_sub(weeks_ago).map_or_else(|| empty_week(0), |index| total_of(index, &weeks))
    })
}

fn total_of(index: u32, weeks: &[&Week]) -> Week {
    weeks.iter().filter(|week| week.index == index).fold(empty_week(index), |total, week| Week {
        index,
        keys: total.keys.saturating_add(week.keys),
        clicks: total.clicks.saturating_add(week.clicks),
    })
}

fn empty_week(index: u32) -> Week {
    Week { index, keys: 0, clicks: 0 }
}

pub fn record(known: Option<Shortcut>, used: &Use<'_>, at: Moment) -> Option<Recorded> {
    let known = match (known, used.way) {
        (Some(known), _) => with_latest_names(known, used),
        (None, Way::Click) => Shortcut::unused(used),
        (None, Way::Keys) => return None,
    };
    let current = Shortcut { weeks: counted(known.weeks, at.week, used.way), ..known };
    let (shortcut, earned) = match used.way {
        Way::Click => clicked(current, at.tip_allowed),
        Way::Keys => used_by_keys(current, at.on_card),
    };
    let allowed = match used.way {
        Way::Click => at.tip_allowed,
        Way::Keys => at.card_allowed,
    };
    let cue = earned.filter(|_| allowed && !shortcut.muted).map(|kind| Cue { kind, motion: !shortcut.carded });
    Some(Recorded { shortcut, cue })
}

fn with_latest_names(known: Shortcut, used: &Use<'_>) -> Shortcut {
    let keys_changed = known.keys != used.keys;
    let renamed = Shortcut { title: used.title.to_owned(), keys: used.keys.to_owned(), ..known };
    if keys_changed { restarted_for_new_keys(renamed) } else { renamed }
}

fn restarted_for_new_keys(shortcut: Shortcut) -> Shortcut {
    let phase = match shortcut.phase {
        Phase::Learned { .. } => RESTARTED,
        learning @ Phase::Learning { .. } => learning,
    };
    Shortcut { streak: 0, carded: false, phase, ..shortcut }
}

fn used_by_keys(shortcut: Shortcut, on_card: bool) -> (Shortcut, Option<CardKind>) {
    let streak = shortcut.streak.saturating_add(1).min(GOAL);
    let (phase, kind, reached_now) = match shortcut.phase {
        Phase::Learned { .. } => (Phase::Learned { clicks: 0 }, CardKind::Learned, false),
        Phase::Learning { .. } if streak == GOAL => (Phase::Learned { clicks: 0 }, CardKind::Learned, true),
        learning @ Phase::Learning { .. } => (learning, CardKind::Praise, !shortcut.praised),
    };
    let earned = (on_card || reached_now).then_some(kind);
    (Shortcut { streak, phase, praised: true, ..shortcut }, earned)
}

fn clicked(shortcut: Shortcut, tip_allowed: bool) -> (Shortcut, Option<CardKind>) {
    let (phase, earned) = match shortcut.phase {
        Phase::Learning { scheduled, tip_waiting } => {
            let scheduled = scheduled.saturating_add(1);
            let tip_due = !shortcut.muted && (tip_waiting || is_tip_scheduled(scheduled));
            let phase = Phase::Learning { scheduled, tip_waiting: tip_due && !tip_allowed };
            (phase, tip_due.then_some(CardKind::Tip))
        }
        Phase::Learned { clicks } => (learned_after_click(clicks), None),
    };
    (Shortcut { misses: shortcut.misses.saturating_add(1), streak: 0, phase, ..shortcut }, earned)
}

fn learned_after_click(clicks_before: u8) -> Phase {
    let clicks = clicks_before.saturating_add(1);
    if clicks < CLICKS_THAT_END_LEARNED { Phase::Learned { clicks } } else { RESTARTED }
}

fn is_tip_scheduled(miss: u32) -> bool {
    FIRST_TIPS.contains(&miss) || miss.is_multiple_of(REPEAT_EVERY)
}

#[cfg(test)]
mod tests {
    use super::*;

    const WEEK: u32 = 2974;
    const ALLOWED: Moment = Moment { week: WEEK, card_allowed: true, tip_allowed: true, on_card: false };
    const BLOCKED: Moment = Moment { card_allowed: false, tip_allowed: false, ..ALLOWED };
    const TIPS_WAIT: Moment = Moment { tip_allowed: false, ..ALLOWED };
    const ON_CARD: Moment = Moment { on_card: true, ..TIPS_WAIT };
    const CLICK: Use<'static> = Use { action: "file.open", title: "Go to File…", keys: "⇧⌘O", way: Way::Click };
    const KEYS: Use<'static> = Use { way: Way::Keys, ..CLICK };

    struct Replay {
        shortcut: Shortcut,
        cues: Vec<Option<Cue>>,
    }

    impl Replay {
        fn kinds(&self) -> Vec<Option<CardKind>> {
            self.cues.iter().map(|cue| cue.map(|cue| cue.kind)).collect()
        }
    }

    fn replay(known: Option<Shortcut>, uses: &[Use<'_>], at: Moment) -> Replay {
        let mut shortcut = known;
        let mut cues = Vec::new();
        for used in uses {
            let recorded = record(shortcut, used, at).expect("use is recorded");
            shortcut = Some(recorded.shortcut);
            cues.push(recorded.cue);
        }
        Replay { shortcut: shortcut.expect("at least one use"), cues }
    }

    fn missed(times: usize) -> Shortcut {
        replay(None, &vec![CLICK; times], ALLOWED).shortcut
    }

    fn learned(misses: usize) -> Shortcut {
        let shortcut = replay(Some(missed(misses)), &[KEYS; 5], ALLOWED).shortcut;
        assert_eq!(shortcut.phase, Phase::Learned { clicks: 0 });
        shortcut
    }

    #[test]
    fn first_click_counts_a_miss_and_shows_a_tip() {
        let first = replay(None, &[CLICK], ALLOWED);

        assert_eq!((first.shortcut.misses, first.shortcut.streak), (1, 0));
        assert_eq!(first.shortcut.weeks, [Week { index: WEEK, keys: 0, clicks: 1 }]);
        assert_eq!(first.cues, [Some(Cue { kind: CardKind::Tip, motion: true })]);
    }

    #[test]
    fn key_use_before_any_miss_is_not_recorded() {
        assert_eq!(record(None, &KEYS, ALLOWED), None);
    }

    #[test]
    fn tips_come_on_misses_1_3_10_and_every_25th() {
        let clicks = replay(None, &[CLICK; 75], ALLOWED);

        let tipped: Vec<usize> =
            (1..).zip(clicks.kinds()).filter(|(_, kind)| kind.is_some()).map(|(miss, _)| miss).collect();
        assert_eq!(tipped, [1, 3, 10, 25, 50, 75]);
    }

    #[test]
    fn blocked_tip_appears_on_the_next_miss() {
        let third = replay(Some(missed(2)), &[CLICK], TIPS_WAIT);
        let later = replay(Some(third.shortcut.clone()), &[CLICK; 2], ALLOWED);

        assert_eq!(third.kinds(), [None]);
        assert_eq!(later.kinds(), [Some(CardKind::Tip), None]);
    }

    #[test]
    fn first_key_use_grows_the_streak_and_praises_once() {
        let first = replay(Some(missed(2)), &[KEYS], ALLOWED);
        let second = replay(Some(first.shortcut.clone()), &[KEYS], ALLOWED);

        assert_eq!((first.shortcut.streak, first.kinds()), (1, vec![Some(CardKind::Praise)]));
        assert_eq!((second.shortcut.streak, second.kinds()), (2, vec![None]));
        assert_eq!(second.shortcut.misses, 2);
    }

    #[test]
    fn praise_and_learned_never_wait() {
        let used = replay(Some(missed(2)), &[KEYS; 5], TIPS_WAIT);

        assert_eq!(used.kinds(), [Some(CardKind::Praise), None, None, None, Some(CardKind::Learned)]);
    }

    #[test]
    fn each_press_shows_the_phase_after_it() {
        let used = |times: usize| replay(Some(missed(1)), &vec![KEYS; times], TIPS_WAIT).shortcut;
        let then_clicked = |shortcut, clicks: usize| replay(Some(shortcut), &vec![CLICK; clicks], TIPS_WAIT).shortcut;
        let table = [
            ("tip", missed(1), Some(CardKind::Praise), 1),
            ("praise 1", used(1), Some(CardKind::Praise), 2),
            ("praise 3", used(3), Some(CardKind::Praise), 4),
            ("praise 4", used(4), Some(CardKind::Learned), 5),
            ("learned", learned(1), Some(CardKind::Learned), 5),
            ("learned, 2 clicks", then_clicked(learned(1), 2), Some(CardKind::Learned), 1),
            ("praise 3, click", then_clicked(used(3), 1), Some(CardKind::Praise), 1),
            ("muted", muted(used(1)), None, 2),
        ];

        for (before, known, kind, streak) in table {
            let press = replay(Some(known), &[KEYS], ON_CARD);

            assert_eq!((press.kinds(), press.shortcut.streak), (vec![kind], streak), "{before}");
        }
    }

    #[test]
    fn cards_not_allowed_drop_praise_and_learned() {
        let first = replay(Some(missed(2)), &[KEYS], BLOCKED);
        let next_three = replay(Some(first.shortcut.clone()), &[KEYS; 3], ALLOWED);
        let fifth = replay(Some(next_three.shortcut.clone()), &[KEYS], BLOCKED);
        let sixth = replay(Some(fifth.shortcut.clone()), &[KEYS], ALLOWED);

        for step in [&first, &next_three, &fifth, &sixth] {
            assert!(step.kinds().iter().all(Option::is_none), "{:?}", step.cues);
        }
        assert!(sixth.shortcut.praised);
        assert_eq!(sixth.shortcut.phase, Phase::Learned { clicks: 0 });
    }

    #[test]
    fn fifth_key_use_in_a_row_learns_the_shortcut() {
        let fourth = replay(Some(missed(1)), &[KEYS; 4], ALLOWED).shortcut;
        assert_eq!((fourth.streak, fourth.phase), (4, Phase::Learning { scheduled: 1, tip_waiting: false }));

        let fifth = replay(Some(fourth), &[KEYS], ALLOWED);

        assert_eq!((fifth.shortcut.streak, fifth.shortcut.phase), (5, Phase::Learned { clicks: 0 }));
        assert_eq!(fifth.kinds(), [Some(CardKind::Learned)]);
    }

    #[test]
    fn click_resets_a_streak_of_three() {
        let used_three_times = replay(Some(missed(2)), &[KEYS; 3], ALLOWED).shortcut;
        assert_eq!(used_three_times.streak, 3);

        let clicked = replay(Some(used_three_times), &[CLICK], ALLOWED).shortcut;

        assert_eq!((clicked.streak, clicked.misses), (0, 3));
    }

    #[test]
    fn third_click_in_a_row_ends_learned_and_restarts_the_schedule() {
        let three_clicks = replay(Some(learned(4)), &[CLICK; 3], ALLOWED);
        assert_eq!(three_clicks.kinds(), [None; 3]);
        assert_eq!((three_clicks.shortcut.misses, three_clicks.shortcut.phase), (7, RESTARTED));

        let fourth = replay(Some(three_clicks.shortcut), &[CLICK], ALLOWED);
        assert_eq!(fourth.kinds(), [Some(CardKind::Tip)]);

        let relearned = replay(Some(fourth.shortcut), &[KEYS; 5], ALLOWED);
        assert_eq!(relearned.kinds(), [None, None, None, None, Some(CardKind::Learned)]);
    }

    #[test]
    fn two_clicks_and_a_key_use_keep_it_learned() {
        let clicked = replay(Some(learned(1)), &[CLICK, CLICK, KEYS, CLICK, CLICK], ALLOWED);
        assert_eq!(clicked.kinds(), [None; 5]);
        assert_eq!((clicked.shortcut.streak, clicked.shortcut.phase), (0, Phase::Learned { clicks: 2 }));

        let used = replay(Some(clicked.shortcut), &[KEYS; 6], ALLOWED);
        assert_eq!(used.kinds(), [None; 6]);
        assert_eq!((used.shortcut.streak, used.shortcut.phase), (5, Phase::Learned { clicks: 0 }));
    }

    #[test]
    fn only_the_first_card_of_a_shortcut_moves() {
        let unpainted = replay(None, &[CLICK; 3], ALLOWED);
        let painted = replay(Some(carded(unpainted.shortcut, CLICK.keys)), &[KEYS], ALLOWED);

        let moving_tip = Some(Cue { kind: CardKind::Tip, motion: true });
        assert_eq!(unpainted.cues, [moving_tip, None, moving_tip]);
        assert_eq!(painted.cues, [Some(Cue { kind: CardKind::Praise, motion: false })]);
    }

    #[test]
    fn carded_needs_the_same_keys() {
        let new_click = Use { keys: "⌘P", ..CLICK };
        let changed = replay(Some(missed(1)), &[new_click], ALLOWED).shortcut;

        assert_eq!(carded(changed.clone(), CLICK.keys), changed);
        assert_eq!(carded(changed.clone(), "⌘P"), Shortcut { carded: true, ..changed });
    }

    #[test]
    fn muted_shortcut_counts_without_cards() {
        let waiting = replay(None, &[CLICK; 2], BLOCKED).shortcut;
        assert_eq!(waiting.phase, Phase::Learning { scheduled: 2, tip_waiting: true });

        let silenced = muted(waiting);
        assert_eq!(silenced.phase, Phase::Learning { scheduled: 2, tip_waiting: false });

        for moment in [ALLOWED, BLOCKED] {
            let clicked = replay(Some(silenced.clone()), &[CLICK], moment);
            assert_eq!(clicked.cues, [None]);
            assert_eq!(clicked.shortcut.phase, Phase::Learning { scheduled: 3, tip_waiting: false });
        }

        let used = replay(Some(silenced), &[CLICK, KEYS, KEYS, KEYS, KEYS, KEYS], ALLOWED);
        assert_eq!(used.cues, [None; 6]);
        assert_eq!((used.shortcut.misses, used.shortcut.phase), (3, Phase::Learned { clicks: 0 }));
        assert_eq!(used.shortcut.weeks, [Week { index: WEEK, keys: 5, clicks: 3 }]);
    }

    #[test]
    fn changed_keys_end_learned_and_keep_mute_and_misses() {
        let new_click = Use { title: "Find File…", keys: "⌘P", ..CLICK };
        let new_keys = Use { way: Way::Keys, ..new_click.clone() };
        let tip_with_motion = Some(Cue { kind: CardKind::Tip, motion: true });

        for (known, is_muted, next_tip) in [(learned(4), false, tip_with_motion), (muted(learned(4)), true, None)] {
            let changed = replay(Some(known), std::slice::from_ref(&new_keys), ALLOWED);
            assert_eq!(changed.cues, [None]);
            assert_eq!((changed.shortcut.title(), changed.shortcut.keys()), ("Find File…", "⌘P"));
            assert_eq!((changed.shortcut.misses(), changed.shortcut.streak()), (4, 1));
            assert_eq!((changed.shortcut.muted, changed.shortcut.phase), (is_muted, RESTARTED));

            assert_eq!(replay(Some(changed.shortcut), std::slice::from_ref(&new_click), ALLOWED).cues, [next_tip]);
        }
    }

    #[test]
    fn changed_keys_keep_the_schedule_while_learning() {
        let new_click = Use { keys: "⌘P", ..CLICK };

        let changed = replay(Some(missed(2)), &[new_click], ALLOWED);

        assert_eq!(changed.shortcut.phase, Phase::Learning { scheduled: 3, tip_waiting: false });
        assert_eq!(changed.cues, [Some(Cue { kind: CardKind::Tip, motion: true })]);
    }

    fn used_in(weeks: &[Week]) -> Shortcut {
        Shortcut { weeks: weeks.to_vec(), ..missed(1) }
    }

    #[test]
    fn weekly_totals_add_shortcuts_and_leave_out_muted() {
        let shortcuts = [
            used_in(&[Week { index: 2966, keys: 7, clicks: 7 }, Week { index: 2972, keys: 10, clicks: 1 }]),
            used_in(&[Week { index: 2972, keys: 4, clicks: 5 }, Week { index: 2974, keys: 0, clicks: 2 }]),
            muted(used_in(&[Week { index: 2972, keys: 9, clicks: 0 }])),
        ];

        let mut expected = std::array::from_fn(|slot| Week { index: 2967 + slot as u32, keys: 0, clicks: 0 });
        assert_eq!(weekly_totals([], 2974), expected);

        expected[5] = Week { index: 2972, keys: 14, clicks: 6 };
        expected[7] = Week { index: 2974, keys: 0, clicks: 2 };
        assert_eq!(weekly_totals(&shortcuts, 2974), expected);
    }

    #[test]
    fn weekly_totals_before_week_seven_count_week_zero_once() {
        let shortcut = used_in(&[Week { index: 0, keys: 3, clicks: 1 }]);

        let totals = weekly_totals([&shortcut], 2);

        assert_eq!(totals.each_ref().map(|week| week.index), [0, 0, 0, 0, 0, 0, 1, 2]);
        assert_eq!(totals.each_ref().map(|week| week.keys + week.clicks), [0, 0, 0, 0, 0, 4, 0, 0]);
    }

    #[test]
    fn weekly_totals_are_exact_for_a_thousand_shortcuts() {
        let used_14_of_20 = used_in(&[Week { index: WEEK, keys: 14, clicks: 6 }]);
        let this_week = |shortcut: &Shortcut| {
            let [.., week] = weekly_totals([shortcut], WEEK);
            (week.keys, week.clicks)
        };
        let silenced = muted(used_14_of_20.clone());
        assert_eq!(this_week(&used_14_of_20), (14, 6));
        assert_eq!(this_week(&silenced), (0, 0));
        assert_eq!(this_week(&unmuted(silenced)), (14, 6));

        let thousand: Vec<Shortcut> = (0..1_000)
            .map(|n| {
                let weeks: Vec<Week> =
                    (0..8).map(|slot| Week { index: 2967 + slot, keys: n, clicks: slot + 1 }).collect();
                used_in(&weeks)
            })
            .collect();
        let expected = std::array::from_fn(|slot| Week {
            index: 2967 + slot as u32,
            keys: 499_500,
            clicks: 1_000 * (slot as u32 + 1),
        });
        assert_eq!(weekly_totals(&thousand, WEEK), expected);
    }

    #[test]
    fn each_shortcut_is_in_one_list() {
        let relearning = replay(Some(learned(1)), &[CLICK; 3], ALLOWED).shortcut;
        let table = [
            ("learning", missed(1), List::Missed),
            ("learned", learned(1), List::Learned),
            ("learned, 3 clicks", relearning, List::Missed),
            ("learning, muted", muted(missed(1)), List::Muted),
            ("learned, muted", muted(learned(1)), List::Muted),
        ];

        for (state, shortcut, list) in table {
            assert_eq!(shortcut.list(), list, "{state}");
        }
    }

    #[test]
    fn unmute_keeps_counts_and_waits_for_the_next_scheduled_miss() {
        let clicked_while_muted = replay(Some(muted(missed(1))), &[CLICK; 2], ALLOWED).shortcut;

        let heard = unmuted(clicked_while_muted);
        assert_eq!((heard.misses, heard.list()), (3, List::Missed));

        let clicked = replay(Some(heard), &[CLICK; 7], ALLOWED);
        assert_eq!(clicked.shortcut.misses, 10);
        assert_eq!(clicked.kinds(), [None, None, None, None, None, None, Some(CardKind::Tip)]);

        assert_eq!(unmuted(muted(learned(2))), learned(2));
    }

    #[test]
    fn stored_shape_is_the_contract() {
        let learning = r#"{"title":"Go to File…","keys":"⇧⌘O","misses":4,"streak":0,"phase":{"learning":{"scheduled":4,"tip_waiting":false}},"muted":false,"praised":true,"carded":true,"weeks":[{"index":2974,"keys":3,"clicks":4}]}"#;
        let learned =
            learning.replace(r#"{"learning":{"scheduled":4,"tip_waiting":false}}"#, r#"{"learned":{"clicks":0}}"#);

        for stored in [learning, learned.as_str()] {
            let shortcut: Shortcut = serde_json::from_str(stored).expect("stored shape is readable");
            assert_eq!(serde_json::to_string(&shortcut).expect("shortcut is writable"), stored);
        }
    }
}
