/**
 * Perfil del asistente (encargo 009, P2; H9, H10, H11): lo que Claude sabe de ti al empezar.
 *
 * - La **parte escrita** la escribe el usuario (≤ 2.000 caracteres) y vive en `assistant_profile`
 *   (V16, una sola fila). Sale tal cual: no se sanea.
 * - La **parte generada** se calcula al pedirla y solo lleva estructura (qué cuentas, préstamos,
 *   fondo…): nunca importes ni identificadores. Los nombres pasan por `scrubIdentifiers`.
 * - El **texto** es lo que Claude recibe con `get_profile` y lo que la web enseña en «Esto es lo que
 *   verá Claude»: se escribe aquí una sola vez.
 */
import type { AssistantProfile, GeneratedProfile } from "@finanzas/schema";
import { bookStartOf } from "../alerts/inputs";
import { billsForAlerts } from "../bills/month";
import type { Db } from "../db/db";
import { getRule } from "../fund/plan";
import { listLoanSummaries } from "../loans/detail";
import { ownAccounts } from "../panel/history";
import { latestValuation, PIAS_ACCOUNT_ID } from "../worth/valuations";

const NOTHING_WRITTEN = "El usuario no ha escrito nada sobre sí mismo.";
const WEEKDAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];

/**
 * Quita de un nombre lo que lo identificaría: un IBAN (con o sin espacios, y todo lo que le siga en mayúsculas o cifras) y cualquier tramo de 4 o
 * más cifras (seguidas o en grupos separados por espacio, punto o guion) se quedan en «…». Los tramos de 1 a 3 cifras no son un identificador.
 */
export function scrubIdentifiers(text: string): string {
  return text
    .replace(/[A-Z]{2}\d{2}[A-Z0-9 ]{10,}/gi, "…")
    .replace(/\d(?:[ .-]?\d){3,}/g, "…")
    .replace(/\s+/g, " ")
    .trim();
}

/** La parte escrita, o `null` si no hay. */
export function getWritten(db: Db): { written: string; updatedAt: string } | null {
  const row = db.prepare("SELECT written, updated_at FROM assistant_profile WHERE id = 1").get() as
    | { written: string; updated_at: string }
    | undefined;
  return row === undefined ? null : { written: row.written, updatedAt: row.updated_at };
}

/** Guarda la parte escrita; un texto vacío (o solo espacios) borra la fila. */
export function saveWritten(db: Db, written: string, now: string): void {
  if (written.trim() === "") {
    db.prepare("DELETE FROM assistant_profile WHERE id = 1").run();
    return;
  }
  db.prepare(
    `INSERT INTO assistant_profile (id, written, updated_at) VALUES (1, ?, ?)
     ON CONFLICT (id) DO UPDATE SET written = excluded.written, updated_at = excluded.updated_at`,
  ).run(written, now);
}

function lastMovementOn(db: Db): string | null {
  const row = db
    .prepare(
      `SELECT MAX(COALESCE(e.settled_date, substr(e.occurred_at, 1, 10))) AS last
         FROM journal_entries e WHERE e.status IN ('POSTED', 'RECONCILED')`,
    )
    .get() as unknown as { last: string | null };
  return row.last;
}

function rateChanges(db: Db): Map<string, number> {
  const rows = db
    .prepare(
      "SELECT loan_id AS loanId, COUNT(*) AS n FROM loan_events WHERE kind = 'RATE_CHANGE' GROUP BY loan_id",
    )
    .all() as unknown as Array<{ loanId: string; n: number }>;
  return new Map(rows.map((r) => [r.loanId, r.n]));
}

