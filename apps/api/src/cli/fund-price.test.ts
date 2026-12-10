/** CLI del ensayo de las fuentes del precio, con fuentes falsas (ninguna llamada real). */
import { describe, expect, it } from "vitest";
import { FakeNavSource } from "../fund/fake-nav-source";
import { formatNav, main } from "./fund-price";

function run(argv: string[], sources: FakeNavSource[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(argv, {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => "2026-11-12T11:00:00.000Z",
    env: {},
    sources,
  });
  return code.then((c) => ({ code: c, out, err }));
}

describe("fund-price --dry-run", () => {
  it("enseña, de cada fuente, el último precio y su fecha", async () => {
    const yahoo = new FakeNavSource("YAHOO", [
      { date: "2026-11-09", navE4: 143_692 },
      { date: "2026-11-10", navE4: 143_854 },
    ]);
    const ft = new FakeNavSource("FT", [{ date: "2026-11-11", navE4: 146_200 }]);
    const { code, out, err } = await run(["--dry-run"], [yahoo, ft]);
    expect(code).toBe(0);
    expect(err).toEqual([]);
    expect(out).toEqual([
      "Ensayo del precio de Fidelity MSCI World Index Fund EUR P Acc (IE00BYX5NX33): del 2026-11-02 al 2026-11-12, sin escribir nada.",
      "OK         YAHOO: precio del 2026-11-10 = 14,3854 € (2 precios en el rango)",
      "OK         FT: precio del 2026-11-11 = 14,6200 € (1 precios en el rango)",
    ]);
    expect(yahoo.calls).toEqual([{ from: "2026-11-02", to: "2026-11-12" }]);
  });

  it("--days cambia el rango", async () => {
    const yahoo = new FakeNavSource("YAHOO", [{ date: "2026-10-20", navE4: 140_000 }]);
    const { code, out } = await run(["--dry-run", "--days", "30"], [yahoo]);
    expect(code).toBe(0);
    expect(out[1]).toContain("2026-10-20");
  });

  it("si una fuente falla o viene vacía lo dice y sigue con la otra", async () => {
    const yahoo = new FakeNavSource("YAHOO");
    yahoo.failWith = "Yahoo respondió con el error 500.";
    const ft = new FakeNavSource("FT");
    const ok = new FakeNavSource("FT", [{ date: "2026-11-11", navE4: 146_200 }]);
    const { code, out } = await run(["--dry-run"], [yahoo, ft, ok]);
    expect(code).toBe(0);
    expect(out.slice(1)).toEqual([
      "ERROR      YAHOO: Yahoo respondió con el error 500.",
      "SIN PRECIO FT: la fuente no devolvió ningún día en ese rango",
      "OK         FT: precio del 2026-11-11 = 14,6200 € (1 precios en el rango)",
    ]);
  });

  it("si ninguna da precio, sale con 1", async () => {
    const yahoo = new FakeNavSource("YAHOO");
    yahoo.failWith = "Yahoo no responde (sin conexión o tarda demasiado).";
    expect((await run(["--dry-run"], [yahoo])).code).toBe(1);
  });

  it("uso incorrecto: sin --dry-run, --days raro u opción desconocida → 2", async () => {
    for (const argv of [[], ["--dry-run", "--days", "0"], ["--dry-run", "--days", "x"], ["--x"]]) {
      const { code, err } = await run(argv, []);
      expect(code).toBe(2);
      expect(err.join("\n")).toContain("Uso:");
    }
  });
});

describe("formatNav", () => {
  it("parte el entero en euros y diezmilésimas", () => {
    expect(formatNav(143_854)).toBe("14,3854");
    expect(formatNav(146_200)).toBe("14,6200");
    expect(formatNav(500)).toBe("0,0500");
  });
});
