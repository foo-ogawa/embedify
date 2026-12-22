import { describe, it, expect } from 'vitest';
import {
  parseDotPath,
  resolveDotPath,
  setDotPath,
  getRootName,
  parseInlineContent,
  buildInlineDatasources,
  InlineDatasource,
} from '../src/core/inline-datasource.js';
import type { ParsedInlineData } from '../src/core/inline-datasource.js';

describe('parseDotPath', () => {
  it('should parse simple path', () => {
    expect(parseDotPath('name')).toEqual(['name']);
  });

  it('should parse dot-separated path', () => {
    expect(parseDotPath('author.name')).toEqual(['author', 'name']);
  });

  it('should parse deeply nested path', () => {
    expect(parseDotPath('project.author.contact.email')).toEqual([
      'project',
      'author',
      'contact',
      'email',
    ]);
  });

  it('should parse array index notation', () => {
    expect(parseDotPath('items[0]')).toEqual(['items', 0]);
  });

  it('should parse mixed dot and array access', () => {
    expect(parseDotPath('users[0].name')).toEqual(['users', 0, 'name']);
  });

  it('should parse multiple array indices', () => {
    expect(parseDotPath('matrix[0][1]')).toEqual(['matrix', 0, 1]);
  });

  it('should handle empty string', () => {
    expect(parseDotPath('')).toEqual([]);
  });
});

describe('resolveDotPath', () => {
  const testObj = {
    name: 'embedoc',
    version: '1.0.0',
    author: {
      name: 'Jane',
      email: 'jane@example.com',
    },
    features: ['inline', 'watch', 'incremental'],
    nested: {
      deep: {
        value: 42,
      },
    },
  };

  it('should resolve simple property', () => {
    expect(resolveDotPath(testObj, 'name')).toBe('embedoc');
  });

  it('should resolve nested property', () => {
    expect(resolveDotPath(testObj, 'author.name')).toBe('Jane');
  });

  it('should resolve deeply nested property', () => {
    expect(resolveDotPath(testObj, 'nested.deep.value')).toBe(42);
  });

  it('should resolve array index', () => {
    expect(resolveDotPath(testObj, 'features[0]')).toBe('inline');
    expect(resolveDotPath(testObj, 'features[1]')).toBe('watch');
  });

  it('should return undefined for missing path', () => {
    expect(resolveDotPath(testObj, 'missing')).toBeUndefined();
    expect(resolveDotPath(testObj, 'author.missing')).toBeUndefined();
  });

  it('should return undefined for deep missing path', () => {
    expect(resolveDotPath(testObj, 'missing.deep.path')).toBeUndefined();
  });

  it('should handle null/undefined input', () => {
    expect(resolveDotPath(null, 'any')).toBeUndefined();
    expect(resolveDotPath(undefined, 'any')).toBeUndefined();
  });
});

describe('setDotPath', () => {
  it('should set simple property', () => {
    const obj: Record<string, unknown> = {};
    setDotPath(obj, 'name', 'test');
    expect(obj.name).toBe('test');
  });

  it('should set nested property, creating intermediate objects', () => {
    const obj: Record<string, unknown> = {};
    setDotPath(obj, 'author.name', 'Jane');
    expect(obj).toEqual({ author: { name: 'Jane' } });
  });

  it('should set deeply nested property', () => {
    const obj: Record<string, unknown> = {};
    setDotPath(obj, 'a.b.c.d', 'value');
    expect(obj).toEqual({ a: { b: { c: { d: 'value' } } } });
  });

  it('should set array element', () => {
    const obj: Record<string, unknown> = { items: [] };
    setDotPath(obj, 'items[0]', 'first');
    expect((obj.items as string[])[0]).toBe('first');
  });

  it('should preserve existing properties', () => {
    const obj: Record<string, unknown> = { author: { email: 'jane@example.com' } };
    setDotPath(obj, 'author.name', 'Jane');
    expect(obj).toEqual({
      author: { email: 'jane@example.com', name: 'Jane' },
    });
  });
});

