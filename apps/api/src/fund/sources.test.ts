/**
 * Las fuentes del precio con respuestas inventadas a mano (forma probada con `curl` el 2026-11-12,
 * valores y fechas de mentira). Ninguna llamada real a Yahoo ni al FT.
 */
import { describe, expect, it } from "vitest";
import {
  FtNavSource,
  type NavFetch,
  NavSourceError,
  parsePriceE4,
  YahooNavSource,
} from "./sources";

const ok =
  (body: string): NavFetch =>
  async () => ({
    ok: true,
    status: 200,
    text: async () => body,
  });

/** Un fetch que apunta la URL y devuelve `body`. */
const spy = (body: string) => {
  const urls: string[] = [];
  const fetchFn: NavFetch = async (url) => {
    urls.push(url);
    return { ok: true, status: 200, text: async () => body };
  };
  return { urls, fetchFn };
};

const at7 = (date: string) => Date.parse(`${date}T07:00:00.000Z`) / 1000;

const yahooBody = (days: Array<[string, number | null]>) =>
  JSON.stringify({
    chart: {
      result: [
        {
          meta: { symbol: "X" },
          timestamp: days.map(([d]) => at7(d)),
          indicators: { quote: [{ close: days.map(([, c]) => c) }], adjclose: [{}] },
        },
      ],
      error: null,
    },
  });

