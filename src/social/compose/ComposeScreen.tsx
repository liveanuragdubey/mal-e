// /social/new: write a post. A few lines, a video link, a photo, the plants it is about and,
// through the `post.attach` slot (s27), a Shop listing or an outside link.
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { track } from '../../analytics/core';
import { Slot, hasSlot } from '../../app/slots';
import { getPlant, searchPlants } from '../../catalog/core';
import { LIMITS } from '../../config/app';
import { paths } from '../../data/core/paths';
import { useServices } from '../../data/core/services';
import { newId } from '../../domain/ids';
import type { PhotoSquare } from '../../domain/types';
import { Button, Chip, Field, Form, PhotoPicker, PlantThumb, Screen, Sheet, TextArea, TextInput, TopBar, photoErrorText, savedText, useToast } from '../../ui';
import { MAX_TAGS, attachKind, buildPost, hostOf, parseHttpsLink, textLength, textTooLong, type Attach } from './docs';
import { VIDEO_ERROR, parseVideoUrl } from './video';
import './compose.css';

export const PRIVACY_LINE = 'Everyone in the group can see your post. You can delete it any time.';
export const NEED_CONTENT = 'Write a few lines or add a video link.';
export const NO_NAME = 'Your account has no name. Sign out and in again.';
export const NOT_SAVED = 'Your post did not save. Check the connection and try again.';
export const LINK_ERROR = 'Paste a link that starts with https://';
export const TAGS_FULL = `Five plants is the most one post can carry.`;
export const DRAFT_KEY = 'mal-e-post-draft';

/** A path that keeps `?demo=1` while the demo is on (the shell's rule). */
export function demoPath(path: string, demo: boolean): string {
  return demo ? `${path}${path.includes('?') ? '&' : '?'}demo=1` : path;
}

/** The router state Social's New post button sets (s54). */
export const FROM_SOCIAL = { from: 'social' } as const;

/** True when the page before this one is Social, inside the app (the router's first entry has the key 'default'). */
export function openedFromSocial(loc: { key: string; state: unknown }): boolean {
  const st = loc.state as { from?: unknown } | null | undefined;
  return loc.key !== 'default' && !!st && st.from === FROM_SOCIAL.from;
}

type Draft = { text: string; videoText: string; showVideo: boolean; plantIds: string[]; attach: Attach | null; linkText: string };
const EMPTY: Draft = { text: '', videoText: '', showVideo: false, plantIds: [], attach: null, linkText: '' };

/** The draft survives a reload (the photo does not: it is only a file on the phone until Post). */
function readDraft(): Draft {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return EMPTY;
    const d = JSON.parse(raw) as Partial<Draft>;
    return {
      text: typeof d.text === 'string' ? d.text : '',
      videoText: typeof d.videoText === 'string' ? d.videoText : '',
      showVideo: d.showVideo === true,
      plantIds: Array.isArray(d.plantIds) ? d.plantIds.filter((x): x is string => typeof x === 'string' && !!getPlant(x)).slice(0, MAX_TAGS) : [],
      attach: d.attach && typeof d.attach === 'object' ? (d.attach as Attach) : null,
      linkText: typeof d.linkText === 'string' ? d.linkText : '',
    };
  } catch {
    return EMPTY;
  }
}
function writeDraft(d: Draft | null) {
  try {
    if (d) sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    else sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* private mode: the draft just does not survive a reload */
  }
}

