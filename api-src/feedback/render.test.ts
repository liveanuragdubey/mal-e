// @vitest-environment node
// The mail: our own renderer (escaped, links checked, unknown nodes dropped) and the fixed template.
import { describe, expect, it } from 'vitest';
import { APP_NAME } from '../../src/config/app';
import { MAX_TEXT } from '../../src/feedback/core';
import { MAIL_APP_NAME, buildEmail, indiaTime } from './email';
import { docTextLength, docToHtml, docToText, safeHref } from './render';

const t = (text: string, marks?: unknown[]) => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const doc = (...content: unknown[]) => ({ type: 'doc', content });

describe('the renderer', () => {
  it('renders paragraphs, bold, italic, lists, breaks and links', () => {
    const d = doc(
      p(t('Hello '), t('world', [{ type: 'bold' }]), t(' and '), t('you', [{ type: 'italic' }])),
      { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('one'))] }, { type: 'listItem', content: [p(t('two'))] }] },
      { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [p(t('three'))] }] },
      p(t('line'), { type: 'hardBreak' }, t('next')),
      p(t('site', [{ type: 'link', attrs: { href: 'https://example.com/a?b=1&c=2' } }])),
    );
    const html = docToHtml(d);
    expect(html).toContain('Hello <strong>world</strong> and <em>you</em>');
    expect(html).toMatch(/<ul[^>]*><li><p[^>]*>one<\/p><\/li><li><p[^>]*>two<\/p><\/li><\/ul>/);
    expect(html).toMatch(/<ol start="3"/);
    expect(html).toContain('line<br>next');
    expect(html).toContain('href="https://example.com/a?b=1&amp;c=2"');
    const text = docToText(d);
    expect(text).toContain('Hello world and you');
    expect(text).toContain('- one\n- two');
    expect(text).toContain('3. three');
    expect(text).toContain('line\nnext');
    expect(text).toContain('site (https://example.com/a?b=1&c=2)');
  });

  it('escapes every piece of text', () => {
    const html = docToHtml(doc(p(t('<script>alert("x")</script> & \'q\''), t('<b>', [{ type: 'bold' }]))));
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39;');
    expect(html).toContain('<strong>&lt;b&gt;</strong>');
  });

  it('drops unknown nodes and marks, and keeps no raw HTML', () => {
    const html = docToHtml(
      doc(
        { type: 'html', content: [t('<img src=x onerror=alert(1)>')] },
        { type: 'image', attrs: { src: 'https://example.com/x.png' } },
        { type: 'codeBlock', content: [t('secret')] },
        p(t('kept', [{ type: 'textStyle', attrs: { color: 'red' } }, { type: 'bold' }])),
      ),
    );
    expect(html).not.toMatch(/img|image|secret|onerror|textStyle|color:red/);
    expect(html).toContain('<strong>kept</strong>');
  });

  it('keeps only http and https links', () => {
    const html = docToHtml(
      doc(
        p(t('a', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }])),
        p(t('b', [{ type: 'link', attrs: { href: 'data:text/html,<x>' } }])),
        p(t('c', [{ type: 'link', attrs: { href: 'mailto:someone@example.com' } }])),
        p(t('d', [{ type: 'link', attrs: { href: 'http://example.com' } }])),
      ),
    );
    expect(html).not.toMatch(/javascript|data:|mailto/);
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(safeHref('  https://example.com ')).toBe('https://example.com/');
    expect(safeHref('/relative')).toBeNull();
    expect(safeHref(42)).toBeNull();
  });

  it('renders nothing for something that is not a document', () => {
    expect(docToHtml('<p>hi</p>')).toBe('');
    expect(docToHtml(null)).toBe('');
    expect(docToText({ type: 'paragraph' })).toBe('');
  });

  it('counts the text it emits, as deep as it goes and no deeper', () => {
    const nest = (levels: number, inner: unknown): unknown => {
      let node = inner;
      for (let i = 0; i < levels; i++) node = { type: 'bulletList', content: [{ type: 'listItem', content: [node] }] };
      return node;
    };
    for (const levels of [0, 1, 12]) expect(docTextLength(doc(nest(levels, p(t('a'.repeat(1000))))))).toBe(1000);
    expect(docTextLength(doc(nest(13, p(t('a'.repeat(10))))))).toBe(0);
    expect(docTextLength(doc(p(t('a'.repeat(MAX_TEXT)))))).toBe(MAX_TEXT);
  });
});

describe('the mail template', () => {
  it('the name in the mail is APP_NAME (src/config/app.ts cannot be bundled into the function)', () => {
    expect(MAIL_APP_NAME).toBe(APP_NAME);
  });

  it('names the sender, the e-mail (marked when not verified), the version, the browser, the time and the files', () => {
    const input = {
      subject: 'Tulsi <leaves>',
      doc: doc(p(t('Brown spots'))),
      senderName: 'Kabir Sen',
      email: 'someone@example.com',
      emailVerified: false,
      appVersion: '0.9.0',
      userAgent: 'TestPhone/1.0',
      sentAtMs: Date.UTC(2026, 10, 30, 6, 30),
      attachmentNames: [{ name: 'leaf.jpg', bytes: 2 * 1024 * 1024 }, { name: 'note.txt', bytes: 10 }],
    };
    const m = buildEmail(input);
    expect(m.subject).toBe('Mal-E feedback: Tulsi <leaves>');
    expect(m.text).toContain('From: Kabir Sen');
    expect(m.text).toContain('Account e-mail (not verified): someone@example.com');
    expect(m.text).toContain('App version: 0.9.0');
    expect(m.text).toContain('Phone and browser: TestPhone/1.0');
    expect(m.text).toContain(`Sent: ${indiaTime(input.sentAtMs)}`);
    expect(indiaTime(input.sentAtMs)).toMatch(/30 Nov 2026.*12:00.*IST/);
    expect(m.text).toContain('- leaf.jpg (2.0 MB)');
    expect(m.text).toContain('- note.txt (1 KB)');
    expect(m.html).toContain('Tulsi &lt;leaves&gt;');
    expect(m.html).not.toContain('<leaves>');
    const verified = buildEmail({ ...input, emailVerified: true, subject: '' });
    expect(verified.subject).toBe('Mal-E feedback');
    expect(verified.text).toContain('Account e-mail: someone@example.com');
    expect(verified.text).not.toContain('not verified');
    const plain = buildEmail({ ...input, doc: null, senderName: '', email: '' });
    expect(plain.text).toContain('(no text)');
    expect(plain.text).toContain('From: No name on the account');
    for (const body of [m.html, m.text]) expect(body).not.toMatch(/Orenda|(?<!font-)[Ff]amily/);
  });
});
