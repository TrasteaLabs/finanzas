/**
 * «De dónde sale esta cifra» (encargo 022): la explicación de cada cifra grande, la misma en la web
 * y en el móvil. Cuatro cosas: de qué fechas es, qué incluye, qué no y la suma con sus partes.
 *
 * Las partes vienen del servidor en la misma respuesta que la cifra; aquí solo se nombran y se
 * ordenan. Si no la suman al céntimo (un servidor de antes no las manda todas), no se enseñan: una
 * suma que no cuadra explica menos que ninguna. Puro.
 */
import { BILL_TEXTS, type FreeText, freeLines, freeSummary } from "./bills";
import type { BillTabView } from "./billtabs";
import {
  dayName,
  formatCents,
  formatSignedPercent,
  localDate,
  monthName,
  monthTitle,
  shortDate,
} from "./format";
import { type FundData, homeShareText } from "./patrimonio";
import { type PeriodData, periodRange } from "./period";
import { LOANS_CATEGORY, type PartData, type SpendingData, type SpendingTarget } from "./spending";
import { loanTexts, type PanelData, TEXTS } from "./view";
import { textoEstimacionVivienda } from "./vivienda";

/** La pantalla que explica una parte; cada cliente sabe cómo se va (la web, con `explainHref`). */
export type ExplainTarget =
  | { kind: "account"; id: string }
  | { kind: "category"; id: string; month: string }
  | { kind: "month"; month: string }
  | { kind: "loan"; id: string }
  | { kind: "worth"; zone: "debo" | null }
  | { kind: "fund" }
  | { kind: "pias" }
  | { kind: "home" };

export interface ExplainPart {
  key: string;
  label: string;
  /** Con su signo: lo que resta va en negativo. */
  cents: number;
  value: string;
  target: ExplainTarget | null;
}

export interface Explanation {
  /** El nombre de la cifra, el título de la hoja. */
  title: string;
  cents: number;
  value: string;
  dates: string;
  includes: string;
  excludes: string;
  parts: ExplainPart[];
  /** Entre las partes y la cifra, cuando no es una suma: «Suman 3.300,00 €, entre 3 meses». */
  middle: string | null;
  /** Algo más que saber de la cifra; `null` si no hay. */
  note: string | null;
}

const HEADINGS = {
  dates: "De qué fechas es",
  includes: "Qué cuenta",
  excludes: "Qué no cuenta",
  parts: "De qué se compone",
} as const;

export const EXPLAIN_TEXTS = {
  /** El nombre del botón «?» para el lector de pantalla. */
  button: (title: string) => `De dónde sale: ${title}`,
  ...HEADINGS,
} as const;

/** La ruta de la web de una parte. */
export function explainHref(t: ExplainTarget): string {
  switch (t.kind) {
    case "account":
      return `#/movimientos?cuenta=${encodeURIComponent(t.id)}`;
    case "category":
      return `#/mes?mes=${t.month}&categoria=${encodeURIComponent(t.id)}`;
    case "month":
      return `#/mes?mes=${t.month}`;
    case "loan":
      return `#/prestamo/${encodeURIComponent(t.id)}`;
    case "worth":
      return t.zone === null ? "#/patrimonio" : `#/patrimonio?zona=${t.zone}`;
    case "fund":
      return "#/patrimonio/inversion";
    case "pias":
      return "#/pias";
    case "home":
      return "#/vivienda";
  }
}

const part = (
  key: string,
  label: string,
  cents: number,
  target: ExplainTarget | null = null,
): ExplainPart => ({ key, label, cents, value: formatCents(cents), target });

type Draft = Omit<Explanation, "value" | "middle" | "note"> &
  Partial<Pick<Explanation, "middle" | "note">>;

/** Pone el importe escrito y quita las partes que no suman la cifra. */
function sums(d: Draft): Explanation {
  const total = d.parts.reduce((n, p) => n + p.cents, 0);
  return {
    middle: null,
    note: null,
    ...d,
    value: formatCents(d.cents),
    parts: total === d.cents ? d.parts : [],
  };
}

const list = (names: readonly string[]): string =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;

