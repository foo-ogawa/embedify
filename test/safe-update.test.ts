/**
 * A build updates only the blocks the document defines, and fails a file it
 * cannot update safely, leaving it unwritten.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, processFile } from '../src/core/processor.js';
import {
  DEFAULT_COMMENT_STYLES,
  parseAttributes,
  parseInlineDataMarkers,
  parseMarkers,
} from '../src/core/parser.js';
import type { EmbedDefinition, EmbedocConfig, TargetConfig } from '../src/types/index.js';

const html = DEFAULT_COMMENT_STYLES['html']!;
const md = { markdown: true };
const target: TargetConfig = { pattern: '**/*.md', comment_style: 'html' };
const START = '<!--@embedoc:hello-->';
const END = '<!--@embedoc:end-->';

const embeds: Record<string, EmbedDefinition> = {
  hello: { async render() { return { content: 'hello' }; } },
  lines: { async render() { return { content: 'one\ntwo' }; } },
  quote: { async render() { return { content: `Write ${START} to open a block.` }; } },
  keep: { async render() { return { content: null }; } },
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'embedoc-safe-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true });
});

async function run(text: string, output?: EmbedocConfig['output']) {
  const file = join(dir, 'doc.md');
  await writeFile(file, text);
  const config: EmbedocConfig = { version: '1.0', targets: [target], output };
  const result = await processFile(file, text, target, embeds, {}, config);
  return { result, written: await readFile(file, 'utf-8') };
}

describe('a block whose end marker was forgotten', () => {
  it('fails the file instead of taking the next block\'s end marker', async () => {
    const text = `${START}\nold\n\nWritten by hand.\n\n${START}\nold\n${END}\n`;
    const { result, written } = await run(text);
    expect(result.success).toBe(false);
    expect(result.error?.message).toContain(`${join(dir, 'doc.md')}:1`);
    expect(result.error?.message).toContain(START);
    expect(written).toBe(text);
  });

  it('counts each quoted start marker: the output must keep as many as the block had', async () => {
    const text = `<!--@embedoc:quote-->\n${START} and ${START}\n${END}\n`;
    const { result, written } = await run(text);
    expect(result.success).toBe(false);
    expect(written).toBe(text);
  });
});

describe('generated text that quotes a start marker', () => {
  it('is updated when the output quotes the same marker again', async () => {
    const text = `<!--@embedoc:quote-->\nOld. Write ${START} to open a block.\n${END}\n`;
    const { result, written } = await run(text);
    expect(result.error).toBeUndefined();
    expect(written).toBe(`<!--@embedoc:quote-->\nWrite ${START} to open a block.\n${END}\n`);
  });

  it('compares a quoted marker that spans CRLF lines', async () => {
    const quoted = '<!--@embedoc:hello\n  a="1"\n-->';
    const text = `<!--@embedoc:again-->\n${quoted}\n${END}\n`.replace(/\n/g, '\r\n');
    const file = join(dir, 'doc.md');
    await writeFile(file, text);
    const again = { again: { render: async () => ({ content: quoted }) } };
    const result = await processFile(file, text, target, again, {}, { version: '1.0', targets: [target] });
    expect(result.error).toBeUndefined();
    expect(await readFile(file, 'utf-8')).toBe(text);
  });

  it('is updated when the quote is in inline code in a table cell and the new output drops it', async () => {
    const text = `<!--@embedoc:hello-->\n| a | Parsed from \`${START}\` |\n${END}\n`;
    const { result, written } = await run(text);
    expect(result.error).toBeUndefined();
    expect(written).toBe(`${START}\nhello\n${END}\n`);
  });

  it('is left alone when the renderer keeps the content', async () => {
    const text = `<!--@embedoc:keep-->\nWrite ${START} to open a block.\n${END}\n`;
    const { result, written } = await run(text);
    expect(result.error).toBeUndefined();
    expect(written).toBe(text);
  });
});

