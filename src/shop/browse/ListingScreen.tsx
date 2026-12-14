// `/shop/:id?ref=<postId>.<authorUid>`: one listing, the seller, and Contact seller.
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { track } from '../../analytics/core';
import { getPlant } from '../../catalog/core';
import { APP_NAME } from '../../config/app';
import { useServices } from '../../data/core/services';
import type { Listing, PhotoSquare, Seller } from '../../domain/types';
import { changeListingThumb } from '../seller/actions';
import {
  Button,
  Chip,
  EmptyState,
  Form,
  formatRs,
  PhotoViewer,
  PlantThumb,
  Screen,
  Sheet,
  Spinner,
  SQUARE_CHANGED,
  TextArea,
  TopBar,
  usePhotoUrl,
  useToast,
  WholePhoto,
  Field,
} from '../../ui';
import { checkRef, readListing, readSeller, recordEnquiry, reportListing } from './actions';
import { contactLink, parseRef, REPORT_MAX, whatsappMessage, type Ref } from './docs';
import { CATEGORIES, cityName, demoPath, FULFIL_TEXT, isAvailable, UNAVAILABLE } from './shared';
import './shop.css';

export const PAYMENT_LINE = `You pay the seller directly. ${APP_NAME} takes no payment.`;
export const ENQUIRY_NOTED = 'Enquiry noted.';
export const ENQUIRY_FAILED = 'This enquiry was not noted. Try the button again later.';
export const ENQUIRY_NO_NAME = 'This enquiry was not noted. Your Google account has no name for the seller to see. Add one there, then try again.';

type Loaded = { id: string; listing: Listing | null; seller: Seller | null; ref: Ref | null };

/** A stored thumb is drawn only when it is a picture held in the document itself (s55). A thumb written
 * before the rules checked it could be an outside address, and loading it would tell that host who looked. */
function isDataImage(src: string | undefined | null): src is string {
  return typeof src === 'string' && src.startsWith('data:image/');
}

/**
 * s62: the listing's photo whole, in a box of its own shape (the small picture stands in while the full
 * one loads); a tap opens it full screen. The seller may change the square its small picture shows.
 */
function ListingPhoto({ listing, own, onThumb }: { listing: Listing; own: boolean; onThumb: (thumb: string) => void }) {
  const services = useServices();
  const toast = useToast();
  const [viewing, setViewing] = useState(false);
  const url = usePhotoUrl(services.photos, listing.photoId);
  const thumb = isDataImage(listing.thumb) ? listing.thumb : null;
  if (!url && !thumb) {
    return (
      <div className="shop-photo">
        <PlantThumb size={160} seed={listing.id} />
      </div>
    );
  }
  const changeSquare =
    own && listing.photoId && services.photos.rethumb
      ? async (square: PhotoSquare) => {
          onThumb(await changeListingThumb(services, listing, square));
          toast.show(SQUARE_CHANGED);
        }
      : undefined;
  return (
    <>
      <WholePhoto src={url} placeholder={thumb} alt={listing.title} onOpen={() => setViewing(true)} testId="act-open-listing-photo" imgTestId="listing-photo" />
      <PhotoViewer open={viewing} src={listing.photoId ? url : thumb} alt={listing.title} onClose={() => setViewing(false)} onChangeSquare={changeSquare} />
    </>
  );
}

