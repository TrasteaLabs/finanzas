/**
 * Herramientas que resumen (encargo 009, H1): cada una llama a rutas que la API ya tiene (o a
 * `GET /api/reports/results`) y recorta lo que a Claude no le hace falta. Resumir no es recalcular:
 * ninguna cifra sale de aquí, todas son las que da la API (las mismas que enseña la web).
 */
import {
  FundResponse,
  LoanDetail,
  LoanSummary,
  NetWorthResponse,
  SimulateRequest,
  SimulateResult,
} from "@finanzas/schema";
import { ResultsQuery, ResultsResponse } from "@finanzas/schema/api";
import { z } from "zod";
import { ApiError } from "../api-client";
import type { ToolSpec } from "./spec";

/** Cuántas filas del cuadro «siguientes» se enseñan de un préstamo. */
const NEXT_ROWS = 12;

const LoansInput = z
  .strictObject({
    loanId: z
      .string()
      .min(1)
      .optional()
      .describe("Id de un préstamo (de get_loans sin id); con él, sus próximas cuotas"),
    year: z
      .int()
      .min(2000)
      .max(2100)
      .optional()
      .describe("Con «loanId»: las cuotas de ese año (p. ej. 2027)"),
  })
  .refine((q) => q.year === undefined || q.loanId !== undefined, {
    message: "«year» solo vale junto con «loanId».",
  });

const SimulateInput = z.strictObject({
  loanId: z.string().min(1).describe("Id del préstamo (de get_loans)"),
  amountCents: SimulateRequest.shape.amountCents.describe("Importe a amortizar, en céntimos"),
  on: SimulateRequest.shape.on.describe("Día de la amortización (YYYY-MM-DD)"),
  mode: SimulateRequest.shape.mode.describe(
    "REDUCE_TERM = misma cuota, menos plazo; REDUCE_PAYMENT = mismo plazo, menos cuota",
  ),
});

/** La ficha de un préstamo sin el cuadro entero: el resumen y los intereses. */
function loanLine(detail: LoanDetail) {
  const { rows: _rows, terms: _terms, feeTiers: _fees, ...rest } = detail;
  return rest;
}

/** La posición del fondo sin las participaciones en millonésimas (ruido para Claude). */
function withoutUnits(position: FundResponse["position"]) {
  const { unitsE6: _units, plannedUnitsE6: _planned, ...rest } = position;
  return rest;
}

export const summaryTools: readonly ToolSpec[] = [
  {
    name: "get_results",
    title: "Resultados de un periodo",
    description:
      "Ingresos, gastos, ahorro y tasa de ahorro de un mes o de un rango de hasta 24 meses (from/to = YYYY-MM; el mes es el de la app: natural o de nómina, según su ajuste, y la respuesta dice de qué día a qué día va), por grupo de categoría, comparados con el mes anterior (previous), el mismo periodo de hace un año (last_year) o la media de los 3 anteriores (avg3). Si el periodo incluye el mes en curso, llega hasta hoy y la comparación se corta tras los mismos días.",
    input: ResultsQuery,
    readOnly: true,
    run: (api, args) => api.get("/api/reports/results", ResultsResponse, ResultsQuery.parse(args)),
  },
  {
    name: "get_net_worth",
    title: "Patrimonio neto",
    description:
      "El patrimonio neto: lo que tengo (cuentas, fondo, PIAS y mi parte de la vivienda, cada uno con su fecha y si está desactualizado), lo que debo (mi parte de cada préstamo), el neto y el del cierre del mes pasado (null si falta algo de entonces: un precio, un valor o el saldo de una cuenta que empieza después).",
    input: z.strictObject({}),
    readOnly: true,
    run: async (api) => {
      const w = await api.get("/api/net-worth", NetWorthResponse);
      return {
        netCents: w.netCents,
        assetsCents: w.assetsCents,
        debtsCents: w.debtsCents,
        previousNetCents: w.previousNetCents,
        previousNetDate: w.previousNetDate ?? null,
        dataAt: w.dataAt,
        assets: w.assets.map((a) => ({
          kind: a.kind,
          name: a.name,
          valueCents: a.valueCents,
          asOf: a.asOf,
          stale: a.stale,
          // De la vivienda: `valueCents` es ya mi parte; aquí, la casa entera (022).
          ...(a.sharePct === undefined
            ? {}
            : { sharePct: a.sharePct, fullValueCents: a.fullValueCents ?? null }),
        })),
        loans: w.loans.map((l) => ({
          name: l.name,
          pendingCents: l.pendingCents,
          myPendingCents: l.myPendingCents,
          sharePct: l.sharePct,
          paidPct: l.paidPct,
          endsOn: l.endsOn,
        })),
        paidOff: w.paidOff.map((l) => l.name),
        missingPending: w.missingPending,
      };
    },
  },
  {
    name: "get_loans",
    title: "Préstamos",
    description:
      "Sin «loanId»: cada préstamo con lo que queda, mi parte, cuota, tipo, cuándo acaba y los intereses pagados y pendientes. Con «loanId»: además las 12 cuotas siguientes y, con «year», las de ese año.",
    input: LoansInput,
    readOnly: true,
    run: async (api, args) => {
      const { loanId, year } = LoansInput.parse(args);
      if (loanId === undefined) {
        const list = await api.get("/api/loans", z.array(LoanSummary));
        return Promise.all(
          list.map(async (l) =>
            loanLine(await api.get(`/api/loans/${encodeURIComponent(l.id)}`, LoanDetail)),
          ),
        );
      }
      const detail = await api.get(`/api/loans/${encodeURIComponent(loanId)}`, LoanDetail);
      return {
        ...loanLine(detail),
        nextRows: detail.rows.filter((r) => !r.paid).slice(0, NEXT_ROWS),
        ...(year === undefined
          ? {}
          : { yearRows: detail.rows.filter((r) => r.dueOn.startsWith(`${year}-`)) }),
      };
    },
  },
  {
    name: "simulate_prepayment",
    title: "Simular una amortización",
    description:
      "«¿Y si amortizo X?»: cuánto se ahorra en intereses, la cuota y la fecha de fin antes y después, y la comisión, con el mismo cálculo que el simulador de la web. Es un cálculo: no cambia nada.",
    input: SimulateInput,
    readOnly: true,
    run: (api, args) => {
      const { loanId, ...request } = SimulateInput.parse(args);
      return api.post(`/api/loans/${encodeURIComponent(loanId)}/simulate`, request, SimulateResult);
    },
  },
  {
    name: "get_investments",
    title: "Inversiones",
    description:
      "El fondo de inversión (aportado, valor, ganancia, precio y fecha, aportación periódica, compras previstas) y el PIAS con su valor y la fecha del dato.",
    input: z.strictObject({}),
    readOnly: true,
    run: async (api) => {
      const fund = await api.get("/api/fund", FundResponse).catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      });
      const worth = await api.get("/api/net-worth", NetWorthResponse);
      const pias = worth.assets.find((a) => a.kind === "PIAS");
      if (fund === null && pias === undefined) {
        return "No hay fondo de inversión ni PIAS en el libro.";
      }
      return {
        fund:
          fund === null
            ? null
            : {
                position: withoutUnits(fund.position),
                rule: fund.rule,
                plannedCount: fund.planned.filter((p) => p.status === "PLANNED").length,
              },
        pias:
          pias === undefined
            ? null
            : { name: pias.name, valueCents: pias.valueCents, asOf: pias.asOf, stale: pias.stale },
      };
    },
  },
];
