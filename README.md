# embedoc

[![npm version](https://badge.fury.io/js/embedoc.svg)](https://www.npmjs.com/package/embedoc)　[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

**In-Place Document Generator** - A tool that auto-updates marker blocks in documents and source code while preserving manually edited sections.


## Overview

embedoc provides "In-Place template update" functionality that auto-updates specific blocks (regions enclosed by markers) within documents or source code while preserving manually edited sections.

```markdown
# Manually written heading

This part can be manually edited.

<!--@embedoc:table_columns id="users"-->
(This content is auto-generated)
<!--@embedoc:end-->

This part can also be manually edited.
```

**Auto-generated and manually edited sections coexist in the same file** without separating source and built files.

## Features

- **In-Place Updates**: Auto-generated and manually edited sections coexist in the same file
- **Multiple Comment Formats**: Supports HTML, block, line, hash, SQL comment formats
- **Programmable Embeds**: Write marker embedding logic in TypeScript (no compilation required)
- **Multiple Datasources**: SQLite, CSV, JSON, YAML, glob, and the public API of TypeScript code
- **API References**: Generate API reference pages from TypeScript entry points (no typedoc needed)
- **Inline Datasources**: Define data directly in documents with `@embedoc-data` markers
- **File Generation**: Generate new files in bulk using Handlebars templates
- **Watch Mode**: Monitor file changes and auto-rebuild with incremental builds
- **Dependency Tracking**: Automatic dependency graph analysis for efficient rebuilds

## Installation

```bash
npm install embedoc
# or
pnpm add embedoc
# or
yarn add embedoc
```

## Quick Start

### 1. Initialize Project

```bash
npx embedoc init
```

This creates:
- `embedoc.config.yaml` - configuration file
- `.embedoc/renderers/index.ts` - renderer registration
- `.embedoc/datasources/index.ts` - custom datasource registration
- `.embedoc/templates/` - Handlebars templates directory

If `package.json` exists, npm scripts are also added:
- `npm run embedoc:build` - build documents
- `npm run embedoc:watch` - watch mode
- `npm run embedoc:generate` - run generators

### 2. Configure

Edit `embedoc.config.yaml` to set your targets and datasources:

```yaml
# embedoc.config.yaml
version: "1.0"

targets:
  - pattern: "./docs/**/*.md"
    comment_style: html
    exclude:
      - "**/node_modules/**"

datasources:
  metadata_db:
    type: sqlite
    path: "./data/metadata.db"
```

### 3. Create a Renderer

```typescript
// .embedoc/renderers/table_columns.ts
import { defineEmbed } from 'embedoc';

export default defineEmbed({
  dependsOn: ['metadata_db'],

  async render(ctx) {
    const { id } = ctx.params;

    if (!id) {
      return { content: '❌ Error: id parameter is required' };
    }

    const columns = await ctx.datasources['metadata_db']!.query(
      `SELECT * FROM columns WHERE table_name = ? ORDER BY ordinal_position`,
      [id]
    );

    const markdown = ctx.markdown.table(
      ['Column', 'Type', 'NOT NULL', 'Default', 'Comment'],
      columns.map((col) => [
        col['column_name'],
        col['data_type'],
        col['not_null'] ? '✔' : '',
        col['default_value'] ?? 'NULL',
        col['column_comment'] ?? '',
      ])
    );

    return { content: markdown };
  },
});
```

Register your renderer in `.embedoc/renderers/index.ts`:

```typescript
// .embedoc/renderers/index.ts
import tableColumns from './table_columns.ts';

export const embeds = {
  table_columns: tableColumns,
};
```

> **Note**: embedoc can directly import TypeScript files, so **no compilation is required**.

> **Note**: Renderers can `import { defineEmbed } from 'embedoc'` in both ES module projects (`"type": "module"` in `package.json`) and CommonJS projects (no `"type"` field).

### 4. Add Markers to Your Document

```markdown
# Users Table

<!--@embedoc:table_columns id="users"-->
<!--@embedoc:end-->
```

### 5. Run Build

```bash
npx embedoc build
# or, if scripts were added to package.json:
npm run embedoc:build
```

---

## CLI Commands

> **Full CLI reference:** [docs/cli-reference.md](./docs/cli-reference.md) | **Machine-readable contract:** [cli-contract.yaml](./cli-contract.yaml)

```bash
# Initialize project (creates config, .embedoc/ directory, updates package.json)
embedoc init
embedoc init --force   # overwrite existing files

# Build all files
embedoc build
embedoc build --config embedoc.config.yaml

# Build specific files only
embedoc build ./path/to/file.md

# Generate new files (specific datasource)
embedoc generate --datasource tables

# Generate with specific template
embedoc generate --datasource tables --generator table_doc.hbs

# Run all datasource generators
embedoc generate --all

# Watch mode (incremental build)
embedoc watch
embedoc watch --config embedoc.config.yaml

# Debug dependency graph
embedoc watch --debug-deps

# Dry run (no file writes)
embedoc build --dry-run

# Verbose output
embedoc build --verbose
```

All commands can be run directly with `npx embedoc <command>` or via package.json scripts after `embedoc init`.

`build` exits with 1 when any file fails. Nothing is written to a failed file. A file fails if:

- it has a marker whose embed no renderer provides (the message gives the file and line)
- it has a start marker without an end marker, or a block would lose a start marker it quotes
  (see [Marker Syntax](#marker-syntax))
- a marker attribute cannot be read
- it has markers and is not valid UTF-8
- it was named on the command line and is not a file of any target (it does not exist, or no
  `pattern` covers it, or `exclude` leaves it out)

The command fails if the renderers or custom datasources cannot be loaded. So
`embedoc build && git diff --exit-code` does not pass on stale content.

`generate` exits with 1 when a file cannot be generated (see [File Generation](#file-generation)) or
`--datasource` / `--generator` names nothing in the configuration.

---

## Configuration File

### Full Configuration Reference

```yaml
# embedoc.config.yaml
version: "1.0"

# Target files
targets:
  - pattern: "./docs/**/*.md"
    comment_style: html
    exclude:
      - "**/node_modules/**"
      - "**/.git/**"
  - pattern: "./src/**/*.ts"
    comment_style: block
  - pattern: "./scripts/**/*.py"
    comment_style: hash
  - pattern: "./db/**/*.sql"
    comment_style: sql

# Custom comment style definitions (optional)
comment_styles:
  html:
    start: "<!--"
    end: "-->"
  block:
    start: "/*"
    end: "*/"
  line:
    start: "//"
    end: ""
  hash:
    start: "#"
    end: ""
  sql:
    start: "--"
    end: ""
  # Custom formats
  lua:
    start: "--[["
    end: "]]"

# Datasource definitions
datasources:
  # Schema datasource with generators
  tables:
    type: sqlite
    path: "./data/metadata.db"
    query: "SELECT * FROM tables"
    generators:
      - output_path: "./docs/tables/{table_name}.md"
        template: table_doc.hbs
        overwrite: false
  
  # Connection datasource (for queries from embeds)
  metadata_db:
    type: sqlite
    path: "./data/metadata.db"
  
  # CSV datasource
  api_endpoints:
    type: csv
    path: "./data/endpoints.csv"
    encoding: utf-8
  
  # JSON datasource
  config:
    type: json
    path: "./data/config.json"
  
  # YAML datasource
  settings:
    type: yaml
    path: "./data/settings.yaml"
  
  # Glob datasource
  doc_files:
    type: glob
    pattern: "./docs/**/*.md"

  # TypeScript datasource (public API of entry points; needs the typescript package)
  api:
    type: typescript
    entry_points: ["./src/index.ts"]
    source_link_template: "https://github.com/OWNER/REPO/blob/{gitRevision}/{path}#L{line}"
    git_revision: main
    pages: [class, interface, function]
    generators:
      - output_path: "./docs/api/{kindDir}/{name}.md"
        template: api_page.hbs
        overwrite: true
        where:
          hasPage: "true"
        prune: true

# Renderer directory (TypeScript) - default: ".embedoc/renderers"
renderers_dir: ".embedoc/renderers"

# Custom datasource types directory - default: ".embedoc/datasources"
datasources_dir: ".embedoc/datasources"

# Template directory (Handlebars) - default: ".embedoc/templates"
templates_dir: ".embedoc/templates"

# Output settings
output:
  encoding: utf-8
  line_ending: lf  # "crlf" writes the whole file in CRLF. "lf" converts nothing:
                   # blocks take the line ending of their document

# Inline datasource configuration
inline_datasource:
  enabled: true
  maxBytes: 10240           # Max size per inline block (default: 10KB)
  allowedFormats:           # Allowed formats (default: these five; add js to evaluate JavaScript)
    - yaml
    - json
    - csv
    - table
    - text
  conflictPolicy: warn      # warn | error | prefer_external
  stripCodeFences: true     # Auto-strip ```yaml ... ``` fences
  stripPatterns:            # Custom patterns to strip (regex)
    - '^```\w*\s*\n?'
    - '\n?```\s*$'

# GitHub integration
# Used as base URL when generating repository links in embeds
# (e.g., ctx.markdown.link('file.ts', github.base_url + 'src/file.ts'))
github:
  base_url: "https://github.com/owner/repo/blob/main/"
```

---

## Marker Syntax

### Basic Syntax

```
{comment_start}@embedoc:{embed_name} {attr1}="{value1}" {attr2}="{value2}"{comment_end}
(auto-generated content)
{comment_start}@embedoc:end{comment_end}
```

In Markdown files (`.md`, `.markdown`, `.mdx`), markers inside fenced code blocks (```` ``` ```` or `~~~`) or inline code are example code, not markers: they are left as they are. This applies to `@embedoc-data` markers too. Inline code is read line by line: a run of backticks and the next run of the same length on the same line (in a table row, in the same cell).

- **Every start marker needs an end marker.** One without it, outside code and outside other blocks, fails the file. This applies to `@embedoc-data` markers too: a data block holds hand-written content, so another data start marker before its end marker also means the end marker is missing.
- **Embed blocks do not nest.** A start marker inside a block is part of its content, such as generated text that quotes the syntax. A rebuild must produce it again at least as often: if the new output drops it, the file fails, because the block's end marker may be missing and the quoted marker may be the next block. If it is only text, empty the block and build again. Quotes in inline code or code fences are not counted.
- **Attributes** are written `name="value"` or `name='value'`. A value ends at the quote that opened it, so it may contain the other quote. Anything else (no quotes, spaces around `=`, an unclosed quote) fails the file.
- In the line comment formats (`line`, `hash`, `sql`), a start marker and its attributes are one line.

### Supported Comment Formats

| Format | Start Marker | End Marker | Target Files |
|--------|-------------|------------|--------------|
| `html` | `<!--` | `-->` | `.md`, `.html`, `.xml` |
| `block` | `/*` | `*/` | `.js`, `.ts`, `.css`, `.java`, `.c` |
| `line` | `//` | (newline) | `.js`, `.ts`, `.java`, `.c`, `.go` |
| `hash` | `#` | (newline) | `.py`, `.rb`, `.sh`, `.yaml` |
| `sql` | `--` | (newline) | `.sql` |

### Examples by Format

**Markdown / HTML**
```markdown
<!--@embedoc:table_columns id="users"-->
| Column | Type | Comment |
| --- | --- | --- |
| id | integer | User ID |
<!--@embedoc:end-->
```

**TypeScript / JavaScript (block)**
```typescript
/*@embedoc:type_definition id="User"*/
export interface User {
  id: number;
  name: string;
}
/*@embedoc:end*/
```

**TypeScript / JavaScript (line)**
```typescript
//@embedoc:imports id="api-client"
import { ApiClient } from './api';
import { UserService } from './services/user';
//@embedoc:end
```

**Python**
```python
#@embedoc:constants id="config"
API_URL = "https://api.example.com"
TIMEOUT = 30
#@embedoc:end
```

**SQL**
```sql
--@embedoc:view_definition id="active_users"
CREATE VIEW active_users AS
SELECT * FROM users WHERE status = 'active';
--@embedoc:end
```

### Inline Mode

Use `inline="true"` to prevent newlines around the generated content. Useful for embedding values within table cells or inline text:

```markdown
| Name | Value |
|------|-------|
| User | <!--@embedoc:inline_value datasource="data" path="name" inline="true"-->John<!--@embedoc:end--> |
```

Without `inline="true"`, the output would include newlines and break the table formatting.

In Markdown, inline output shares its line with the end marker: a backtick the output does not close can pair with a later one on that line, which turns the end marker into inline code. Keep the backticks of inline output in pairs.

### Variable References in Attributes

Use `${...}` syntax in attribute values to reference Frontmatter properties or inline datasources.

```yaml
---
doc_id: "users"
schema: "public"
---
```

```markdown
<!--@embedoc:table_columns id="${doc_id}"-->
<!--@embedoc:end-->

<!--@embedoc:table_info id="${schema}.${doc_id}"-->
<!--@embedoc:end-->
```

---

## Embed API

### Basic Structure

```typescript
import { defineEmbed } from 'embedoc';

export default defineEmbed({
  // Datasources this embed depends on (for dependency tracking)
  dependsOn: ['metadata_db'],
  
  // Render function
  async render(ctx) {
    // ctx.params: Marker attribute values
    // ctx.frontmatter: Frontmatter YAML data
    // ctx.datasources: Access to datasources
    // ctx.markdown: Markdown helpers
    // ctx.filePath: Current file path being processed
    
    return { content: 'Generated content' };
  }
});
```

### Context Object

| Property | Type | Description |
|----------|------|-------------|
| `ctx.params` | `Record<string, string>` | Marker attribute values |
| `ctx.frontmatter` | `Record<string, unknown>` | Document frontmatter data |
| `ctx.datasources` | `Record<string, Datasource>` | Available datasources |
| `ctx.markdown` | `MarkdownHelper` | Markdown generation helpers |
| `ctx.filePath` | `string` | Current file path |
| `ctx.existingContent` | `string \| undefined` | Existing content between markers (for error recovery) |

### Error Recovery / Graceful Degradation

Return `null` or `undefined` from `render()` to keep existing content unchanged. This is useful when external data sources are unavailable.

```typescript
async render(ctx) {
  try {
    const data = await fetchFromDatabase(ctx.params['id']);
    return { content: formatData(data) };
  } catch (error) {
    // On error, keep existing content
    return { content: null };
  }
}
```

### Markdown Helpers

```typescript
// Table
ctx.markdown.table(
  ['Column', 'Type', 'Description'],
  [
    ['id', 'integer', 'Primary key'],
    ['name', 'varchar', 'User name'],
  ]
);

// List
ctx.markdown.list(['Item 1', 'Item 2', 'Item 3'], false);  // unordered
ctx.markdown.list(['First', 'Second', 'Third'], true);     // ordered

// Code block
ctx.markdown.codeBlock('const x = 1;', 'typescript');

// Link
ctx.markdown.link('Click here', 'https://example.com');

// Heading
ctx.markdown.heading('Section Title', 2);  // ## Section Title

// Inline formatting
ctx.markdown.bold('Important');    // **Important**
ctx.markdown.italic('Emphasis');   // *Emphasis*
ctx.markdown.checkbox(true);       // [x]
ctx.markdown.checkbox(false);      // [ ]
```

---

## Datasources

### SQLite

```yaml
datasources:
  metadata_db:
    type: sqlite
    path: "./data/metadata.db"
    # Optional: predefined query for generators
    query: "SELECT * FROM tables"
```

The `better-sqlite3` package (^11.7.0) must be installed in your project (`npm install better-sqlite3`);
it is an optional peer dependency of embedoc, needed only by the `sqlite` datasource.

Usage in embed:
```typescript
const rows = await ctx.datasources['metadata_db'].query(
  'SELECT * FROM users WHERE id = ?',
  [userId]
);
```

### CSV

```yaml
datasources:
  endpoints:
    type: csv
    path: "./data/endpoints.csv"
    encoding: utf-8  # optional, default: utf-8
```

### JSON

```yaml
datasources:
  config:
    type: json
    path: "./data/config.json"
```

### YAML

```yaml
datasources:
  settings:
    type: yaml
    path: "./data/settings.yaml"
```

### Glob (File Listings)

```yaml
datasources:
  doc_files:
    type: glob
    pattern: "./docs/**/*.md"
```

Returns array of file info objects with `path`, `name`, `ext`, etc., sorted by path.

Patterns (here, in `targets`, and in `exclude`) support `*`, `?`, `[...]`, `**` and `{a,b}`.
`*`, `?`, `[...]` and `**` match a name that begins with `.` only when the pattern segment
does too. A pattern names files only: a directory, or a link to one, is not a result.

### TypeScript (Public API)

Reads the public API of TypeScript entry points with the TypeScript compiler API and
returns one record per exported symbol. Use it to write API references in place of typedoc.

```yaml
datasources:
  api:
    type: typescript
    entry_points:
      - "./src/index.ts"
    source_link_template: "https://github.com/OWNER/REPO/blob/{gitRevision}/{path}#L{line}"
    git_revision: main
    pages: [class, interface, function]
```

| Option | Default | Description |
|--------|---------|-------------|
| `entry_points` | (required) | Files whose exports are the public API |
| `tsconfig` | nearest `tsconfig.json` above the first entry point | Compiler options to use |
| `exclude_internal` | `true` | Leave out symbols and members tagged `@internal` |
| `exclude_private` | `true` | Leave out `private` and `#private` members |
| `exclude_externals` | `true` | Leave out symbols declared in external libraries (node_modules) |
| `source_link_template` | none | Source link with `{path}` (relative to the working directory), `{line}` and `{gitRevision}` |
| `git_revision` | none | Value of `{gitRevision}`; required when the template uses it |
| `sort` | `source-order` | Record order: `source-order` (file path, then position) or `alphabetical` |
| `pages` | none | Kinds whose symbols get a page of their own (`page` = `<kindDir>/<name>.md`); the others are written in full on the index. This is the only place that decides which symbols have pages: the renderers and the generator read `page` / `hasPage` |

The `typescript` package (>=5.0.0 <7.0.0) must be installed in your project; it is an optional
peer dependency of embedoc. `git_revision` is a fixed value (such as a branch name), not read from
git, so the same sources always give the same records and the same Markdown.

**Records** (see [`ApiSymbol`](./docs/api/README.md#apisymbol)):

| Field | Description |
|-------|-------------|
| `name` | Exported name |
| `kind` | `namespace`, `enum`, `class`, `interface`, `type`, `variable`, `function`, or `reference` (a second exported name: `export { A as B }`) |
| `kindLabel`, `kindDir` | Display name (`Type Alias`) and directory name (`type-aliases`) of the kind |
| `category` | Text of the `@category` tag, or `null` |
| `summary`, `tags` | Documentation comment; block tags such as `@example` and `@deprecated` |
| `code` | Declaration code of a type alias or variable |
| `signatures` | Overload signatures of a function (parameters, return type, documentation) |
| `members` | Constructors, properties, accessors, methods and index signatures of a class, interface, object type or variable, and members of an enum |
| `source` | `file`, `path`, `line` and `url` of the declaration |
| `abstract` | `true` for an abstract class |
| `hasPage`, `page` | Whether the symbol has a page of its own, and its path (`classes/Store.md`) or `null` |
| `links` | Exported symbols the record refers to (`{@link ...}` targets and names used in its types), with their `page` |

A variable initialized with an arrow function or function expression (and no type annotation)
is a `function`. `this` parameters are kept. `{@link ...}` targets and type names that refer to
exported symbols are listed in `links`, so a renderer of one record can link them.

**Rendering**: `renderApiIndex(records, options)` writes the index (symbols grouped by kind and
`@category`; symbols with a page are listed as links to it), and `renderApiPage(record, options)`
writes the page of one symbol. Types link to the pages of the exported symbols they name. Member
tables carry each member's whole documentation (deprecation, summary, tags, default, examples) on one
row, and every `|` in a table cell is escaped, so rows always have the columns of their header. Options:

| Option | Default | Description |
|--------|---------|-------------|
| `categoryOrder` | none | Category order; `*` marks where unlisted categories go (alphabetically). Symbols without `@category` are in `Other` |
| `indexFile` | `README.md` | File name of the index page, for links from symbol pages |
| `headingLevel` | `2` | Heading level of the kind groups on the index |

The index goes into a document with a renderer:

```typescript
// .embedoc/renderers/api_index.ts — <!--@embedoc:api_index-->
import { defineEmbed, renderApiIndex } from 'embedoc';

export default defineEmbed({
  dependsOn: ['api'],
  async render(ctx) {
    const records = await ctx.datasources['api'].getAll();
    return {
      content: renderApiIndex(records, { categoryOrder: ['Core', '*'] }),
    };
  },
});
```

Symbol pages are written by a generator whose template uses the `api_page` helper. `where`
picks the records that have a page, and `prune` deletes the pages of symbols that are no longer
exported:

```yaml
    generators:
      - output_path: "./docs/api/{kindDir}/{name}.md"
        template: api_page.hbs
        overwrite: true
        where:
          hasPage: "true"
        prune: true
```

```handlebars
{{!-- .embedoc/templates/api_page.hbs --}}
{{api_page this index_file="README.md"}}
```

Run `embedoc generate --datasource api` for the pages, then `embedoc build` for the index.

---

### Python, PHP, Go and Rust (Public API)

`type: python`, `php`, `go` and `rust` give the same records as the `typescript` datasource, so the
same templates, `where`, `prune`, `pages`, `source_link_template`, `git_revision`, `sort` and
`exclude_internal` apply. Code blocks are written in the language of the datasource.

```yaml
datasources:
  api_python:
    type: python
    package_dir: python/shop          # the directory with __init__.py
  api_php:
    type: php
    source_dirs: [php/src]
    namespace: Shop                   # optional: only declarations under this namespace
  api_go:
    type: go
    package_dirs: [go/shop]
  api_rust:
    type: rust
    manifest_path: rust/shop/Cargo.toml
    features: [web]                   # optional
    target_dir: rust/shop/target/doc-api   # optional (default: cargo's target directory)
```

| Type | Public API | Needs |
|------|------------|-------|
| `python` | The names of `__all__` in the package's `__init__.py`, followed to their definitions with `ast` (nothing is imported) | `python3` (3.9+) |
| `php` | Classes, interfaces, traits, enums and functions under `source_dirs`, with Reflection; `@internal` ones are left out. The files are loaded, so their top-level code runs | `php` (8.1+) |
| `go` | Exported declarations of the packages, with `go/build` and `go/doc` | `go` (1.21+) |
| `rust` | Items reachable from the library's crate root, from rustdoc's JSON | `cargo` |

Each tool is run only when its datasource is read, and a missing tool is an error (the datasource is
never skipped). `command` replaces the executable (`python3`, `php`, `go`, `cargo`).

rustdoc's JSON format is unstable. The `rust` datasource runs `cargo rustdoc` with
`RUSTC_BOOTSTRAP=1` and reads `format_version` 61 (Rust 1.100); another version is an error that
names both, so pin the toolchain (for example with `RUSTUP_TOOLCHAIN` or `rust-toolchain.toml`).

A name declared in more than one module (a trait at the crate root and a struct `middleware::Middleware`,
say) gives each its own record: the one at the root keeps the plain name, the others carry their module
(`middleware.Middleware`, page `classes/middleware.Middleware.md`).
A type name inside a signature or a `{@link}` links to the page of the root declaration only.

## Inline Datasources

Define data directly in documents using `@embedoc-data` markers.

### Basic Syntax

```markdown
<!--@embedoc-data:datasource_name format="yaml"-->
- name: Alice
  age: 25
- name: Bob
  age: 30
<!--@embedoc-data:end-->
```

### Supported Formats

| Format | Description |
|--------|-------------|
| `yaml` | YAML array or object (default) |
| `json` | JSON array or object |
| `csv` | CSV with header row |
| `table` | Markdown table |
| `text` | Plain text |
| `js` | JavaScript expression (such as an object literal), evaluated at build time. Not allowed by default |

A `js` block runs as code in the build process, with the rights of whoever runs the build. It is
allowed only when the configuration lists it in `inline_datasource.allowedFormats`; enable it only
when everyone who can edit the documents may run code where they are built.

### Format Examples

**YAML (default)**
```markdown
<!--@embedoc-data:users format="yaml"-->
- id: 1
  name: Alice
  email: alice@example.com
- id: 2
  name: Bob
  email: bob@example.com
<!--@embedoc-data:end-->
```

**JSON**
```markdown
<!--@embedoc-data:config format="json"-->
{
  "api_url": "https://api.example.com",
  "timeout": 30
}
<!--@embedoc-data:end-->
```

**CSV**
```markdown
<!--@embedoc-data:endpoints format="csv"-->
method,path,description
GET,/users,List all users
POST,/users,Create user
<!--@embedoc-data:end-->
```

**Markdown Table**
```markdown
<!--@embedoc-data:features format="table"-->
| Feature | Status | Priority |
|---------|--------|----------|
| Auth    | Done   | High     |
| API     | WIP    | High     |
<!--@embedoc-data:end-->
```

In `csv`, a value may be quoted with `"` to hold commas, line breaks and quotes (written `""`); a
quote that is not closed, or text after a closing quote, is an error. A row may have fewer values
than the header (the missing ones are empty) or more (the extra ones are ignored). In `table`,
write `\|` for a `|` inside a cell.

### Code Fence Support

For better readability in editors, you can wrap data in code fences:

````markdown
<!--@embedoc-data:config format="yaml"-->
```yaml
api_url: https://api.example.com
timeout: 30
features:
  - auth
  - logging
```
<!--@embedoc-data:end-->
````

Code fences are automatically stripped during parsing.

### Dot-Path Access for Nested Data

Access nested properties using dot notation:

```markdown
<!--@embedoc-data:project format="yaml"-->
name: embedoc
version: 1.0.0
author:
  name: Jane Developer
  email: jane@example.com
repository:
  url: https://github.com/janedev/embedoc
<!--@embedoc-data:end-->

Project: ${project.name} v${project.version}
Author: ${project.author.name} (${project.author.email})
```

### Distributed Definition Style

Define data inline where it's contextually relevant:

```markdown
# Project Documentation

This project, <!--@embedoc-data:project.name-->embedoc<!--@embedoc-data:end-->, 
version <!--@embedoc-data:project.version-->1.0.0<!--@embedoc-data:end-->, 
provides in-place document generation.

## Author

Maintained by <!--@embedoc-data:project.author.name-->Jane Developer<!--@embedoc-data:end-->
(<!--@embedoc-data:project.author.email-->jane@example.com<!--@embedoc-data:end-->).

## Summary

| Property | Value |
|----------|-------|
| Name | ${project.name} |
| Version | ${project.version} |
| Author | ${project.author.name} |
```

Both YAML blocks and dot-path definitions produce the same structure and can be mixed.

> **Note**: If the same dot-path is defined multiple times within a document, the **last definition wins** (values are overwritten in document order).

### Using Inline Datasources in Embeds

```typescript
import { defineEmbed, InlineDatasource } from 'embedoc';

export default defineEmbed({
  async render(ctx) {
    const ds = ctx.datasources['my_data'] as InlineDatasource;
    
    // Get all data
    const data = await ds.getAll();
    
    // Get nested value (for object datasources)
    const authorName = await ds.get('author.name');
    
    // Get location metadata (for traceability)
    const meta = ds.getMeta('', ctx.filePath);  // '' = root definition
    if (meta) {
      // meta.relativePath: relative path from current document
      // meta.contentStartLine / contentEndLine: line numbers
      console.log(`Defined at ${meta.relativePath}:${meta.contentStartLine}`);
    }
    
    // Get location of specific property (for distributed definitions)
    const propMeta = ds.getMeta('author.name', ctx.filePath);
    
    return { content: ctx.markdown.table(/* ... */) };
  }
});
```

See [API Reference](./docs/api/README.md#inlinedatasource) for `InlineDatasource` details.

### Inline Datasource Configuration

```yaml
# embedoc.config.yaml
inline_datasource:
  enabled: true              # false: @embedoc-data blocks define nothing (default: true)
  maxBytes: 10240           # Max size per block (default: 10KB)
  allowedFormats:           # Formats a block may use (default: yaml, json, csv, table, text)
    - yaml
    - json
  conflictPolicy: warn      # warn | error | prefer_external
  stripCodeFences: true     # Auto-strip code fences (default: true)
  stripPatterns:            # Custom strip patterns (regex)
    - '^```\w*\s*\n?'
    - '\n?```\s*$'
```

An `@embedoc-data` marker inside an embed block is part of the generated content, not a definition.
A renderer whose output contains an end marker outside a code fence (or an unclosed code fence) fails
the file, which is then not written: the next build would end the block there.

---

## Custom Datasources

Define custom datasource types in TypeScript to connect to any data source (APIs, databases, custom file formats, etc.).

### Defining a Custom Datasource Type

```typescript
// .embedoc/datasources/github.ts
import { defineDatasource } from 'embedoc';

export default defineDatasource({
  async create(config) {
    const owner = config['owner'] as string;
    const repo = config['repo'] as string;
    const response = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/issues`
    );
    const issues = await response.json();

    return {
      async query() { return issues; },
      async getAll() { return issues; },
      async close() {},
    };
  }
});
```

### Registering Custom Datasource Types

```typescript
// .embedoc/datasources/index.ts
import github from './github.ts';

export const datasourceTypes = {
  github,
};
```

### Using in Configuration

```yaml
# embedoc.config.yaml
datasources:
  my_issues:
    type: github         # matches key in datasourceTypes
    owner: "myorg"
    repo: "myrepo"
```

All config properties are passed to the `create()` method, so custom datasources can accept any configuration.

### Custom Inline Format Parsers

Register custom format parsers for `@embedoc-data` inline markers by exporting `inlineFormats` alongside `datasourceTypes`:

```typescript
// .embedoc/datasources/index.ts
import github from './github.ts';

export const datasourceTypes = {
  github,
};

export const inlineFormats = {
  toml: (content: string) => parseToml(content),
  ini: (content: string) => {
    const result: Record<string, string> = {};
    for (const line of content.split('\n')) {
      const [key, ...rest] = line.split('=');
      if (key && rest.length > 0) {
        result[key.trim()] = rest.join('=').trim();
      }
    }
    return result;
  },
};
```

Custom formats can then be used in documents:

```markdown
<!--@embedoc-data:config format="ini"-->
host=localhost
port=5432
database=myapp
<!--@embedoc-data:end-->
```

---

## File Generation

Generate new files in bulk using Handlebars templates based on datasource records.

### Configuration

```yaml
datasources:
  tables:
    type: sqlite
    path: "./data/metadata.db"
    query: "SELECT * FROM tables"
    generators:
      - output_path: "./docs/tables/{table_name}.md"
        template: table_doc.hbs
        overwrite: false  # Don't overwrite existing files
        where:            # Optional: only records whose fields match
          schema: [public, audit]
```

The values of the placeholders place a file below the directory `output_path` names before its first
placeholder (`./docs/tables` here). A record whose values lead out of that directory (such as
`../other`) is not written and fails the generation.

`where` maps a record field to a value or a list of values; a file is generated only for the
records whose every listed field equals (as a string) one of its values.

`prune: true` deletes the files that match `output_path` (with each `{placeholder}` read as `*`)
and that the generator did not write in this run, such as pages of records that are gone. Use it
only for a directory that holds nothing but this generator's files. `generate --dry-run` lists
them without deleting. A generator prunes only when none of its files failed (a skipped file is not
a failure).

These fail the generation:

- a record whose value for a placeholder is missing, `null` or empty
- a second record, or a second generator, with the same output path in one run; it is not written
- a `where` field that none of the records has
- `--datasource` or `--generator` naming nothing in the configuration; nothing is generated

### Template (Handlebars)

```handlebars
{{!-- .embedoc/templates/table_doc.hbs --}}
---
doc_id: "{{table_name}}"
embeds:
  - table_columns
  - table_relations
---
# Table: {{table_name}}

## Columns

<!--@embedoc:table_columns id="{{table_name}}"-->
<!--@embedoc:end-->

## Relations

<!--@embedoc:table_relations id="{{table_name}}"-->
<!--@embedoc:end-->

Created: {{today}}
```

### Built-in Handlebars Helpers

| Helper | Description | Example Output |
|--------|-------------|----------------|
| `{{today}}` | Today's date (YYYY-MM-DD) | `YYYY-MM-DD` |
| `{{datetime}}` | Current datetime (ISO 8601) | `YYYY-MM-DDTHH:mm:ss.sssZ` |
| `{{#if condition}}` | Conditional | `{{#if is_primary}}✔{{/if}}` |
| `{{#each items}}` | Loop | `{{#each columns}}{{name}}{{/each}}` |
| `{{#unless condition}}` | Negation | `{{#unless nullable}}NOT NULL{{/unless}}` |
| `{{eq a b}}`, `{{ne a b}}`, `{{gt a b}}`, `{{lt a b}}` | Comparison (for `#if`) | `{{#if (eq type "int")}}…{{/if}}` |
| `{{and a b}}`, `{{or a b}}` | Logical AND / OR (for `#if`) | `{{#if (and pk notnull)}}…{{/if}}` |
| `{{json value}}` | JSON (2-space indent) | `{"a": 1}` |
| `{{uppercase s}}`, `{{lowercase s}}`, `{{capitalize s}}` | Case conversion | `USERS`, `users`, `Users` |
| `{{replace s search replacement}}` | Replace every match of a regular expression | `{{replace name "_" "-"}}` |
| `{{api_page this index_file="..."}}` | Page of a `typescript` datasource record (see [TypeScript](#typescript-public-api)) | Markdown |

### Run Generation

```bash
# Generate for specific datasource
embedoc generate --datasource tables

# Generate for all datasources with generators
embedoc generate --all
```

---

## Incremental Build & Dependency Tracking

### Dependency Chain

```
Document (.md) → Embed (.ts) → Datasource (.db, .csv, .json)
```

- **Document changed**: Rebuild that document only
- **Embed changed**: Rebuild all documents using that embed
- **Datasource changed**: Rebuild all documents using embeds that depend on that datasource

### Watch Mode

```bash
embedoc watch --config embedoc.config.yaml
```

`watch` monitors the directory each target `pattern` names before its first wildcard (and the file,
for a pattern without one), the datasource files and the renderers, except `node_modules` and
`.git`. A changed or added file of a target is rebuilt. A document that fails is reported like
`build` does, and `watch` keeps running. What `watch` itself writes does not start another rebuild.

### Debug Dependency Graph

```bash
embedoc watch --debug-deps
```

Example output:
```
=== Dependency Graph ===

[document] docs/tables/users.md
  depends on:
    - embed:table_columns
    - embed:table_relations

[embed] embed:table_columns
  depends on:
    - data/sample.db
  depended by:
    - docs/tables/users.md
    - docs/tables/orders.md

[datasource] data/sample.db
  depended by:
    - embed:table_columns
    - embed:table_relations
```

---

## Frontmatter

Documents can include YAML frontmatter for metadata and configuration:

```yaml
---
doc_id: "users"
doc_type: "table"
schema: "public"
embeds:
  - table_columns
  - table_relations
---
```

Frontmatter values can be referenced in marker attributes using `${...}` syntax.

A build rewrites only the content between markers. Everything else stays byte for byte as it was,
including the front matter, the blank lines after it, and CRLF line endings. The blocks it writes
take the line ending of the document. With `output.line_ending: crlf` the whole file is written in
CRLF, and a file that is already current is not written. Documents with markers must be UTF-8.

---

## Directory Structure

### Recommended Project Structure

```
your-project/
├── embedoc.config.yaml        # Configuration file
├── .embedoc/                   # All embedoc custom code
│   ├── renderers/              # Renderer definitions (TypeScript)
│   │   ├── index.ts            # Export all renderers
│   │   ├── table_columns.ts
│   │   └── table_relations.ts
│   ├── datasources/            # Custom datasource types (TypeScript)
│   │   ├── index.ts            # Export datasourceTypes and inlineFormats
│   │   └── github.ts
│   ├── templates/              # File generation templates (Handlebars)
│   │   ├── table_doc.hbs
│   │   └── view_doc.hbs
│   └── package.json            # Optional: dependencies for custom code
├── data/                       # Datasource files
│   ├── metadata.db
│   └── endpoints.csv
└── docs/                       # Target documents
    └── tables/
        └── users.md
```

### Renderer Registration

```typescript
// .embedoc/renderers/index.ts
import tableColumns from './table_columns.ts';
import tableRelations from './table_relations.ts';
import customEmbed from './custom_embed.ts';

export const embeds = {
  table_columns: tableColumns,
  table_relations: tableRelations,
  custom_embed: customEmbed,
};
```

---

## Development

### Building from Source

```bash
# Clone repository
git clone https://github.com/user/embedoc.git
cd embedoc

# Install dependencies
npm install

# Build
npm run build

# Development mode (watch)
npm run dev

# Run tests
npm test
```

### Requirements

- Node.js 18+
- npm / pnpm / yarn

---

## API Reference

> 📖 **See [docs/api/README.md](./docs/api/README.md) for detailed Embed API documentation.**

### Exported Functions

```typescript
import {
  // Core
  defineEmbed,
  defineDatasource,
  build,
  processFile,
  
  // Parser
  parseMarkers,
  parseFrontmatter,
  parseInlineDataMarkers,
  
  // Datasource utilities
  InlineDatasource,
  buildInlineDatasources,
  parseDotPath,
  resolveDotPath,
  
  // Helpers
  createMarkdownHelper,
  renderApiIndex,   // index of a typescript datasource
  renderApiPage,    // page of one typescript datasource record
  
  // Constants
  DEFAULT_COMMENT_STYLES,
} from 'embedoc';
```

### Type Definitions

```typescript
interface EmbedDefinition {
  dependsOn?: string[];
  render: (ctx: EmbedContext) => Promise<EmbedResult>;
}

interface EmbedResult {
  /** Return string to replace, or null/undefined to keep existing content */
  content: string | null | undefined;
}

interface EmbedContext {
  params: Record<string, string>;
  frontmatter: Record<string, unknown>;
  datasources: Record<string, Datasource>;
  markdown: MarkdownHelper;
  filePath: string;
  /** Existing content between markers (for error recovery) */
  existingContent?: string;
}

interface Datasource {
  query(sql: string, params?: unknown[]): Promise<QueryResult>;
  getAll(): Promise<QueryResult>;
  close(): Promise<void>;
}

interface InlineDatasource extends Datasource {
  readonly type: 'inline';
  readonly format: string;
  readonly locations: InlineDefinitionLocation[];
  get(path: string): Promise<unknown>;
  getMeta(propertyPath?: string, targetDocPath?: string): InlineDefinitionLocation | null;
  getAllMeta(targetDocPath?: string): InlineDefinitionLocation[];
}

interface InlineDefinitionLocation {
  propertyPath: string;
  absolutePath: string;
  relativePath: string;
  startLine: number;
  endLine: number;
  contentStartLine: number;
  contentEndLine: number;
  format: string;
}

interface InlineDatasourceConfig {
  enabled?: boolean;
  maxBytes?: number;
  allowedFormats?: string[];
  conflictPolicy?: 'warn' | 'error' | 'prefer_external';
  stripCodeFences?: boolean;
  stripPatterns?: string[];
}

interface CustomDatasourceDefinition {
  create(config: DatasourceConfig): Promise<Datasource>;
}

type InlineFormatParser = (content: string) => unknown;
```

---

## License

MIT