describe("YahooNavSource", () => {
  it("lee fechas y precios a 4 decimales; salta los días con null y el ruido de coma flotante", async () => {
    const body = yahooBody([
      ["2026-11-06", 14.115699768066406],
      ["2026-11-09", 14.369199752807617],
      ["2026-11-10", 14.38539981842041],
      ["2026-11-11", null],
    ]);
    const { urls, fetchFn } = spy(body);
    const prices = await new YahooNavSource({ fetch: fetchFn }).fetchPrices(
      "2026-11-06",
      "2026-11-12",
    );
    expect(prices).toEqual([
      { date: "2026-11-06", navE4: 141_157 },
      { date: "2026-11-09", navE4: 143_692 },
      { date: "2026-11-10", navE4: 143_854 },
    ]);
    expect(urls[0]).toContain("/v8/finance/chart/0P0001CLDK.F?period1=");
    expect(urls[0]).toContain("&interval=1d");
    // period2 = fin del 12/11 (exclusivo)
    expect(urls[0]).toContain(`period2=${at7("2026-11-12") - 7 * 3600 + 86_400}`);
  });

  it("deja fuera lo que cae fuera del rango pedido y los precios no positivos", async () => {
    const body = yahooBody([
      ["2026-11-05", 14.07],
      ["2026-11-06", 0],
      ["2026-11-09", 14.37],
      ["2026-11-13", 14.4],
    ]);
    const prices = await new YahooNavSource({ fetch: ok(body) }).fetchPrices(
      "2026-11-06",
      "2026-11-12",
    );
    expect(prices).toEqual([{ date: "2026-11-09", navE4: 143_700 }]);
  });

  it("un rango sin ningún día de precio → lista vacía", async () => {
    const body = JSON.stringify({ chart: { result: [{ meta: {} }], error: null } });
    expect(
      await new YahooNavSource({ fetch: ok(body) }).fetchPrices("2026-11-07", "2026-11-08"),
    ).toEqual([]);
  });

  it("sin resultado (símbolo desconocido) → NavSourceError", async () => {
    const body = JSON.stringify({ chart: { result: null, error: { code: "Not Found" } } });
    await expect(
      new YahooNavSource({ fetch: ok(body) }).fetchPrices("2026-11-06", "2026-11-12"),
    ).rejects.toThrow(NavSourceError);
    await expect(
      new YahooNavSource({ fetch: ok("[]") }).fetchPrices("2026-11-06", "2026-11-12"),
    ).rejects.toThrow(/no tiene datos/);
  });

  it("cambia el formato (sin precios de cierre) → NavSourceError", async () => {
    const noCloses = JSON.stringify({
      chart: { result: [{ timestamp: [at7("2026-11-09")], indicators: {} }] },
    });
    await expect(
      new YahooNavSource({ fetch: ok(noCloses) }).fetchPrices("2026-11-06", "2026-11-12"),
    ).rejects.toThrow(/cambió el formato/);
    const badStamps = JSON.stringify({
      chart: { result: [{ timestamp: "x", indicators: { quote: [{ close: [] }] } }] },
    });
    await expect(
      new YahooNavSource({ fetch: ok(badStamps) }).fetchPrices("2026-11-06", "2026-11-12"),
    ).rejects.toThrow(/cambió el formato/);
  });

  it("ignora entradas con tipos raros dentro de las listas", async () => {
    const body = JSON.stringify({
      chart: {
        result: [
          {
            timestamp: ["x", at7("2026-11-09"), at7("2026-11-10")],
            indicators: { quote: [{ close: [14.1, "14.2", 14.3] }] },
          },
        ],
      },
    });
    expect(
      await new YahooNavSource({ fetch: ok(body) }).fetchPrices("2026-11-06", "2026-11-12"),
    ).toEqual([{ date: "2026-11-10", navE4: 143_000 }]);
  });

  it("HTTP 500 → NavSourceError con el número", async () => {
    const fetchFn: NavFetch = async () => ({ ok: false, status: 500, text: async () => "boom" });
    await expect(
      new YahooNavSource({ fetch: fetchFn }).fetchPrices("2026-11-06", "2026-11-12"),
    ).rejects.toThrow(/error 500/);
  });

  it("JSON roto → NavSourceError", async () => {
    await expect(
      new YahooNavSource({ fetch: ok("<html>") }).fetchPrices("2026-11-06", "2026-11-12"),
    ).rejects.toThrow(/no es JSON/);
  });

  it("sin red o sin respuesta a tiempo → NavSourceError", async () => {
    const fetchFn: NavFetch = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(
      new YahooNavSource({ fetch: fetchFn }).fetchPrices("2026-11-06", "2026-11-12"),
    ).rejects.toThrow(/no responde/);
  });

  it("el cuerpo se corta a medias → NavSourceError", async () => {
    const fetchFn: NavFetch = async () => ({
      ok: true,
      status: 200,
      text: async () => {
        throw new Error("terminated");
      },
    });
    await expect(
      new YahooNavSource({ fetch: fetchFn }).fetchPrices("2026-11-06", "2026-11-12"),
    ).rejects.toThrow(/cortó la respuesta/);
  });
});

const ftRow = (long: string, short: string, price: string) =>
  `<tr><td class="mod-ui-table__cell--text"><span class="mod-ui-hide-small-below">${long}</span>` +
  `<span class="mod-ui-hide-medium-above">${short}</span></td>` +
  `<td>${price}</td><td>${price}</td><td>${price}</td><td>${price}</td>` +
  `<td><span class="mod-ui-hide-small-below">0</span><span class="mod-ui-hide-medium-above">0.00</span></td></tr>`;

const ftBody = (...rows: string[]) => JSON.stringify({ data: {}, html: rows.join("") });

