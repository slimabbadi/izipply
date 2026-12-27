import type { ReactNode } from 'react';
import { formatCalendarDay } from '@shared/calendar-day';
import { PRIVACY_UPDATED, type LegalPage, type Operator } from '@/lib/legal';
import { isDemoMode } from '@/lib/demo/mode';
import { isLandingOnly, REPO_URL, repoFile, webAnalyticsToken } from '@/lib/site';
import type { WaitlistLocale } from '@/lib/waitlist';

/**
 * The imprint and the website's privacy notice. A careful draft, not legal advice: the owner has
 * them checked before launch.
 */

const filled = (value: string) => value.trim() !== '';

function Address({ operator }: { operator: Operator }) {
  const lines = [
    operator.name,
    operator.register,
    operator.street,
    [operator.postalCode, operator.city].filter(filled).join(' '),
    operator.country,
  ].filter(filled);
  if (lines.length === 0) return null;
  return (
    <p className="lp-legal-address">
      {lines.map((line, i) => (
        <span key={i}>{line}</span>
      ))}
    </p>
  );
}

function Contact({ operator, labels }: { operator: Operator; labels: { email: string; phone: string } }) {
  if (!filled(operator.email) && !filled(operator.phone)) return null;
  return (
    <dl className="lp-legal-kv">
      {filled(operator.email) && (
        <div>
          <dt>{labels.email}</dt>
          <dd><a href={`mailto:${operator.email}`}>{operator.email}</a></dd>
        </div>
      )}
      {filled(operator.phone) && (
        <div>
          <dt>{labels.phone}</dt>
          <dd>{operator.phone}</dd>
        </div>
      )}
    </dl>
  );
}

interface LegalText {
  title: string;
  description: string;
  pending: { title: string; text: string };
  body: ReactNode;
}

export function legalText(locale: WaitlistLocale, page: LegalPage, operator: Operator): LegalText {
  return locale === 'de' ? german(page, operator) : english(page, operator);
}

