use serde::{Deserialize, Serialize};

use crate::event::Way;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Week {
    pub index: u32,
    pub keys: u32,
    pub clicks: u32,
}

const MS_PER_DAY: u64 = 86_400_000;
const DAYS_PER_WEEK: u64 = 7;
const DAYS_FROM_MONDAY_TO_UNIX_EPOCH: u64 = 3;
pub const WEEKS_KEPT: u32 = 8;

pub fn index_at(unix_ms: u64) -> u32 {
    let days_since_first_monday = unix_ms / MS_PER_DAY + DAYS_FROM_MONDAY_TO_UNIX_EPOCH;
    u32::try_from(days_since_first_monday / DAYS_PER_WEEK).unwrap_or(u32::MAX)
}

pub fn start_ms(index: u32) -> u64 {
    let days_since_first_monday = u64::from(index) * DAYS_PER_WEEK;
    days_since_first_monday.saturating_sub(DAYS_FROM_MONDAY_TO_UNIX_EPOCH) * MS_PER_DAY
}

pub fn counted(weeks: Vec<Week>, index: u32, way: Way) -> Vec<Week> {
    let (counted_week, mut weeks): (Vec<Week>, Vec<Week>) = weeks.into_iter().partition(|week| week.index == index);
    let current = counted_week.into_iter().next().unwrap_or(Week { index, keys: 0, clicks: 0 });
    weeks.push(with_use(current, way));
    weeks.retain(|week| week.index.saturating_add(WEEKS_KEPT) > index);
    weeks.sort_by_key(|week| week.index);
    let surplus = weeks.len().saturating_sub(WEEKS_KEPT as usize);
    weeks.split_off(surplus)
}

fn with_use(week: Week, way: Way) -> Week {
    match way {
        Way::Keys => Week { keys: week.keys.saturating_add(1), ..week },
        Way::Click => Week { clicks: week.clicks.saturating_add(1), ..week },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn week_starts_monday_midnight_utc() {
        let sunday_last_second_ms = 1_798_415_999_000;
        let monday_midnight_ms = 1_798_416_000_000;

        assert_eq!((index_at(sunday_last_second_ms), index_at(monday_midnight_ms)), (2973, 2974));
    }

    #[test]
    fn time_zero_is_week_zero() {
        assert_eq!(index_at(0), 0);
    }

    #[test]
    fn a_week_starts_at_its_monday() {
        let sunday_last_second_ms = 1_798_415_999_000;
        let monday_midnight_ms = 1_798_416_000_000;
        let monday_before_ms = 1_797_811_200_000;

        assert_eq!(start_ms(index_at(sunday_last_second_ms)), monday_before_ms);
        assert_eq!(start_ms(index_at(monday_midnight_ms)), monday_midnight_ms);
        assert_eq!(start_ms(0), 0);
    }

    fn used_once_by_keys(indexes: std::ops::RangeInclusive<u32>) -> Vec<Week> {
        indexes.map(|index| Week { index, keys: 1, clicks: 0 }).collect()
    }

    fn indexes(weeks: &[Week]) -> Vec<u32> {
        weeks.iter().map(|week| week.index).collect()
    }

    #[test]
    fn uses_of_one_week_share_an_entry() {
        let weeks =
            [Way::Click, Way::Keys, Way::Keys].into_iter().fold(Vec::new(), |weeks, way| counted(weeks, 2974, way));

        assert_eq!(weeks, [Week { index: 2974, keys: 2, clicks: 1 }]);
    }

    #[test]
    fn ninth_week_drops_the_oldest() {
        let weeks = counted(used_once_by_keys(2967..=2974), 2975, Way::Keys);

        assert_eq!(weeks, used_once_by_keys(2968..=2975));
    }

    #[test]
    fn week_older_than_eight_weeks_is_dropped_from_a_short_list() {
        let weeks = counted(used_once_by_keys(2966..=2967), 2974, Way::Keys);

        assert_eq!(indexes(&weeks), [2967, 2974]);
    }

    #[test]
    fn first_weeks_are_kept() {
        let weeks = counted(used_once_by_keys(0..=3), 4, Way::Click);

        assert_eq!(indexes(&weeks), [0, 1, 2, 3, 4]);
    }

    #[test]
    fn clock_set_back_never_grows_the_list() {
        let stored = used_once_by_keys(2967..=2974);

        assert_eq!(counted(stored.clone(), 2960, Way::Click), stored);
    }
}