/** «Saldo total»: cada cuenta con lo que suma. */
export function explainBalance(p: Pick<PanelData, "today" | "balance" | "accounts">): Explanation {
  const price = p.balance.investmentsPriceDate;
  return sums({
    title: "Saldo total",
    cents: p.balance.totalCents,
    dates: `De hoy, ${shortDate(p.today)}.${price === null ? "" : ` El fondo va al precio del ${shortDate(price)}.`}`,
    includes: p.balance.excludesInvestments
      ? "Lo que hay en tus cuentas, también lo que has puesto fuera del análisis: no es gasto, pero el dinero se ha movido."
      : "Lo que hay en tus cuentas y, a lo que valen hoy, el fondo y el plan de ahorro. También lo que has puesto fuera del análisis: no es gasto, pero el dinero se ha movido.",
    excludes: "Ni la vivienda ni lo que debes. Eso está en Patrimonio.",
    parts: p.accounts
      .filter((a) => a.pending !== true)
      .map((a) =>
        part(
          a.accountId,
          a.name,
          a.inTotalCents ?? a.balanceCents,
          a.marketValueCents == null
            ? { kind: "account", id: a.accountId }
            : { kind: "worth", zone: null },
        ),
      ),
  });
}

const NOT_SPENDING =
  "El dinero que pasas entre tus cuentas, lo que está sin confirmar y lo que has puesto fuera del análisis.";

const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** Un periodo de gasto: sus días y cuál de las fechas manda. */
const spendDates = (range: string): string =>
  `${capital(range)}. Cuenta el día en que el banco lo cobra.`;

const datesOf = (period: PeriodData | undefined, month: string): string =>
  spendDates(period === undefined ? `de ${monthName(month)}` : periodRange(period));

/** De mayor a menor, con lo que no tiene categoría al final y sin lo que vale cero. */
const byCategory = (parts: readonly PartData[], month: string): ExplainPart[] =>
  [...parts]
    .filter((c) => c.cents !== 0)
    .sort(
      (a, b) =>
        Number(a.categoryId === null) - Number(b.categoryId === null) ||
        b.cents - a.cents ||
        a.name.localeCompare(b.name, "es"),
    )
    .map((c) =>
      part(
        c.categoryId ?? "sin",
        c.name,
        c.cents,
        c.categoryId === null
          ? { kind: "month", month }
          : { kind: "category", id: c.categoryId, month },
      ),
    );

const SPENT_INCLUDES =
  "Todo lo que ya se ha cobrado, con la cuota entera de los préstamos y también lo que aún no tiene categoría. Lo que te han devuelto de un gasto, resta.";

/** «Gasto de noviembre», por categorías. */
export function explainSpent(
  s: Pick<SpendingData, "month" | "totalCents" | "year">,
  period?: PeriodData,
): Explanation {
  const at = s.year.months.length - 1;
  return sums({
    title: `Gasto de ${monthName(s.month)}`,
    cents: s.totalCents,
    dates: datesOf(period, s.month),
    includes: SPENT_INCLUDES,
    excludes: NOT_SPENDING,
    parts: byCategory(
      s.year.series.map((x) => ({
        categoryId: x.categoryId,
        name: x.name,
        cents: x.cents[at] as number,
      })),
      s.month,
    ),
  });
}

/** El mismo gasto, visto en el detalle de un mes cualquiera. */
export function explainMonth(d: {
  month: string;
  period: { from: string; to: string; late?: boolean | undefined };
  totalCents: number;
  categories: readonly { categoryId: string | null; name: string; totalCents: number }[];
}): Explanation {
  return sums({
    title: `Gasto de ${monthName(d.month)}`,
    cents: d.totalCents,
    dates: spendDates(periodRange(d.period)),
    includes: SPENT_INCLUDES,
    excludes: NOT_SPENDING,
    parts: byCategory(
      d.categories.map((c) => ({ categoryId: c.categoryId, name: c.name, cents: c.totalCents })),
      d.month,
    ),
  });
}

