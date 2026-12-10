/**
 * Fuentes del valor liquidativo del fondo (encargo 003, P1), detrás de una interfaz para poder
 * cambiarlas: Yahoo Finance (la elegida, 4 decimales) y el Financial Times (respaldo, 2 decimales).
 * Ninguna de las dos es una API oficial: si cambian el formato, la fuente lanza `NavSourceError`
 * con una frase en lenguaje llano (sin cuerpo de la respuesta) y el trabajo prueba con la otra.
 *
 * Los precios salen como enteros en diezmilésimas de euro (`NavE4`). Yahoo da un `number` con ruido
 * de coma flotante (`14.38539981…`): es el único sitio donde hay un decimal, y se redondea a 4
 * justo al leerlo. El FT da un texto (`"14.39"`) que se parte sin pasar por `float`.
 */
import type { NavSourceId } from "@finanzas/schema";
import { FUND } from "./config";

/** Precio de un día tal como lo da una fuente. */
export interface NavQuote {
  date: string;
  navE4: number;
}

export interface NavSource {
  readonly id: Exclude<NavSourceId, "MANUAL">;
  /** Precios de los días de `from` a `to` (YYYY-MM-DD, ambos incluidos). Lanza `NavSourceError`. */
  fetchPrices(from: string, to: string): Promise<NavQuote[]>;
}

export class NavSourceError extends Error {
  override readonly name = "NavSourceError";
}

/** Lo mínimo que se usa de `Response` (los tests inyectan una respuesta inventada). */
export interface NavResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}
export type NavFetch = (url: string, init: RequestInit) => Promise<NavResponse>;

const TIMEOUT_MS = 15_000;
const HEADERS = {
  "user-agent": "Mozilla/5.0 (finanzas; uso personal)",
  accept: "application/json",
};

const defaultFetch: NavFetch = (url, init) => globalThis.fetch(url, init);

