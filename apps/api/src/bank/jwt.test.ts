import { createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { JWT_TTL_SECONDS, jwtProvider, signJwt } from "./jwt";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const APP_ID = "00000000-0000-4000-8000-0000000000aa";

const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

describe("signJwt", () => {
  it("cabecera RS256 con kid, claims de Enable Banking y firma verificable con la pública", () => {
    const token = signJwt(APP_ID, privateKey, 1_800_000_000);
    const [header, payload, signature] = token.split(".") as [string, string, string];
    expect(decode(header)).toEqual({ typ: "JWT", alg: "RS256", kid: APP_ID });
    expect(decode(payload)).toEqual({
      iss: "enablebanking.com",
      aud: "api.enablebanking.com",
      iat: 1_800_000_000,
      exp: 1_800_000_000 + 3600,
    });
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${header}.${payload}`);
    expect(verifier.verify(publicKey, Buffer.from(signature, "base64url"))).toBe(true);

    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey;
    const wrong = createVerify("RSA-SHA256");
    wrong.update(`${header}.${payload}`);
    expect(wrong.verify(other, Buffer.from(signature, "base64url"))).toBe(false);
  });
});

describe("jwtProvider", () => {
  it("reutiliza el token y lo regenera cuando le quedan menos de 5 min", () => {
    let now = 1_800_000_000_000;
    const get = jwtProvider(APP_ID, privateKey, () => now);
    const first = get();
    now += 10 * 60 * 1000;
    expect(get()).toBe(first);
    now += (JWT_TTL_SECONDS - 10 * 60 - 4 * 60) * 1000;
    const second = get();
    expect(second).not.toBe(first);
    expect(decode(second.split(".")[1] ?? "").iat).toBe(Math.floor(now / 1000));
  });
});
