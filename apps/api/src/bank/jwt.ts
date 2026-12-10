/**
 * JWT de Enable Banking: RS256, `kid` = id de la aplicación, firmado con su clave privada.
 * Caduca en 1 h y se regenera antes (la API admite hasta 24 h). El token nunca se escribe en
 * logs (R22).
 */
import { createSign, type KeyObject } from "node:crypto";

export const JWT_ISSUER = "enablebanking.com";
export const JWT_AUDIENCE = "api.enablebanking.com";
/** Vida del token, en segundos. */
export const JWT_TTL_SECONDS = 3600;
/** Se regenera si le quedan menos de estos segundos. */
const RENEW_MARGIN_SECONDS = 300;

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/** Firma un JWT nuevo. `nowSeconds` = instante actual en segundos Unix. */
export function signJwt(appId: string, privateKey: KeyObject, nowSeconds: number): string {
  const header = base64url(JSON.stringify({ typ: "JWT", alg: "RS256", kid: appId }));
  const payload = base64url(
    JSON.stringify({
      iss: JWT_ISSUER,
      aud: JWT_AUDIENCE,
      iat: nowSeconds,
      exp: nowSeconds + JWT_TTL_SECONDS,
    }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${signer.sign(privateKey).toString("base64url")}`;
}

/** Devuelve el JWT vigente y firma otro cuando al actual le quedan menos de 5 min. */
export function jwtProvider(
  appId: string,
  privateKey: KeyObject,
  nowMs: () => number,
): () => string {
  let token = "";
  let expiresAt = 0;
  return () => {
    const now = Math.floor(nowMs() / 1000);
    if (now >= expiresAt - RENEW_MARGIN_SECONDS) {
      token = signJwt(appId, privateKey, now);
      expiresAt = now + JWT_TTL_SECONDS;
    }
    return token;
  };
}
