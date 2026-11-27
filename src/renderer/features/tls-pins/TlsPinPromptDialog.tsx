import { ChevronDown, ChevronLeft, ChevronRight, LockKeyhole } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { TlsCertificateSummary, TlsPinPrompt } from "../../../shared/tls-pins";
import { useLocalization } from "../../localization";
import { returnToWindow } from "../../window-return";
import "./tls-pin-prompt.css";

/** Fills `%@`, or `%1$@` and `%2$@`, the way the Apple app's format strings expect. */
function format(template: string, ...values: string[]) {
  let next = 0;
  return template.replace(/%(?:(\d)\$)?@/g, (_match, position?: string) =>
    values[position ? Number(position) - 1 : next++] ?? "");
}

// The Mac app's full date: a fixed year/month/day in local time.
function fullDate(value: string | undefined) {
  if (!value) return undefined;
  const date = new Date(value);
  const pad = (number: number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
}

function validity(certificate: TlsCertificateSummary) {
  return [fullDate(certificate.notBefore), fullDate(certificate.notAfter)].filter(Boolean).join(" – ");
}

/**
 * Mirrors the Mac app's TLSPinPromptSheet. The main process decides when to ask and what an
 * answer means; this only shows the question. Escape closes it unanswered, which stores nothing.
 */
export function TlsPinPromptDialog() {
  const [prompt, setPrompt] = useState<TlsPinPrompt>();

  useEffect(() => {
    const unsubscribe = window.tigerDuck.onTlsPinPromptChanged((next) => setPrompt(next ?? undefined));
    void window.tigerDuck.getTlsPinPrompt().then((current) => {
      if (current) setPrompt((shown) => shown ?? current);
    });
    return unsubscribe;
  }, []);

  if (!prompt) return null;
  return <PromptDialog key={prompt.id} prompt={prompt} onAnswered={() => setPrompt(undefined)} />;
}

function PromptDialog({ prompt, onAnswered }: { prompt: TlsPinPrompt; onAnswered: () => void }) {
  const { messages, locale } = useLocalization();
  const dialog = useRef<HTMLDialogElement>(null);
  const message = useId();
  const [showsDetails, setShowsDetails] = useState(false);
  const [showsCertificates, setShowsCertificates] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, []);

  function answer(proceed: boolean) {
    onAnswered();
    void window.tigerDuck.answerTlsPinPrompt(prompt.id, proceed).then((refresh) => {
      if (refresh) returnToWindow();
    }, () => {});
  }

  const domains = new Intl.ListFormat(locale, { type: "conjunction", style: "narrow" }).format(prompt.domains);
  const lastIndex = prompt.certificates.length - 1;
  const heading = (index: number) => index === 0
    ? prompt.host
    : index === lastIndex ? messages.tls_certificate_root : messages.tls_certificate_intermediate;

  return (
    <dialog ref={dialog} role="alertdialog" className="tls-pin-prompt"
      aria-label={messages.tls_pin_mismatch_title} aria-describedby={showsCertificates ? undefined : message}
      onCancel={(event) => {
        event.preventDefault();
        answer(false);
      }}>
      {showsCertificates ? (
        <div className="tls-pin-certificates">
          <header>
            <button type="button" className="tls-pin-back" aria-label={messages.action_back} title={messages.action_back}
              autoFocus onClick={() => setShowsCertificates(false)}>
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <h2>{messages.tls_certificate_list_title}</h2>
          </header>
          {prompt.certificates.map((certificate, index) => (
            <CertificateSection key={index} heading={heading(index)} certificate={certificate} />
          ))}
        </div>
      ) : (
        <div className="tls-pin-summary">
          <span className="tls-pin-badge" aria-hidden="true"><LockKeyhole size={28} /></span>
          <h2>{messages.tls_pin_mismatch_title}</h2>
          <p id={message} className="tls-pin-message">{messages.tls_pin_mismatch_message}</p>
          <code className="tls-pin-host">{prompt.host}</code>
          {prompt.issuerOrganization && (
            <p className="tls-pin-issuer">{format(messages.tls_pin_mismatch_issuer, prompt.issuerOrganization)}</p>
          )}
          <button type="button" className="tls-pin-capsule" aria-expanded={showsDetails}
            onClick={() => setShowsDetails((shown) => !shown)}>
            {messages.tls_pin_mismatch_show_details}
            <ChevronDown size={16} aria-hidden="true" data-expanded={showsDetails} />
          </button>
          {showsDetails && (
            <>
              <p className="tls-pin-details">{format(messages.tls_pin_mismatch_details, prompt.host, domains)}</p>
              <button type="button" className="tls-pin-capsule" onClick={() => setShowsCertificates(true)}>
                {messages.tls_pin_mismatch_view_certificate}
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      )}
      <div className="tls-pin-actions">
        <button type="button" onClick={() => answer(false)}>{messages.action_cancel}</button>
        <button type="button" className="primary" onClick={() => answer(true)}>{messages.action_continue}</button>
      </div>
    </dialog>
  );
}

function CertificateSection({ heading, certificate }: { heading: string; certificate: TlsCertificateSummary }) {
  const { messages } = useLocalization();
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>{heading}</h3>
      <dl>
        <dt>{messages.tls_certificate_name}</dt>
        <dd>{certificate.name}</dd>
        <dt>{messages.tls_certificate_issuer}</dt>
        <dd>{certificate.issuer}</dd>
        <dt>{messages.tls_certificate_validity}</dt>
        <dd>{validity(certificate)}</dd>
        <dt>{messages.tls_certificate_fingerprint}</dt>
        <dd className="tls-pin-fingerprint">{certificate.sha256Fingerprint}</dd>
      </dl>
    </section>
  );
}
