// Turns the editor's JSON document into mail HTML and plain text with our own renderer (ported from
// Orenda's api/_lib/render.ts). Only paragraphs, bold, italic, bullet and numbered lists, line breaks
// and http(s) links survive. Every piece of text is escaped; unknown nodes are dropped; no HTML from
// the sender is ever passed through, because the mail is opened in the owner's own mail app.

export interface DocNode {
  type?: unknown;
  text?: unknown;
  attrs?: unknown;
  marks?: unknown;
  content?: unknown;
}

/** Lists nested deeper than this are dropped, from the mail and from the length count alike. */
const MAX_DEPTH = 12;

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The link when it is an absolute http or https URL, else null: no javascript:, data: or mailto:. */
export function safeHref(href: unknown): string | null {
  if (typeof href !== 'string' || href.length > 2000) return null;
  try {
    const u = new URL(href.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

function children(n: DocNode): DocNode[] {
  return Array.isArray(n.content) ? (n.content.filter((c) => c && typeof c === 'object') as DocNode[]) : [];
}

interface Marks {
  bold: boolean;
  italic: boolean;
  href: string | null;
}

function marksOf(n: DocNode): Marks {
  const out: Marks = { bold: false, italic: false, href: null };
  if (!Array.isArray(n.marks)) return out;
  for (const m of n.marks as DocNode[]) {
    if (!m || typeof m !== 'object') continue;
    if (m.type === 'bold') out.bold = true;
    else if (m.type === 'italic') out.italic = true;
    else if (m.type === 'link') {
      const attrs = m.attrs && typeof m.attrs === 'object' ? (m.attrs as { href?: unknown }) : {};
      out.href = safeHref(attrs.href);
    }
  }
  return out;
}

function startOf(n: DocNode): number {
  const a = n.attrs && typeof n.attrs === 'object' ? (n.attrs as { start?: unknown }).start : undefined;
  return typeof a === 'number' && Number.isInteger(a) && a >= 0 && a < 100000 ? a : 1;
}

// ---- HTML ----

/** Counts the characters of text the HTML renderer really emits. */
interface Counter {
  chars: number;
}

function inlineHtml(nodes: DocNode[], count: Counter): string {
  let out = '';
  for (const n of nodes) {
    if (n.type === 'text' && typeof n.text === 'string') {
      count.chars += n.text.length;
      const m = marksOf(n);
      let t = escapeHtml(n.text);
      if (m.italic) t = `<em>${t}</em>`;
      if (m.bold) t = `<strong>${t}</strong>`;
      if (m.href) t = `<a href="${escapeHtml(m.href)}" style="color:#168049">${t}</a>`;
      out += t;
    } else if (n.type === 'hardBreak') {
      out += '<br>';
    }
  }
  return out;
}

function blockHtml(n: DocNode, depth: number, count: Counter): string {
  if (depth > MAX_DEPTH) return '';
  switch (n.type) {
    case 'paragraph':
      return `<p style="margin:0 0 12px">${inlineHtml(children(n), count) || '&nbsp;'}</p>`;
    case 'bulletList':
      return `<ul style="margin:0 0 12px;padding-left:24px">${listItemsHtml(n, depth, count)}</ul>`;
    case 'orderedList': {
      const start = startOf(n);
      return `<ol${start !== 1 ? ` start="${start}"` : ''} style="margin:0 0 12px;padding-left:24px">${listItemsHtml(n, depth, count)}</ol>`;
    }
    default:
      return '';
  }
}

function listItemsHtml(list: DocNode, depth: number, count: Counter): string {
  return children(list)
    .filter((c) => c.type === 'listItem')
    .map((li) => `<li>${children(li).map((c) => blockHtml(c, depth + 1, count)).join('')}</li>`)
    .join('');
}

function renderHtml(doc: unknown): { html: string; chars: number } {
  const count: Counter = { chars: 0 };
  if (!doc || typeof doc !== 'object' || (doc as DocNode).type !== 'doc') return { html: '', chars: 0 };
  const html = children(doc as DocNode).map((c) => blockHtml(c, 0, count)).join('');
  return { html, chars: count.chars };
}

/** The message as safe HTML. */
export function docToHtml(doc: unknown): string {
  return renderHtml(doc).html;
}

// ---- Plain text ----

function inlineText(nodes: DocNode[]): string {
  let out = '';
  for (const n of nodes) {
    if (n.type === 'text' && typeof n.text === 'string') {
      const m = marksOf(n);
      out += m.href && m.href !== n.text ? `${n.text} (${m.href})` : n.text;
    } else if (n.type === 'hardBreak') {
      out += '\n';
    }
  }
  return out;
}

function blockText(n: DocNode, depth: number, indent: string): string[] {
  if (depth > MAX_DEPTH) return [];
  switch (n.type) {
    case 'paragraph':
      return [indent + inlineText(children(n)).replace(/\n/g, `\n${indent}`)];
    case 'bulletList':
    case 'orderedList': {
      let i = startOf(n);
      const lines: string[] = [];
      for (const li of children(n).filter((c) => c.type === 'listItem')) {
        const marker = n.type === 'bulletList' ? '- ' : `${i++}. `;
        const inner = children(li).flatMap((c) => blockText(c, depth + 1, indent + ' '.repeat(marker.length)));
        const first = (inner[0] ?? '').slice(indent.length + marker.length);
        lines.push(indent + marker + first, ...inner.slice(1));
      }
      return [lines.join('\n')];
    }
    default:
      return [];
  }
}

/** The message as plain text: what is stored as `text` and sent as the mail's text part. */
export function docToText(doc: unknown): string {
  if (!doc || typeof doc !== 'object' || (doc as DocNode).type !== 'doc') return '';
  return children(doc as DocNode)
    .flatMap((c) => blockText(c, 0, ''))
    .join('\n\n');
}

/**
 * The characters of text the renderer emits, for the length limit. The plain-text renderer walks the same
 * nodes to the same depth, so this is the count for both, and text nested out of sight is not counted.
 */
export function docTextLength(doc: unknown): number {
  return renderHtml(doc).chars;
}
