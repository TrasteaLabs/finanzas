/**
 * `--verify`: compara el saldo calculado de cada cuenta con el saldo real de `saldos.json`.
 * Las entradas de `saldos.json` cuyo fichero no está en el manifiesto (fondo, hipoteca,
 * préstamo, seguros: productos sin extracto) se listan como omitidas.
 */
import { readFileSync } from "node:fs";
import type { Cents } from "@finanzas/schema";
import { z } from "zod";
import type { Db } from "../db/db";
import { computeBalances, getAccount } from "./ledger";
import { accountForFile, type Manifest } from "./manifest";

const SaldoEntry = z.looseObject({
  /** Fecha del saldo (YYYY-MM-DD): solo cuentan los movimientos hasta ese día. */
  fecha: z.iso.date(),
  saldoCents: z.int(),
});
export const Saldos = z.record(z.string(), SaldoEntry);
export type Saldos = z.infer<typeof Saldos>;

export function loadSaldos(path: string): Saldos {
  return Saldos.parse(JSON.parse(readFileSync(path, "utf8")));
}

export interface VerifyLine {
  file: string;
  accountId: string;
  asOf: string;
  expectedCents: Cents;
  /** `undefined` si la cuenta no está en la base (fichero sin importar). */
  actualCents: Cents | undefined;
  ok: boolean;
}

export interface VerifyReport {
  lines: VerifyLine[];
  /** Entradas de `saldos.json` sin extracto en el manifiesto. */
  skipped: string[];
  /** Cuentas excluidas de la verificación en el manifiesto, con su motivo. */
  excluded: Array<{ accountId: string; reason: string }>;
  /** Cuentas del manifiesto sin saldo de referencia en `saldos.json`. */
  missingReference: string[];
  ok: boolean;
}

export function verifyBalances(db: Db, manifest: Manifest, saldos: Saldos): VerifyReport {
  const lines: VerifyLine[] = [];
  const skipped: string[] = [];
  const excluded = manifest.accounts.flatMap((a) =>
    a.excludeFromVerify ? [{ accountId: a.id, reason: a.excludeFromVerify.reason }] : [],
  );
  const covered = new Set<string>(excluded.map((e) => e.accountId));

  for (const [file, saldo] of Object.entries(saldos)) {
    const def = accountForFile(manifest, file);
    if (!def) {
      skipped.push(file);
      continue;
    }
    if (def.excludeFromVerify) continue;
    covered.add(def.id);
    const actual = getAccount(db, def.id)
      ? computeBalances(db, saldo.fecha).get(def.id)
      : undefined;
    lines.push({
      file,
      accountId: def.id,
      asOf: saldo.fecha,
      expectedCents: saldo.saldoCents,
      actualCents: actual,
      ok: actual === saldo.saldoCents,
    });
  }

  const missingReference = manifest.accounts.filter((a) => !covered.has(a.id)).map((a) => a.id);
  return {
    lines,
    skipped,
    excluded,
    missingReference,
    ok: lines.every((l) => l.ok) && missingReference.length === 0,
  };
}
