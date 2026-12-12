// The draft: kept on this phone per owner, its id made once and kept for an unchanged retry, a new id when
// the draft changed after a try (ported from Orenda's draft.test.ts, plus localStorage).
import { afterEach, describe, expect, it } from 'vitest';
import {
  DRAFT_KEY,
  clearFeedbackDraft,
  draftOwner,
  feedbackDraftId,
  feedbackFingerprint,
  feedbackSendId,
  readFeedbackDraft,
  saveFeedbackDraft,
} from './draft';

afterEach(() => {
  clearFeedbackDraft();
  localStorage.clear();
});

const file = (id: string) => ({ id, name: 'notes.txt', type: 'text/plain', bytes: 5 });
const ME = draftOwner(false, 'u-mira-test');
const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }] };

describe('feedbackFingerprint', () => {
  it('the same pick gives the same fingerprint; another pick of a same-name, same-size file does not', () => {
    const a = feedbackFingerprint('Watering reminder', null, [file('f1')]);
    expect(feedbackFingerprint('Watering reminder', null, [file('f1')])).toBe(a);
    expect(feedbackFingerprint('Watering reminder', null, [file('f2')])).not.toBe(a);
  });

  it('a swap after a try gives a new id; an unchanged retry keeps it', () => {
    const first = feedbackSendId(ME, feedbackFingerprint('Watering reminder', null, [file('f1')]));
    expect(feedbackSendId(ME, feedbackFingerprint('Watering reminder', null, [file('f1')]))).toBe(first);
    const swapped = feedbackSendId(ME, feedbackFingerprint('Watering reminder', null, [file('f2')]));
    expect(swapped).toMatch(/^[A-Za-z0-9]{20}$/);
    expect(swapped).not.toBe(first);
  });
});

describe('the kept draft', () => {
  it('survives a reload: it is in localStorage with its id and last try', () => {
    saveFeedbackDraft(ME, { subject: 'Leaf spots', doc: DOC });
    const id = feedbackSendId(ME, 'fp-1');
    const stored = JSON.parse(localStorage.getItem(DRAFT_KEY)!);
    expect(stored).toMatchObject({ v: 1, owner: ME, subject: 'Leaf spots', doc: DOC, id, tried: 'fp-1' });
    expect(readFeedbackDraft(ME)).toEqual({ subject: 'Leaf spots', doc: DOC });
    expect(feedbackSendId(ME, 'fp-1')).toBe(id);
  });

  it('the id is made once and kept while the text changes', () => {
    saveFeedbackDraft(ME, { subject: 'a', doc: null });
    const id = feedbackDraftId(ME);
    saveFeedbackDraft(ME, { subject: 'ab', doc: DOC });
    expect(feedbackDraftId(ME)).toBe(id);
  });

  it('belongs to one owner: the demo and another person see an empty draft', () => {
    saveFeedbackDraft(ME, { subject: 'Mine', doc: DOC });
    expect(readFeedbackDraft(draftOwner(true, 'u-mira-test'))).toEqual({ subject: '', doc: null });
    expect(readFeedbackDraft(draftOwner(false, 'u-other-test'))).toEqual({ subject: '', doc: null });
    // An empty page of another owner does not wipe it.
    saveFeedbackDraft(draftOwner(true, null), { subject: '', doc: null });
    expect(readFeedbackDraft(ME).subject).toBe('Mine');
  });

  it('an empty draft with no try leaves nothing behind; a cleared draft is gone with its id', () => {
    saveFeedbackDraft(ME, { subject: 'x', doc: null });
    saveFeedbackDraft(ME, { subject: '', doc: null });
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    saveFeedbackDraft(ME, { subject: 'y', doc: null });
    const id = feedbackSendId(ME, 'fp');
    clearFeedbackDraft();
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(readFeedbackDraft(ME)).toEqual({ subject: '', doc: null });
    expect(feedbackDraftId(ME)).not.toBe(id);
  });

  it('a damaged stored draft reads as empty', () => {
    localStorage.setItem(DRAFT_KEY, '{not json');
    expect(readFeedbackDraft(ME)).toEqual({ subject: '', doc: null });
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ v: 2, owner: ME, subject: 'old' }));
    expect(readFeedbackDraft(ME)).toEqual({ subject: '', doc: null });
  });
});
