import { formatEuros } from "@finanzas/panel";
import type { LoanDetail, LoanRowState } from "@finanzas/schema";

/** 23 500 → «2,35 %». */
export function formatRate(rateE6: number): string {
  const whole = Math.floor(rateE6 / 10_000);
  const dec = String(rateE6 % 10_000)
    .padStart(4, "0")
    .replace(/0+$/, "");
  return `${whole}${dec ? `,${dec}` : ""} %`;
}

export interface YearBar {
  year: string;
  principalCents: number;
  interestCents: number;
}

/** Capital e intereses del cuadro sumados por año (la gráfica de la ficha). */
export function yearlyBars(rows: readonly LoanRowState[]): YearBar[] {
  const years = new Map<string, YearBar>();
  for (const r of rows) {
    const year = r.dueOn.slice(0, 4);
    const bar = years.get(year) ?? { year, principalCents: 0, interestCents: 0 };
    bar.principalCents += r.principalCents;
    bar.interestCents += r.interestCents;
    years.set(year, bar);
  }
  return [...years.values()];
}

const MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

/** «Quedan 142.518 € hasta enero de 2048; llevas pagados 6.100 € de intereses y te quedan 31.200 €.» */
export function chartSummary(d: LoanDetail): string {
  const end = d.endsOn;
  const until = end ? ` hasta ${MONTHS[Number(end.slice(5, 7)) - 1]} de ${end.slice(0, 4)}` : "";
  const debt = formatEuros(d.pendingCents ?? 0);
  if (d.interestPaidCents + d.interestLeftCents === 0)
    return `Quedan ${debt}${until}. Este préstamo no tiene intereses.`;
  return `Quedan ${debt}${until}; llevas pagados ${formatEuros(d.interestPaidCents)} de intereses y te quedan ${formatEuros(d.interestLeftCents)}.`;
}
