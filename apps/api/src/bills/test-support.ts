/**
 * Ayudas para los tests de Recibos (encargo 007). No es código de producción. Todo es inventado:
 * un libro de 16 meses (agosto de 2025 a noviembre de 2026) con los tipos de recibo de la spec;
 * hoy es el 15 de noviembre de 2026 (domingo).
 */
import { Account, JournalEntry } from "@finanzas/schema";
import { type Db, openDb } from "../db/db";
import { saveAccount, saveEntry } from "../import/ledger";
import { addBank, addMovement, BANK, counter } from "../loans/test-support";

export const TODAY = "2026-11-15";
export const NOW = "2026-11-15T08:00:00.000Z";
export { BANK };
export const SAVINGS = "ahorro";

/** Una base con la cuenta personal (`BANK`) y una de ahorro. */
export function openBillsDb(): Db {
  const db = openDb(":memory:");
  addBank(db);
  addBank(db, SAVINGS);
  return db;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** `i` meses después de agosto de 2025 → `[año, mes]`. */
export function monthAt(i: number): [number, number] {
  const m = 7 + i;
  return [2025 + Math.floor(m / 12), (m % 12) + 1];
}

const id = counter("m");

/** Un cargo (o ingreso, si `cents` > 0) en la cuenta personal. */
export function movement(
  db: Db,
  date: string,
  cents: number,
  description: string,
  extra: { category?: string; account?: string } = {},
): string {
  const entryId = id();
  addMovement(db, {
    id: entryId,
    date,
    cents,
    description,
    ...(extra.account ? { account: extra.account } : {}),
    ...(extra.category ? { manualCategory: extra.category } : {}),
  });
  return entryId;
}

/** Un cargo al mes, del mes `from` al `from + count - 1` (0 = agosto de 2025), en el día `day`. */
export function monthly(
  db: Db,
  day: number,
  cents: number | number[],
  descriptions: string | string[],
  o: { from?: number; count?: number; category?: string } = {},
): string[] {
  const from = o.from ?? 0;
  const count = o.count ?? 16 - from;
  const out: string[] = [];
  for (let i = from; i < from + count; i++) {
    const [y, m] = monthAt(i);
    const amount = typeof cents === "number" ? cents : (cents[i % cents.length] as number);
    const text =
      typeof descriptions === "string"
        ? descriptions
        : (descriptions[i % descriptions.length] as string);
    out.push(
      movement(
        db,
        `${y}-${pad(m)}-${pad(day)}`,
        -amount,
        text,
        o.category ? { category: o.category } : {},
      ),
    );
  }
  return out;
}

/** Un traspaso entre dos cuentas propias. */
export function transfer(
  db: Db,
  date: string,
  cents: number,
  description: string,
  to = SAVINGS,
): string {
  const entryId = id();
  saveEntry(
    db,
    JournalEntry.parse({
      id: entryId,
      type: "TRANSFER",
      status: "POSTED",
      occurredAt: `${date}T10:00:00.000Z`,
      settledDate: date,
      description,
      splits: [
        { accountId: BANK, amountCents: -cents },
        { accountId: to, amountCents: cents },
      ],
    }),
  );
  return entryId;
}

/** Una cuenta que no es de dinero (para comprobar que se ignora): una `LIABILITY`. */
export function addLiability(db: Db, accountId: string): void {
  saveAccount(
    db,
    Account.parse({
      id: accountId,
      name: "Deuda",
      type: "LIABILITY",
      openingBalanceCents: 0,
      openingDate: "2025-01-01",
    }),
  );
}

/**
 * El libro inventado: luz (variable, domiciliada), teléfono (fijo, con una subida), gimnasio,
 * dos suscripciones del mismo comercio, un traspaso fijo, súper cada pocos días y la nómina (a fin
 * de mes hasta julio, a primeros de mes desde octubre, con una prestación temporal aparte).
 */
export function seedLedger(db: Db): void {
  monthly(
    db,
    12,
    [
      4800, 5200, 6100, 7900, 7400, 6900, 6000, 5100, 4700, 4500, 4900, 5300, 5600, 6200, 6600,
      5900,
    ],
    ["ADEUDO RECIBO LUZ DEL SUR SA Nº 83921746", "ADEUDOS // RECIBOS // LUZ DEL SUR SLU"],
  );
  for (let i = 0; i < 15; i++) {
    const [y, m] = monthAt(i);
    movement(
      db,
      `${y}-${pad(m)}-26`,
      -(i < 14 ? 3990 : 4290),
      i % 2 ? "Adeudo MOVITEL TELECOM SLU" : "RECIBO MOVITEL TELECOM SA",
    );
  }
  monthly(db, 1, 3500, "RECIBO GIMNASIO FORMA SL");
  monthly(db, 9, 999, "PAGO TARJETA STREAMFLIX");
  monthly(db, 9, 1499, "COMPRA TARJ 4B 1234 STREAMFLIX");
  for (let i = 0; i < 16; i++) {
    const [y, m] = monthAt(i);
    transfer(db, `${y}-${pad(m)}-05`, 20000, "TRASPASO A CUENTA AHORRO");
  }
  const amounts = [2310, 5470, 1890, 7230, 3450, 6120, 2780, 4390, 1560, 8010, 3920, 2640];
  let ms = Date.parse("2025-08-03T00:00:00Z");
  for (let i = 0; i < 110; i++) {
    movement(
      db,
      new Date(ms).toISOString().slice(0, 10),
      -(amounts[i % amounts.length] as number),
      "COMPRA TARJ 4B 5521 SUPERMERCADOS NORTE SA",
    );
    ms += ([3, 5, 4, 6, 2][i % 5] as number) * 86_400_000;
  }
  for (const date of [
    "2025-08-29",
    "2025-09-30",
    "2025-10-31",
    "2025-11-28",
    "2025-12-31",
    "2026-01-30",
    "2026-02-27",
    "2026-03-31",
    "2026-04-30",
    "2026-05-29",
    "2026-06-30",
    "2026-07-31",
  ]) {
    movement(db, date, 210000, "TRANSFERENCIA DE EMPRESA ALFA SL NOMINA", { category: "nomina" });
  }
  movement(db, "2026-06-15", 105000, "TRANSFERENCIA DE EMPRESA ALFA SL PAGA EXTRA", {
    category: "nomina",
  });
  for (const date of ["2026-10-06", "2026-11-06"]) {
    movement(db, date, 230000, "TRANSFERENCIA DE EMPRESA BETA SL NOMINA", { category: "nomina" });
  }
  for (const date of ["2026-08-10", "2026-09-10", "2026-10-10", "2026-11-10"]) {
    movement(db, date, 60000, "PRESTACION SEGURIDAD SOCIAL", { category: "nomina" });
  }
}
