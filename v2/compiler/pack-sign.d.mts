export declare const PACK_SIGNING_ALG: string;
export declare const PACK_SIGNING_PUBLIC_KEY_B64: string;
export declare function resolveSigningKeyPath(): string;
export declare function normalizeCanonicalMirrors(mirrors: unknown): string[];
export declare function canonicalManifestPayload(manifest: Record<string, unknown>): string;
export declare function signManifest<T extends Record<string, unknown>>(
  manifest: T,
  privateKeyPem: string,
): T & { sigAlg: string; signature: string };
export declare function verifyManifestSignature(
  manifest: Record<string, unknown>,
  pubKeyB64?: string,
): boolean;
export declare function signManifestWithLocalKey<T extends Record<string, unknown>>(
  manifest: T,
): T & { sigAlg: string; signature: string };