function german(page: LegalPage, operator: Operator): LegalText {
  const pending = {
    title: 'Angaben folgen',
    text: 'Die Angaben zum Betreiber dieser Website sind noch unvollständig.',
  };
  const contact = { email: 'E-Mail', phone: 'Telefon' };
  if (page === 'imprint') {
    return {
      title: 'Impressum',
      description: 'Impressum der Website izipply: Anbieter und Kontakt.',
      pending,
      body: (
        <>
          <h2>Angaben gemäß § 5 DDG</h2>
          <Address operator={operator} />
          <h2>Kontakt</h2>
          <Contact operator={operator} labels={contact} />
          {filled(operator.vatId) && (
            <>
              <h2>Umsatzsteuer-ID</h2>
              <p>Umsatzsteuer-Identifikationsnummer gemäß § 27a Umsatzsteuergesetz: {operator.vatId}</p>
            </>
          )}
          <h2>Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV</h2>
          {filled(operator.contentResponsible) && <p>{operator.contentResponsible}</p>}
          <h2>Quellcode</h2>
          <p>
            izipply ist Open Source unter der AGPL-3.0. Den Quellcode findest du auf <a href={REPO_URL}>GitHub</a>.
          </p>
        </>
      ),
    };
  }
  return {
    title: 'Datenschutzerklärung',
    description: 'Wie die Website izipply mit deinen Daten umgeht.',
    pending,
    body: (
      <>
        <p className="lp-legal-lede">
          Diese Erklärung gilt für diese Website. Für die Browser-Erweiterung und die Web-App, die du selbst betreibst, gilt
          die <a href={repoFile('PRIVACY.md')}>Datenschutzerklärung der App</a>.
        </p>

        <h2>Wer verantwortlich ist</h2>
        <Address operator={operator} />
        <Contact operator={operator} labels={contact} />

        <h2>Cookies und Website-Statistik</h2>
        <p>
          {isDemoMode()
            ? 'Die Demo setzt ein Cookie mit bis zu sieben Tagen Laufzeit, damit deine Änderungen deiner Demo zugeordnet bleiben.'
            : 'Diese Website setzt keine Cookies. Schriften und Bilder werden von dieser Website geladen.'}
        </p>
        {isDemoMode() && (
          <p>
            Auf demo.izipply.com zählen wir Besuche mit einem eigenen Zähler, ohne Cookies und ohne etwas in deinem Browser zu
            speichern. Er übermittelt den Seitenpfad ohne alles nach einem „?“, angeklickte Links zu izipply.com oder zum Quellcode, dass ein
            E-Mail-Link angeklickt wurde,
            die Website, von der du kommst, dein Land, ob das Fenster schmal ist, und eine Zufallskennung, die nur bis zum nächsten
            Laden der Seite gilt. Der Zähler läuft bei Cloudflare, Inc. Deine IP-Adresse nutzt er nur, um Missbrauch zu begrenzen,
            und gibt sie nicht weiter. Die Zahlen gehen an PostHog in der EU. Sendet dein Browser „Do Not Track“ oder „Global
            Privacy Control“, wirst du nicht gezählt. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse
            ist zu wissen, ob die Demo genutzt wird.
          </p>
        )}
        {webAnalyticsToken() ? (
          <p>
            Auf den Startseiten nutzen wir Cloudflare Web Analytics, um Besuche und Ladezeiten zu messen. Dein Browser lädt dazu
            ein Skript von Cloudflare, Inc. und sendet Messdaten an Cloudflare. Das Skript verwendet keine Cookies oder andere
            Browserspeicher. Wir nutzen die Statistik, um die Website zu verbessern.
            Weitere Informationen findest du in der <a href="https://www.cloudflare.com/privacypolicy/">Datenschutzerklärung von Cloudflare</a>.
          </p>
        ) : !isDemoMode() && <p>Wir verwenden keine Analysewerkzeuge. Auch Skripte werden von dieser Website geladen.</p>}

        <h2>Hosting und Server-Protokolle</h2>
        <p>
          Die Website läuft auf einem Server{filled(operator.hostingProvider) ? ` bei ${operator.hostingProvider}` : ''}. Wenn du sie
          aufrufst, verarbeitet dieser Server Daten, die für die Auslieferung technisch nötig sind: deine IP-Adresse, Datum und
          Uhrzeit, die aufgerufene Adresse und die Angaben deines Browsers (User-Agent). Rechtsgrundlage ist Art. 6 Abs. 1 lit. f
          DSGVO. Unser berechtigtes Interesse ist ein sicherer und funktionierender Betrieb.
        </p>
        <p>
          Die Anwendung selbst führt kein Zugriffsprotokoll. Tritt ein Fehler auf, protokolliert sie die aufgerufene Adresse und
          die Fehlermeldung, aber nicht deine IP-Adresse.{' '}
          {filled(operator.errorReporting)
            ? `Diese Fehlerberichte gehen auch an ${operator.errorReporting}.`
            : 'Diese Fehlerberichte gehen an keinen externen Dienst.'}
        </p>

        {!isLandingOnly() && (
          <>
            <h2>Warteliste für izipply Cloud</h2>
            <p>
              Trägst du dich auf die Warteliste ein, speichern wir deine E-Mail-Adresse, die Sprache der Seite, den Zeitpunkt der
              Anmeldung und welche Fassung des Einwilligungstexts du bestätigt hast. Wir nutzen das nur, um dir Neuigkeiten zum Start von
              izipply Cloud zu schicken. Rechtsgrundlage ist deine Einwilligung (Art. 6 Abs. 1 lit. a DSGVO). Du kannst sie jederzeit
              widerrufen. Dann löschen wir deinen Eintrag. Ohne Widerruf löschen wir ihn, sobald die Warteliste nicht mehr gebraucht
              wird.
            </p>
            <p>
              Um Missbrauch des Formulars zu verhindern, zählt der Server die Anmeldungen je IP-Adresse über zehn Minuten. Die
              IP-Adresse hält er dafür nur im Arbeitsspeicher. Sie kommt nicht in die Datenbank und wird spätestens beim Neustart des
              Servers verworfen (Art. 6 Abs. 1 lit. f DSGVO).
            </p>
          </>
        )}

        <h2>Links zu GitHub</h2>
        <p>
          Links zum Quellcode führen zu GitHub, einer Website der GitHub, Inc. Erst wenn du einem solchen Link folgst, gelten
          dort deren Datenschutzbestimmungen.
        </p>

        <h2>Deine Rechte</h2>
        <p>
          Du hast das Recht auf Auskunft (Art. 15 DSGVO), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung der
          Verarbeitung (Art. 18), Datenübertragbarkeit (Art. 20) und Widerspruch gegen eine Verarbeitung auf Grundlage
          berechtigter Interessen (Art. 21). Eine Einwilligung kannst du jederzeit für die Zukunft widerrufen (Art. 7 Abs. 3).
          Schreib uns dafür an die oben genannte Adresse.
        </p>
        <p>
          Du kannst dich außerdem bei einer Datenschutz-Aufsichtsbehörde beschweren (Art. 77 DSGVO), etwa bei der Behörde
          deines Bundeslands.
        </p>

        <p className="lp-legal-updated">Stand: {formatDate(PRIVACY_UPDATED, 'de')}</p>
      </>
    ),
  };
}