/** Las tres fichas del gasto: préstamos, suscripciones y el resto. Juntas suman el mes. */
export function explainCard(
  s: SpendingData,
  card: SpendingTarget,
  period?: PeriodData,
): Explanation {
  const dates = datesOf(period, s.month);
  if (card === "LOANS") {
    return sums({
      title: "Préstamos",
      cents: s.loans?.cents ?? 0,
      dates,
      includes:
        "Las cuotas que el banco ya ha cobrado, enteras, con capital e intereses. Si otra persona te ha devuelto su parte, resta.",
      excludes:
        "Las cuotas que aún no han pasado. Lo que baja tu deuda con cada cuota se ve en Patrimonio.",
      parts: byCategory(s.parts?.loans ?? [], s.month).map((p) => ({
        ...p,
        target: { kind: "category", id: LOANS_CATEGORY, month: s.month },
      })),
    });
  }
  if (card === "SUBSCRIPTIONS") {
    return sums({
      title: "Suscripciones",
      // La misma cifra que la ficha: un servidor de antes solo manda lo que cuestan al mes.
      cents: s.subscriptions.cents ?? s.subscriptions.monthlyCents,
      dates,
      ...(s.subscriptions.cents === undefined
        ? {
            includes: "Lo que cuestan al mes las que están en marcha, con las anuales repartidas.",
            excludes: "Las paradas.",
          }
        : {
            includes: "Los cobros de suscripciones que ya han pasado.",
            excludes:
              "Las que aún no han pasado. Lo que cuestan de media al mes, con las anuales repartidas, va debajo de la cifra.",
          }),
      // Un comercio no tiene pantalla propia: se ven todos en Recibos.
      parts: [...(s.parts?.subscriptions ?? [])]
        .filter((p) => p.cents !== 0)
        .map((p) => part(p.name, p.name, p.cents)),
    });
  }
  return sums({
    title: "Resto del gasto",
    cents: s.rest.cents,
    dates,
    includes: "Todo lo que no es préstamo ni suscripción, también lo que aún no tiene categoría.",
    excludes: NOT_SPENDING,
    parts: byCategory(s.parts?.rest ?? [], s.month),
  });
}

/** «Lo normal»: los meses enteros que entran y la división, a la vista; `null` sin media. */
export function explainNormal(
  s: Pick<SpendingData, "normalCents" | "normalMonths">,
): Explanation | null {
  if (s.normalCents === null) return null;
  const months = s.normalMonths ?? [];
  const n = months.length;
  const total = months.reduce((a, m) => a + m.cents, 0);
  return {
    title: "Lo normal en un mes",
    cents: s.normalCents,
    value: formatCents(s.normalCents),
    dates:
      n === 0
        ? "De los meses enteros anteriores, hasta 3."
        : `De ${list(months.map((m) => monthName(m.month)))}.`,
    includes:
      "El gasto de los meses enteros anteriores al que miras, hasta 3, contado igual que el suyo.",
    excludes: "El mes que miras y los que no tienen movimientos aquí desde el principio.",
    parts: months.map((m) =>
      part(m.month, monthTitle(m.month), m.cents, { kind: "month", month: m.month }),
    ),
    middle:
      n === 0
        ? null
        : n === 1
          ? "Antes solo hay un mes entero, así que lo normal es ese."
          : `Suman ${formatCents(total)}, entre ${n} meses.`,
    note: null,
  };
}

/** Lo que hace falta de `NetWorthResponse` (sin depender de Zod). */
export interface WorthData {
  netCents: number;
  assetsCents: number;
  debtsCents: number;
  dataAt: string;
  assets: readonly {
    id: string;
    kind: "ACCOUNTS" | "FUND" | "PIAS" | "HOME";
    name: string;
    valueCents: number | null;
    asOf: string | null;
    fullValueCents?: number | null | undefined;
    sharePct?: number | undefined;
    linkedPendingCents: number | null;
    ownedCents: number | null;
    estimatedQuarter: string | null;
  }[];
  loans: readonly { id: string; name: string; myPendingCents: number | null; sharePct: number }[];
  missingPending: readonly string[];
}

/** «Patrimonio neto»: Tengo menos Debo. Sirve la tarjeta de Inicio, que solo trae esas tres. */
export function explainNet(
  w: Pick<WorthData, "netCents" | "assetsCents" | "debtsCents">,
  today: string,
): Explanation {
  return sums({
    title: TEXTS.worthTitle,
    cents: w.netCents,
    dates: `De hoy, ${shortDate(today)}.`,
    includes: "Lo que tienes menos lo que debes, tu parte de cada cosa.",
    excludes: "Lo que aún no tiene valor puesto y los préstamos sin su saldo.",
    parts: [
      part("tengo", TEXTS.have, w.assetsCents, { kind: "worth", zone: null }),
      part("debo", TEXTS.owe, -w.debtsCents, { kind: "worth", zone: "debo" }),
    ],
  });
}

const ASSET_TARGET = {
  ACCOUNTS: null,
  FUND: { kind: "fund" },
  PIAS: { kind: "pias" },
  HOME: { kind: "home" },
} as const satisfies Record<string, ExplainTarget | null>;

