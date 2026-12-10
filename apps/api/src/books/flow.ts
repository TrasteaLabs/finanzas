/**
 * «Adónde fue el dinero» (encargo 010, P4; H17): de lo que entró en el periodo, a dónde fue. Las
 * cifras salen de aquí y cuadran al céntimo: la suma de `sources` es la de `uses`.
 *
 * - **Entra:** la nómina (categoría «Nómina»), otros ingresos y, si hace falta, «De tus ahorros».
 * - **Sale:** los grupos de gasto (hasta 8; el resto, «Otros»), las cuotas de préstamo, «A tus
 *   cuentas» y «Te quedan». El gasto por grupos es el de `dashboardRange`, el mismo del panel.
 * - Una transferencia entre cuentas propias no es gasto (R11). Solo cuenta como «A tus cuentas» lo
 *   que sale de una cuenta que recibió ingresos hacia otra que no; lo que vuelve resta, y si vuelve
 *   más de lo que salió, esa diferencia es «De tus ahorros».
 * - Si sale más de lo que entra, la diferencia es «De tus ahorros» y no queda nada.
 */
import type { FlowNode, FlowResponse } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { dashboardRange } from "./dashboard";
import { EFFECTIVE_DATE_SQL } from "./entries";
import { periodFor } from "./period";

const LOANS_GROUP_ID = "prestamos";
const PAYROLL_CATEGORY_ID = "nomina";
const MAX_GROUPS = 8;

/** Porcentaje entero, redondeado a la mitad hacia arriba, sin decimales intermedios. */
const pctOf = (cents: number, total: number) =>
  total <= 0 ? 0 : Math.floor((cents * 200 + total) / (2 * total));

interface Draft {
  id: string;
  label: string;
  cents: number;
  kind: FlowNode["kind"];
}

/** Traspasos netos de las cuentas con ingresos a las demás (positivo) o al revés (negativo). */
function ownTransfersNet(db: Db, from: string, to: string): number {
  const main = new Set(
    (
      db
        .prepare(
          `SELECT DISTINCT s0.account_id AS id
           FROM journal_entries e
           JOIN splits s0 ON s0.entry_id = e.id AND s0.position = 0
           JOIN accounts a ON a.id = s0.account_id AND a.type = 'ASSET'
           WHERE e.status IN ('POSTED', 'RECONCILED') AND e.type <> 'TRANSFER'
             AND s0.amount_cents > 0
             AND ${EFFECTIVE_DATE_SQL} >= ? AND ${EFFECTIVE_DATE_SQL} <= ?`,
        )
        .all(from, to) as unknown as Array<{ id: string }>
    ).map((r) => r.id),
  );
  const rows = db
    .prepare(
      `SELECT s0.account_id AS a, s0.amount_cents AS amount, s1.account_id AS b
       FROM journal_entries e
       JOIN splits s0 ON s0.entry_id = e.id AND s0.position = 0
       JOIN splits s1 ON s1.entry_id = e.id AND s1.position = 1
       JOIN accounts x ON x.id = s0.account_id AND x.type = 'ASSET'
       JOIN accounts y ON y.id = s1.account_id AND y.type = 'ASSET'
       WHERE e.status IN ('POSTED', 'RECONCILED') AND e.type = 'TRANSFER'
         AND ${EFFECTIVE_DATE_SQL} >= ? AND ${EFFECTIVE_DATE_SQL} <= ?`,
    )
    .all(from, to) as unknown as Array<{ a: string; amount: number; b: string }>;
  let net = 0;
  for (const r of rows) {
    const source = r.amount < 0 ? r.a : r.b;
    const target = r.amount < 0 ? r.b : r.a;
    const cents = Math.abs(r.amount);
    if (main.has(source) && !main.has(target)) net += cents;
    else if (!main.has(source) && main.has(target)) net -= cents;
  }
  return net;
}

/** El diagrama de un periodo (`month`; sin él, el de hoy). */
export function flow(db: Db, today: string, month?: string): FlowResponse {
  const period = periodFor(db, today, month);
  const { categories } = dashboardRange(db, period.month, period, []);
  const top = (kind: string) => {
    const all = categories.filter((c) => c.kind === kind);
    const ids = new Set(all.map((c) => c.categoryId));
    return all.filter((c) => c.parentId === null || !ids.has(c.parentId));
  };
  const incomes = top("INCOME");
  const payroll = incomes
    .filter((c) => c.categoryId === PAYROLL_CATEGORY_ID)
    .reduce((n, c) => n + c.totalCents, 0);
  const incomeCents = incomes.reduce((n, c) => n + c.totalCents, 0);

  const expenses = top("EXPENSE");
  const loans = expenses
    .filter((c) => c.categoryId === LOANS_GROUP_ID)
    .reduce((n, c) => n + c.totalCents, 0);
  const groups = expenses
    .filter((c) => c.categoryId !== LOANS_GROUP_ID)
    .sort((a, b) => b.totalCents - a.totalCents);

  const shown = groups.filter((g) => g.totalCents > 0).slice(0, MAX_GROUPS);
  const drafts: Draft[] = shown.map((g) => ({
    id: `group:${g.categoryId ?? "none"}`,
    label: g.name,
    cents: g.totalCents,
    kind: "GROUP",
  }));
  let other =
    groups.reduce((n, g) => n + g.totalCents, 0) - shown.reduce((n, g) => n + g.totalCents, 0);
  // Las devoluciones (también las de cuotas) restan del gasto: primero del grupo mayor y, si aún
  // sobran, entran como dinero (para que los dos lados sigan sumando lo mismo).
  let refund = 0;
  if (loans < 0) other += loans;
  const first = drafts[0];
  if (other < 0) {
    const taken = Math.min(first?.cents ?? 0, -other);
    if (first) first.cents -= taken;
    refund = -other - taken;
    other = 0;
  }
  if (other > 0) drafts.push({ id: "other", label: "Otros", cents: other, kind: "OTHER" });
  if (loans > 0) {
    drafts.push({ id: "loans", label: "Cuotas de préstamo", cents: loans, kind: "LOANS" });
  }

  const net = ownTransfersNet(db, period.from, period.to);
  const own = Math.max(0, net);
  const extraDraw = Math.max(0, -net);
  if (own > 0) drafts.push({ id: "own", label: "A tus cuentas", cents: own, kind: "OWN" });

  const used = drafts.reduce((n, d) => n + d.cents, 0);
  const available = incomeCents + refund + extraDraw;
  const draw = extraDraw + Math.max(0, used - available);
  const left = Math.max(0, available - used);
  if (left > 0) drafts.push({ id: "left", label: "Te quedan", cents: left, kind: "LEFT" });

  const sourceDrafts: Draft[] = [];
  if (payroll > 0) {
    sourceDrafts.push({ id: "payroll", label: "Nómina", cents: payroll, kind: "PAYROLL" });
  }
  if (incomeCents + refund - payroll > 0) {
    sourceDrafts.push({
      id: "income",
      label: payroll > 0 ? "Otros ingresos" : "Ingresos",
      cents: incomeCents + refund - payroll,
      kind: "INCOME",
    });
  }
  if (draw > 0) {
    sourceDrafts.push({ id: "draw", label: "De tus ahorros", cents: draw, kind: "SAVINGS_DRAW" });
  }

  const total = sourceDrafts.reduce((n, d) => n + d.cents, 0);
  const node = (d: Draft): FlowNode => ({ ...d, pct: pctOf(d.cents, total) });
  return {
    period,
    sources: sourceDrafts.map(node),
    uses: drafts.filter((d) => d.cents > 0).map(node),
    incomeCents,
    empty: total === 0,
  };
}
