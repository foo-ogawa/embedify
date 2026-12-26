//! A small crate used by the tests.

mod store;

pub use store::{open, Color, Named, Store, StoreOptions};

/// Largest number of items.
pub const MAX_ITEMS: usize = 100;

/// Items by label.
pub type Items = std::collections::HashMap<String, Vec<String>>;

/// Count the items `make` accepts.
pub fn count<I, F>(items: I, make: F) -> usize
where
    I: IntoIterator,
    I::Item: AsRef<str>,
    F: for<'a> Fn(&'a str) -> &'a str,
{
    items.into_iter().filter(|item| !make(item.as_ref()).is_empty()).count()
}

/// Hooks of a store; the names of the crate root are free to use again.
pub mod hooks {
    /// A store that only records.
    pub struct Store;

    /// The default implementation, under the name of the trait.
    pub struct Named;
}

/// Everything, under one name.
pub mod prelude {
    pub use crate::*;
}