describe('getRootName', () => {
  it('should return name for simple path', () => {
    expect(getRootName('project')).toBe('project');
  });

  it('should return first segment for dotted path', () => {
    expect(getRootName('project.name')).toBe('project');
    expect(getRootName('project.author.name')).toBe('project');
  });
});

describe('parseInlineContent', () => {
  describe('code fence stripping', () => {
    it('should strip yaml code fences', () => {
      const content = `\`\`\`yaml
name: embedoc
version: 1.0.0
\`\`\``;
      const result = parseInlineContent(content, 'yaml');
      expect(result).toEqual({ name: 'embedoc', version: '1.0.0' });
    });

    it('should strip json code fences', () => {
      const content = `\`\`\`json
{"name": "test"}
\`\`\``;
      const result = parseInlineContent(content, 'json');
      expect(result).toEqual({ name: 'test' });
    });

    it('should strip plain code fences', () => {
      const content = `\`\`\`
name: embedoc
\`\`\``;
      const result = parseInlineContent(content, 'yaml');
      expect(result).toEqual({ name: 'embedoc' });
    });

    it('should handle content without code fences', () => {
      const content = `name: embedoc`;
      const result = parseInlineContent(content, 'yaml');
      expect(result).toEqual({ name: 'embedoc' });
    });

    it('should not strip code fences when disabled', () => {
      const content = `\`\`\`yaml
name: embedoc
\`\`\``;
      // When stripCodeFences is false, the backticks remain and YAML parsing fails or returns unexpected result
      // Since the content starts with ```, YAML will parse it differently
      const result = parseInlineContent(content, 'text', { stripCodeFences: false });
      expect(result).toContain('```yaml');
    });

    it('should use custom strip patterns', () => {
      const content = `<!-- START -->
name: embedoc
<!-- END -->`;
      const result = parseInlineContent(content, 'yaml', {
        stripCodeFences: true,
        stripPatterns: ['^<!--\\s*START\\s*-->\\s*\\n?', '\\n?<!--\\s*END\\s*-->\\s*$'],
      });
      expect(result).toEqual({ name: 'embedoc' });
    });
  });

  describe('yaml format', () => {
    it('should parse YAML object', () => {
      const content = `
name: embedoc
version: 1.0.0
`;
      const result = parseInlineContent(content, 'yaml');
      expect(result).toEqual({ name: 'embedoc', version: '1.0.0' });
    });

    it('should parse YAML array', () => {
      const content = `
- first
- second
- third
`;
      const result = parseInlineContent(content, 'yaml');
      expect(result).toEqual(['first', 'second', 'third']);
    });

    it('should parse nested YAML', () => {
      const content = `
author:
  name: Jane
  email: jane@example.com
`;
      const result = parseInlineContent(content, 'yaml') as Record<string, unknown>;
      expect(result.author).toEqual({ name: 'Jane', email: 'jane@example.com' });
    });

    it('should handle empty YAML', () => {
      expect(parseInlineContent('', 'yaml')).toEqual({});
    });
  });

  describe('json format', () => {
    it('should parse JSON object', () => {
      const content = '{"name": "embedoc", "version": "1.0.0"}';
      const result = parseInlineContent(content, 'json');
      expect(result).toEqual({ name: 'embedoc', version: '1.0.0' });
    });

    it('should parse JSON array', () => {
      const content = '["first", "second", "third"]';
      const result = parseInlineContent(content, 'json');
      expect(result).toEqual(['first', 'second', 'third']);
    });

    it('should handle empty JSON', () => {
      expect(parseInlineContent('', 'json')).toEqual({});
    });
  });

  describe('csv format', () => {
    it('should parse CSV with headers', () => {
      const content = `name,age,role
Alice,25,admin
Bob,30,user`;
      const result = parseInlineContent(content, 'csv');
      expect(result).toEqual([
        { name: 'Alice', age: '25', role: 'admin' },
        { name: 'Bob', age: '30', role: 'user' },
      ]);
    });

    it('should handle empty CSV', () => {
      expect(parseInlineContent('', 'csv')).toEqual([]);
    });
  });

  describe('table format', () => {
    it('should parse Markdown table', () => {
      const content = `| Name | Age | Role |
|------|-----|------|
| Alice | 25 | admin |
| Bob | 30 | user |`;
      const result = parseInlineContent(content, 'table');
      expect(result).toEqual([
        { Name: 'Alice', Age: '25', Role: 'admin' },
        { Name: 'Bob', Age: '30', Role: 'user' },
      ]);
    });
  });

  describe('text format', () => {
    it('should return trimmed text', () => {
      const content = '  simple text value  ';
      const result = parseInlineContent(content, 'text');
      expect(result).toBe('simple text value');
    });
  });
});

