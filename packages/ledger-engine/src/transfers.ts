import {
  type Account,
  type Cents,
  type JournalEntry,
  OWN_ACCOUNT_TYPES,
  type Split,
  type TransferPair,
} from "@finanzas/schema";
import { effectiveDate } from "./balance";
import { businessDaysBetween, daysBetween } from "./dates";

export interface DetectTransfersOptions {
  /** Cuentas del libro; las ASSET y LIABILITY son las propias. */
  accounts: readonly Account[];
  /** Máximo de días hábiles entre salida y entrada. Por defecto 4. */
  maxBusinessDays?: number;
}

interface Leg {
  entry: JournalEntry;
  accountId: string;
  amountCents: Cents;
  date: string;
}

interface Candidate {
  out: Leg;
  in: Leg;
  businessDays: number;
  calendarDays: number;
}

const AFFECTS_BALANCE = new Set<JournalEntry["status"]>(["POSTED", "RECONCILED"]);

function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/**
 * Busca pares de asientos que son una transferencia entre dos cuentas propias
 * (regla 11): una salida de X € en una cuenta propia y una entrada de X € en
 * otra cuenta propia distinta, separadas como mucho `maxBusinessDays` días hábiles
 * (por fecha efectiva: liquidación o, si no hay, la de `occurredAt`).
 *
 * Solo mira asientos POSTED o RECONCILED que no sean ya TRANSFER y que tengan
 * exactamente un apunte en cuenta propia (el otro va contra gasto/ingreso).
 * Cada asiento entra como mucho en un par. Si hay varias opciones gana la más
 * cercana: menos días hábiles, luego menos días naturales, luego el id menor.
 * El resultado sale ordenado por fecha e id de la salida.
 *
 * Solo propone: no modifica asientos. Lanza `RangeError` si `maxBusinessDays`
 * no es un entero ≥ 0.
 */
export function detectTransfers(
  entries: readonly JournalEntry[],
  options: DetectTransfersOptions,
): TransferPair[] {
  const max = options.maxBusinessDays ?? 4;
  if (!Number.isInteger(max) || max < 0) {
    throw new RangeError(`maxBusinessDays tiene que ser un entero ≥ 0: ${max}`);
  }
  const own = new Set(
    options.accounts.filter((a) => OWN_ACCOUNT_TYPES.includes(a.type)).map((a) => a.id),
  );

  // Agrupa por importe absoluto: solo se comparan salidas y entradas del mismo importe.
  const byAmount = new Map<Cents, { outs: Leg[]; ins: Leg[] }>();
  for (const entry of entries) {
    if (!AFFECTS_BALANCE.has(entry.status) || entry.type === "TRANSFER") continue;
    const ownSplits = entry.splits.filter((s) => own.has(s.accountId));
    if (ownSplits.length !== 1) continue;
    const split = ownSplits[0] as Split;
    if (split.amountCents === 0) continue;
    const leg = {
      entry,
      accountId: split.accountId,
      amountCents: split.amountCents,
      date: effectiveDate(entry),
    };
    const key = Math.abs(split.amountCents);
    const group = byAmount.get(key) ?? { outs: [], ins: [] };
    (split.amountCents < 0 ? group.outs : group.ins).push(leg);
    byAmount.set(key, group);
  }

  const candidates: Candidate[] = [];
  for (const { outs, ins } of byAmount.values()) {
    for (const o of outs) {
      for (const i of ins) {
        if (o.accountId === i.accountId) continue;
        const businessDays = businessDaysBetween(o.date, i.date);
        if (businessDays > max) continue;
        const calendarDays = Math.abs(daysBetween(o.date, i.date));
        candidates.push({ out: o, in: i, businessDays, calendarDays });
      }
    }
  }
  candidates.sort(
    (a, b) =>
      a.businessDays - b.businessDays ||
      a.calendarDays - b.calendarDays ||
      compareIds(a.out.entry.id, b.out.entry.id) ||
      compareIds(a.in.entry.id, b.in.entry.id),
  );

  const used = new Set<string>();
  const chosen: Candidate[] = [];
  for (const c of candidates) {
    if (used.has(c.out.entry.id) || used.has(c.in.entry.id)) continue;
    used.add(c.out.entry.id);
    used.add(c.in.entry.id);
    chosen.push(c);
  }
  chosen.sort(
    (a, b) => compareIds(a.out.date, b.out.date) || compareIds(a.out.entry.id, b.out.entry.id),
  );

  return chosen.map((c) => ({
    outgoingEntryId: c.out.entry.id,
    incomingEntryId: c.in.entry.id,
    fromAccountId: c.out.accountId,
    toAccountId: c.in.accountId,
    amountCents: c.in.amountCents,
    businessDaysApart: c.businessDays,
  }));
}
