// My shop at /my-shop (s26): Start selling for someone who is not a seller yet, then three tabs:
// Listings, Enquiries and Profile. The tab sits in the address (?tab=) so a reload keeps it.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useCol, useDoc, useServices } from '../../data/core/services';
import { paths } from '../../data/core/paths';
import type { Enquiry, Listing, Seller } from '../../domain/types';
import { Badge, Button, Card, ConfirmDialog, EmptyState, HeaderBand, PlantThumb, Screen, Spinner, TopBar, formatDay, formatRs, savedText, useToast } from '../../ui';
import { deleteListing, enquiryRows, myEnquiriesQuery, myListingsQuery, referrerNames, saveSellerProfile, setListingStatus, startSelling, stopSelling } from './actions';
import { emptySellerDraft, sellerDraftOf } from './docs';
import { ListingSheet } from './ListingSheet';
import { SellerForm, cityName } from './SellerForm';
import './seller.css';

export type ShopTab = 'listings' | 'enquiries' | 'profile';
const TABS: { value: ShopTab; label: string }[] = [
  { value: 'listings', label: 'Listings' },
  { value: 'enquiries', label: 'Enquiries' },
  { value: 'profile', label: 'Profile' },
];
const isTab = (v: string | null): v is ShopTab => TABS.some((t) => t.value === v);

export const INTRO_LINES = [
  'Selling here is free. No fees, no commission.',
  'Your shop name, area and number are shown to members, so buyers can reach you.',
  'Buyers pay you directly, the way you already take payments.',
];

export function MyShopScreen() {
  const { uid } = useServices();
  if (!uid) {
    return (
      <Screen name="my-shop">
        <TopBar title="My shop" />
        <div className="ui-body">
          <EmptyState title="Sign in to sell" body="My shop is for members. Sign in from the Welcome screen first." />
        </div>
      </Screen>
    );
  }
  return <MyShop uid={uid} />;
}

function MyShop({ uid }: { uid: string }) {
  const { doc: seller, loading } = useDoc<Seller>(paths.seller(uid));
  const [starting, setStarting] = useState(false);

  if (loading) {
    return (
      <Screen name="my-shop">
        <TopBar title="My shop" />
        <div className="ui-body sel-center">
          <Spinner />
        </div>
      </Screen>
    );
  }
  if (!seller) return starting ? <StartForm uid={uid} onCancel={() => setStarting(false)} /> : <Intro onStart={() => setStarting(true)} />;
  return <ShopDesk seller={seller} />;
}

