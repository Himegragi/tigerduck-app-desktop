/** One certificate of a refused chain, as the pin-mismatch prompt lists it. */
export interface TlsCertificateSummary {
  name: string;
  issuer: string;
  /** ISO 8601. */
  notBefore?: string;
  /** ISO 8601. */
  notAfter?: string;
  /** Uppercase hex pairs separated by spaces. */
  sha256Fingerprint: string;
}

/** A school certificate chain the pins refused that the student may continue past. */
export interface TlsPinPrompt {
  /** Answers name the prompt they answer, so a late answer never applies to a newer one. */
  id: number;
  host: string;
  /** The pin set's domains, which a Continue trusts the chain for. */
  domains: string[];
  issuerOrganization?: string;
  /** Leaf first, up to the trust anchor. */
  certificates: TlsCertificateSummary[];
}
