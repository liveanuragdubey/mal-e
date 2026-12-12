// The privacy page at /privacy (R-32): every row of PRIVACY_ROWS, who to ask, how Photo help works.
import { Link, useNavigate } from 'react-router-dom';
import { APP_NAME } from '../config/app';
import { useServices } from '../data/core/services';
import { PRIVACY_ROWS } from '../domain/privacy';
import { Card, Screen, TopBar } from '../ui';
import './settings.css';

function withDemo(path: string, demo: boolean): string {
  return demo ? `${path}?demo=1` : path;
}

export function PrivacyScreen() {
  const { demo } = useServices();
  const navigate = useNavigate();
  return (
    <Screen name="privacy">
      <TopBar title="Privacy" back={() => navigate(withDemo('/settings', demo))} />
      <div className="ui-body st-list">
        <Card className="st-section">
          <p className="st-note">
            What {APP_NAME} keeps, where it lives, who can see it and for how long. You can take all of it out or delete it from
            Settings.
          </p>
        </Card>

        <ul className="st-list" data-testid="privacy-rows">
          {PRIVACY_ROWS.map((r) => (
            <li key={r.what}>
              <Card className="st-privacy-row" data-testid="privacy-row">
                <p className="st-privacy-row__what">{r.what}</p>
                <dl>
                  <dt>Where</dt>
                  <dd>{r.where}</dd>
                  <dt>Who sees it</dt>
                  <dd>{r.who}</dd>
                  <dt>Kept</dt>
                  <dd>{r.kept}</dd>
                </dl>
              </Card>
            </li>
          ))}
        </ul>

        <Card className="st-section" data-testid="privacy-photo-help">
          <h2 className="st-section__title">How Photo help works</h2>
          <p className="st-note">
            When you ask about a photo, it is shrunk on your phone and sent to the app's server function. When the live service is on, the
            function passes it to Google's Gemini API for an answer, and keeps nothing itself. The app uses Gemini's free tier, under which
            Google may use what is sent, the photo included, to improve its products. The photo is stored in the app only if you save the
            result to a plant.
          </p>
          <p className="st-note">
            When Photo help names a plant the catalogue does not hold yet and you confirm it, the plant's names and care guide join the
            catalogue for every member. Your photo does not.
          </p>
        </Card>

        <Card className="st-section" data-testid="privacy-feedback">
          <h2 className="st-section__title">Feedback</h2>
          <p className="st-note">
            What you write in Settings under Feedback (the subject, the message and any files) is kept with your name and Google e-mail,
            so the app owner can read it and write back. A copy may go to the owner's e-mail. Delete my account removes the kept
            messages; a copy already e-mailed stays in the owner's mailbox.
          </p>
        </Card>

        <Card className="st-section" data-testid="privacy-who-to-ask">
          <h2 className="st-section__title">Questions</h2>
          <p className="st-note">
            Ask the person who invited you, or the app owner. They can explain anything on this page or remove something for you.
          </p>
          <p className="st-note">
            <Link className="st-link" to={withDemo('/settings', demo)} data-testid="act-open-settings">
              Back to Settings
            </Link>
          </p>
        </Card>
      </div>
    </Screen>
  );
}