describe('InlineDatasource', () => {
  it('should create datasource with object data', () => {
    const ds = new InlineDatasource(
      { name: 'test', version: '1.0' },
      'yaml',
      '/path/to/doc.md',
      10,
      15,
      50
    );

    expect(ds.type).toBe('inline');
    expect(ds.format).toBe('yaml');
    expect(ds.isObjectType()).toBe(true);
  });

  it('should create datasource with array data', () => {
    const ds = new InlineDatasource(
      [{ id: 1 }, { id: 2 }],
      'yaml',
      '/path/to/doc.md',
      10,
      15,
      50
    );

    expect(ds.isObjectType()).toBe(false);
  });

  it('should get value at dot-path', async () => {
    const ds = new InlineDatasource(
      { author: { name: 'Jane', email: 'jane@example.com' } },
      'yaml',
      '/path/to/doc.md',
      10,
      15,
      50
    );

    expect(await ds.get('author.name')).toBe('Jane');
    expect(await ds.get('author.email')).toBe('jane@example.com');
  });

  it('should return all data via getAll', async () => {
    const ds = new InlineDatasource(
      [{ id: 1 }, { id: 2 }],
      'yaml',
      '/path/to/doc.md',
      10,
      15,
      50
    );

    const all = await ds.getAll();
    expect(all).toHaveLength(2);
  });
});

