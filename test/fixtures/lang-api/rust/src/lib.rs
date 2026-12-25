//! A small crate used by the tests.

mod store;

pub use store::{open, Color, Named, Store, StoreOptions};

/// Largest number of items.
pub const MAX_ITEMS: usize = 100;

/// Items by label.
pub type Items = std::collections::HashMap<String, Vec<String>>;
