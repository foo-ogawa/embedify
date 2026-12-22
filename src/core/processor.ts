/**
 * Replacement Processor
 * Replace marker-enclosed blocks with embed execution results
 */

import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { globFiles } from '../utils/glob.js';
import type {
  EmbedocConfig,
  EmbedDefinition,
  EmbedContext,
  Datasource,
  ProcessResult,
  BuildResult,
  TargetConfig,
  InlineFormatParser,
} from '../types/index.js';
import {
  scanMarkers,
  parseFrontmatter,
  getCommentStyle,
  scanInlineDataMarkers,
  isMarkdownFile,
} from './parser.js';
import type { StartMarker } from './parser.js';
import { createMarkdownHelper } from '../helpers/markdown.js';
import { buildInlineDatasources, resolveDotPath, InlineDatasource } from './inline-datasource.js';

/**
 * Resolve variables with support for inline datasources
 * Supports ${frontmatter.key}, ${datasourceName.path.to.value}
 */
function resolveVariablesWithInline(
  params: Record<string, string>,
  frontmatter: Record<string, unknown>,
  inlineDatasources: Map<string, InlineDatasource>
): Record<string, string> {
  const result: Record<string, string> = {};

  for (const [key, value] of Object.entries(params)) {
    result[key] = value.replace(/\$\{(\w+(?:\.\w+|\[\d+\])*)\}/g, (_, path: string) => {
      const parts = path.split('.');
      const rootName = parts[0];
      if (!rootName) return '';
      
      // Check inline datasources first
      const inlineDs = inlineDatasources.get(rootName);
      if (inlineDs) {
        const subPath = parts.slice(1).join('.');
        if (subPath) {
          const resolved = resolveDotPath(inlineDs.data, subPath);
          return resolved !== null && resolved !== undefined ? String(resolved) : '';
        }
        // If no subpath, return stringified value
        const data = inlineDs.data;
        return data !== null && data !== undefined ? String(data) : '';
      }

      // Fall back to frontmatter
      let current: unknown = frontmatter;
      for (const part of parts) {
        if (current === null || current === undefined) {
          return '';
        }
        if (typeof current === 'object') {
          current = (current as Record<string, unknown>)[part];
        } else {
          return '';
        }
      }

      return current !== null && current !== undefined ? String(current) : '';
    });
  }

  return result;
}

/**
 * The first start marker of `before` that `after` does not repeat, comparing
 * line endings as LF and each occurrence once.
 */
function lostStartMarker(before: StartMarker[], after: StartMarker[]): StartMarker | undefined {
  const lf = (marker: StartMarker) => marker.text.replace(/\r\n/g, '\n');
  const remaining = after.map(lf);
  return before.find((marker) => {
    const at = remaining.indexOf(lf(marker));
    if (at === -1) return true;
    remaining.splice(at, 1);
    return false;
  });
}

/**
 * Process a single file
 */
