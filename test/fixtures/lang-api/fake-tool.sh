#!/bin/sh
# Stands in for python3 / php / go / cargo in tests: prints the committed output of the extractor
# for the fixtures (regenerate it with the real tool; test/toolchains checks the two agree).
root=$(cd "$(dirname "$0")" && pwd)
case "$1" in
  *python_api.py) cat "$root/python.json" ;;
  *php_api.php) cat "$root/php.json" ;;
  run) cat "$root/go.json" ;;
  metadata)
    crate="$root/rust"
    printf '{"workspace_root":"%s","target_directory":"%s/target","packages":[{"manifest_path":"%s/Cargo.toml","targets":[{"name":"shop_api","kind":["lib"]}]}]}\n' "$crate" "$crate" "$crate"
    ;;
  rustdoc) ;; # the JSON is committed under rust-golden/doc
  *) echo "unexpected arguments: $*" >&2; exit 2 ;;
esac