/** «Tengo»: cuentas, fondo, plan de ahorro y tu parte de la vivienda. */
export function explainHave(w: WorthData): Explanation {
  const missing = w.assets.filter((a) => a.valueCents === null).map((a) => a.name);
  return sums({
    title: TEXTS.have,
    cents: w.assetsCents,
    dates: `De hoy, ${shortDate(localDate(new Date(w.dataAt)))}. Cada valor dice de cuándo es en Patrimonio.`,
    includes: "Tu saldo total (cuentas, fondo y plan de ahorro) más tu parte de la vivienda.",
    excludes:
      missing.length === 0
        ? "Lo que debes, que va aparte."
        : `Lo que debes, que va aparte. Falta poner el valor de ${list(missing)}.`,
    parts: w.assets
      .filter((a) => a.valueCents !== null)
      .map((a) => {
        const share = homeShareText(a);
        return part(
          a.id,
          share === null ? a.name : `${a.name}, ${share}`,
          a.valueCents as number,
          ASSET_TARGET[a.kind],
        );
      }),
  });
}

/** «Debo»: tu parte de cada préstamo. */
export function explainOwe(w: WorthData): Explanation {
  const known = w.loans.filter((l) => l.myPendingCents !== null);
  return sums({
    title: TEXTS.owe,
    cents: w.debtsCents,
    dates: `De hoy, ${shortDate(localDate(new Date(w.dataAt)))}.`,
    includes: "Tu parte de lo que queda por devolver de cada préstamo.",
    excludes:
      w.missingPending.length === 0
        ? "Los intereses que aún no han llegado y la parte de otras personas."
        : `Los intereses que aún no han llegado y la parte de otras personas. Tampoco ${list(w.missingPending)}, porque no sé cuánto queda.`,
    parts: known.map((l) =>
      part(
        l.id,
        l.sharePct < 100 ? `${l.name}, ${loanTexts.share(l.sharePct)}` : l.name,
        l.myPendingCents as number,
        { kind: "loan", id: l.id },
      ),
    ),
  });
}

/** «Ya es tuyo»: tu parte de la vivienda menos tu parte de la hipoteca; `null` si falta algo. */
export function explainOwned(a: WorthData["assets"][number]): Explanation | null {
  if (a.ownedCents === null || a.valueCents === null || a.linkedPendingCents === null) return null;
  const share = homeShareText(a);
  return sums({
    title: loanTexts.homeOwned,
    cents: a.ownedCents,
    dates: a.estimatedQuarter
      ? `${textoEstimacionVivienda(a.estimatedQuarter)}. La hipoteca, de hoy.`
      : a.asOf === null
        ? "De hoy."
        : `La vivienda, con el valor del ${shortDate(a.asOf)}. La hipoteca, de hoy.`,
    includes: "Tu parte de lo que vale la vivienda menos tu parte de lo que queda de hipoteca.",
    excludes: "Los gastos y los impuestos de venderla.",
    parts: [
      part("vale", share === null ? a.name : `${a.name}, ${share}`, a.valueCents, { kind: "home" }),
      part("queda", loanTexts.homeLeft, -a.linkedPendingCents, { kind: "worth", zone: "debo" }),
    ],
  });
}

const fundDates = (p: FundData): string =>
  p.price === null
    ? "Aún no hay precio del fondo: va por lo que has puesto."
    : `Al precio del ${shortDate(p.price.date)}, el último que hay.`;

const gainNote = (p: FundData): string | null =>
  p.gainBasisPoints === null
    ? null
    : `${formatSignedPercent(p.gainBasisPoints)} sobre lo que has puesto, desde el principio. No es lo que gana al año.`;

/** «Lo que vale tu fondo»: lo puesto más lo ganado. */
export function explainFund(p: FundData): Explanation {
  const gain = p.gainCents ?? 0;
  return sums({
    title: "Lo que vale tu fondo",
    cents: p.contributedCents + p.plannedCents + gain,
    dates: fundDates(p),
    includes:
      "Lo que has puesto y lo que ha ganado o perdido. Las compras previstas y las que esperan precio cuentan por lo que has puesto.",
    excludes: "Los impuestos que pagarías al venderlo.",
    parts: [
      part("puesto", "Has puesto", p.contributedCents),
      ...(p.plannedCents === 0
        ? []
        : [part("previsto", "Previsto, sin confirmar", p.plannedCents)]),
      ...(p.gainCents === null ? [] : [part("gana", gain < 0 ? "Pierdes" : "Ganas", gain)]),
    ],
    note: gainNote(p),
  });
}

