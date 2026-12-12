// A space and its light at `/space/:id` (R-3, R-4, R-19 to R-22): facing, openness, hours of sun by
// season, light photos, and the plants that live there. `/space/new` describes a new space.
// Back goes back in history (s57), so a space opened from the floor plan returns to the plan.
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { paths } from '../../data/core/paths';
import { useCol, useDoc, useServices } from '../../data/core/services';
import { defaultOpenness, rememberSpace } from '../../domain/spaces';
import type { Facing, LightObs, PlantEntry, Space } from '../../domain/types';
import { namesOf } from '../../garden/shared';
import { Button, Card, ConfirmDialog, EmptyState, Field, Form, PlantThumb, Screen, Select, Sheet, Spinner, TextInput, TopBar, useToast } from '../../ui';
import { LightCard } from './LightCard';
import { LightPhotoSheet, LightStrip } from './LightPhotos';
import { Compass, FacingHelper, OpennessPicker } from './SpaceFields';
import { FitBadge } from './slots';
import { deleteSpace, patchSpace, saveNewSpace } from './actions';
import { FACING_NAME, KINDS } from './text';
import './light.css';

/** A path that keeps `?demo=1` while the demo is on. */
export function demoPath(path: string, demo: boolean): string {
  return demo ? `${path}${path.includes('?') ? '&' : '?'}demo=1` : path;
}

const kindLabel = (k: Space['kind']) => KINDS.find((x) => x.value === k)?.label ?? 'Space';

/**
 * Back from a space: one step back in history when this app has an earlier screen (My garden, the floor
 * plan, a plant), else My garden in place of this page (a space opened straight from a link).
 */
function useBack(): () => void {
  const navigate = useNavigate();
  const location = useLocation();
  const { demo } = useServices();
  return () => {
    if (location.key !== 'default') navigate(-1);
    else navigate(demoPath('/garden', demo), { replace: true });
  };
}

function NoCity() {
  const { demo } = useServices();
  return (
    <Card data-testid="light-no-city">
      <p className="light-card__empty">
        The sun's path depends on where you live. <Link to={demoPath('/settings', demo)}>Set your city in Settings</Link> to see the hours of sun here.
      </p>
    </Card>
  );
}

function FacingCard({ facing, onFacing }: { facing: Facing | null; onFacing: (f: Facing) => void }) {
  const { profile } = useServices();
  return (
    <Card data-testid="facing-card">
      <h2 className="light-card__title">Which way does it face?</h2>
      <p className="light-card__line" data-testid="facing-value">
        {facing ? `Faces ${FACING_NAME[facing].toLowerCase()} (${facing})` : 'Not set yet'}
      </p>
      <Compass value={facing} onChange={onFacing} />
      <FacingHelper city={profile?.city ?? null} onFacing={onFacing} />
    </Card>
  );
}

function OpennessCard({ value, onChange }: { value: Space['openness']; onChange: (o: Space['openness']) => void }) {
  return (
    <Card>
      <h2 className="light-card__title">How open is it?</h2>
      <OpennessPicker value={value} onChange={onChange} />
    </Card>
  );
}

/** `/space/new`: a name, a kind, the facing and the openness, then Save. */
function NewSpace() {
  const services = useServices();
  const toast = useToast();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Space['kind']>('balcony');
  const [facing, setFacing] = useState<Facing | null>(null);
  // The openness follows the kind (a balcony starts covered, a terrace open) until the person picks one.
  const [picked, setPicked] = useState<Space['openness'] | null>(null);
  const openness = picked ?? defaultOpenness(kind);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!name.trim()) {
      setError('Give it a name, such as Living balcony.');
      return;
    }
    setBusy(true);
    try {
      const s = await saveNewSpace(services, { name, kind, facing, openness });
      navigate(demoPath(`/space/${s.id}`, services.demo), { replace: true });
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
      setBusy(false);
    }
  };

  return (
    <Screen name="space">
      <TopBar title="New space" back={() => navigate(-1)} />
      <div className="ui-body light-body">
        <Card>
          {/* The name says next (s54): Enter moves to Kind and never saves the space before its facing and openness. */}
          <Form onSubmit={() => void save()}>
            <Field label="Name" error={error}>
              <TextInput value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={40} autoComplete="off" enterKeyHint="next" data-testid="input-space-name" />
            </Field>
            <Field label="Kind">
              <Select value={kind} onChange={(e) => setKind(e.currentTarget.value as Space['kind'])} options={KINDS} data-testid="input-space-kind" />
            </Field>
          </Form>
        </Card>
        <FacingCard facing={facing} onFacing={setFacing} />
        <OpennessCard value={openness} onChange={setPicked} />
        <Button variant="main" block busy={busy} onClick={() => void save()} data-testid="act-save-space">
          Save space
        </Button>
      </div>
    </Screen>
  );
}