describe('a marker inside inline code', () => {
  const real = `${START}\nhello\n${END}\n`;
  const cases: [string, string][] = [
    ['a quoted start marker', `Use \`${START}\` to open a block.\n\n${real}`],
    ['a quoted end marker inside a block', `${START}\n\`${END}\`\n${END}\n`],
    ['a span opened by two backticks', `\`\` a \` ${START} \`\` text\n\n${real}`],
    ['after a span that holds a backslash', `Escape with \`\\\` and write \`${START}\` to start.\n\n${real}`],
    ['after a span that holds a comment opener', `\`<!--\` opens, \`${START}\` starts.\n\n${real}`],
    ['in a table cell', `| marker | \`${START}\` |\n\n${real}`],
  ];
  for (const [name, text] of cases) {
    it(`is not a marker: ${name}`, async () => {
      const { result, written } = await run(text);
      expect(result.error).toBeUndefined();
      expect(result.markersUpdated).toBe(1);
      expect(written).toBe(text.replace(`${START}\n\`${END}\`\n${END}`, `${START}\nhello\n${END}`));
    });
  }

  it('is not a data marker', () => {
    const text = `A block is \`<!--@embedoc-data:x format="json"-->\` {} \`<!--@embedoc-data:end-->\`.\n`;
    expect(parseInlineDataMarkers(text, html, md)).toEqual([]);
    expect(parseInlineDataMarkers(text, html)).toHaveLength(1);
  });

  const markers: [string, string][] = [
    ['a backtick left open on an earlier line', 'a ` b\n<!--@embedoc:hello-->x<!--@embedoc:end--> `'],
    ['a backtick inside a comment', '<!-- ` --> <!--@embedoc:hello-->x<!--@embedoc:end--> `'],
    ['an escaped backtick', '\\` <!--@embedoc:hello-->x<!--@embedoc:end--> `'],
    ['backticks in two table cells', '| ` | <!--@embedoc:hello-->x<!--@embedoc:end--> | ` |'],
    ['backtick runs of different lengths', '`` <!--@embedoc:hello-->x<!--@embedoc:end--> `'],
  ];
  for (const [name, text] of markers) {
    it(`does not hide a marker: ${name}`, () => {
      expect(parseMarkers(text, html, md).map((m) => m.existingContent)).toEqual(['x']);
    });
  }
});

describe('a start marker without an end marker', () => {
  it('fails the file, which is not written', async () => {
    const text = `---\ntitle: A\n---\n\n${START}\nold\n${END}\n\n${START}\n`;
    const { result, written } = await run(text);
    expect(result.success).toBe(false);
    expect(result.error?.message).toContain(`${join(dir, 'doc.md')}:9`);
    expect(written).toBe(text);
  });

  it('is accepted in a code fence, in inline code and inside a block', async () => {
    const text = [
      '```', START, '```',
      `\`${START}\``,
      '<!--@embedoc:quote-->', `Write ${START} to open a block.`, END, '',
    ].join('\n');
    const { result } = await run(text);
    expect(result.error).toBeUndefined();
  });

  it('is not returned by parseMarkers', () => {
    expect(parseMarkers(`${START}\n`, html, md)).toEqual([]);
  });
});

describe('a document that is not UTF-8', () => {
  const sjis = Buffer.from([0x82, 0xa0, 0x0a]);

  async function buildBytes(bytes: Buffer) {
    const file = join(dir, 'doc.md');
    await writeFile(file, bytes);
    const config: EmbedocConfig = { version: '1.0', targets: [{ ...target, pattern: `${dir}/*.md` }] };
    const result = await build(config, embeds, {});
    return { result, written: await readFile(file) };
  }

  it('fails when it has markers, and keeps its bytes', async () => {
    const bytes = Buffer.concat([sjis, Buffer.from(`${START}\nold\n${END}\n`)]);
    const { result, written } = await buildBytes(bytes);
    expect(result.failedFiles).toBe(1);
    expect(result.results[0]?.error?.message).toContain('UTF-8');
    expect(written.equals(bytes)).toBe(true);
  });

  it('is left alone when it has no marker', async () => {
    const { result, written } = await buildBytes(sjis);
    expect(result.failedFiles).toBe(0);
    expect(written.equals(sjis)).toBe(true);
  });
});

describe('line endings', () => {
  const crlf = (text: string) => text.replace(/\n/g, '\r\n');
  const stale = '# T\n\n<!--@embedoc:lines-->\nold\n<!--@embedoc:end-->\n';
  const current = '# T\n\n<!--@embedoc:lines-->\none\ntwo\n<!--@embedoc:end-->\n';

  it('writes the block of a CRLF document in CRLF, and not again on the next build', async () => {
    const { written } = await run(crlf(stale));
    expect(written).toBe(crlf(current));
    expect((await run(written)).result.changed).toBe(false);
  });

  it('with line_ending crlf, does not write a CRLF document that is current', async () => {
    const { result } = await run(crlf(current), { line_ending: 'crlf' });
    expect(result.changed).toBe(false);
  });

  it('with line_ending crlf, converts an LF document once', async () => {
    const { written } = await run(stale, { line_ending: 'crlf' });
    expect(written).toBe(crlf(current));
    expect((await run(written, { line_ending: 'crlf' })).result.changed).toBe(false);
  });

  it('with line_ending lf, follows the line ending of the document', async () => {
    const { written } = await run(crlf(stale), { line_ending: 'lf' });
    expect(written).toBe(crlf(current));
  });
});

