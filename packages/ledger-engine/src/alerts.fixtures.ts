/**
 * Libros INVENTADOS para los tests de Avisos (encargo 008): ningún comercio, importe ni fecha
 * reales. Todo es de 15 meses (2025-08 a 2026-11) con el «hoy» de las pruebas en noviembre de 2026.
 */
import type { BalanceSeries, BillRowLite, DaySpend, MonthClose, Snapshot } from "./alerts";
import { addDays } from "./dates";

/** `n` días seguidos desde `from` (incluido). */
export function days(from: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => addDays(from, i));
}

function monthDays(month: string): string[] {
  const out: string[] = [];
  for (let d = 1; d <= 31; d++) {
    const on = `${month}-${String(d).padStart(2, "0")}`;
    if (new Date(`${on}T00:00:00Z`).toISOString().slice(0, 10) === on) out.push(on);
  }
  return out;
}

/** Los meses de `from` a `to`, ambos incluidos (`YYYY-MM`). */
export function months(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to; ) {
    out.push(m);
    const y = Number(m.slice(0, 4));
    const mo = Number(m.slice(5, 7));
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
  }
  return out;
}

/**
 * Gasto corriente de 5 categorías hasta `to` (un día `YYYY-MM-DD`): cada día, 20 € en comida y
 * 5 € en transporte; el día 15, 40 € de ocio, y el día 1, 60 € de hogar y 30 € de salud.
 * `extra` añade apuntes sueltos.
 */
export function spendingBook(from: string, to: string, extra: DaySpend[] = []): DaySpend[] {
  const rows: DaySpend[] = [];
  for (const m of months(from.slice(0, 7), to.slice(0, 7))) {
    for (const on of monthDays(m)) {
      if (on < from || on > to) continue;
      const d = Number(on.slice(8, 10));
      rows.push({ on, categoryId: "comida", categoryName: "Comida", cents: 2_000 });
      rows.push({ on, categoryId: "transporte", categoryName: "Transporte", cents: 500 });
      if (d === 15) rows.push({ on, categoryId: "ocio", categoryName: "Ocio", cents: 4_000 });
      if (d === 1) {
        rows.push({ on, categoryId: "hogar", categoryName: "Hogar", cents: 6_000 });
        rows.push({ on, categoryId: "salud", categoryName: "Salud", cents: 3_000 });
      }
    }
  }
  return [...rows, ...extra];
}

/** Meses cerrados con ingresos de 2.000 € y gasto de 1.500 € (tasa del 25 %). */
export function closes(
  from: string,
  to: string,
  over: Record<string, Partial<MonthClose>> = {},
): MonthClose[] {
  return months(from, to).map((month) => ({
    month,
    incomeCents: 200_000,
    spendingCents: 150_000,
    ...over[month],
  }));
}

/** Una cuenta con saldo constante cada día (por defecto 2026-08-01 a 2026-11-30), con huecos si se piden. */
export function flatSeries(
  accountId: string,
  cents: number,
  opts: { from?: string; to?: string; low?: Record<string, number> } = {},
): BalanceSeries {
  const from = opts.from ?? "2026-08-01";
  const to = opts.to ?? "2026-11-30";
  const out: BalanceSeries["closes"] = [];
  for (let on = from; on <= to; on = addDays(on, 1)) {
    out.push({ on, cents: opts.low?.[on] ?? cents });
  }
  return { accountId, accountName: `Cuenta ${accountId}`, closes: out };
}

export const SNAPSHOT_A: Snapshot = { netCents: 9_800_000, loans: { hip: 24, ref: 10 } };
export const SNAPSHOT_B: Snapshot = { netCents: 10_300_000, loans: { hip: 26, ref: 100 } };

export function billRow(over: Partial<BillRowLite> = {}): BillRowLite {
  return {
    id: "b1",
    name: "Teléfono",
    status: "PAID",
    variable: false,
    dueOn: "2026-11-05",
    expectedCents: 3_000,
    change: null,
    ...over,
  };
}
