// The plain-text editor that ships in the main bundle (ported from Orenda's PlainEditor.tsx). It stands in
// when the formatting editor's chunk cannot load, or when that editor fails while drawing. It hands back
// the same document shape as the formatting editor: one paragraph per line.

import { Component, useState, type ReactNode } from 'react';
import { TextArea } from '../ui';

export const NO_FORMATTING_LINE = 'Formatting is not available right now. Plain text works.';

type DocNode = { type?: unknown; text?: unknown; content?: unknown };
export type PlainDoc = { type: 'doc'; content: ({ type: 'paragraph' } | { type: 'paragraph'; content: { type: 'text'; text: string }[] })[] };

const kids = (n: DocNode): DocNode[] => (Array.isArray(n.content) ? (n.content.filter((c) => c && typeof c === 'object') as DocNode[]) : []);

function inline(n: DocNode): string {
  return kids(n)
    .map((c) => (c.type === 'text' && typeof c.text === 'string' ? c.text : c.type === 'hardBreak' ? '\n' : ''))
    .join('');
}

function lines(n: DocNode, depth: number): string[] {
  if (depth > 12) return [];
  if (n.type === 'paragraph') return inline(n).split('\n');
  if (n.type === 'bulletList' || n.type === 'orderedList') {
    let i = 1;
    return kids(n)
      .filter((li) => li.type === 'listItem')
      .flatMap((li) => {
        const marker = n.type === 'bulletList' ? '- ' : `${i++}. `;
        const inner = kids(li).flatMap((c) => lines(c, depth + 1));
        return inner.map((l, k) => (k === 0 ? marker : ' '.repeat(marker.length)) + l);
      });
  }
  return [];
}

/** The text of a document, one line per paragraph; lists become "- " and "1. " lines. */
export function docToPlain(doc: unknown): string {
  if (!doc || typeof doc !== 'object' || (doc as DocNode).type !== 'doc') return '';
  return kids(doc as DocNode)
    .flatMap((b) => lines(b, 0))
    .join('\n');
}

/** One paragraph per line, as the formatting editor would make them. */
export function plainToDoc(text: string): PlainDoc {
  return {
    type: 'doc',
    content: text.split(/\r\n|\r|\n/).map((line) => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' })),
  };
}

export interface PlainEditorProps {
  initial: unknown;
  onChange: (doc: PlainDoc) => void;
  disabled?: boolean;
  /** The id of the visible label. */
  labelledBy: string;
}

export function PlainEditor({ initial, onChange, disabled, labelledBy }: PlainEditorProps) {
  const [text, setText] = useState(() => docToPlain(initial));
  return (
    <div className="fb-editor" data-testid="feedback-editor">
      <TextArea
        className="fb-editor-area fb-plain"
        aria-labelledby={labelledBy}
        disabled={disabled}
        rows={6}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(plainToDoc(e.target.value));
        }}
      />
    </div>
  );
}

/** The plain editor with its one quiet line. */
export function FallbackEditor(props: PlainEditorProps) {
  return (
    <>
      <p className="fb-quiet">{NO_FORMATTING_LINE}</p>
      <PlainEditor {...props} />
    </>
  );
}

/** Catches a failure inside the editor area, so the page (and the app) stays standing. */
export class EditorBoundary extends Component<{ fallback: () => ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback() : this.props.children;
  }
}
