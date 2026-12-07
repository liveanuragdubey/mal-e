// A plant's picture with its credit line, or a drawn pot when no photo is registered.
import { photoFor } from '../core';

/** The drawn placeholder: a pot with three leaves. Colours from tokens through catalog.css. */
export function DrawnPlant({ size = 120 }: { size?: number }) {
  return (
    <svg className="cat-drawn" width={size} height={size} viewBox="0 0 120 120" role="img" aria-label="No photo yet" data-testid="plant-placeholder">
      <path className="cat-drawn__leaf" d="M60 70 C40 62 30 44 34 26 C50 30 60 46 60 70 Z" />
      <path className="cat-drawn__leaf cat-drawn__leaf--2" d="M60 70 C78 60 90 44 88 28 C72 32 60 48 60 70 Z" />
      <path className="cat-drawn__leaf cat-drawn__leaf--3" d="M60 72 C56 52 58 30 62 14 C68 30 66 52 60 72 Z" />
      <path className="cat-drawn__pot" d="M36 72 H84 L78 106 H42 Z" />
      <rect className="cat-drawn__rim" x="32" y="68" width="56" height="10" rx="4" />
    </svg>
  );
}

export function PlantPicture({ id, alt }: { id: string; alt: string }) {
  const photo = photoFor(id);
  if (!photo) {
    return (
      <div className="cat-pic cat-pic--drawn">
        <DrawnPlant />
      </div>
    );
  }
  return (
    <figure className="cat-pic">
      <img className="cat-pic__img" src={photo.url} alt={alt} data-testid="plant-photo" loading="lazy" />
      <figcaption className="cat-pic__credit" data-testid="photo-credit">
        {/* the photos slice's credit is already the whole line ("Photo: author, licence, via Wikimedia Commons") */}
        {/^photo\b/i.test(photo.credit) ? photo.credit : `Photo: ${photo.credit}`}
        {photo.licence && !photo.credit.includes(photo.licence) ? `, ${photo.licence}` : ''}
        {photo.source ? (
          <>
            {' · '}
            <a href={photo.source} target="_blank" rel="noopener noreferrer">
              source
            </a>
          </>
        ) : null}
      </figcaption>
    </figure>
  );
}
