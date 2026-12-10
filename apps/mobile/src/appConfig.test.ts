/** La variante dev permite HTTP solo hacia localhost; la real no cambia (encargo 008, remate de P4). */
import { afterEach, describe, expect, it, vi } from "vitest";
import makeConfig from "../app.config";
import appJson from "../app.json";

const base = { ...appJson.expo, name: "Finanzas" } as never;

describe("app.config", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("sin APP_VARIANT devuelve la configuración de app.json tal cual", () => {
    vi.stubEnv("APP_VARIANT", "");
    expect(makeConfig({ config: base } as never)).toBe(base);
  });

  it("con APP_VARIANT=dev cambia la identidad y añade el plugin del tráfico en claro", () => {
    vi.stubEnv("APP_VARIANT", "dev");
    const c = makeConfig({ config: base } as never);
    expect(c.android?.package).toBe("es.finanzas.mobile.dev");
    expect(c.plugins).toContain("./plugins/with-dev-cleartext.js");
  });

  it("la config de red solo permite localhost y 127.0.0.1", async () => {
    const plugin = (await import("../plugins/with-dev-cleartext.js")) as unknown as {
      default: { NETWORK_SECURITY_CONFIG: string };
    };
    const xml = plugin.default.NETWORK_SECURITY_CONFIG;
    expect(xml.match(/<domain /g)).toHaveLength(2);
    expect(xml).toContain(">localhost<");
    expect(xml).toContain(">127.0.0.1<");
    expect(xml).not.toMatch(/base-config/);
  });
});
