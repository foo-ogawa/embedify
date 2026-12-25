# Changelog

## 0.14.20

### Added

- Datasources `python`, `php`, `go` and `rust`: the public API of a package as the same records as
  the `typescript` datasource (see README, "Python, PHP, Go and Rust").
- `ApiSymbol.language`: the language of the code blocks (`ts` when absent).

### Fixed

- A type name in a rendered type is no longer linked to an exported function or variable of the same
  name (a built-in `string` pointed to an exported function `string`); values are linked only after
  `typeof`.
