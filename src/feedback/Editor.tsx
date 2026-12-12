// The small message editor: bold, italic, bullet list, numbered list and link, nothing else (ported from
// Orenda's Editor.tsx). Loaded lazily by FeedbackScreen, so Tiptap stays out of the main bundle.
// The toolbar's buttons are plain text glyphs: no circle, disc, ring or shadow behind any of them.

import { useEffect, useState } from 'react';
import { EditorContent, useEditor, useEditorState, type JSONContent } from '@tiptap/react';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import HardBreak from '@tiptap/extension-hard-break';
import Link from '@tiptap/extension-link';
import { BulletList, ListItem, OrderedList } from '@tiptap/extension-list';
import { Button, TextInput } from '../ui';

export interface EditorProps {
  /** The draft to start from (document JSON, or null); the editor keeps its own copy after that. */
  initial: unknown;
  onChange: (doc: JSONContent) => void;
  disabled?: boolean;
  /** The id of the visible label. */
  labelledBy: string;
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** http and https only; a bare address gets https. */
export function normaliseLink(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const withScheme = SCHEME.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.') ? u.href : null;
  } catch {
    return null;
  }
}

const EXTENSIONS = [
  Document,
  Paragraph,
  Text,
  Bold,
  Italic,
  HardBreak,
  BulletList,
  OrderedList,
  ListItem,
  Link.configure({
    openOnClick: false,
    autolink: true,
    linkOnPaste: true,
    defaultProtocol: 'https',
    HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: null },
    isAllowedUri: (url) => !SCHEME.test(url) || /^https?:/i.test(url),
  }),
];

export default function FeedbackEditor({ initial, onChange, disabled, labelledBy }: EditorProps) {
  const editor = useEditor({
    extensions: EXTENSIONS,
    content: (initial as JSONContent | null) ?? '',
    editable: !disabled,
    editorProps: {
      attributes: {
        class: 'fb-editor-area',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-labelledby': labelledBy,
        'data-testid': 'input-feedback-message',
      },
    },
    onUpdate: ({ editor: e }) => onChange(e.getJSON()),
  });

  // false: no update event, which would clear the line that says how the send went.
  useEffect(() => {
    editor?.setEditable(!disabled, false);
  }, [editor, disabled]);

  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e?.isActive('bold') ?? false,
      italic: e?.isActive('italic') ?? false,
      bullets: e?.isActive('bulletList') ?? false,
      numbers: e?.isActive('orderedList') ?? false,
      link: e?.isActive('link') ?? false,
      href: (e?.getAttributes('link').href as string | undefined) ?? '',
    }),
  });

  const [linkOpen, setLinkOpen] = useState(false);
  const [linkText, setLinkText] = useState('');
  const [linkError, setLinkError] = useState('');

  if (!editor) return null;

  const openLink = () => {
    setLinkText(active?.href ?? '');
    setLinkError('');
    setLinkOpen(true);
  };

  const applyLink = () => {
    const href = normaliseLink(linkText);
    if (!href) {
      setLinkError('Type a web address, such as example.com.');
      return;
    }
    const chain = editor.chain().focus();
    if (editor.state.selection.empty && !editor.isActive('link')) {
      chain.insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run();
    } else {
      chain.extendMarkRange('link').setLink({ href }).run();
    }
    setLinkOpen(false);
  };

  const removeLink = () => {
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
    setLinkOpen(false);
  };

  const tool = (label: string, pressed: boolean, run: () => void, content: string, testId: string) => (
    <button
      type="button"
      className="fb-tool"
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      data-testid={testId}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
    >
      {content}
    </button>
  );

  return (
    <div className="fb-editor" data-testid="feedback-editor">
      <div className="fb-toolbar" role="toolbar" aria-label="Formatting">
        {tool('Bold', active?.bold ?? false, () => editor.chain().focus().toggleBold().run(), 'B', 'act-format-bold')}
        {tool('Italic', active?.italic ?? false, () => editor.chain().focus().toggleItalic().run(), 'I', 'act-format-italic')}
        {tool('Bullet list', active?.bullets ?? false, () => editor.chain().focus().toggleBulletList().run(), '•', 'act-format-bullets')}
        {tool('Numbered list', active?.numbers ?? false, () => editor.chain().focus().toggleOrderedList().run(), '1.', 'act-format-numbers')}
        {tool('Link', active?.link ?? false, openLink, 'Link', 'act-format-link')}
      </div>
      {linkOpen && (
        <div className="fb-link-row">
          <label className="ui-visually-hidden" htmlFor="fb-link-input">
            Link address
          </label>
          <TextInput
            id="fb-link-input"
            type="url"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            placeholder="example.com"
            enterKeyHint="done"
            value={linkText}
            data-testid="input-feedback-link"
            onChange={(e) => setLinkText(e.target.value)}
            onKeyDown={(e) => {
              // Done adds the link and submits nothing: Send is the page's own button.
              if (e.key === 'Enter') {
                e.preventDefault();
                applyLink();
              }
            }}
          />
          <div className="fb-link-actions">
            <Button variant="plain" onClick={applyLink} data-testid="act-add-link">
              Add link
            </Button>
            {active?.link && (
              <Button variant="plain" onClick={removeLink} data-testid="act-remove-link">
                Remove link
              </Button>
            )}
            <Button variant="plain" onClick={() => setLinkOpen(false)} data-testid="act-cancel-link">
              Cancel
            </Button>
          </div>
          {linkError && (
            <p className="fb-error" role="alert">
              {linkError}
            </p>
          )}
        </div>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}