function RenameSheet({ space, open, onClose }: { space: Space; open: boolean; onClose: () => void }) {
  const services = useServices();
  const toast = useToast();
  const [name, setName] = useState(space.name);
  const [kind, setKind] = useState(space.kind);
  const [error, setError] = useState<string | undefined>();
  const save = async () => {
    const n = name.trim().slice(0, 40);
    if (!n) {
      setError('A space needs a name.');
      return;
    }
    try {
      await patchSpace(services, space.id, { name: n, kind });
      onClose();
    } catch {
      toast.show('That did not save. Try again.', { tone: 'error' });
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Name and kind" testId="sheet-rename-space">
      <Form onSubmit={() => void save()}>
        <Field label="Name" error={error}>
          <TextInput value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={40} autoComplete="off" enterKeyHint="done" data-testid="input-rename-space" />
        </Field>
        <Field label="Kind">
          <Select value={kind} onChange={(e) => setKind(e.currentTarget.value as Space['kind'])} options={KINDS} />
        </Field>
        <Button type="submit" variant="main" block data-testid="act-rename-space">
          Save
        </Button>
      </Form>
    </Sheet>
  );
}

function PlantsHere({ spaceId }: { spaceId: string }) {
  const { uid, demo } = useServices();
  const addHere = (
    <Link className="light-add-here" to={demoPath('/plants', demo)} onClick={() => rememberSpace(spaceId)} data-testid="act-add-here">
      Add a plant here
    </Link>
  );
  const { rows, loading } = useCol<PlantEntry>(uid ? paths.plants(uid) : null, { where: [['spaceId', '==', spaceId]] });
  const here = rows.filter((e) => e.status !== 'gone').sort((a, b) => a.createdAt - b.createdAt);
  return (
    <Card data-testid="space-plants">
      <h2 className="light-card__title">Plants in this space</h2>
      {loading ? null : here.length ? (
        <ul className="light-plants">
          {here.map((e) => {
            const { name } = namesOf(e);
            return (
              <li key={e.id} className="light-plant" data-testid="space-plant">
                <Link to={demoPath(`/garden/plant/${e.id}`, demo)} className="light-plant__link">
                  <PlantThumb thumb={e.thumb} seed={e.id} size={44} />
                  <span className="light-plant__name">{name}</span>
                </Link>
                <FitBadge entryId={e.id} />
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="light-card__line" data-testid="space-plants-empty">
          No plants here yet.
        </p>
      )}
      {loading ? null : addHere}
    </Card>
  );
}

function ExistingSpace({ id }: { id: string }) {
  const services = useServices();
  const { uid, profile, clock, demo } = services;
  const toast = useToast();
  const back = useBack();
  const { doc: space, loading } = useDoc<Space>(uid ? `${paths.spaces(uid)}/${id}` : null);
  const { rows: obs } = useCol<LightObs>(uid ? paths.observations(uid) : null, { where: [['spaceId', '==', id]] });
  const [photoOpen, setPhotoOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);

  if (loading) {
    return (
      <Screen name="space">
        <TopBar title="Space" back={back} />
        <div className="ui-body">
          <Spinner />
        </div>
      </Screen>
    );
  }
  if (!space) {
    return (
      <Screen name="space">
        <TopBar title="Space" back={back} />
        <div className="ui-body">
          <EmptyState title="This space is gone" body="It may have been deleted. Your plants are still in My garden." action={<Link className="ui-btn ui-btn--main" to={demoPath('/garden', demo)}>Go to My garden</Link>} />
        </div>
      </Screen>
    );
  }

  const set = (fields: Partial<Pick<Space, 'facing' | 'openness'>>) => {
    patchSpace(services, space.id, fields).catch(() => toast.show('That did not save. Try again.', { tone: 'error' }));
  };
  const city = profile?.city ?? null;
  const now = clock.now();

  const remove = async () => {
    setConfirm(false);
    try {
      await deleteSpace(services, space.id);
      toast.show('Space deleted. Its plants are under No space yet.');
      back();
    } catch {
      toast.show('That did not delete. Try again.', { tone: 'error' });
    }
  };

  return (
    <Screen name="space">
      <TopBar
        title={space.name}
        back={back}
        right={
          <Button variant="plain" onClick={() => setRenameOpen(true)} data-testid="act-edit-space">
            Edit
          </Button>
        }
      />
      <div className="ui-body light-body">
        <p className="light-kind" data-testid="space-kind">
          {kindLabel(space.kind)}
        </p>
        {city ? <LightCard space={space} obs={obs} city={city} now={now} /> : <NoCity />}
        {city ? <LightStrip obs={obs} city={city} now={now} /> : null}
        <FacingCard facing={space.facing} onFacing={(facing) => set({ facing })} />
        <OpennessCard value={space.openness} onChange={(openness) => set({ openness })} />
        <PlantsHere spaceId={space.id} />
        <Button variant="danger" block onClick={() => setConfirm(true)} data-testid="act-delete-space">
          Delete space
        </Button>
      </div>
      <Button variant="main" className="light-fab" onClick={() => setPhotoOpen(true)} data-testid="act-add-lightphoto">
        Add a light photo
      </Button>
      <LightPhotoSheet open={photoOpen} onClose={() => setPhotoOpen(false)} spaceId={space.id} />
      <RenameSheet key={`${space.name}|${space.kind}|${renameOpen}`} space={space} open={renameOpen} onClose={() => setRenameOpen(false)} />
      <ConfirmDialog
        open={confirm}
        title="Delete this space?"
        body="Its plants stay in your garden under No space yet. Its light photos are deleted with it."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(false)}
      />
    </Screen>
  );
}

export function SpaceScreen() {
  const { id = '' } = useParams();
  const { uid } = useServices();
  if (!uid) {
    return (
      <Screen name="space">
        <TopBar title="Space" />
        <div className="ui-body">
          <EmptyState title="Sign in to see your spaces" body="Spaces and their light are kept with your garden." />
        </div>
      </Screen>
    );
  }
  return id === 'new' ? <NewSpace /> : <ExistingSpace key={id} id={id} />;
}
