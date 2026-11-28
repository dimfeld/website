// Convert the HTML that export-logseq-notes produced into Markdown for the content database.
//
// The export is mostly nested bullet lists, with code that syntect already highlighted and math
// that KaTeX already rendered. This undoes that: code becomes fenced blocks, math becomes `$…$`
// TeX again, and checkboxes become task list items.
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

export interface ConvertOptions {
  /** Block ids (`<li id="uuid">`) that other pages link to. These are kept as anchors. */
  linkedBlockIds: Set<string>;
}

export interface ConvertResult {
  markdown: string;
  warnings: string[];
}

/** syntect language names that differ from the highlight.js names that the site renderer uses. */
const LANGUAGE_NAMES: Record<string, string> = {
  js: 'javascript',
  ts: 'typescript',
  'shell-unix-generic': 'bash',
  shell: 'bash',
  'source-shell': 'bash',
  terraform: 'hcl',
};

/** Tags kept as raw HTML, because Markdown cannot express them. */
const KEEP_AS_HTML = new Set(['PICTURE', 'VIDEO', 'SVG']);

function hasClass(node: any, className: string) {
  return (
    node.nodeType === 1 &&
    typeof node.getAttribute === 'function' &&
    (node.getAttribute('class') || '').split(/\s+/).includes(className)
  );
}

/** Find the language of a syntect-highlighted block from its `sy-<lang>` class names. */
function detectLanguage(html: string) {
  let counts = new Map<string, number>();
  for (let m of html.matchAll(/class="([^"]*)"/g)) {
    let classes = m[1].split(/\s+/).filter((c) => c.startsWith('sy-'));
    let last = classes.at(-1);
    if (last) {
      let lang = last.slice(3);
      counts.set(lang, (counts.get(lang) ?? 0) + 1);
    }
  }

  let best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!best) {
    return '';
  }
  return LANGUAGE_NAMES[best] ?? best;
}

function fence(code: string, lang: string) {
  let longest = Math.max(
    2,
    ...Array.from(code.matchAll(/`+/g), (m) => m[0].length)
  );
  let marker = '`'.repeat(longest + 1);
  return `\n\n${marker}${lang}\n${code.replace(/\n+$/, '')}\n${marker}\n\n`;
}

function texOf(node: any) {
  let annotation = node.querySelector?.(
    'annotation[encoding="application/x-tex"]'
  );
  return annotation?.textContent?.trim() ?? null;
}

export function logseqHtmlToMarkdown(
  html: string,
  options: ConvertOptions
): ConvertResult {
  let warnings: string[] = [];

  let td = new TurndownService({
    headingStyle: 'atx',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '_',
    strongDelimiter: '**',
    hr: '---',
  });
  td.use(gfm);

  // `$` starts math in the site renderer, so escape it in normal text. Code is not escaped.
  let baseEscape = td.escape.bind(td);
  td.escape = (text: string) =>
    baseEscape(text)
      .replace(/\$/g, '\\$')
      // The renderer allows HTML, so text such as `Box<RawValue>` would become a tag.
      .replace(/</g, '\\<')
      // Underscores inside words never start emphasis, so they need no escape.
      .replace(/(\w)\\_(?=\w)/g, '$1_');

  td.addRule('katexDisplay', {
    filter: (node) => hasClass(node, 'katex-display'),
    replacement: (_content, node) => {
      let tex = texOf(node);
      if (tex == null) {
        warnings.push('Display math without TeX source');
        return '';
      }
      return `\n\n$$\n${tex}\n$$\n\n`;
    },
  });

  td.addRule('katexInline', {
    filter: (node) => hasClass(node, 'katex'),
    replacement: (_content, node) => {
      let tex = texOf(node);
      if (tex == null) {
        warnings.push('Inline math without TeX source');
        return '';
      }
      return `$${tex}$`;
    },
  });

  td.addRule('syntectCode', {
    filter: (node) => node.nodeName === 'PRE',
    replacement: (_content, node: any) => {
      let lang = detectLanguage(node.innerHTML);
      return fence(node.textContent ?? '', lang);
    },
  });

  // A raw HTML block in Markdown ends at the first blank line, so kept HTML must not have one.
  td.addRule('keepHtml', {
    filter: (node: any) => KEEP_AS_HTML.has(node.nodeName),
    replacement: (_content, node: any) =>
      `\n\n${node.outerHTML.replace(/\n\s*\n/g, '\n')}\n\n`,
  });

  // Code next to an image. The wrapper stays HTML; the blank lines around the children make
  // them Markdown again, so the code becomes a normal fenced block.
  td.addRule('codeAndImage', {
    filter: (node) => hasClass(node, 'code-and-image'),
    replacement: (content) =>
      `\n\n<div class="code-and-image">\n\n${content.trim()}\n\n</div>\n\n`,
  });

  td.addRule('noteAside', {
    filter: (node) => node.nodeName === 'ASIDE',
    replacement: (content, node: any) => {
      let kind = (node.getAttribute('class') || 'note').split(/\s+/)[0];
      if (kind !== 'note' && kind !== 'warn') {
        warnings.push(`Unknown aside class "${kind}"; converted to a note`);
        kind = 'note';
      }
      return `\n\n::: ${kind}\n${content.trim()}\n:::\n\n`;
    },
  });

  // Checkboxes that are not the first thing in a list item (for example inside a link to a
  // task block on another page) cannot be task list items.
  td.addRule('inlineCheckbox', {
    filter: (node: any) =>
      node.nodeName === 'INPUT' &&
      node.getAttribute('type') === 'checkbox' &&
      node.parentNode?.nodeName !== 'LI',
    replacement: (_content, node: any) =>
      node.hasAttribute('checked') ? '☑ ' : '☐ ',
  });

  // List items use `- ` (or `1. `) with matching indentation, which is easier to edit than
  // Turndown's default `-   `. Items that other pages link to keep their id as an anchor, so
  // `#uuid` links still work.
  td.addRule('listItem', {
    filter: 'li',
    replacement: (content, node: any) => {
      let parent = node.parentNode;
      let prefix = '- ';
      if (parent?.nodeName === 'OL') {
        let start = Number(parent.getAttribute('start') || 1);
        let index = Array.prototype.indexOf.call(parent.children, node);
        prefix = `${start + index}. `;
      }

      let body = content.replace(/^\n+/, '').replace(/\n+$/, '\n');
      let id = node.getAttribute('id');
      if (id && options.linkedBlockIds.has(id)) {
        let anchor = `<span id="${id}"></span>`;
        // A task item keeps its `[ ]` marker before the anchor.
        let task = body.match(/^\[[ x]\] /);
        body = task
          ? task[0] + anchor + body.slice(task[0].length)
          : anchor + body;
      }

      body = body.replace(/\n(?=.)/g, `\n${' '.repeat(prefix.length)}`);
      let trailing = node.nextSibling && !body.endsWith('\n') ? '\n' : '';
      return prefix + body + trailing;
    },
  });

  let markdown = td.turndown(html).trim() + '\n';

  // Turndown escapes the `-` of a list marker that starts with a checkbox; undo that.
  markdown = markdown.replace(/^(\s*-\s+)\\\[([ x])\\\]/gm, '$1[$2]');

  return { markdown, warnings };
}
