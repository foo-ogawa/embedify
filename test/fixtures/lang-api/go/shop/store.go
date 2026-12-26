// Package shop is a small package used by the tests.
package shop

// MaxItems is the largest number of items.
const MaxItems = 100

// Color is a color of a store.
type Color string

// Named has a name.
type Named interface {
	// Name of it.
	Name() string
}

// Store is a store of items.
type Store struct {
	// Label of the store.
	Label string
	items []string
}

// Open opens a store by name.
func Open(name string, tags ...string) *Store {
	return &Store{Label: name}
}

// Add adds an item and returns how many there are.
func (s *Store) Add(item string) (int, error) {
	s.items = append(s.items, item)
	return len(s.items), nil
}

// Name implements Named.
func (s *Store) Name() string { return s.Label }

func hidden() {}