function Intro({ onStart }: { onStart: () => void }) {
  return (
    <Screen name="my-shop">
      <HeaderBand title="My shop" line="Sell plants, pots and soil to members near you." />
      <div className="ui-body">
        <Card className="sel-intro" data-testid="shop-intro">
          <h2 className="sel-h2">What selling here means</h2>
          <ul className="sel-lines">
            {INTRO_LINES.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <Button variant="main" block onClick={onStart} data-testid="act-start-selling">
            Start selling
          </Button>
        </Card>
      </div>
    </Screen>
  );
}

function StartForm({ uid, onCancel }: { uid: string; onCancel: () => void }) {
  const services = useServices();
  const toast = useToast();
  return (
    <Screen name="my-shop">
      <TopBar title="Start selling" back={onCancel} />
      <div className="ui-body">
        <p className="sel-lead">Two minutes, and members can find you. You can change any of this later.</p>
        <SellerForm
          initial={emptySellerDraft(services.profile?.city?.id ?? '')}
          saveLabel="Start selling"
          onSave={async (d) => {
            await startSelling({ ...services, uid }, d);
            toast.show(savedText(services.store, 'Your shop is open. Add your first listing.'));
          }}
        />
      </div>
    </Screen>
  );
}

function ShopDesk({ seller }: { seller: Seller }) {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: ShopTab = isTab(raw) ? raw : 'listings';
  function choose(t: ShopTab) {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    setParams(next, { replace: true });
  }
  return (
    <Screen name="my-shop">
      <TopBar title={seller.name} />
      <div className="ui-body">
        <p className="sel-meta">
          {[cityName(seller.cityId), seller.area].filter(Boolean).join(', ')}
        </p>
        <div className="ui-seg" role="tablist" aria-label="My shop">
          {TABS.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={t.value === tab}
              className={`ui-seg__opt${t.value === tab ? ' ui-seg__opt--on' : ''}`}
              onClick={() => choose(t.value)}
              data-testid={`tab-${t.value}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab === 'listings' ? <ListingsTab seller={seller} /> : tab === 'enquiries' ? <EnquiriesTab seller={seller} /> : <ProfileTab seller={seller} />}
      </div>
    </Screen>
  );
}

const STATUS_LABEL: Record<Listing['status'], string> = { active: 'Active', paused: 'Paused', sold: 'Sold' };

function ListingsTab({ seller }: { seller: Seller }) {
  const services = useServices();
  const toast = useToast();
  const { rows, loading } = useCol<Listing>(paths.listings, myListingsQuery(seller.uid));
  const [editing, setEditing] = useState<Listing | null | 'new'>(null);
  const [deleting, setDeleting] = useState<Listing | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function flip(l: Listing) {
    setBusy(l.id);
    try {
      await setListingStatus(services, l, l.status === 'active' ? 'paused' : 'active');
      toast.show(savedText(services.store, l.status === 'active' ? 'Paused. Buyers will not see it.' : 'Back on sale.'));
    } catch {
      toast.show('Could not change it. Check the connection and try again.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function remove(l: Listing) {
    setDeleting(null);
    setBusy(l.id);
    try {
      const photoGone = await deleteListing(services, l);
      toast.show(photoGone ? 'Listing deleted.' : 'Listing deleted. Its photo could not be removed yet.');
    } catch {
      toast.show('Could not delete it. Check the connection and try again.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="sel-panel" data-testid="panel-listings">
      {loading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState testId="listings-empty" title="Nothing on sale yet" body="Add your first listing: a plant, a pot, a bag of cocopeat. Members in your city will see it in the Shop." />
      ) : (
        <ul className="sel-list">
          {rows.map((l) => (
            <li key={l.id}>
              <Card className="sel-card" data-testid={`listing-${l.id}`}>
                <div className="sel-card__top">
                  <PlantThumb thumb={l.thumb} seed={l.id} size={56} alt="" />
                  <div className="sel-card__text">
                    <h3 className="sel-card__title">{l.title}</h3>
                    <p className="sel-card__price">
                      {formatRs(l.pricePaise)} <span className="sel-card__unit">{l.unit}</span>
                    </p>
                    <div className="sel-badges">
                      {l.status !== 'active' ? <Badge tone="sun">{STATUS_LABEL[l.status]}</Badge> : null}
                      {l.hidden ? <Badge tone="pink">Hidden by the admin</Badge> : null}
                    </div>
                  </div>
                </div>
                <div className="sel-actions">
                  <Button onClick={() => setEditing(l)} disabled={busy === l.id} data-testid="act-edit-listing">
                    Edit
                  </Button>
                  {l.status === 'active' ? (
                    <Button onClick={() => void flip(l)} disabled={busy === l.id} data-testid="act-pause-listing">
                      Pause
                    </Button>
                  ) : l.status === 'paused' ? (
                    <Button onClick={() => void flip(l)} disabled={busy === l.id} data-testid="act-resume-listing">
                      Resume
                    </Button>
                  ) : null}
                  <Button variant="plain" onClick={() => setDeleting(l)} disabled={busy === l.id} data-testid="act-delete-listing">
                    Delete
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <div className="sel-fab-room" aria-hidden="true" />
      <Button variant="main" className="sel-fab" data-toast-lift onClick={() => setEditing('new')} data-testid="act-add-listing">
        Add listing
      </Button>
      <ListingSheet open={editing !== null} seller={seller} listing={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this listing?"
        body={deleting ? `"${deleting.title}" and its photo go for good. Enquiries already sent stay.` : undefined}
        confirmLabel="Delete"
        danger
        onConfirm={() => deleting && void remove(deleting)}
        onCancel={() => setDeleting(null)}
      />
    </section>
  );
}

function EnquiriesTab({ seller }: { seller: Seller }) {
  const services = useServices();
  const { rows: enquiries, loading } = useCol<Enquiry>(paths.enquiries, myEnquiriesQuery(seller.uid));
  const { rows: listings } = useCol<Listing>(paths.listings, myListingsQuery(seller.uid));
  const [names, setNames] = useState<Record<string, string | null>>({});
  const refKey = enquiries
    .map((e) => e.ref?.postId ?? '')
    .filter(Boolean)
    .join(',');

  useEffect(() => {
    if (!refKey) return;
    let live = true;
    void referrerNames(services.store, enquiries).then((n) => live && setNames(n));
    return () => {
      live = false;
    };
    // refKey covers the referring posts of the enquiries.
  }, [services.store, refKey]);

  const rows = enquiryRows(enquiries, listings, names);

  return (
    <section className="sel-panel" data-testid="panel-enquiries">
      {loading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState testId="enquiries-empty" title="No enquiries yet" body="When a member taps Contact seller on one of your listings, it shows here. Share a listing in Social to get the word out." />
      ) : (
        <ul className="sel-list">
          {rows.map((r) => (
            <li key={r.id}>
              <Card className="sel-card" data-testid={`enquiry-${r.id}`}>
                <div className="sel-enq">
                  <span className="sel-enq__who">{r.buyerName}</span>
                  <span className="sel-enq__when">{formatDay(r.at)}</span>
                </div>
                <p className="sel-enq__about">About {r.listing}</p>
                {r.via ? <p className="sel-enq__via">{r.via}</p> : null}
              </Card>
            </li>
          ))}
        </ul>
      )}
      {rows.length ? <p className="sel-meta">Buyers message or call you on your own number; reply to them there.</p> : null}
    </section>
  );
}

export const STOP_TITLE = 'Stop selling?';
export const STOP_BODY = 'Your shop name, area and number come off the app, and every listing goes with its photo. Your garden, posts and account stay. You can start selling again any time.';
export const STOPPED = 'You have stopped selling. Your shop and number are off the app.';

function ProfileTab({ seller }: { seller: Seller }) {
  const services = useServices();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [stopping, setStopping] = useState(false);

  async function stop() {
    setAsking(false);
    setStopping(true);
    try {
      const { photosLeft } = await stopSelling(services);
      // The seller document is gone, so My shop goes back to its intro and this tab unmounts.
      toast.show(photosLeft ? `${STOPPED} ${photosLeft === 1 ? 'One listing photo' : 'Some listing photos'} could not be removed yet.` : STOPPED);
    } catch {
      setStopping(false);
      toast.show('Could not stop selling. Check the connection and try again.', { tone: 'error' });
    }
  }

  return (
    <section className="sel-panel" data-testid="panel-profile">
      <SellerForm
        key={`${seller.name}|${seller.cityId}|${seller.area}`}
        initial={sellerDraftOf(seller)}
        saveLabel="Save shop"
        onSave={async (d) => {
          await saveSellerProfile(services, seller, d);
          toast.show(savedText(services.store, 'Shop saved.'));
        }}
      />
      <Card className="sel-intro" data-testid="stop-selling">
        <h2 className="sel-h2">Stop selling</h2>
        <p className="sel-meta">Takes your shop, your number and all your listings off the app. Your garden and posts stay.</p>
        <Button block busy={stopping} onClick={() => setAsking(true)} data-testid="act-stop-selling">
          Stop selling
        </Button>
      </Card>
      <ConfirmDialog
        open={asking}
        title={STOP_TITLE}
        body={STOP_BODY}
        confirmLabel="Stop selling"
        danger
        onConfirm={() => void stop()}
        onCancel={() => setAsking(false)}
      />
    </section>
  );
}