describe('buildInlineDatasources', () => {
  it('should build datasource from single YAML block', () => {
    const parsed: ParsedInlineData[] = [
      {
        name: 'project',
        format: 'yaml',
        content: 'name: embedoc\nversion: 1.0.0',
        startLine: 5,
        endLine: 8,
        byteSize: 30,
      },
    ];

    const datasources = buildInlineDatasources(parsed, '/doc.md');

    expect(datasources.has('project')).toBe(true);
    const ds = datasources.get('project')!;
    expect(ds.data).toEqual({ name: 'embedoc', version: '1.0.0' });
  });

  it('should build datasource from dot-path definitions', () => {
    const parsed: ParsedInlineData[] = [
      {
        name: 'project.name',
        format: 'text',
        content: 'embedoc',
        startLine: 5,
        endLine: 5,
        byteSize: 8,
      },
      {
        name: 'project.version',
        format: 'text',
        content: '1.0.0',
        startLine: 10,
        endLine: 10,
        byteSize: 5,
      },
      {
        name: 'project.author.name',
        format: 'text',
        content: 'Jane',
        startLine: 15,
        endLine: 15,
        byteSize: 4,
      },
    ];

    const datasources = buildInlineDatasources(parsed, '/doc.md');

    expect(datasources.has('project')).toBe(true);
    const ds = datasources.get('project')!;
    expect(ds.data).toEqual({
      name: 'embedoc',
      version: '1.0.0',
      author: { name: 'Jane' },
    });
  });

  it('should merge dot-path definitions into YAML block', () => {
    const parsed: ParsedInlineData[] = [
      {
        name: 'config',
        format: 'yaml',
        content: 'api:\n  version: v1\n  timeout: 30',
        startLine: 5,
        endLine: 8,
        byteSize: 35,
      },
      {
        name: 'config.api.retries',
        format: 'text',
        content: '3',
        startLine: 15,
        endLine: 15,
        byteSize: 1,
      },
      {
        name: 'config.debug',
        format: 'text',
        content: 'true',
        startLine: 20,
        endLine: 20,
        byteSize: 4,
      },
    ];

    const datasources = buildInlineDatasources(parsed, '/doc.md');
    const ds = datasources.get('config')!;

    expect(ds.data).toEqual({
      api: { version: 'v1', timeout: 30, retries: '3' },
      debug: 'true',
    });
  });

  it('should throw error when size limit exceeded', () => {
    const parsed: ParsedInlineData[] = [
      {
        name: 'huge',
        format: 'yaml',
        content: 'x'.repeat(20000),
        startLine: 5,
        endLine: 100,
        byteSize: 20000,
      },
    ];

    expect(() => buildInlineDatasources(parsed, '/doc.md', { maxBytes: 10000 })).toThrow(
      /exceeds max size/
    );
  });

  it('should throw error for disallowed format', () => {
    const parsed: ParsedInlineData[] = [
      {
        name: 'data',
        format: 'csv',
        content: 'a,b\n1,2',
        startLine: 5,
        endLine: 7,
        byteSize: 10,
      },
    ];

    expect(() =>
      buildInlineDatasources(parsed, '/doc.md', { allowedFormats: ['yaml', 'json'] })
    ).toThrow(/disallowed format/);
  });

  it('should track location for root definition', () => {
    const parsed: ParsedInlineData[] = [
      {
        name: 'project',
        format: 'yaml',
        content: 'name: embedoc\nversion: 1.0.0',
        startLine: 5,
        endLine: 8,
        byteSize: 30,
      },
    ];

    const datasources = buildInlineDatasources(parsed, '/path/to/doc.md');
    const ds = datasources.get('project')!;

    // Check getMeta for root
    const meta = ds.getMeta('');
    expect(meta).not.toBeNull();
    expect(meta!.propertyPath).toBe('');
    expect(meta!.startLine).toBe(5);
    expect(meta!.endLine).toBe(8);
    expect(meta!.contentStartLine).toBe(6);
    expect(meta!.contentEndLine).toBe(7);
    expect(meta!.format).toBe('yaml');
    expect(meta!.absolutePath).toBe('/path/to/doc.md');
  });

  it('should track locations for distributed definitions', () => {
    const parsed: ParsedInlineData[] = [
      {
        name: 'project.name',
        format: 'text',
        content: 'embedoc',
        startLine: 5,
        endLine: 5,
        byteSize: 8,
      },
      {
        name: 'project.version',
        format: 'text',
        content: '1.0.0',
        startLine: 10,
        endLine: 10,
        byteSize: 5,
      },
      {
        name: 'project.author.name',
        format: 'text',
        content: 'Jane',
        startLine: 15,
        endLine: 15,
        byteSize: 4,
      },
    ];

    const datasources = buildInlineDatasources(parsed, '/path/to/doc.md');
    const ds = datasources.get('project')!;

    // No root definition
    expect(ds.getMeta('')).toBeNull();

    // Check individual properties
    const nameMeta = ds.getMeta('name');
    expect(nameMeta).not.toBeNull();
    expect(nameMeta!.propertyPath).toBe('name');
    expect(nameMeta!.startLine).toBe(5);

    const versionMeta = ds.getMeta('version');
    expect(versionMeta).not.toBeNull();
    expect(versionMeta!.startLine).toBe(10);

    const authorMeta = ds.getMeta('author.name');
    expect(authorMeta).not.toBeNull();
    expect(authorMeta!.startLine).toBe(15);

    // Non-existent path
    expect(ds.getMeta('nonexistent')).toBeNull();
  });

  it('should return all locations sorted by propertyPath', () => {
    const parsed: ParsedInlineData[] = [
      {
        name: 'config',
        format: 'yaml',
        content: 'key: value',
        startLine: 1,
        endLine: 3,
        byteSize: 10,
      },
      {
        name: 'config.zebra',
        format: 'text',
        content: 'z',
        startLine: 10,
        endLine: 10,
        byteSize: 1,
      },
      {
        name: 'config.alpha.name',
        format: 'text',
        content: 'a',
        startLine: 5,
        endLine: 5,
        byteSize: 1,
      },
      {
        name: 'config.alpha.value',
        format: 'text',
        content: 'b',
        startLine: 7,
        endLine: 7,
        byteSize: 1,
      },
    ];

    const datasources = buildInlineDatasources(parsed, '/doc.md');
    const ds = datasources.get('config')!;

    const allMeta = ds.getAllMeta();
    expect(allMeta).toHaveLength(4);

    // Should be sorted: '' (root), 'alpha.name', 'alpha.value', 'zebra'
    expect(allMeta[0]!.propertyPath).toBe('');
    expect(allMeta[1]!.propertyPath).toBe('alpha.name');
    expect(allMeta[2]!.propertyPath).toBe('alpha.value');
    expect(allMeta[3]!.propertyPath).toBe('zebra');
  });

  it('should calculate relativePath correctly', () => {
    const parsed: ParsedInlineData[] = [
      {
        name: 'code',
        format: 'text',
        content: 'const x = 1;',
        startLine: 10,
        endLine: 12,
        byteSize: 12,
      },
    ];

    const datasources = buildInlineDatasources(parsed, '/project/src/feature.md');
    const ds = datasources.get('code')!;

    // Without targetDocPath
    const meta1 = ds.getMeta('');
    expect(meta1!.relativePath).toBe('/project/src/feature.md');

    // With targetDocPath in same directory
    const meta2 = ds.getMeta('', '/project/src/other.md');
    expect(meta2!.relativePath).toBe('./feature.md');

    // With targetDocPath in different directory
    const meta3 = ds.getMeta('', '/project/docs/api.md');
    expect(meta3!.relativePath).toBe('../src/feature.md');

    // With targetDocPath in parent directory
    const meta4 = ds.getMeta('', '/project/readme.md');
    expect(meta4!.relativePath).toBe('./src/feature.md');
  });
});

