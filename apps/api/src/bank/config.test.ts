import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DEFAULT_REDIRECT_URL, loadBankConfig } from "./config";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();
const ecPem = generateKeyPairSync("ec", { namedCurve: "P-256" })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();

const files: Record<string, string> = {
  "/k.pem": pem,
  "/ec.pem": ecPem,
  "/roto.pem": "no es una clave",
};
const read = (path: string) => {
  const content = files[path];
  if (content === undefined) throw new Error("ENOENT");
  return content;
};
const env = (extra: Record<string, string>) => ({
  ENABLE_BANKING_APP_ID: "app",
  ENABLE_BANKING_PRIVATE_KEY_PATH: "/k.pem",
  ...extra,
});

describe("loadBankConfig", () => {
  it("con id y clave RSA legible, configurado con la redirect por defecto", () => {
    const result = loadBankConfig(env({}), read);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.config.appId).toBe("app");
      expect(result.config.redirectUrl).toBe(DEFAULT_REDIRECT_URL);
    }
    const custom = loadBankConfig(
      env({ ENABLE_BANKING_REDIRECT_URL: "https://casa.example.ts.net/enable-banking/callback" }),
      read,
    );
    expect(custom.ok && custom.config.redirectUrl).toBe(
      "https://casa.example.ts.net/enable-banking/callback",
    );
  });

  it("sin configurar cuando falta algo o la clave no sirve, sin lanzar", () => {
    const reasons = [
      loadBankConfig({}, read),
      loadBankConfig({ ENABLE_BANKING_APP_ID: "app" }, read),
      loadBankConfig({ ENABLE_BANKING_PRIVATE_KEY_PATH: "/k.pem" }, read),
      loadBankConfig(env({ ENABLE_BANKING_PRIVATE_KEY_PATH: "/no-existe.pem" }), read),
      loadBankConfig(env({ ENABLE_BANKING_PRIVATE_KEY_PATH: "/roto.pem" }), read),
      loadBankConfig(env({ ENABLE_BANKING_PRIVATE_KEY_PATH: "/ec.pem" }), read),
      loadBankConfig(env({ ENABLE_BANKING_REDIRECT_URL: "https://x.example/otra" }), read),
    ];
    for (const result of reasons) {
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).not.toContain("PRIVATE KEY-----");
    }
  });
});