/** La parte generada: solo estructura, sin importes ni identificadores. */
export function generatedProfile(db: Db, today: string): GeneratedProfile {
  const changes = rateChanges(db);
  const fundExists = db.prepare("SELECT 1 FROM funds LIMIT 1").get() !== undefined;
  const rule = fundExists ? getRule(db) : null;
  const piasExists =
    db.prepare("SELECT 1 FROM accounts WHERE id = ?").get(PIAS_ACCOUNT_ID) !== undefined;
  const pias = latestValuation(db, `account:${PIAS_ACCOUNT_ID}`);
  const home = latestValuation(db, "home");
  const paydayOn = billsForAlerts(db, today).paydayOn;
  const billsCount = (
    db.prepare("SELECT COUNT(*) AS n FROM bills WHERE paused_on IS NULL").get() as unknown as {
      n: number;
    }
  ).n;
  return {
    accounts: ownAccounts(db).map((a) => ({
      name: scrubIdentifiers(a.name),
      type: a.type === "LIABILITY" ? "LIABILITY" : "ASSET",
    })),
    loans: listLoanSummaries(db, today).map((l) => ({
      name: scrubIdentifiers(l.name),
      closed: l.closedOn !== null,
      monthsLeft: l.installmentsLeft,
      sharePct: l.sharePct,
      securesHome: l.securesHome,
      rateChanges: changes.get(l.id) ?? 0,
    })),
    fund: fundExists
      ? { contributionWeekday: rule?.weekday ?? null, paused: rule?.paused ?? false }
      : null,
    pias: piasExists ? { asOf: pias?.asOf ?? null } : null,
    home: home === undefined ? null : { asOf: home.asOf },
    paydayDay: paydayOn === null ? null : Number(paydayOn.slice(8, 10)),
    billsCount,
    dataFrom: bookStartOf(db),
    lastMovementOn: lastMovementOn(db),
  };
}

function timeLeft(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [
    years > 0 ? `${years} ${years === 1 ? "año" : "años"}` : "",
    rest > 0 ? `${rest} ${rest === 1 ? "mes" : "meses"}` : "",
  ].filter(Boolean);
  return parts.length === 0 ? "menos de un mes" : parts.join(" y ");
}

function valuedLine(label: string, v: { asOf: string | null }): string {
  return v.asOf === null ? `${label}: sin valor puesto` : `${label}: valor puesto el ${v.asOf}`;
}

/** Las líneas de lo que tiene, en español y sin cifras. */
function generatedLines(g: GeneratedProfile): string[] {
  const lines: string[] = [];
  lines.push(
    g.accounts.length === 0
      ? "Cuentas: ninguna todavía."
      : `Cuentas: ${g.accounts
          .map((a) => `${a.name} (${a.type === "LIABILITY" ? "deuda" : "dinero"})`)
          .join(", ")}.`,
  );
  for (const l of g.loans) {
    const bits = [
      l.closed ? "cerrado" : `quedan ${timeLeft(l.monthsLeft)}`,
      l.sharePct < 100 ? `tu parte es el ${l.sharePct} %` : "",
      l.securesHome ? "es la deuda de la vivienda" : "",
      l.rateChanges > 0
        ? `el tipo ha cambiado ${l.rateChanges} ${l.rateChanges === 1 ? "vez" : "veces"} (el libro no dice si es fijo o variable)`
        : "",
    ].filter(Boolean);
    lines.push(`Préstamo «${l.name}»: ${bits.join("; ")}.`);
  }
  if (g.fund !== null) {
    const f = g.fund;
    lines.push(
      f.contributionWeekday === null
        ? "Fondo de inversión: sin aportación periódica."
        : `Fondo de inversión: aportación periódica los ${WEEKDAYS[f.contributionWeekday - 1]}${f.paused ? ", pausada" : ""}.`,
    );
  }
  if (g.pias !== null) lines.push(valuedLine("PIAS", g.pias));
  if (g.home !== null) lines.push(valuedLine("Vivienda", g.home));
  if (g.paydayDay !== null) lines.push(`Nómina: suele llegar sobre el día ${g.paydayDay}.`);
  lines.push(
    g.billsCount === 0 ? "Recibos activos: ninguno." : `Recibos activos: ${g.billsCount}.`,
  );
  lines.push(
    g.dataFrom === null
      ? "Aún no hay movimientos."
      : `Hay datos desde el ${g.dataFrom}; el último movimiento es del ${g.lastMovementOn}.`,
  );
  return lines;
}

/** El texto que Claude recibe y la web enseña: el mismo para los dos. */
export function profileText(
  written: string | null,
  generated: GeneratedProfile,
  today: string,
): string {
  return [
    `Perfil del usuario a ${today}.`,
    "",
    "Lo que ha escrito el usuario:",
    written ?? NOTHING_WRITTEN,
    "",
    "Lo que tiene (sin cifras: pídelas con las herramientas):",
    ...generatedLines(generated).map((l) => `- ${l}`),
  ].join("\n");
}

export function assistantProfile(db: Db, today: string): AssistantProfile {
  const stored = getWritten(db);
  const generated = generatedProfile(db, today);
  return {
    written: stored?.written ?? null,
    updatedAt: stored?.updatedAt ?? null,
    generated,
    text: profileText(stored?.written ?? null, generated, today),
  };
}
