/**
 * Comando de tamaños (encargo 009, P3, H2/H12): llama a cada herramienta con una entrada de uso
 * normal y dice cuántos caracteres devuelve. Imprime SOLO `nombre · caracteres · ≤ 6.000 · ≤ 20.000`:
 * nunca la respuesta ni el token. Sale con 1 si alguna pasa de 20.000, o una de uso normal de 6.000.
 * Se lanza desde la carpeta principal (`pnpm run mcp-sizes`), que es la que tiene el `.env`.
 */
import { fileURLToPath } from "node:url";
import { LoanSummary } from "@finanzas/schema";
import { z } from "zod";
import { type ApiClient, createApiClient } from "./api-client";
import { loadMcpConfig } from "./server";
import { MAX_TOOL_CHARS, NORMAL_TOOL_CHARS } from "./tools/budget";
import { runTool, TOOLS } from "./tools/index";

export interface SizeCall {
  label: string;
  tool: string;
  args: Record<string, unknown>;
  /** Una página de movimientos puede pasar de 6.000 con descripciones reales: solo cuenta el tope duro. */
  exemptFromNormal?: boolean;
}

export interface SizeLine {
  label: string;
  chars: number;
  withinNormal: boolean;
  withinMax: boolean;
  failed: boolean;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** El día 1 del mes siguiente a `today` (`YYYY-MM-DD`). */
export function nextMonthStart(today: string): string {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  return month === 12 ? `${year + 1}-01-01` : `${year}-${pad(month + 1)}-01`;
}

/** La lista fija de llamadas de uso normal. `loanId` es el primer préstamo de la lista, si hay. */
export function sizeCalls(today: string, loanId: string | null): SizeCall[] {
  const calls: SizeCall[] = [
    { label: "get_profile", tool: "get_profile", args: {} },
    {
      label: "get_results (mes en curso, avg3)",
      tool: "get_results",
      args: { from: today.slice(0, 7), compare: "avg3" },
    },
    { label: "get_net_worth", tool: "get_net_worth", args: {} },
    { label: "get_loans (sin id)", tool: "get_loans", args: {} },
  ];
  if (loanId !== null) {
    calls.push(
      { label: "get_loans (con id)", tool: "get_loans", args: { loanId } },
      {
        label: "simulate_prepayment (1.000 € el mes que viene)",
        tool: "simulate_prepayment",
        args: {
          loanId,
          amountCents: 100_000,
          on: nextMonthStart(today),
          mode: "REDUCE_TERM",
        },
      },
    );
  }
  calls.push(
    { label: "get_investments", tool: "get_investments", args: {} },
    { label: "list_alerts", tool: "list_alerts", args: {} },
    { label: "get_review_queue (resumen)", tool: "get_review_queue", args: {} },
    {
      label: "list_movements (una página)",
      tool: "list_movements",
      args: { limit: 20 },
      exemptFromNormal: true,
    },
    { label: "list_bills (recibos)", tool: "list_bills", args: {} },
  );
  return calls;
}

export async function measureSizes(api: ApiClient, today: string): Promise<SizeLine[]> {
  let loanId: string | null = null;
  try {
    loanId = (await api.get("/api/loans", z.array(LoanSummary)))[0]?.id ?? null;
  } catch {
    loanId = null;
  }
  const lines: SizeLine[] = [];
  for (const call of sizeCalls(today, loanId)) {
    const spec = TOOLS.find((t) => t.name === call.tool);
    if (spec === undefined) throw new Error(`Herramienta desconocida: ${call.tool}`);
    const result = await runTool(spec, api, call.args);
    const chars = result.content.reduce((n, c) => n + (c.type === "text" ? c.text.length : 0), 0);
    lines.push({
      label: call.label,
      chars,
      withinNormal: call.exemptFromNormal === true || chars <= NORMAL_TOOL_CHARS,
      withinMax: chars <= MAX_TOOL_CHARS,
      failed: result.isError === true,
    });
  }
  return lines;
}

const yesNo = (ok: boolean) => (ok ? "sí" : "NO");

export function formatLine(line: SizeLine): string {
  if (line.failed) return `${line.label} · error al llamar`;
  return `${line.label} · ${line.chars} caracteres · ≤ 6.000 ${yesNo(line.withinNormal)} · ≤ 20.000 ${yesNo(line.withinMax)}`;
}

/** Imprime una línea por llamada y devuelve el código de salida (0 todo dentro; 1 si no). */
export function report(lines: SizeLine[], print: (text: string) => void): number {
  for (const line of lines) print(formatLine(line));
  return lines.every((l) => !l.failed && l.withinMax && l.withinNormal) ? 0 : 1;
}

async function main(): Promise<void> {
  const config = loadMcpConfig(process.env);
  const api = createApiClient(config);
  const today = new Date().toISOString().slice(0, 10);
  process.exitCode = report(await measureSizes(api, today), (t) => console.log(t));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Error desconocido.");
    process.exit(1);
  });
}
