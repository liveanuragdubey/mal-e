// The seller profile form: Start selling and the Profile tab. Save stays off until the visibility line is ticked.
import { useMemo, useState } from 'react';
import { CITIES, searchCities } from '../../catalog/core';
import { Button, Field, Form, Select, TextArea, TextInput } from '../../ui';
import { checkSeller, isClean, MAX, SELLER_KINDS, VISIBLE_LINE, type Errors, type SellerDraft, type SellerField } from './docs';

export function cityName(id: string): string {
  return CITIES.find((c) => c.id === id)?.name ?? '';
}

export function SellerForm({
  initial,
  saveLabel,
  onSave,
}: {
  initial: SellerDraft;
  saveLabel: string;
  /** Resolves when saved; rejects with the message to show. */
  onSave: (d: SellerDraft) => Promise<void>;
}) {
  const [d, setD] = useState<SellerDraft>(initial);
  const [cityQ, setCityQ] = useState(cityName(initial.cityId));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const errors: Errors<SellerField> = tried ? checkSeller(d) : {};
  const cities = useMemo(() => (d.cityId ? [] : searchCities(cityQ, 5)), [cityQ, d.cityId]);

  const set = <K extends keyof SellerDraft>(k: K, v: SellerDraft[K]) => setD((x) => ({ ...x, [k]: v }));

  async function submit() {
    setTried(true);
    setFail(null);
    if (!isClean(checkSeller(d))) return;
    setBusy(true);
    try {
      await onSave(d);
    } catch (e) {
      setFail(e instanceof Error && e.message ? e.message : 'Could not save. Check the connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Form onSubmit={() => void submit()} className="sel-form" data-testid="seller-form">
      <Field label="Shop name" error={errors.name}>
        <TextInput value={d.name} maxLength={MAX.name} autoComplete="organization" enterKeyHint="next" onChange={(e) => set('name', e.target.value)} data-testid="input-shop-name" />
      </Field>
      <Field label="You are a" error={errors.kind}>
        <Select
          value={d.kind}
          onChange={(e) => set('kind', e.target.value as SellerDraft['kind'])}
          options={[{ value: '', label: 'Pick one' }, ...SELLER_KINDS]}
          data-testid="select-shop-kind"
        />
      </Field>
      <Field label="City" error={errors.cityId} hint={d.cityId ? undefined : 'Type a few letters, then pick your city.'}>
        <TextInput
          value={cityQ}
          enterKeyHint="next"
          autoComplete="off"
          onChange={(e) => {
            setCityQ(e.target.value);
            set('cityId', '');
          }}
          data-testid="input-shop-city"
        />
      </Field>
      {cities.length ? (
        <ul className="sel-picks" aria-label="Cities">
          {cities.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="sel-pick"
                onClick={() => {
                  set('cityId', c.id);
                  setCityQ(c.name);
                }}
                data-testid={`pick-city-${c.id}`}
              >
                <span className="sel-pick__name">{c.name}</span>
                <span className="sel-pick__meta">{c.state}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Field label="Area" hint="The part of the city, like Kothrud or Sector 14." error={errors.area}>
        <TextInput value={d.area} maxLength={MAX.area} enterKeyHint="next" onChange={(e) => set('area', e.target.value)} data-testid="input-shop-area" />
      </Field>
      <Field label="WhatsApp number" error={errors.whatsapp ?? errors.contact}>
        <TextInput value={d.whatsapp} type="tel" inputMode="tel" autoComplete="tel-national" enterKeyHint="next" placeholder="98765 43210" onChange={(e) => set('whatsapp', e.target.value)} data-testid="input-shop-whatsapp" />
      </Field>
      <Field label="Phone for calls (optional)" error={errors.phone}>
        <TextInput value={d.phone} type="tel" inputMode="tel" autoComplete="tel-national" enterKeyHint="next" onChange={(e) => set('phone', e.target.value)} data-testid="input-shop-phone" />
      </Field>
      <Field label="About your shop (optional)" hint="What you grow or stock, timings, anything a buyer should know." error={errors.about}>
        <TextArea value={d.about} maxLength={MAX.about} rows={3} onChange={(e) => set('about', e.target.value)} data-testid="input-shop-about" />
      </Field>
      <label className="sel-tick">
        <input type="checkbox" checked={d.agreed} onChange={(e) => set('agreed', e.target.checked)} data-testid="check-shop-visible" />
        <span>{VISIBLE_LINE}</span>
      </label>
      {fail ? (
        <p className="sel-error" role="alert">
          {fail}
        </p>
      ) : null}
      <Button type="submit" variant="main" block busy={busy} disabled={!d.agreed} data-testid="act-save-shop">
        {saveLabel}
      </Button>
    </Form>
  );
}
