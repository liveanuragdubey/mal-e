// Credits and licences: every catalogue photo's credit and licence, then the open-source packages.
import { PACKAGES, photoCredits } from './creditList';

export function CreditsList() {
  const photos = photoCredits();
  return (
    <div className="st-section" data-testid="credits">
      <h3 className="st-section__title">Plant photos</h3>
      {photos.length === 0 ? (
        <p className="st-fine" data-testid="credits-no-photos">
          Plant photos are on their way. Plants without one show a drawing for now.
        </p>
      ) : (
        <ul className="st-credits" data-testid="credits-photos">
          {photos.map((p) => (
            <li key={p.plantId} data-testid="credit-photo">
              <span className="st-credits__name">{p.plantName}</span>
              <br />
              <span className="st-credits__meta">
                {p.credit}
                {p.licence && !p.credit.includes(p.licence) ? ` · ${p.licence}` : ''}
                {p.source ? (
                  <>
                    {' · '}
                    <a href={p.source} target="_blank" rel="noopener noreferrer">
                      source
                    </a>
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      <h3 className="st-section__title">Open-source packages</h3>
      <ul className="st-credits" data-testid="credits-packages">
        {PACKAGES.map((p) => (
          <li key={p.name} data-testid="credit-package">
            <span className="st-credits__name">{p.name}</span>
            <br />
            <span className="st-credits__meta">
              {p.licence} · {p.by}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
