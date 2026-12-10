/**
 * Normalizador PSD2 (fase 4b): respuesta de Enable Banking `/accounts/{uid}/transactions` →
 * `ParsedMovement[]`. Puro: recibe el JSON (texto u objeto), no hace red ni lee el reloj, y nunca
 * lanza. La paginación (`continuation_key`) la resuelve quien llama; aquí solo se lee una página.
 */
import { type Cents, ParsedMovement } from "@finanzas/schema";
import { z } from "zod";
import { parseAmount } from "../common";

export type Psd2Result =
  | { ok: true; movements: ParsedMovement[]; warnings: string[] }
  | { ok: false; error: string; movements: []; warnings: string[] };

const Amount = z.object({ currency: z.string(), amount: z.string() });
const Party = z.object({ name: z.string().nullish() }).loose();

const Transaction = z
  .object({
    entry_reference: z.string().nullish(),
    transaction_id: z.string().nullish(),
    booking_date: z.string().nullish(),
    value_date: z.string().nullish(),
    transaction_date: z.string().nullish(),
    transaction_amount: Amount,
    credit_debit_indicator: z.enum(["CRDT", "DBIT"]),
    status: z.string().nullish(),
    remittance_information: z.array(z.string()).nullish(),
    note: z.string().nullish(),
    creditor: Party.nullish(),
    debtor: Party.nullish(),
    balance_after_transaction: Amount.nullish(),
    exchange_rate: z.object({ instructed_amount: Amount.nullish() }).loose().nullish(),
  })
  .loose();

const Page = z.object({ transactions: z.array(z.unknown()) }).loose();

/** Importe en texto ("12.30") → céntimos positivos, sin pasar por `float`. */
function absCents(raw: string): Cents {
  return Math.abs(parseAmount(raw, ".", ""));
}

function clean(s: string | null | undefined): string {
  return (s ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Convierte una página de movimientos de Enable Banking. Solo se leen los `BOOK`; los pendientes
 * (`PDNG`) se ignoran. Un movimiento ilegible se salta con un aviso; solo un JSON que no tiene la
 * forma de la respuesta da `ok: false`. Movimientos en orden cronológico (el más antiguo primero).
 */
export function normalizeTransactions(json: unknown): Psd2Result {
  const warnings: string[] = [];
  let data = json;
  if (typeof json === "string") {
    try {
      data = JSON.parse(json);
    } catch {
      return {
        ok: false,
        error: "La respuesta del banco no es JSON válido.",
        movements: [],
        warnings,
      };
    }
  }
  const page = Page.safeParse(data);
  if (!page.success) {
    return {
      ok: false,
      error: "La respuesta del banco no trae la lista de movimientos (`transactions`).",
      movements: [],
      warnings,
    };
  }

  const movements: ParsedMovement[] = [];
  let pending = 0;
  page.data.transactions.forEach((raw, i) => {
    const label = `Movimiento ${i + 1}`;
    const parsed = Transaction.safeParse(raw);
    if (!parsed.success) {
      warnings.push(`${label}: formato no reconocido, ignorado.`);
      return;
    }
    const t = parsed.data;
    const status = t.status ?? "BOOK";
    if (status === "PDNG") {
      pending++;
      return;
    }
    if (status !== "BOOK") {
      warnings.push(`${label}: estado "${status}" no soportado, ignorado.`);
      return;
    }
    if (t.transaction_amount.currency !== "EUR") {
      warnings.push(
        `${label}: importe en ${t.transaction_amount.currency}, no en EUR; ignorado (una moneda, regla 12).`,
      );
      return;
    }
    try {
      const date = t.booking_date ?? t.value_date ?? t.transaction_date;
      const cents = absCents(t.transaction_amount.amount);
      const amountCents = t.credit_debit_indicator === "DBIT" ? -cents : cents;
      let description = clean((t.remittance_information ?? []).join(" "));
      if (!description) {
        const party = t.credit_debit_indicator === "DBIT" ? t.creditor : t.debtor;
        description = clean(party?.name) || clean(t.note);
      }
      const foreign = t.exchange_rate?.instructed_amount;
      if (foreign && foreign.currency !== "EUR") {
        description = clean(
          `${description} (importe original ${foreign.amount} ${foreign.currency})`,
        );
      }
      const externalId = clean(t.entry_reference) || clean(t.transaction_id) || undefined;
      if (!externalId) warnings.push(`${label}: sin identificador del banco.`);
      const balance = t.balance_after_transaction;
      if (balance && balance.currency !== "EUR")
        warnings.push(`${label}: saldo posterior en ${balance.currency}, ignorado.`);
      const balanceAfterCents =
        balance && balance.currency === "EUR" ? parseAmount(balance.amount, ".", "") : undefined;
      movements.push(
        ParsedMovement.parse({
          date,
          valueDate: t.value_date ?? undefined,
          amountCents,
          description,
          balanceAfterCents,
          externalId,
        }),
      );
    } catch {
      warnings.push(`${label}: fecha o importe no válidos, ignorado.`);
    }
  });
  if (pending > 0) warnings.push(`${pending} movimiento(s) pendientes ignorados.`);

  // Enable Banking suele devolver lo más nuevo primero; el resto de parsers dan el más antiguo
  // primero, y dentro de un mismo día se conserva el orden relativo del banco.
  const first = movements[0];
  const last = movements[movements.length - 1];
  if (first && last && first.date > last.date) movements.reverse();
  movements.sort((a, b) => a.date.localeCompare(b.date));
  return { ok: true, movements, warnings };
}
