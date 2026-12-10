import { describe, expect, it } from "vitest";
import { DEFAULT_API_URL, INSTRUCTIONS, loadMcpConfig, McpConfigError } from "./server";

describe("loadMcpConfig", () => {
  it("exige FINANZAS_MCP_TOKEN; la URL es la local por defecto", () => {
    expect(() => loadMcpConfig({})).toThrow(McpConfigError);
    expect(() => loadMcpConfig({ FINANZAS_MCP_TOKEN: "  " })).toThrow(/Falta FINANZAS_MCP_TOKEN/);
    expect(loadMcpConfig({ FINANZAS_MCP_TOKEN: "t" })).toEqual({
      baseUrl: DEFAULT_API_URL,
      token: "t",
    });
    expect(
      loadMcpConfig({ FINANZAS_MCP_TOKEN: "t", FINANZAS_API_URL: "http://100.64.0.1:8787" })
        .baseUrl,
    ).toBe("http://100.64.0.1:8787");
  });

  it("una URL que no es http(s) no vale, y el mensaje no lleva el token", () => {
    const attempt = () =>
      loadMcpConfig({ FINANZAS_MCP_TOKEN: "secreto-del-token", FINANZAS_API_URL: "ftp://x" });
    expect(attempt).toThrow(/FINANZAS_API_URL no es una URL/);
    expect(attempt).not.toThrow(/secreto-del-token/);
  });
});

describe("instrucciones del servidor (encargo 009, H11)", () => {
  it("caben en 1.200 caracteres y piden llamar a get_profile", () => {
    expect(INSTRUCTIONS.length).toBeLessThanOrEqual(1_200);
    expect(INSTRUCTIONS).toContain("get_profile");
  });

  it("nombran las herramientas que resumen y no llevan datos: ni cifras de 4 dígitos, ni «€», ni «@»", () => {
    for (const name of [
      "get_results",
      "get_net_worth",
      "get_loans",
      "get_investments",
      "list_alerts",
    ]) {
      expect(INSTRUCTIONS).toContain(name);
    }
    expect(INSTRUCTIONS).not.toMatch(/\d{4,}/);
    expect(INSTRUCTIONS).not.toContain("€");
    expect(INSTRUCTIONS).not.toContain("@");
  });
});
