/**
 * Fuente de precios falsa para tests y e2e (encargo 003): devuelve los precios que se le den y
 * apunta las peticiones; o falla con la frase que se le diga. Nunca sale a internet.
 */
import { type NavQuote, type NavSource, NavSourceError } from "./sources";

export class FakeNavSource implements NavSource {
  readonly calls: Array<{ from: string; to: string }> = [];
  /** Si no es `null`, la siguiente (y todas) las peticiones fallan con esta frase. */
  failWith: string | null = null;

  constructor(
    readonly id: "YAHOO" | "FT",
    public quotes: NavQuote[] = [],
  ) {}

  async fetchPrices(from: string, to: string): Promise<NavQuote[]> {
    this.calls.push({ from, to });
    if (this.failWith !== null) throw new NavSourceError(this.failWith);
    return this.quotes.filter((q) => q.date >= from && q.date <= to);
  }
}