/** Lo que ganas con el fondo, y su % sobre lo puesto; `null` sin precio. */
export function explainGain(p: FundData): Explanation | null {
  if (p.gainCents === null) return null;
  const put = p.contributedCents + p.plannedCents;
  return sums({
    title: "Lo que ganas con el fondo",
    cents: p.gainCents,
    dates: `Desde tu primera compra. ${fundDates(p)}`,
    includes: "Lo que vale el fondo menos lo que has puesto.",
    excludes: "Los impuestos que pagarías al venderlo.",
    parts: [part("vale", "Lo que vale", put + p.gainCents), part("puesto", "Has puesto", -put)],
    note: gainNote(p),
  });
}

/** Lo que hace falta de una fila de Recibos para explicar lo que queda. */
export interface BillPartData {
  id: string;
  kind: "BILL" | "LOAN" | "OWN_TRANSFER";
  name: string;
  status: string;
  dueOn: string | null;
  expectedCents: number;
  loanId: string | null;
}

const KINDS: readonly [BillPartData["kind"], string][] = [
  ["BILL", BILL_TEXTS.title],
  ["LOAN", "Préstamos"],
  ["OWN_TRANSFER", BILL_TEXTS.own],
];

/**
 * «Queda por pagar» de una pestaña. `rows` son sus filas. Con varias clases de pago, una parte por
 * clase; con una sola, cada pago.
 */
export function explainBills(
  tab: Pick<BillTabView, "leftTitle" | "leftCents" | "paidCents">,
  rows: readonly BillPartData[],
  range: string,
): Explanation {
  const left = rows.filter((r) => r.status === "PENDING" || r.status === "LATE");
  const kinds = KINDS.filter(([k]) => left.some((r) => r.kind === k));
  const parts =
    kinds.length > 1
      ? kinds.map(([k, name]) => {
          const mine = left.filter((r) => r.kind === k);
          return part(
            k,
            `${name} (${mine.length})`,
            mine.reduce((n, r) => n + r.expectedCents, 0),
          );
        })
      : left.map((r) =>
          part(
            r.id,
            r.dueOn === null ? r.name : `${r.name}, el ${shortDate(r.dueOn)}`,
            r.expectedCents,
            r.loanId === null ? null : { kind: "loan", id: r.loanId },
          ),
        );
  return sums({
    title: tab.leftTitle,
    cents: tab.leftCents,
    dates: `${capital(range)}, el mes natural entero.`,
    includes:
      "Lo que toca este mes y el banco aún no ha cobrado, por lo que espero que cueste. Lo retrasado de este mes también.",
    excludes: `Lo ya pagado (${formatCents(tab.paidCents)}), lo parado, lo de otros meses y el gasto del día a día.`,
    parts,
  });
}

/** «Libre hasta la nómina»: el saldo de la cuenta donde cobras menos lo que tiene que pasar. */
export function explainFree(
  free: FreeText,
  payday: { on: string; name: string; late: boolean },
): Explanation {
  const where = free.accountName ?? "la cuenta donde cobras";
  return sums({
    title: BILL_TEXTS.free,
    cents: free.freeCents,
    dates: payday.late
      ? `La nómina se retrasa: esperaba cobrarla el ${dayName(payday.on)}.`
      : `De hoy al ${dayName(payday.on)}, cuando espero que cobres según tus últimos cobros de ${payday.name}.`,
    includes: `Lo que hay hoy en ${where}, menos lo que se va a cobrar ahí antes de la nómina. También lo del mes pasado que aún no se ha cobrado.`,
    excludes: "Tus otras cuentas y el gasto del día a día (súper, gasolina, ocio).",
    parts: freeLines(free)
      .filter((l) => l.key !== "FREE")
      .map((l) => part(l.key, l.label, l.cents)),
    note: free.freeCents < 0 ? freeSummary(free) : null,
  });
}

/** Lo que cuenta para el techo de gasto. */
export function explainCap(c: {
  spentCents: number;
  period: PeriodData;
  parts?: readonly PartData[] | undefined;
}): Explanation {
  return sums({
    title: "Lo que cuenta para el techo",
    cents: c.spentCents,
    dates: datesOf(c.period, c.period.month),
    includes: "El gasto que ya tiene categoría y que puedes mover: comida, ocio, casa…",
    excludes:
      "Los préstamos, lo que aún no tiene categoría y lo que va al fondo. Por eso es menos que el gasto del mes.",
    parts: byCategory(c.parts ?? [], c.period.month),
  });
}
