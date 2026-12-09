/*
  Signs RS256 JWTs with a throwaway key, for tests of access-token checks.
  WebCrypto only, so the tests need no JOSE library of their own.
*/

function toBase64Url(bytes: Uint8Array | string): string {
  const buffer = typeof bytes === "string" ? Buffer.from(bytes) : Buffer.from(bytes);
  return buffer.toString("base64url");
}

export type TestSigner = {
  kid: string;
  jwks: { keys: Array<Record<string, unknown>> };
  sign: (payload: Record<string, unknown>, header?: Record<string, unknown>) => Promise<string>;
};

export async function createTestSigner(kid = "test-key"): Promise<TestSigner> {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    kid,
    jwks: { keys: [{ kty: publicJwk.kty, n: publicJwk.n, e: publicJwk.e, alg: "RS256", use: "sig", kid }] },
    sign: async (payload, header = {}) => {
      const encodedHeader = toBase64Url(JSON.stringify({ alg: "RS256", typ: "at+jwt", kid, ...header }));
      const encodedPayload = toBase64Url(JSON.stringify(payload));
      const signature = await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        pair.privateKey,
        new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`),
      );
      return `${encodedHeader}.${encodedPayload}.${toBase64Url(new Uint8Array(signature))}`;
    },
  };
}
