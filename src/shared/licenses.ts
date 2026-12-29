/** One licence or notice file a package ships, copied verbatim. */
export interface LicenseText {
  file: string;
  text: string;
}

/** A package the desktop app ships, as the build found it (Mac's LicenseCatalog.Package). */
export interface LicensedPackage {
  /** Unique within the catalogue: two versions of one package can both ship. */
  identity: string;
  name: string;
  version?: string;
  /** Git revision for a bundled shared resource. */
  revision?: string;
  url?: string;
  /** The SPDX expression the package declares. */
  license: string;
  copyright: string[];
  /** Says what the entry is where the name and version alone do not. */
  note?: string;
  /** TigerDuck's own material, published separately from the app. */
  firstParty?: boolean;
  texts: LicenseText[];
}

/** The bundled component catalogue. The desktop licence ships separately. */
export interface LicenseCatalog {
  packages: LicensedPackage[];
}