function english(page: LegalPage, operator: Operator): LegalText {
  const pending = {
    title: 'Details to follow',
    text: 'The information about who runs this website is incomplete.',
  };
  const contact = { email: 'Email', phone: 'Phone' };
  if (page === 'imprint') {
    return {
      title: 'Imprint',
      description: 'Legal notice for the izipply website: who runs it and how to reach them.',
      pending,
      body: (
        <>
          <h2>Information under § 5 DDG (German Digital Services Act)</h2>
          <Address operator={operator} />
          <h2>Contact</h2>
          <Contact operator={operator} labels={contact} />
          {filled(operator.vatId) && (
            <>
              <h2>VAT ID</h2>
              <p>VAT identification number under § 27a of the German VAT Act: {operator.vatId}</p>
            </>
          )}
          <h2>Responsible for the content under § 18 (2) MStV</h2>
          {filled(operator.contentResponsible) && <p>{operator.contentResponsible}</p>}
          <h2>Source code</h2>
          <p>
            izipply is open source under the AGPL-3.0. The source code is on <a href={REPO_URL}>GitHub</a>.
          </p>
        </>
      ),
    };
  }
  return {
    title: 'Privacy notice',
    description: 'How the izipply website handles your data.',
    pending,
    body: (
      <>
        <p className="lp-legal-lede">
          This notice covers this website. For the browser extension and the web app you run yourself, see
          the <a href={repoFile('PRIVACY.md')}>app’s privacy policy</a>.
        </p>

        <h2>Who is responsible</h2>
        <Address operator={operator} />
        <Contact operator={operator} labels={contact} />

        <h2>Cookies and website analytics</h2>
        <p>
          {isDemoMode()
            ? 'The demo uses a cookie that lasts up to seven days to keep your changes associated with your demo.'
            : 'This website sets no cookies. It serves fonts and images itself.'}
        </p>
        {isDemoMode() && (
          <p>
            On demo.izipply.com we count visits with our own counter, without cookies and without storing anything in your browser.
            It passes on the page path without anything after a “?”, clicked links to izipply.com or the source code, that an email link
            was clicked, the site you came from, your country, whether the window is narrow, and a random ID that lasts only until the page is loaded again.
            The counter runs on Cloudflare, Inc. It uses your IP address only to limit abuse and does not pass it on. The numbers
            go to PostHog in the EU. If your browser sends “Do Not Track” or “Global Privacy Control”, you are not counted. The
            legal basis is Art. 6(1)(f) GDPR. Our legitimate interest is knowing whether the demo is used.
          </p>
        )}
        {webAnalyticsToken() ? (
          <p>
            We use Cloudflare Web Analytics on the landing pages to measure visits and page load times. Your browser loads a
            script from Cloudflare, Inc. and sends measurements to Cloudflare. The script uses no cookies or other browser
            storage. We use these measurements to improve the site.
            See the <a href="https://www.cloudflare.com/privacypolicy/">Cloudflare privacy policy</a> for more information.
          </p>
        ) : !isDemoMode() && <p>We use no analytics tools. This website also serves its own scripts.</p>}

        <h2>Hosting and server logs</h2>
        <p>
          The website runs on a server{filled(operator.hostingProvider) ? ` hosted by ${operator.hostingProvider}` : ''}. When you
          visit, that server processes what it technically needs to deliver the page: your IP address, the date and time, the
          address requested and what your browser reports about itself (user agent). The legal basis is Art. 6(1)(f) GDPR. Our
          legitimate interest is running the site securely and reliably.
        </p>
        <p>
          The application keeps no access log. When an error occurs, it logs the address requested and the error message, but
          not your IP address.{' '}
          {filled(operator.errorReporting)
            ? `These error reports are also sent to ${operator.errorReporting}.`
            : 'These error reports are not sent to any outside service.'}
        </p>

        {!isLandingOnly() && (
          <>
            <h2>izipply Cloud waitlist</h2>
            <p>
              If you join the waitlist, we store your email address, the language of the page, when you signed up and which version
              of the consent text you agreed to. We use them only to send you news about the izipply Cloud launch. The legal basis is
              your consent (Art. 6(1)(a) GDPR). You can withdraw it at any time, and we then delete your entry. Otherwise we delete it
              once the waitlist is no longer needed.
            </p>
            <p>
              To stop abuse of the form, the server counts sign-ups per IP address over ten minutes. It keeps the IP address in memory
              only. It never goes into the database and is discarded when the server restarts, if not before (Art. 6(1)(f) GDPR).
            </p>
          </>
        )}

        <h2>Links to GitHub</h2>
        <p>
          Links to the source code go to GitHub, a website run by GitHub, Inc. Its privacy terms apply once you follow such a
          link.
        </p>

        <h2>Your rights</h2>
        <p>
          You have the right of access (Art. 15 GDPR), rectification (Art. 16), erasure (Art. 17), restriction of processing
          (Art. 18), data portability (Art. 20) and to object to processing based on legitimate interests (Art. 21). You can
          withdraw consent at any time with effect for the future (Art. 7(3)). Write to the address above.
        </p>
        <p>You can also complain to a data protection supervisory authority (Art. 77 GDPR).</p>

        <p className="lp-legal-updated">Last updated: {formatDate(PRIVACY_UPDATED, 'en')}</p>
      </>
    ),
  };
}

function formatDate(day: string, locale: WaitlistLocale) {
  return formatCalendarDay(day, { dateStyle: 'long' }, locale === 'de' ? 'de-DE' : 'en-GB');
}