async function getText(fetchFn: NavFetch, url: string, who: string): Promise<string> {
  let response: NavResponse;
  try {
    response = await fetchFn(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new NavSourceError(`${who} no responde (sin conexión o tarda demasiado).`);
  }
  if (!response.ok) throw new NavSourceError(`${who} respondió con el error ${response.status}.`);
  try {
    return await response.text();
  } catch {
    throw new NavSourceError(`${who} cortó la respuesta.`);
  }
}

function parseJson(text: string, who: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new NavSourceError(`${who} devolvió algo que no es JSON.`);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const toSeconds = (date: string): number => Date.parse(`${date}T00:00:00.000Z`) / 1000;

// ---------------------------------------------------------------------------
// Yahoo Finance
// ---------------------------------------------------------------------------

export interface YahooOptions {
  fetch?: NavFetch | undefined;
  symbol?: string | undefined;
  baseUrl?: string | undefined;
}

export class YahooNavSource implements NavSource {
  readonly id = "YAHOO";
  private readonly fetchFn: NavFetch;
  private readonly symbol: string;
  private readonly baseUrl: string;

  constructor(options: YahooOptions = {}) {
    this.fetchFn = options.fetch ?? defaultFetch;
    this.symbol = options.symbol ?? FUND.yahooSymbol;
    this.baseUrl = options.baseUrl ?? "https://query1.finance.yahoo.com";
  }

  async fetchPrices(from: string, to: string): Promise<NavQuote[]> {
    // `period2` es exclusivo: hasta el final del día `to`.
    const url =
      `${this.baseUrl}/v8/finance/chart/${encodeURIComponent(this.symbol)}` +
      `?period1=${toSeconds(from)}&period2=${toSeconds(to) + 86_400}&interval=1d`;
    const json = parseJson(await getText(this.fetchFn, url, "Yahoo"), "Yahoo");
    const chart = isRecord(json) ? json.chart : undefined;
    const results = isRecord(chart) ? chart.result : undefined;
    const result = Array.isArray(results) ? results[0] : undefined;
    if (!isRecord(result)) throw new NavSourceError("Yahoo no tiene datos de este fondo.");
    const timestamps = result.timestamp;
    if (timestamps === undefined) return []; // rango sin ningún día de precio
    const indicators = result.indicators;
    const quotes = isRecord(indicators) && Array.isArray(indicators.quote) ? indicators.quote : [];
    const first = quotes[0];
    const closes = isRecord(first) ? first.close : undefined;
    if (!Array.isArray(timestamps) || !Array.isArray(closes)) {
      throw new NavSourceError("Yahoo cambió el formato de su respuesta.");
    }
    const out: NavQuote[] = [];
    timestamps.forEach((seconds, index) => {
      const close = closes[index];
      // `null` en los días sin dato (los últimos, que aún no se publicaron).
      if (typeof seconds !== "number" || typeof close !== "number" || !(close > 0)) return;
      const date = new Date(seconds * 1000).toISOString().slice(0, 10);
      const navE4 = Math.round(close * 10_000);
      if (date >= from && date <= to && navE4 > 0) out.push({ date, navE4 });
    });
    return out;
  }
}

// ---------------------------------------------------------------------------
// Financial Times
// ---------------------------------------------------------------------------

const MONTHS: Record<string, string> = {
  January: "01",
  February: "02",
  March: "03",
  April: "04",
  May: "05",
  June: "06",
  July: "07",
  August: "08",
  September: "09",
  October: "10",
  November: "11",
  December: "12",
};

// «Wednesday, November 11, 2026» (el trozo largo de la celda de fecha).
const FT_DATE = /([A-Za-z]+), ([A-Za-z]+) (\d{1,2}), (\d{4})/;
// Celdas sencillas `<td>14.39</td>` (la de la fecha tiene clase y la del volumen lleva `<span>`).
const FT_CELL = /<td>([^<]*)<\/td>/g;
const FT_PRICE = /^(\d+)(?:\.(\d{1,4}))?$/;

/** `"14.39"` → `143900`, partiendo el texto (sin `float`). `undefined` si no es un precio. */
export function parsePriceE4(text: string): number | undefined {
  const match = FT_PRICE.exec(text.replace(/,/g, "").trim());
  if (!match) return undefined;
  const navE4 = Number(match[1]) * 10_000 + Number((match[2] ?? "").padEnd(4, "0"));
  return navE4 > 0 ? navE4 : undefined;
}

export interface FtOptions {
  fetch?: NavFetch | undefined;
  xid?: string | undefined;
  baseUrl?: string | undefined;
}

export class FtNavSource implements NavSource {
  readonly id = "FT";
  private readonly fetchFn: NavFetch;
  private readonly xid: string;
  private readonly baseUrl: string;

  constructor(options: FtOptions = {}) {
    this.fetchFn = options.fetch ?? defaultFetch;
    this.xid = options.xid ?? FUND.ftXid;
    this.baseUrl = options.baseUrl ?? "https://markets.ft.com";
  }

  async fetchPrices(from: string, to: string): Promise<NavQuote[]> {
    const slash = (date: string) => date.replaceAll("-", "/");
    const url =
      `${this.baseUrl}/data/equities/ajax/get-historical-prices` +
      `?startDate=${slash(from)}&endDate=${slash(to)}&symbol=${encodeURIComponent(this.xid)}`;
    const json = parseJson(
      await getText(this.fetchFn, url, "El Financial Times"),
      "El Financial Times",
    );
    const html = isRecord(json) ? json.html : undefined;
    if (typeof html !== "string") {
      throw new NavSourceError("El Financial Times cambió el formato de su respuesta.");
    }
    const rows = html.split("<tr").slice(1);
    const out: NavQuote[] = [];
    for (const row of rows) {
      const date = FT_DATE.exec(row);
      const month = date?.[2] === undefined ? undefined : MONTHS[date[2]];
      const cells = [...row.matchAll(FT_CELL)].map((m) => m[1] ?? "");
      // Abrir, máximo, mínimo y cierre: en un fondo son iguales. Vale la última celda sencilla.
      const navE4 = parsePriceE4(cells.at(-1) ?? "");
      if (date?.[3] === undefined || month === undefined || navE4 === undefined) continue;
      const iso = `${date[4]}-${month}-${date[3].padStart(2, "0")}`;
      if (iso >= from && iso <= to) out.push({ date: iso, navE4 });
    }
    if (rows.length > 0 && out.length === 0 && html.includes("<td")) {
      throw new NavSourceError("El Financial Times cambió el formato de su respuesta.");
    }
    return out;
  }
}