describe("FtNavSource", () => {
  const body = ftBody(
    ftRow("Wednesday, November 11, 2026", "Wed, Nov 11, 2026", "14.62"),
    ftRow("Tuesday, November 10, 2026", "Tue, Nov 10, 2026", "14.39"),
    ftRow("Friday, November 06, 2026", "Fri, Nov 06, 2026", "14.12"),
    ftRow("Thursday, October 01, 2026", "Thu, Oct 01, 2026", "1,014.10"),
  );

  it("lee varias filas con fechas en inglés y precios a 2 decimales", async () => {
    const { urls, fetchFn } = spy(body);
    const prices = await new FtNavSource({ fetch: fetchFn }).fetchPrices(
      "2026-10-01",
      "2026-11-12",
    );
    expect(prices).toEqual([
      { date: "2026-11-11", navE4: 146_200 },
      { date: "2026-11-10", navE4: 143_900 },
      { date: "2026-11-06", navE4: 141_200 },
      { date: "2026-10-01", navE4: 10_141_000 },
    ]);
    expect(urls[0]).toBe(
      "https://markets.ft.com/data/equities/ajax/get-historical-prices?startDate=2026/10/01&endDate=2026/11/12&symbol=667887206",
    );
  });

  it("deja fuera lo que cae fuera del rango pedido", async () => {
    const prices = await new FtNavSource({ fetch: ok(body) }).fetchPrices(
      "2026-11-10",
      "2026-11-10",
    );
    expect(prices).toEqual([{ date: "2026-11-10", navE4: 143_900 }]);
  });

  it("respuesta vacía (sin filas) → lista vacía", async () => {
    expect(
      await new FtNavSource({ fetch: ok(ftBody()) }).fetchPrices("2026-11-07", "2026-11-08"),
    ).toEqual([]);
  });

  it("salta filas con un mes o un precio que no entiende", async () => {
    const mixed = ftBody(
      ftRow("Monday, Smarch 09, 2026", "x", "14.00"),
      ftRow("Tuesday, November 10, 2026", "x", "n/a"),
      ftRow("Wednesday, November 11, 2026", "x", "14.62"),
    );
    expect(
      await new FtNavSource({ fetch: ok(mixed) }).fetchPrices("2026-11-01", "2026-11-12"),
    ).toEqual([{ date: "2026-11-11", navE4: 146_200 }]);
  });

  it("con filas pero ninguna legible → cambió el formato", async () => {
    const odd = ftBody("<tr><td>sin fecha</td><td>14.00</td></tr>");
    await expect(
      new FtNavSource({ fetch: ok(odd) }).fetchPrices("2026-11-01", "2026-11-12"),
    ).rejects.toThrow(/cambió el formato/);
  });

  it("sin el campo html → cambió el formato", async () => {
    await expect(
      new FtNavSource({ fetch: ok("{}") }).fetchPrices("2026-11-01", "2026-11-12"),
    ).rejects.toThrow(/cambió el formato/);
    await expect(
      new FtNavSource({ fetch: ok("[]") }).fetchPrices("2026-11-01", "2026-11-12"),
    ).rejects.toThrow(/cambió el formato/);
  });

  it("HTTP 500 y JSON roto → NavSourceError", async () => {
    const fetchFn: NavFetch = async () => ({ ok: false, status: 500, text: async () => "" });
    await expect(
      new FtNavSource({ fetch: fetchFn }).fetchPrices("2026-11-01", "2026-11-12"),
    ).rejects.toThrow(/error 500/);
    await expect(
      new FtNavSource({ fetch: ok("{roto") }).fetchPrices("2026-11-01", "2026-11-12"),
    ).rejects.toThrow(/no es JSON/);
  });
});

describe("parsePriceE4", () => {
  it("parte el texto sin pasar por decimales", () => {
    expect(parsePriceE4("14.39")).toBe(143_900);
    expect(parsePriceE4("14.3854")).toBe(143_854);
    expect(parsePriceE4("14")).toBe(140_000);
    expect(parsePriceE4("1,234.5")).toBe(12_345_000);
    expect(parsePriceE4(" 0.05 ")).toBe(500);
  });

  it("rechaza lo que no es un precio positivo", () => {
    expect(parsePriceE4("")).toBeUndefined();
    expect(parsePriceE4("n/a")).toBeUndefined();
    expect(parsePriceE4("0.00")).toBeUndefined();
    expect(parsePriceE4("14.12345")).toBeUndefined();
    expect(parsePriceE4("-3.00")).toBeUndefined();
  });
});
