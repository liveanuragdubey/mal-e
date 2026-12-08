// Comments under a post, in a bottom sheet, newest last. Add one (1 to 300 characters), report someone
// else's, delete your own or any under your own post.
import { useState } from 'react';
import { LIMITS } from '../../config/app';
import { paths } from '../../data/core/paths';
import { useCol, useServices } from '../../data/core/services';
import type { Comment, Post } from '../../domain/types';
import { Button, ConfirmDialog, EmptyState, Field, Form, Sheet, Spinner, TextArea, formatDay, savedText, useToast } from '../../ui';
import { addComment, commentsQuery, CommentRefused, deleteComment, reportComment } from './actions';
import { commentText } from './docs';
import { ReportForm } from './ReportForm';

export const COMMENT_TOO_LONG = `Keep it to ${LIMITS.commentText} characters.`;

export function CommentsSheet({ post, open, onClose, onChanged }: { post: Post; open: boolean; onClose: () => void; onChanged: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Comments" testId="comments-sheet">
      {open ? <CommentsBody post={post} onChanged={onChanged} /> : null}
    </Sheet>
  );
}

function CommentsBody({ post, onChanged }: { post: Post; onChanged: () => void }) {
  const services = useServices();
  const { uid, store } = services;
  const toast = useToast();
  const { rows, loading } = useCol<Comment>(paths.comments(post.id), commentsQuery);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reporting, setReporting] = useState<Comment | null>(null);
  const [deleting, setDeleting] = useState<Comment | null>(null);

  async function send() {
    if (busy) return;
    if (commentText(text, LIMITS.commentText) === null) {
      setError(text.trim() ? COMMENT_TOO_LONG : 'Write something first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await addComment(services, post.id, text);
      setText('');
      toast.show(savedText(store, 'Comment added.'));
      onChanged();
    } catch (e) {
      setError(e instanceof CommentRefused ? COMMENT_TOO_LONG : 'That did not save. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(c: Comment) {
    setDeleting(null);
    try {
      await deleteComment(store, post.id, c.id);
      toast.show(savedText(store, 'Comment deleted.'));
      onChanged();
    } catch {
      toast.show('That did not delete. Try again in a moment.', { tone: 'error' });
    }
  }

  if (reporting) {
    return (
      <div className="feed-comments">
        <p className="feed-comments__quote">“{reporting.text}”</p>
        <ReportForm
          testId="report-comment-form"
          send={(reason) => reportComment(services, post.id, reporting.id, reason)}
          onDone={() => setReporting(null)}
        />
        <Button variant="plain" block onClick={() => setReporting(null)}>
          Back to comments
        </Button>
      </div>
    );
  }

  return (
    <div className="feed-comments">
      {loading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState title="No comments yet" body="Ask a question or say what worked for you." />
      ) : (
        <ul className="feed-comments__list" data-testid="comments-list">
          {rows.map((c) => (
            <li key={c.id} className="feed-comment" data-testid={`comment-${c.id}`}>
              <p className="feed-comment__head">
                <span className="feed-comment__name">{c.byName || 'A member'}</span>
                <span className="feed-comment__day">{formatDay(c.createdAt)}</span>
              </p>
              <p className="feed-comment__text">{c.text}</p>
              <div className="feed-comment__acts">
                {uid && c.by !== uid ? (
                  <Button variant="plain" onClick={() => setReporting(c)} data-testid={`act-report-comment-${c.id}`}>
                    Report
                  </Button>
                ) : null}
                {uid && (c.by === uid || post.by === uid) ? (
                  <Button variant="plain" onClick={() => setDeleting(c)} data-testid={`act-delete-comment-${c.id}`}>
                    Delete
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Form onSubmit={() => void send()} className="feed-comments__form">
        <Field label="Your comment" error={error}>
          <TextArea
            value={text}
            rows={2}
            enterKeyHint="send"
            onChange={(e) => {
              setText(e.currentTarget.value);
              if (error) setError(null);
            }}
            data-testid="input-comment"
          />
        </Field>
        <Button type="submit" variant="main" block busy={busy} data-testid="act-save-comment">
          Send
        </Button>
      </Form>
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this comment?"
        confirmLabel="Delete"
        danger
        onConfirm={() => deleting && void remove(deleting)}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