export function ComposeScreen() {
  const { store, auth, photos, clock, uid, demo } = useServices();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft>(readDraft);
  const [photo, setPhoto] = useState<Blob | null>(null);
  // s62: the square the post's small picture shows, chosen after the pick.
  const [square, setSquare] = useState<PhotoSquare | undefined>();
  const [photoOpen, setPhotoOpen] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const [tagQuery, setTagQuery] = useState('');
  const [videoError, setVideoError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const slotOn = hasSlot('post.attach');

  useEffect(() => writeDraft(draft), [draft]);
  const update = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));

  const preview = useMemo(() => (photo && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(photo) : null), [photo]);
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const count = textLength(draft.text);
  const over = textTooLong(draft.text);
  const hits = useMemo(() => (tagQuery.trim() ? searchPlants(tagQuery, 8) : []), [tagQuery]);
  const tagsFull = draft.plantIds.length >= MAX_TAGS;
  const linkParsed = parseHttpsLink(draft.linkText);
  // s50 (requirements-2): the back arrow adds no history entry. It goes back when the page before this
  // one is inside the app (the router's first entry has the key 'default'), else it replaces this page with Social.
  const back = () => {
    if (location.key !== 'default') navigate(-1);
    else navigate(demoPath('/social', demo), { replace: true });
  };

  function checkVideo(): { ok: boolean; video: ReturnType<typeof parseVideoUrl> } {
    const t = draft.videoText.trim();
    if (!t) return { ok: true, video: null };
    const video = parseVideoUrl(t);
    return { ok: !!video, video };
  }

  async function submit() {
    if (busy) return;
    setError(null);
    const { ok, video } = checkVideo();
    setVideoError(ok ? null : VIDEO_ERROR);
    if (!ok) return;
    if (over) return setError(`Keep it to ${LIMITS.postText} characters. You are at ${count}.`);
    if (!draft.text.trim() && !video) return setError(NEED_CONTENT);
    let attach: Attach | null = null;
    if (slotOn) attach = draft.attach;
    else if (draft.linkText.trim()) {
      if (!linkParsed) return setLinkError(LINK_ERROR);
      attach = { type: 'link', url: linkParsed.url };
    }
    setLinkError(null);
    const user = auth.user();
    if (!uid || !user) return setError('Sign in to post.');
    const byName = user.displayName?.trim() ? user.displayName : '';
    if (!byName) return setError(NO_NAME);

    setBusy(true);
    let saved: { photoId: string; thumb: string } | null = null;
    if (photo) {
      try {
        saved = square ? await photos.save(photo, 'post', 'members', square) : await photos.save(photo, 'post', 'members');
      } catch (e) {
        setBusy(false);
        return setError(photoErrorText(e));
      }
    }
    const post = buildPost({ id: newId(), by: uid, byName, text: draft.text, video, photo: saved, plantIds: draft.plantIds, attach, now: clock.now() });
    try {
      await store.put(paths.posts, post);
    } catch {
      if (saved) await photos.remove(saved.photoId).catch(() => {});
      setBusy(false);
      return setError(NOT_SAVED);
    }
    track('post_created', { with_video: !!post.video, with_image: !!post.photoId, attach: attachKind(post.attach) });
    writeDraft(null);
    toast.show(savedText(store, 'Posted.'));
    // Opened from Social inside the app: go back to it, so one Back from Social leaves Social (s54).
    // Any other way in (a shared link, a reload, a plant page): replace, so Back never reopens an empty New post (s50).
    if (openedFromSocial(location)) navigate(-1);
    else navigate(demoPath('/social', demo), { replace: true });
  }

  const addTag = (id: string) => {
    if (draft.plantIds.includes(id) || tagsFull) return;
    update({ plantIds: [...draft.plantIds, id] });
  };
  const dropTag = (id: string) => update({ plantIds: draft.plantIds.filter((x) => x !== id) });

  return (
    <Screen name="social-new">
      <TopBar title="New post" back={back} />
      <div className="ui-body compose-page">
        {/* data-unsaved: a picked photo is only a file on the phone until Post, so the shell's away-reload waits (s50). */}
        <Form onSubmit={submit} className="compose-form" data-unsaved={photo ? '' : undefined}>
          <Field label="What worked for you?" error={over ? `Keep it to ${LIMITS.postText} characters.` : undefined}>
            <TextArea
              value={draft.text}
              onChange={(e) => update({ text: e.currentTarget.value })}
              placeholder="My tulsi perked up once it moved to the east window..."
              rows={5}
              data-testid="input-post-text"
            />
          </Field>
          <p className={over ? 'compose-count compose-count--over' : 'compose-count'} data-testid="post-count" aria-live="polite">
            {count}/{LIMITS.postText}
          </p>

          {draft.showVideo || draft.videoText ? (
            <Field label="Video link" hint="A YouTube video or Short, or an Instagram reel." error={videoError ?? undefined}>
              <TextInput
                type="url"
                inputMode="url"
                autoComplete="off"
                enterKeyHint="next"
                value={draft.videoText}
                onChange={(e) => {
                  update({ videoText: e.currentTarget.value });
                  setVideoError(null);
                }}
                onBlur={() => setVideoError(checkVideo().ok ? null : VIDEO_ERROR)}
                placeholder="https://youtu.be/..."
                data-testid="input-post-video"
              />
            </Field>
          ) : (
            <Button onClick={() => update({ showVideo: true })} data-testid="act-add-video">
              Add a video link
            </Button>
          )}

          <div className="compose-row">
            {photo ? (
              <div className="compose-photo" data-testid="post-photo-picked">
                {preview ? <img src={preview} alt="The photo for your post" /> : <span className="compose-photo__name">Photo added</span>}
                <Button onClick={() => setPhoto(null)} data-testid="act-remove-post-photo">
                  Remove photo
                </Button>
              </div>
            ) : (
              <Button onClick={() => setPhotoOpen(true)} data-testid="act-add-post-photo">
                Add a photo
              </Button>
            )}
          </div>

          <div className="compose-tags">
            {draft.plantIds.map((id) => (
              <Chip key={id} tone="leaf" onClick={() => dropTag(id)} aria-label={`Remove ${getPlant(id)?.english ?? id}`} data-testid={`tag-${id}`}>
                {getPlant(id)?.english ?? id} ✕
              </Chip>
            ))}
            <Button onClick={() => setTagOpen(true)} data-testid="act-tag-plants">
              {draft.plantIds.length ? 'Tag more plants' : 'Tag plants'}
            </Button>
          </div>

          <div className="compose-attach">
            <p className="compose-label">Attach a product or link</p>
            {slotOn ? (
              <Slot name="post.attach" value={draft.attach ?? undefined} onChange={(v: Attach | undefined) => update({ attach: v ?? null })} />
            ) : (
              <Field label="Link (https)" hint={linkParsed ? `Link to ${linkParsed.host}` : 'Optional: where you bought the pot, soil or seeds.'} error={linkError ?? undefined}>
                <TextInput
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  value={draft.linkText}
                  onChange={(e) => {
                    update({ linkText: e.currentTarget.value });
                    setLinkError(null);
                  }}
                  onBlur={() => setLinkError(draft.linkText.trim() && !parseHttpsLink(draft.linkText) ? LINK_ERROR : null)}
                  placeholder="https://..."
                  data-testid="input-post-link"
                />
              </Field>
            )}
            {slotOn && draft.attach?.type === 'link' ? (
              <p className="compose-hint" data-testid="post-attach-host">
                Link to {hostOf(draft.attach.url)}
              </p>
            ) : null}
          </div>

          <p className="compose-note">{PRIVACY_LINE}</p>
          {error ? (
            <p className="compose-error" role="alert" data-testid="post-error">
              {error}
            </p>
          ) : null}
          <div className="compose-bar ui-col-fixed" data-toast-lift>
            <Button type="submit" variant="main" block busy={busy} data-testid="act-save-post">
              Post
            </Button>
          </div>
        </Form>
      </div>

      <Sheet open={photoOpen} onClose={() => setPhotoOpen(false)} title="Add a photo" testId="sheet-post-photo">
        <PhotoPicker
          testId="post-photo"
          chooseSquare
          onPick={(file, sq) => {
            setPhoto(file);
            setSquare(sq);
            setPhotoOpen(false);
            setError(null);
          }}
        />
        <p className="compose-hint">Everyone in the group can see it. It uploads when you tap Post.</p>
      </Sheet>

      <Sheet open={tagOpen} onClose={() => setTagOpen(false)} title="Tag plants" testId="sheet-tag-plants">
        <Form onSubmit={() => hits[0] && addTag(hits[0].id)}>
          <Field label="Search plants" hint={tagsFull ? TAGS_FULL : `Up to ${MAX_TAGS} plants.`}>
            <TextInput enterKeyHint="search" value={tagQuery} onChange={(e) => setTagQuery(e.currentTarget.value)} placeholder="Tulsi, money plant..." autoComplete="off" data-testid="input-tag-search" />
          </Field>
        </Form>
        <ul className="compose-hits">
          {hits.map((h) => {
            const on = draft.plantIds.includes(h.id);
            return (
              <li key={h.id}>
                <button type="button" className="compose-hit" disabled={on || tagsFull} aria-pressed={on} onClick={() => addTag(h.id)} data-testid={`pick-tag-${h.id}`}>
                  <PlantThumb seed={h.id} size={40} />
                  <span className="compose-hit__name">{h.plant.english}</span>
                  {on ? <span className="compose-hit__on">Tagged</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
        {tagQuery.trim() && hits.length === 0 ? <p className="compose-hint">No plant by that name. Try its Hindi or English name.</p> : null}
        <Button variant="outline" block onClick={() => setTagOpen(false)} data-testid="act-tags-done">
          Done
        </Button>
      </Sheet>
    </Screen>
  );
}
