use std::fmt;

use openidea_plugin::{Error, host};
use serde::Serialize;
use serde::de::DeserializeOwned;

pub trait Store {
    fn get(&self, key: &str) -> Result<Option<String>, Error>;
    fn set(&self, key: &str, value: &str) -> Result<(), Error>;
}

pub struct HostStore;

impl Store for HostStore {
    fn get(&self, key: &str) -> Result<Option<String>, Error> {
        host::storage::get(key)
    }

    fn set(&self, key: &str, value: &str) -> Result<(), Error> {
        host::storage::set(key, value)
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
