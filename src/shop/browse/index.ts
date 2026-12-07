// Shop browse (s25): the Shop, a listing page, and the `listing.card` slot that posts render.
import { registerSlot } from '../../app/slots';
import { ListingCard } from './ListingCard';

registerSlot('listing.card', ListingCard);

export { ShopScreen } from './ShopScreen';
export { ListingScreen } from './ListingScreen';
export { ListingCard, type ListingCardProps } from './ListingCard';
export { buildEnquiry, buildListingReport, contactLink, enquiryId, parseRef, whatsappMessage, type Ref } from './docs';