function ReportSheet({ open, onClose, listingId }: { open: boolean; onClose: () => void; listingId: string }) {
  const services = useServices();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    if (!reason.trim()) {
      setError('Say in a few words what is wrong.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await reportListing(services, listingId, reason);
      setReason('');
      onClose();
      toast.show('Thanks. The admin will take a look.');
    } catch {
      setError('That did not send. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Report this listing" testId="report-sheet">
      <Form onSubmit={() => void send()}>
        <Field label="What is wrong?" error={error}>
          <TextArea value={reason} maxLength={REPORT_MAX} enterKeyHint="send" onChange={(e) => setReason(e.currentTarget.value)} data-testid="report-reason" />
        </Field>
        <Button type="submit" variant="main" block busy={busy} data-testid="act-send-report">
          Send report
        </Button>
      </Form>
    </Sheet>
  );
}

export function ListingScreen() {
  const services = useServices();
  const { store, uid, demo } = services;
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const rawRef = params.get('ref');
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const [state, setState] = useState<Loaded | null>(null);
  const [noted, setNoted] = useState(false);
  const [reporting, setReporting] = useState(false);
  const viewed = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const listing = await readListing(store, id);
      const [seller, ref] = await Promise.all([
        listing ? readSeller(store, listing.seller) : Promise.resolve(null),
        checkRef({ store, uid }, parseRef(rawRef)),
      ]);
      if (live) setState({ id, listing, seller, ref });
    })();
    return () => {
      live = false;
    };
  }, [store, uid, id, rawRef]);

  const ready = state?.id === id ? state : null;
  const listing = ready?.listing ?? null;
  const fromPost = !!ready?.ref;

  useEffect(() => {
    if (!ready || !isAvailable(ready.listing)) return;
    const key = `${id}|${rawRef ?? ''}`;
    if (viewed.current === key) return;
    viewed.current = key;
    track('listing_viewed', { category: ready.listing.category, from_post: !!ready.ref });
  }, [ready, id, rawRef]);

  function back() {
    if (location.key !== 'default') navigate(-1);
    else navigate(demoPath('/shop', demo), { replace: true });
  }

  if (!ready) {
    return (
      <Screen name="shop-listing">
        <TopBar title="Listing" back={back} />
        <div className="ui-body">
          <Spinner label="Loading the listing" />
        </div>
      </Screen>
    );
  }

  if (!isAvailable(listing)) {
    return (
      <Screen name="shop-listing">
        <TopBar title="Listing" back={back} />
        <div className="ui-body">
          <EmptyState
            testId="listing-gone"
            title={UNAVAILABLE}
            body="The seller has paused or sold this one. Plenty more in the Shop."
            action={
              <Link className="ui-btn ui-btn--main" to={demoPath('/shop', demo)} data-testid="act-open-shop">
                Go to the Shop
              </Link>
            }
          />
        </div>
      </Screen>
    );
  }

  const l = listing;
  const seller = ready.seller;
  const price = formatRs(l.pricePaise);
  const link = seller ? contactLink(seller.contact, whatsappMessage(l.title, price, APP_NAME)) : null;
  const own = uid !== null && uid === l.seller;
  const plant = l.catalogId ? getPlant(l.catalogId) : null;
  const category = CATEGORIES.find((c) => c.value === l.category)?.label ?? 'Other';

  function contact() {
    if (!link) return;
    // No preventDefault and no await: the anchor opens WhatsApp or the dialler while the write runs.
    // 'recorded', 'referred' (the day's enquiry gained this post's ref) and 'already' (a same-day repeat)
    // all mean the seller has the enquiry. Any other refusal rejects: the seller got nothing, so no
    // "Enquiry noted." line, only the error toast.
    const method = link.method;
    const named = !!services.auth.user()?.displayName?.trim();
    recordEnquiry(services, l, ready!.ref).then(
      () => {
        setNoted(true);
        track('seller_contacted', { method, from_post: fromPost });
      },
      () => {
        setNoted(false);
        toast.show(named ? ENQUIRY_FAILED : ENQUIRY_NO_NAME, { tone: 'error' });
      },
    );
  }

  return (
    <Screen name="shop-listing">
      <TopBar title="Listing" back={back} />
      <div className="ui-body shop-listing">
        <ListingPhoto listing={l} own={own} onThumb={(thumb) => setState((st) => (st && st.listing ? { ...st, listing: { ...st.listing, thumb } } : st))} />

        <section className="shop-detail">
          <div className="shop-detail__chips">
            <Chip tone="sun">{category}</Chip>
            {plant ? (
              <Link className="ui-chip ui-chip--leaf shop-plant" to={demoPath(`/plants/${plant.id}`, demo)} data-testid="listing-plant">
                {plant.english}
              </Link>
            ) : null}
          </div>
          <h2 className="shop-detail__title">{l.title}</h2>
          <p className="shop-detail__price" data-testid="listing-price">
            {price} <span className="shop-detail__unit">{l.unit}</span>
          </p>
          <p className="shop-detail__fulfil" data-testid="listing-fulfil">
            {FULFIL_TEXT[l.fulfil]}
          </p>
          {l.note ? <p className="shop-detail__note">{l.note}</p> : null}
          {l.rewardText ? (
            <p className="shop-reward" data-testid="listing-reward">
              <strong>Sent by a friend?</strong> {l.rewardText}
            </p>
          ) : null}
        </section>

        <section className="shop-seller" data-testid="listing-seller">
          <h3 className="shop-seller__name">{seller?.name ?? l.sellerName}</h3>
          <p className="shop-seller__area">{[seller?.area, cityName(l.cityId)].filter(Boolean).join(', ')}</p>
          {seller?.about ? <p className="shop-seller__about">{seller.about}</p> : null}
        </section>

        <p className="shop-pay" data-testid="listing-payment">
          {PAYMENT_LINE}
        </p>

        <Button variant="plain" onClick={() => setReporting(true)} data-testid="act-report-listing">
          Report this listing
        </Button>
      </div>

      <div className="shop-bar ui-col-fixed" data-toast-lift>
        {own ? (
          <p className="shop-bar__state">This is your listing. Change it in My shop.</p>
        ) : link ? (
          <>
            {noted ? (
              <p className="shop-bar__state" data-testid="enquiry-noted" role="status">
                {ENQUIRY_NOTED}
              </p>
            ) : (
              <p className="shop-bar__state">{price}</p>
            )}
            <a className="ui-btn ui-btn--main shop-bar__go" href={link.href} target="_blank" rel="noopener noreferrer" onClick={contact} data-testid="act-contact-seller" data-method={link.method}>
              Contact seller
            </a>
          </>
        ) : (
          <p className="shop-bar__state">The seller has not added a number yet.</p>
        )}
      </div>

      <ReportSheet open={reporting} onClose={() => setReporting(false)} listingId={l.id} />
    </Screen>
  );
}