export async function processFile(
  filePath: string,
  content: string,
  targetConfig: TargetConfig,
  embeds: Record<string, EmbedDefinition>,
  datasources: Record<string, Datasource>,
  config: EmbedocConfig,
  dryRun = false,
  customInlineFormats?: Record<string, InlineFormatParser>
): Promise<ProcessResult> {
  const result: ProcessResult = {
    filePath,
    success: true,
    markersUpdated: 0,
    changed: false,
  };

  try {
    // Get comment style
    const commentStyle = getCommentStyle(
      targetConfig.comment_style,
      config.comment_styles
    );

    // Parse frontmatter
    const { data: frontmatter, content: bodyContent, raw: frontmatterRaw } =
      parseFrontmatter(content);

    // Calculate frontmatter line offset for accurate line numbers
    const frontmatterLineOffset = frontmatterRaw ? frontmatterRaw.split('\n').length - 1 : 0;

    // In Markdown, markers inside fenced code blocks are example code
    const parseOptions = { markdown: isMarkdownFile(filePath) };

    // Parse inline data markers and embed markers
    const scan = scanMarkers(bodyContent, commentStyle, parseOptions);
    const { markers, quotedStarts, unterminated } = scan;
    const { data: inlineDataMarkers, unterminated: unterminatedData } =
      scanInlineDataMarkers(bodyContent, commentStyle, scan);
    const lineOf = (index: number) =>
      frontmatterLineOffset + bodyContent.slice(0, index).split('\n').length;

    // Checked before the data is read: such a block holds text that is not its data
    const open = [...unterminatedData, ...unterminated].sort((a, b) => a.index - b.index);
    if (open.length > 0) {
      const where = open.map((m) => `"${m.text}" at ${filePath}:${lineOf(m.index)}`);
      throw new Error(`Marker without an end marker: ${where.join(', ')}`);
    }
    
    // Adjust line numbers for frontmatter offset
    for (const marker of inlineDataMarkers) {
      marker.startLine += frontmatterLineOffset;
      marker.endLine += frontmatterLineOffset;
    }
    
    // Build inline datasources
    const inlineDatasources = buildInlineDatasources(
      inlineDataMarkers,
      filePath,
      config.inline_datasource,
      customInlineFormats
    );

    // Merge inline datasources with external (inline takes precedence)
    const mergedDatasources: Record<string, Datasource> = { ...datasources };
    for (const [name, ds] of inlineDatasources) {
      if (Object.hasOwn(mergedDatasources, name)) {
        const policy = config.inline_datasource?.conflictPolicy ?? 'warn';
        if (policy === 'error') {
          throw new Error(
            `Inline datasource "${name}" conflicts with external datasource (conflict_policy: error)`
          );
        } else if (policy === 'prefer_external') {
          continue; // Skip inline, use external
        } else {
          console.warn(
            `Warning: Inline datasource "${name}" overrides external datasource in ${filePath}`
          );
        }
      }
      mergedDatasources[name] = ds;
    }

    if (markers.length === 0 && inlineDataMarkers.length === 0) {
      return result;
    }

    // Create helpers
    const markdownHelper = createMarkdownHelper();

    // A marker without a renderer fails the file: skipping it would keep its
    // old content and still report success.
    const unknown = markers.filter((m) => !embeds[m.templateName]);
    if (unknown.length > 0) {
      const where = unknown.map((m) => `"${m.templateName}" at ${filePath}:${lineOf(m.startIndex)}`);
      throw new Error(`Unknown embed ${where.join(', ')} (no renderer has this name)`);
    }

    const lineEnding = config.output?.line_ending ?? 'lf';
    // Line ending of the blocks written: CRLF when configured, otherwise the document's
    const eol = lineEnding === 'crlf' ? '\r\n' : (/\r?\n/.exec(content)?.[0] ?? '\n');

    // Replace from end to start (to preserve indices)
    let processedContent = bodyContent;
    const sortedMarkers = [...markers].sort((a, b) => b.startIndex - a.startIndex);

    for (const marker of sortedMarkers) {
      const embed = embeds[marker.templateName]!;

      // Resolve parameter variables (including inline datasources)
      const resolvedParams = resolveVariablesWithInline(
        marker.params,
        frontmatter,
        inlineDatasources
      );

      // Create context (include existingContent for error recovery)
      const ctx: EmbedContext = {
        params: resolvedParams,
        frontmatter,
        datasources: mergedDatasources,
        markdown: markdownHelper,
        filePath,
        existingContent: marker.existingContent,
      };

      // Execute embed
      const embedResult = await embed.render(ctx);

      // If content is null or undefined, keep existing content (skip update)
      if (embedResult.content === null || embedResult.content === undefined) {
        continue;
      }

      // Check for inline mode (no newlines around content)
      const isInline = marker.params['inline'] === 'true';

      // Replace content
      const output = embedResult.content.replace(/\r?\n/g, eol);
      const newContent = isInline
        ? marker.startMarkerLine + output + marker.endMarkerLine
        : marker.startMarkerLine + eol + output + eol + marker.endMarkerLine;

      // The content is written verbatim: it must read back as this one block.
      // An end marker or an unclosed code fence in it would end the block
      // elsewhere on the next build.
      const reread = scanMarkers(newContent, commentStyle, parseOptions);
      const block = reread.markers[0];
      if (reread.markers.length !== 1 || block!.endIndex !== newContent.length) {
        throw new Error(
          `Output of embed "${marker.templateName}" at ${filePath}:${lineOf(marker.startIndex)} contains ` +
            `marker syntax that ends its block early (an end marker or an unclosed code fence)`
        );
      }

      // A start marker in the old content that the output does not repeat is
      // likely the next block, taken in because this block's end marker is missing.
      const lost = lostStartMarker(quotedStarts.get(marker)!, reread.quotedStarts.get(block!)!);
      if (lost) {
        throw new Error(
          `Block "${marker.templateName}" at ${filePath}:${lineOf(marker.startIndex)} would remove the start ` +
            `marker "${lost.text}" at line ${lineOf(lost.index)}: the block's end marker may be missing. ` +
            `If that marker is only text of the block, empty the block and build again.`
        );
      }

      processedContent =
        processedContent.slice(0, marker.startIndex) +
        newContent +
        processedContent.slice(marker.endIndex);

      result.markersUpdated++;
    }

    // Prepend frontmatter
    const finalContent = frontmatterRaw + processedContent;

    const outputContent =
      lineEnding === 'crlf' ? finalContent.replace(/\r?\n/g, '\r\n') : finalContent;

    // Check if changed
    if (outputContent !== content) {
      result.changed = true;

      if (!dryRun) {
        // Write to file
        await writeFile(filePath, outputContent, {
          encoding: config.output?.encoding ?? 'utf-8',
        });
        result.written = outputContent;
      }
    }

    // Cleanup inline datasources
    for (const ds of inlineDatasources.values()) {
      await ds.close();
    }
  } catch (error) {
    result.success = false;
    result.error = error instanceof Error ? error : new Error(String(error));
  }

  return result;
}

