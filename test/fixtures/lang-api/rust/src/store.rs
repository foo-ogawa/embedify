/// A color of a store.
pub enum Color {
    /// Red.
    Red,
    Custom(u8, u8),
}

/// Has a name.
pub trait Named {
    /// Name of it.
    fn name(&self) -> String;

    fn greeting(&self) -> String {
        format!("hello {}", self.name())
    }
}

/// Options of a store.
pub struct StoreOptions {
    /// Label of the store.
    pub label: String,
    pub color: Option<Color>,
    hidden: bool,
}

/// A store of items.
pub struct Store<T: Clone = String> {
    items: Vec<T>,
}

impl<T: Clone> Store<T> {
    /// Add an item.
    pub fn add(&mut self, item: &T, times: usize) -> &mut Self {
        for _ in 0..times {
            self.items.push(item.clone());
        }
        self
    }

    pub async fn flush(&self) -> Result<(), std::io::Error> {
        Ok(())
    }

    fn hidden(&self) {}
}

impl Named for Store<String> {
    fn name(&self) -> String {
        "store".into()
    }
}

/// Open a store.
pub fn open(options: StoreOptions, tags: &[&str]) -> Box<dyn Named> {
    let _ = (options.hidden, tags);
    Box::new(Store::<String> { items: Vec::new() })
}