describe('custom inline format parsers', () => {
  it('should use custom format parser in parseInlineContent', () => {
    const customFormats = {
      ini: (content: string) => {
        const result: Record<string, string> = {};
        for (const line of content.split('\n')) {
          const [key, ...valueParts] = line.split('=');
          if (key && valueParts.length > 0) {
            result[key.trim()] = valueParts.join('=').trim();
          }
        }
        return result;
      },
    };

    const data = parseInlineContent(
      'host=localhost\nport=5432',
      'ini',
      {},
      customFormats
    );
    expect(data).toEqual({ host: 'localhost', port: '5432' });
  });

  it('should fall back to text for unknown format without custom parser', () => {
    const result = parseInlineContent('some content', 'unknown_fmt');
    expect(result).toBe('some content');
  });

  it('should pass custom formats through buildInlineDatasources', () => {
    const customFormats = {
      kv: (content: string) => {
        const result: Record<string, string> = {};
        for (const line of content.split('\n')) {
          const match = line.match(/^(\w+):\s*(.*)$/);
          if (match) {
            result[match[1]!] = match[2]!;
          }
        }
        return result;
      },
    };

    const parsedData = [
      {
        name: 'settings',
        format: 'kv' as 'yaml' | 'json' | 'js' | 'csv' | 'table' | 'text',
        content: 'theme: dark\nlang: en',
        startLine: 1,
        endLine: 3,
        byteSize: 20,
      },
    ];

    const config = {
      allowedFormats: ['yaml', 'json'],
    };

    const datasources = buildInlineDatasources(
      parsedData,
      '/test/doc.md',
      config,
      customFormats
    );

    expect(datasources.size).toBe(1);
    const ds = datasources.get('settings')!;
    expect(ds.data).toEqual({ theme: 'dark', lang: 'en' });
  });
});