/**
 * Files of a target: its pattern, minus its exclude patterns.
 * The one place that decides which files a target covers.
 */
export async function getTargetFiles(
  targetConfig: TargetConfig
): Promise<string[]> {
  return globFiles(targetConfig.pattern, { ignore: targetConfig.exclude ?? [] });
}

/**
 * Process all target files
 */
export async function build(
  config: EmbedocConfig,
  embeds: Record<string, EmbedDefinition>,
  datasources: Record<string, Datasource>,
  options: {
    dryRun?: boolean;
    verbose?: boolean;
    specificFiles?: string[];
    customInlineFormats?: Record<string, InlineFormatParser>;
  } = {}
): Promise<BuildResult> {
  const startTime = Date.now();
  const results: ProcessResult[] = [];

  // Specific files narrow the build to those of the target files that were named.
  const specific =
    options.specificFiles && options.specificFiles.length > 0
      ? new Map(options.specificFiles.map((f) => [resolve(f), f]))
      : null;
  const unmatched = new Set(specific?.keys());

  for (const targetConfig of config.targets) {
    let files = await getTargetFiles(targetConfig);
    if (specific) {
      files = files.filter((f) => specific.has(resolve(f)));
      for (const f of files) unmatched.delete(resolve(f));
    }

    // Process each file
    for (const filePath of files) {
      if (options.verbose) {
        console.log(`Processing: ${filePath}`);
      }

      try {
        const bytes = await readFile(filePath);
        const content = bytes.toString('utf-8');
        // Writing back what other bytes decode to would replace characters
        if (bytes.includes('@embedoc') && !Buffer.from(content, 'utf-8').equals(bytes)) {
          throw new Error('The file is not valid UTF-8 and is not updated. Save it as UTF-8 and build again.');
        }
        const result = await processFile(
          filePath,
          content,
          targetConfig,
          embeds,
          datasources,
          config,
          options.dryRun,
          options.customInlineFormats
        );

        results.push(result);

        if (options.verbose && result.markersUpdated > 0) {
          console.log(
            `  Updated ${result.markersUpdated} marker(s)${result.changed ? ' (changed)' : ' (no changes)'}`
          );
        }
      } catch (error) {
        results.push({
          filePath,
          success: false,
          markersUpdated: 0,
          changed: false,
          error: error instanceof Error ? error : new Error(String(error)),
        });

        if (options.verbose) {
          console.error(`  Error: ${error}`);
        }
      }
    }
  }

  for (const path of unmatched) {
    results.push({
      filePath: specific!.get(path)!,
      success: false,
      markersUpdated: 0,
      changed: false,
      error: new Error('Not a file of any target (check the path and the pattern and exclude of targets)'),
    });
  }

  const duration = Date.now() - startTime;

  return {
    totalFiles: results.length,
    successFiles: results.filter((r) => r.success).length,
    failedFiles: results.filter((r) => !r.success).length,
    totalMarkersUpdated: results.reduce((sum, r) => sum + r.markersUpdated, 0),
    results,
    duration,
  };
}