describe('marker attributes', () => {
  it('reads a value up to the quote that opened it', () => {
    expect(parseAttributes(`title='He said "hi"' note="it's"`)).toEqual({ title: 'He said "hi"', note: "it's" });
  });

  it('keeps the whole name', () => {
    expect(parseAttributes('data-id="5" a.b="c"')).toEqual({ 'data-id': '5', 'a.b': 'c' });
  });

  for (const attrs of ['id=users', 'id = "users"', 'id="users', 'id="users" extra', `id="users'`]) {
    it(`rejects ${attrs}`, () => {
      expect(() => parseAttributes(attrs)).toThrow('Unreadable attribute');
    });
  }

  it('fails a file with an attribute that cannot be read', async () => {
    const text = `<!--@embedoc:hello id=users-->\nold\n${END}\n`;
    const { result, written } = await run(text);
    expect(result.success).toBe(false);
    expect(result.error?.message).toContain('id=users');
    expect(written).toBe(text);
  });
});

describe('a marker in a line comment style', () => {
  for (const [style, prefix] of [['line', '//'], ['hash', '#'], ['sql', '--']] as const) {
    for (const eol of ['\n', '\r\n']) {
      it(`ends at its line in ${style} style with ${JSON.stringify(eol)}, with or without attributes`, async () => {
        const file = join(dir, 'code.txt');
        const doc = (body: string[]) =>
          [`${prefix}@embedoc:hello`, ...body, `${prefix}@embedoc:end`, ''].join(eol);
        for (const text of [doc(['x = "1"', 'y']), doc([])]) {
          await writeFile(file, text);
          const lineTarget = { pattern: '*.txt', comment_style: style };
          const result = await processFile(file, text, lineTarget, embeds, {}, { version: '1.0', targets: [lineTarget] });
          expect(result.error).toBeUndefined();
          expect(result.markersUpdated).toBe(1);
          expect(await readFile(file, 'utf-8')).toBe(doc(['hello']));
        }
      });
    }
  }

  it('does not take the next line as the attributes of a data marker', () => {
    const text = '#@embedoc-data:x\nkey: "a"\n#@embedoc-data:end\n';
    const [data] = parseInlineDataMarkers(text, DEFAULT_COMMENT_STYLES['hash']!);
    expect(data?.content).toBe('\nkey: "a"\n');
  });
});

describe('a data marker without an end marker', () => {
  const data = (name: string) => `<!--@embedoc-data:${name}-->`;
  const DATA_END = '<!--@embedoc-data:end-->';
  const use = `<!--@embedoc:hello name="\${cfg.name}"-->\nold\n${END}\n`;

  it('fails the file, which is not written', async () => {
    const text = `---\ntitle: A\n---\n\n${data('cfg')}\nname: x\n\n${use}`;
    const { result, written } = await run(text);
    expect(result.success).toBe(false);
    expect(result.error?.message).toContain(`"${data('cfg')}" at ${join(dir, 'doc.md')}:5`);
    expect(written).toBe(text);
  });

  it('does not take the end marker of a later data block', async () => {
    const text = `${data('cfg')}\nname: x\n\n${data('other')}\nk: v\n${DATA_END}\n\n${use}`;
    const { result, written } = await run(text);
    expect(result.success).toBe(false);
    expect(result.error?.message).toContain(`Marker without an end marker: "${data('cfg')}" at ${join(dir, 'doc.md')}:1`);
    expect(result.error?.message).not.toContain(data('other'));
    expect(written).toBe(text);
  });

  it('is accepted in a code fence, in inline code and inside an embed block', async () => {
    const text = [
      '```', data('a'), '```',
      `\`${data('b')}\``,
      data('cfg'), 'name: x', `note: "\`${data('c')}\`"`, DATA_END,
      '<!--@embedoc:keep-->', data('d'), END,
      use,
    ].join('\n');
    const { result } = await run(text);
    expect(result.error).toBeUndefined();
  });
});