describe('what an inline block may run and reach', () => {
  const block = (name: string, format: ParsedInlineData['format'], content: string): ParsedInlineData => ({
    name,
    format,
    content,
    startLine: 1,
    endLine: 3,
    byteSize: Buffer.byteLength(content),
  });
  const probe = globalThis as { __embedocProbe?: string };

  it('does not run a js block unless the configuration allows js', () => {
    delete probe.__embedocProbe;
    expect(() =>
      buildInlineDatasources([block('d', 'js', '(globalThis.__embedocProbe = "ran", {a: 1})')], '/doc.md')
    ).toThrow('uses disallowed format "js"');
    expect(probe.__embedocProbe).toBeUndefined();

    const allowed = buildInlineDatasources(
      [block('d', 'js', '({a: 1})')],
      '/doc.md',
      { allowedFormats: ['yaml', 'js'] }
    );
    expect(allowed.get('d')?.data).toEqual({ a: 1 });
  });

  it('builds no inline datasource when inline datasources are disabled', () => {
    delete probe.__embedocProbe;
    const datasources = buildInlineDatasources(
      [block('d', 'js', '(globalThis.__embedocProbe = "ran", {a: 1})'), block('e', 'yaml', 'a: 1')],
      '/doc.md',
      { enabled: false, allowedFormats: ['yaml', 'js'] }
    );
    expect(datasources.size).toBe(0);
    expect(probe.__embedocProbe).toBeUndefined();
  });

  it('rejects a path through __proto__, constructor or prototype and leaves Object.prototype alone', () => {
    for (const name of ['x.constructor.prototype.polluted', 'x.__proto__.polluted', 'x.a.prototype']) {
      expect(() => buildInlineDatasources([block(name, 'text', '1')], '/doc.md')).toThrow('Reserved name');
    }
    expect(() => setDotPath({}, '__proto__', 1)).toThrow('Reserved name');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('takes only own properties of the custom formats as formats', () => {
    expect(() =>
      buildInlineDatasources([block('d', 'toString' as ParsedInlineData['format'], 'x')], '/doc.md', {}, {})
    ).toThrow('uses disallowed format "toString"');
    expect(parseInlineContent('x', 'toString', {}, {})).toBe('x');
  });
});

describe('quoting and escaping in inline CSV and tables', () => {
  it('reads a quoted CSV value with a comma, a quote and a line break as one value', () => {
    expect(parseInlineContent('name,note\n"Doe, Jane","a ""b""\nc"', 'csv')).toEqual([
      { name: 'Doe, Jane', note: 'a "b"\nc' },
    ]);
  });

  it('accepts short and long rows and quotes inside an unquoted value', () => {
    expect(parseInlineContent('a, b\r\n1\r\n2,3,4\n\n   \nsay "hi" now,5', 'csv')).toEqual([
      { a: '1', b: '' },
      { a: '2', b: '3' },
      { a: 'say "hi" now', b: '5' },
    ]);
  });

  it('keeps a row of empty values', () => {
    expect(parseInlineContent('a,b\n,', 'csv')).toEqual([{ a: '', b: '' }]);
  });

  it('rejects a quote that is not closed', () => {
    expect(() => parseInlineContent('a,b\n"1,2', 'csv')).toThrow(/quote/i);
  });

  it('reads \\| in a table as a | of the cell', () => {
    expect(parseInlineContent('| a \\| b | c |\n|---|---|\n| x \\| y | z |', 'table')).toEqual([
      { 'a | b': 'x | y', c: 'z' },
    ]);
  });
});
