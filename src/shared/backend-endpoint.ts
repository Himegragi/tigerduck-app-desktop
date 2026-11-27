/** The TigerDuck backend the app talks to, written like the Mac app: a base URL ending in the API version. */
export interface BackendEndpointState {
  /** The base URL in use: the saved one, else the default. */
  effective: string;
  /** The base URL the student saved, if it still passes the rules. */
  saved: string | null;
}
