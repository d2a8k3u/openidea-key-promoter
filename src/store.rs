use std::fmt;

use openidea_plugin::{Error, host};
use serde::Serialize;
use serde::de::DeserializeOwned;

pub trait Store {
    fn get(&self, key: &str) -> Result<Option<String>, Error>;
    fn set(&self, key: &str, value: &str) -> Result<(), Error>;
    fn keys(&self, prefix: &str) -> Result<Vec<String>, Error>;
    fn delete(&self, key: &str) -> Result<(), Error>;
}

pub struct HostStore;

impl Store for HostStore {
    fn get(&self, key: &str) -> Result<Option<String>, Error> {
        host::storage::get(key)
    }

    fn set(&self, key: &str, value: &str) -> Result<(), Error> {
        host::storage::set(key, value)
    }

    fn keys(&self, prefix: &str) -> Result<Vec<String>, Error> {
        host::storage::keys(prefix)
    }

    fn delete(&self, key: &str) -> Result<(), Error> {
        host::storage::delete(key)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ReadError {
    Host(Error),
    Unreadable,
}

impl fmt::Display for ReadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Host(error) => error.fmt(f),
            Self::Unreadable => f.write_str("unreadable"),
        }
    }
}

pub fn read<T: DeserializeOwned>(store: &impl Store, key: &str) -> Result<Option<T>, ReadError> {
    let Some(value) = store.get(key).map_err(ReadError::Host)? else {
        return Ok(None);
    };
    serde_json::from_str(&value).map(Some).map_err(|_| ReadError::Unreadable)
}

pub fn write<T: Serialize>(store: &impl Store, key: &str, value: &T) -> Result<(), Error> {
    let value = serde_json::to_string(value).map_err(|_| Error::Failed("value cannot be stored as JSON".to_owned()))?;
    store.set(key, &value)
}

#[cfg(test)]
pub(crate) mod fake {
    use std::cell::{Cell, RefCell};
    use std::collections::BTreeMap;

    use super::*;
    use crate::card::Cards;
    use crate::shortcut::Shortcut;

    #[derive(Default)]
    pub(crate) struct FakeStore {
        pub(crate) values: RefCell<BTreeMap<String, String>>,
        pub(crate) calls: Cell<usize>,
        pub(crate) listings: Cell<usize>,
        pub(crate) deletions: Cell<usize>,
        pub(crate) failing_get: Option<&'static str>,
        pub(crate) failing_set: Option<&'static str>,
        pub(crate) failing_keys: Option<&'static str>,
        pub(crate) failing_delete: Option<&'static str>,
    }

    impl FakeStore {
        pub(crate) fn holding(key: &str, value: &str) -> Self {
            Self { values: RefCell::new(BTreeMap::from([(key.to_owned(), value.to_owned())])), ..Self::default() }
        }

        pub(crate) fn value(&self, key: &str) -> Option<String> {
            self.values.borrow().get(key).cloned()
        }

        pub(crate) fn cards(&self) -> Cards {
            read(self, "card").expect("cards are readable").unwrap_or_default()
        }

        pub(crate) fn shortcut(&self, action: &str) -> Shortcut {
            read(self, &format!("shortcut:{action}")).expect("shortcut is readable").expect("shortcut is stored")
        }

        pub(crate) fn calls_of(&self, act: impl FnOnce()) -> usize {
            self.calls.set(0);
            act();
            self.calls.get()
        }

        fn answer(&self, key: &str, failing: Option<&str>) -> Result<(), Error> {
            self.calls.set(self.calls.get() + 1);
            if failing == Some(key) { Err(Error::Failed("disk error".to_owned())) } else { Ok(()) }
        }
    }

    impl Store for FakeStore {
        fn get(&self, key: &str) -> Result<Option<String>, Error> {
            self.answer(key, self.failing_get)?;
            Ok(self.value(key))
        }

        fn set(&self, key: &str, value: &str) -> Result<(), Error> {
            self.answer(key, self.failing_set)?;
            self.values.borrow_mut().insert(key.to_owned(), value.to_owned());
            Ok(())
        }

        fn keys(&self, prefix: &str) -> Result<Vec<String>, Error> {
            self.listings.set(self.listings.get() + 1);
            self.answer(prefix, self.failing_keys)?;
            Ok(self.values.borrow().keys().filter(|key| key.starts_with(prefix)).cloned().collect())
        }

        fn delete(&self, key: &str) -> Result<(), Error> {
            self.deletions.set(self.deletions.get() + 1);
            self.answer(key, self.failing_delete)?;
            self.values.borrow_mut().remove(key);
            Ok(())
        }
    }
}
