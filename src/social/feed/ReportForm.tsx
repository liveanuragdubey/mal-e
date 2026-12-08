// The reason form for reporting a post or a comment.
import { useState } from 'react';
import { Button, Field, Form, Sheet, TextArea, useToast } from '../../ui';
import { REPORT_MAX } from './docs';

export const REPORT_THANKS = 'Thanks. The admin will take a look.';

export function ReportForm({ send, onDone, testId }: { send: (reason: string) => Promise<void>; onDone: () => void; testId: string }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!reason.trim()) {
      setError('Say in a few words what is wrong.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await send(reason);
      setReason('');
      onDone();
      toast.show(REPORT_THANKS);
    } catch {
      setError('That did not send. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Form onSubmit={() => void submit()} data-testid={testId}>
      <Field label="What is wrong?" error={error}>
        <TextArea value={reason} maxLength={REPORT_MAX} rows={3} enterKeyHint="send" onChange={(e) => setReason(e.currentTarget.value)} data-testid="report-reason" />
      </Field>
      <Button type="submit" variant="main" block busy={busy} data-testid="act-send-report">
        Send report
      </Button>
    </Form>
  );
}

export function ReportSheet({ open, onClose, title, send }: { open: boolean; onClose: () => void; title: string; send: (reason: string) => Promise<void> }) {
  return (
    <Sheet open={open} onClose={onClose} title={title} testId="report-sheet">
      <ReportForm send={send} onDone={onClose} testId="report-form" />
    </Sheet>
  );
}
