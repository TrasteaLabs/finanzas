/**
 * Modelo de vista del panel (plan «Modelo de vista»; spec H5, H7, H8): de la respuesta de
 * `GET /api/panel` salen el estado (`loading` | `empty` | `error` | `ready`) y todos los textos ya
 * escritos. La web y el móvil pintan esto y no deciden textos.
 *
 * `PanelData` repite la forma de `PanelResponse` (`@finanzas/schema/api`) sin depender de Zod: el
 * tipo de Zod encaja tal cual.
 */
import {
  dayName,
  formatCents,
  formatEuros,
  formatPercent,
  formatSignedCents,
  formatSignedPercent,
  localParts,
  MINUS,
  monthName,
  monthTitle,
  previousDay,
  shortDate,
} from "./format";
import { ICONS, type IconName } from "./icons";
import { compareClose, compareNet } from "./patrimonio";
import { type PeriodData, periodLabel, periodNote } from "./period";
import { spoken } from "./privacy";
import type { SpendingData } from "./spending";

export type AccountSource = "BANK" | "FILE" | "NOTIFICATIONS" | "MANUAL";

export interface PanelData {
  today: string;
  month: string;
  dataAsOf: string | null;
  balance: {
    totalCents: number;
    previousCloseCents: number | null;
    previousCloseDate: string | null;
    /** `true` = sin la cuenta de MyInvestor; `false` = con el fondo. */
    excludesInvestments: boolean;
    /** Fecha del precio con el que se cuenta el fondo; `null` si no se cuenta o no hay precio. */
    investmentsPriceDate: string | null;
  };
  accounts: readonly {
    accountId: string;
    name: string;
    balanceCents: number;
    source: AccountSource;
    updatedAt: string | null;
    /** El fondo a su último precio (encargo 003). */
    marketValueCents?: number | null | undefined;
    /** La cuenta con las aportaciones previstas restadas (encargo 003). */
    projection?: { cents: number; plannedCount: number } | null | undefined;
    /** Con lo que cuenta en el saldo total (013); ausente en un servidor anterior. */
    inTotalCents?: number | undefined;
    /** Espera su primer extracto (019): sin cifra. */
    pending?: boolean | undefined;
  }[];
  history: readonly {
    month: string;
    date: string;
    closeCents: number;
    /** A esa fecha no había precio del fondo o valor de los PIAS: van por lo aportado (022). */
    atCost?: boolean | undefined;
    /** Falta una cuenta que se dio de alta después con dinero dentro (022). */
    incomplete?: boolean | undefined;
  }[];
  incomeExpense: {
    incomeCents: number;
    expenseCents: number;
    previous: { month: string; incomeCents: number; expenseCents: number } | null;
  };
  groups: readonly PanelGroupData[];
  /** El mes de las cifras (encargo 010); ausente en una respuesta de un servidor anterior. */
  period?: PeriodData | undefined;
  recent: readonly {
    id: string;
    effectiveDate: string;
    description: string;
    accountId: string;
    amountCents: number;
  }[];
  reviewPendingCount: number;
  investments: InvestmentsData | null;
  /** Patrimonio neto (encargo 006); `null` o ausente si no hay préstamos ni vivienda que contar. */
  netWorth?:
    | {
        netCents: number;
        assetsCents: number;
        debtsCents: number;
        previousNetCents: number | null;
        /** El día de ese cierre (022); ausente en un servidor anterior. */
        previousNetDate?: string | null | undefined;
      }
    | null
    | undefined;
  /** Las cuotas de préstamo del mes (encargo 006). */
  loanPayments?: readonly LoanPaymentData[] | undefined;
  /** Los recibos del mes (encargo 007; `leftCount`, 013); `null` o ausente sin recibos ni nómina. */
  bills?:
    | {
        month: string;
        paidCents: number;
        leftCents: number;
        leftCount?: number | undefined;
      }
    | null
    | undefined;
  /** El gasto del mes y del año (encargo 014); ausente en una respuesta de un servidor anterior. */
  spending?: SpendingData | undefined;
}

/** «Cómo va el mes» de Inicio (013): un solo bloque con lo gastado, lo que entra y sale y los recibos. */
export interface MonthSummaryView {
  /** «Cómo va noviembre». */
  title: string;
  /** «del 1 al 19 nov». */
  range: string;
  spent: {
    title: string;
    /** «1.234 €». */
    value: string;
    /** Ancho de la barra de lo gastado y marca de lo normal, de 0 a 1; `mark` es `null` sin media. */
    part: number;
    mark: number | null;
    /** «lo normal en un mes entero: 1.500 €»; `null` sin media. */
    normal: string | null;
  };
  /** «Entra 1.000 € · sale 768 € más de lo que entra»: lo que entra y la diferencia. */
  io: string;
  /** «Queda por pagar 120 € en 3 pagos»; `null` sin recibos ni nómina. */
  bills: string | null;
  /** Todo el bloque en una frase, para el lector de pantalla. */
  label: string;
}

/** La burbuja de avisos de la cabecera (013): la campana con el número de avisos importantes. */
export interface AlertsBubbleView {
  /** El número de la campana; 0 = campana sola y discreta. */
  count: number;
  /** Lo que lee el lector: «Avisos, 2 importantes» o «Avisos». */
  label: string;
  /** La fila de Revisión dentro de la hoja; `null` sin pendientes. */
  review: { text: string; href: string } | null;
}

/**
 * La burbuja de avisos (013): cuenta los importantes abiertos. Los pendientes de revisión no suman
 * a la campana (ya tienen su número en el menú), pero salen como una fila más en la hoja.
 */
export function alertsBubble(importantCount: number, reviewPending: number): AlertsBubbleView {
  const count = Math.max(0, importantCount);
  return {
    count,
    label:
      count === 0 ? "Avisos" : `Avisos, ${count} ${count === 1 ? "importante" : "importantes"}`,
    review:
      reviewPending > 0
        ? {
            text: `Tengo ${reviewPending} ${reviewPending === 1 ? "movimiento" : "movimientos"} que no sé clasificar.`,
            href: "#/cola",
          }
        : null,
  };
}

/** Una cuota de préstamo del mes (`PanelLoanPayment` de `@finanzas/schema`). */
export interface LoanPaymentData {
  loanId: string;
  name: string;
  paymentCents: number;
  netCents: number;
  paidOn: string | null;
  compensationName?: string | null | undefined;
  compensationPending: boolean;
  compensationExpectedCents?: number | null | undefined;
  capitalCents?: number | null | undefined;
  interestCents?: number | null | undefined;
}

/** La posición del fondo que pinta la tarjeta (`PanelInvestments` de `@finanzas/schema/api`). */
export interface InvestmentsData {
  name: string;
  contributedCents: number;
  plannedCents: number;
  price: { date: string } | null;
  valueCents: number | null;
  gainCents: number | null;
  gainBasisPoints: number | null;
  pendingPriceCount: number;
  lastStatementDate: string | null;
  statementStale: boolean;
  plannedCount: number;
}

export interface PanelGroupData {
  categoryId: string | null;
  name: string;
  icon: string | null;
  totalCents: number;
  averagePrevious3Cents: number | null;
  isNew: boolean;
  /** `LOANS`: las cuotas de préstamo, aparte de los gastos corrientes (encargo 006, H5). */
  section?: "CURRENT" | "LOANS" | undefined;
  details: readonly {
    categoryId: string | null;
    name: string;
    totalCents: number;
    averagePrevious3Cents: number | null;
  }[];
}

export type HomeInput =
  | { status: "loading" }
  | { status: "error"; cause: string }
  | { status: "ok"; panel: PanelData };

export interface Action {
  label: string;
  href: string;
}

export interface GroupRow {
  key: string;
  categoryId: string | null;
  name: string;
  icon: IconName;
  value: string;
  /** Ancho de la barra, de 0 a 1. */
  part: number;
  /** Marca de «lo normal en un mes», de 0 a 1; `null` sin media. */
  mark: number | null;
}

/** La tarjeta «Inversiones»: vacía, o con el fondo (H7, H9). */
export type InvestmentsView =
  | { kind: "none"; title: string; text: string }
  | {
      kind: "ready";
      title: string;
      name: string;
      /** «1.080 €»; `null` sin precio (nunca «0 €»). */
      value: string | null;
      /** «precio del 5 nov» o «Aún no hay precio del fondo». */
      priceLine: string;
      /** «Aportado: 1.000 €». */
      contributed: string;
      /** «Ganas 1.234 €, +8,1 %»: la palabra y el signo dicen si gana o pierde, sin color. */
      gain: { text: string; tone: "up" | "down" | "flat" } | null;
      /** Avisos: previstas, compras sin precio y extracto viejo. */
      notes: string[];
      /** Toda la tarjeta en una frase, para el lector de pantalla (`content-desc`). */
      label: string;
    };

/** La tarjeta «Patrimonio neto» de Inicio (encargo 006, H13). */
export interface WorthCardView {
  title: string;
  /** «127.482 €» o «−3.200 €». */
  net: string;
  tengo: string;
  debo: string;
  /** «1.286 € más que el 31 oct»; `null` sin neto anterior. */
  reference: string | null;
  /** Toda la tarjeta en una frase, para el lector de pantalla. */
  label: string;
}

/** Una cuota en «Préstamos». */
export interface LoanPaymentRow {
  key: string;
  loanId: string;
  name: string;
  value: string;
  /** «Cobrada el 30 nov» o «Aún sin cobrar este mes». */
  line: string;
  done: boolean;
  /** «Marta te devolverá 106 €»; `null` si no aplica. */
  note: string | null;
  /** Lo que baja tu deuda («capital») y lo que cuesta («intereses»); `null` si no se sabe. */
  capital: string | null;
  interest: string | null;
}

/** El grupo «Préstamos» del gasto del mes (encargo 006, H5). */
export interface LoansView {
  title: string;
  rows: LoanPaymentRow[];
  total: string;
  note: string;
}

export interface GroupDetailView {
  title: string;
  total: string;
  /** «Lo normal en un mes entero: 386 €. Llevas el 37 %, del 1 al 7 nov.» */
  summary: string;
  rows: GroupRow[];
  /** «Todo va a Suscripciones, sin detalle.»; `null` si tiene detalle. */
  noDetail: string | null;
}

export interface ReadyView {
  kind: "ready";
  monthTitle: string;
  /** El chip del mes con su periodo (encargo 010) y lo que lo explica; `null` sin `period`. */
  period: { label: string; note: string | null } | null;
  day: string;
  /** «Noviembre · sábado 7 nov». */
  dateLine: string;
  balanceCents: number;
  /** Tramos de la línea de datos bajo el saldo (máximo 3). */
  balanceLine: string[];
  /**
   * Lo que oye el lector una vez, cuando la cifra acaba de viajar (012, Cristal 1.4 §12): valor
   * final y referencia («Saldo total: 17.653 €, 768 € menos que el 31 oct»). Con el modo privado,
   * enmascarada.
   */
  balanceSpoken: string;
  history: { date: string; cents: number; label: string }[];
  historyLabel: string;
  reviewBanner: { text: string; action: Action } | null;
  spend: {
    subtitle: string;
    rows: GroupRow[];
    /** Lo que no cabe: la fila «N grupos más» y las filas que abre. */
    more: { count: number; text: string; value: string; rows: GroupRow[] } | null;
    /** Sin gastos: «Aún no has gastado nada…»; `null` si hay gasto. */
    empty: string | null;
    legend: { bar: string; mark: string };
    /** Gastos corrientes y cuotas, partidos (H5); sin cuotas, `null` y todo es corriente. */
    split: {
      currentTitle: string;
      current: string;
      loansTitle: string;
      loans: string;
      /** Partes de la barra (0 a 1): corrientes lisa, cuotas rayada. */
      currentPart: number;
      loansPart: number;
      totalTitle: string;
      total: string;
    } | null;
  };
  incomeExpense: {
    range: string;
    income: { value: string; part: number };
    expense: { value: string; part: number };
    result: string;
    reference: string | null;
  };
  /** Una ficha por cuenta (013): su valor es con el que cuenta en el saldo total. */
  accounts: { accountId: string; name: string; sub: string; value: string; label: string }[];
  /** «Cómo va el mes» (013). */
  month: MonthSummaryView;
  recent: {
    id: string;
    date: string;
    description: string;
    account: string;
    value: string;
    incoming: boolean;
  }[];
  investments: InvestmentsView;
  worth: WorthCardView | null;
  loans: LoansView | null;
}

export interface EmptyView {
  kind: "empty";
  monthTitle: string;
  day: string;
  title: string;
  text: string;
  actions: Action[];
}

export interface ErrorView {
  kind: "error";
  monthTitle: string;
  day: string;
  title: string;
  text: string;
  cause: string;
  retry: string;
}

export type HomeView = { kind: "loading" } | EmptyView | ErrorView | ReadyView;

/** Textos fijos (H7, H8). */
export const TEXTS = {
  investments: "Tus inversiones aparecerán aquí cuando conecte MyInvestor.",
  noInvestments: "sin contar inversiones",
  fundNoPrice: "con el fondo aún sin precio",
  noFundPrice: "Aún no hay precio del fondo",
  noGain: "Ni ganas ni pierdes",
  noStatement: "Aún no has importado el extracto de MyInvestor",
  pendingAccount: "esperando el primer extracto",
  noAccountsTitle: "Aún no hay ninguna cuenta",
  noAccountsText:
    "Se empieza en la web, desde el PC. Allí eliges cómo empezar y das de alta tus cuentas.",
  /** Lo mismo visto en la web: solo sale si el asistente de inicio no ha llegado a abrirse. */
  noAccountsWebText:
    "El asistente para dar de alta tus cuentas no se ha abierto. Recarga la página para volver a intentarlo.",
  noAccountsWebAction: "Recargar",
  emptyTitle: "Aún no tengo movimientos tuyos",
  emptyText: "Importa un extracto o conecta el banco y lo coloco yo en su sitio.",
  errorTitle: "El servidor de casa no contesta",
  errorText:
    "Comprueba que Tailscale está conectado en este equipo (o en el móvil) y que el PC de casa está encendido.",
  retry: "Reintentar",
  worthTitle: "Patrimonio neto",
  have: "Tengo",
  owe: "Debo",
  loanFees: "Préstamos",
  currentSpend: "Gastos corrientes",
  monthTotal: "Total del mes",
  loanFeesNote: "La cuota entera cuenta como gasto; lo que baja tu deuda es el capital.",
  noDebts:
    "Aún no me has contado tus deudas. Dame de alta cada préstamo y te digo cuánto queda y cuándo acaba.",
  noValue: "Aún no me has dicho cuánto vale",
  onlyCalc: "Solo es un cálculo: no apunto nada.",
  paysOff: "Si pagas todo, el préstamo queda pagado.",
  zeroAmount: "Escribe un importe para ver qué pasaría.",
} as const;

/** Frases con cifras de préstamos y patrimonio (las pintan la web y el móvil sin decidir textos). */
export const loanTexts = {
  paid: (pct: number) => `Devuelto el ${formatPercent(pct)}`,
  left: (n: number) => `Quedan ${n} ${n === 1 ? "cuota" : "cuotas"}`,
  ends: (date: string) => `acaba el ${shortDate(date)} ${date.slice(0, 4)}`,
  share: (pct: number) => `tu parte: ${formatPercent(pct)}`,
  otherPending: (name: string, month: string) =>
    `${name} aún no ha pasado su parte de ${monthName(month)}`,
  saved: (cents: number) => `Te ahorras ${formatEuros(cents)} en intereses`,
  feeMax: (cents: number) => `como mucho ${formatEuros(cents)}`,
  staleDays: (days: number) => `Este valor tiene ${days} días`,
  valueOf: (date: string) => `valor del ${shortDate(date)}`,
  /** La tarjeta de la vivienda (P9): la palabra va con la barra, nunca solo el color. */
  owned: (pct: number) => `ya es tuyo el ${formatPercent(pct)}`,
  homeLeft: "Queda de hipoteca",
  homeOwned: "Ya es tuyo",
  homeMissing: {
    VALUE: "Pon cuánto vale la vivienda y te digo cuánto es ya tuyo.",
    PENDING: "Aún no me has dicho cuánto queda de la hipoteca: no puedo decir cuánto es ya tuyo.",
    LOAN: "Marca cuál de tus deudas es la hipoteca de la vivienda y te digo cuánto es ya tuyo.",
  },
  homeSwitch: "Esta deuda es de la vivienda",
  homeSwitchHelp: "La tarjeta de la vivienda en Patrimonio enseñará cuánto es ya tuyo.",
  homeLink: "Ver la vivienda",
  loanLink: "Ver la hipoteca",
  calc: (app: number, you: number) =>
    `la app calculaba ${formatCents(app)}; tú dices ${formatCents(you)}`,
} as const;

const SOURCE: Record<AccountSource, string> = {
  BANK: "banco",
  FILE: "extracto",
  NOTIFICATIONS: "notificaciones",
  MANUAL: "a mano",
};

/** «1.234 €»; por debajo de medio euro, con céntimos, para no decir «0 €». */
function gainEuros(cents: number): string {
  return Math.abs(cents) < 50 ? formatCents(Math.abs(cents)) : formatEuros(Math.abs(cents));
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** La línea de la ganancia: palabra y signo, nunca solo color (H9). */
function gainOf(data: InvestmentsData): { text: string; tone: "up" | "down" | "flat" } | null {
  const { gainCents, gainBasisPoints } = data;
  if (gainCents === null) return null;
  const percent = gainBasisPoints === null ? "" : `, ${formatSignedPercent(gainBasisPoints)}`;
  if (gainCents > 0) return { text: `Ganas ${gainEuros(gainCents)}${percent}`, tone: "up" };
  if (gainCents < 0) return { text: `Pierdes ${gainEuros(gainCents)}${percent}`, tone: "down" };
  return { text: `${TEXTS.noGain}${percent}`, tone: "flat" };
}

function investmentsView(data: InvestmentsData | null): InvestmentsView {
  const title = "Inversiones";
  if (data === null) return { kind: "none", title, text: TEXTS.investments };
  const value = data.valueCents === null ? null : formatEuros(data.valueCents);
  const priceLine =
    data.price === null ? TEXTS.noFundPrice : `precio del ${shortDate(data.price.date)}`;
  const contributed = `Aportado: ${formatEuros(data.contributedCents)}`;
  const gain = gainOf(data);
  const notes: string[] = [];
  if (data.plannedCount > 0) {
    notes.push(plural(data.plannedCount, "aportación prevista", "aportaciones previstas"));
  }
  if (data.pendingPriceCount > 0) {
    notes.push(
      plural(data.pendingPriceCount, "compra pendiente de precio", "compras pendientes de precio"),
    );
  }
  if (data.statementStale) {
    notes.push(
      data.lastStatementDate === null
        ? TEXTS.noStatement
        : `Importa el extracto de MyInvestor para confirmar las aportaciones · último: ${shortDate(data.lastStatementDate)}`,
    );
  }
  const parts = [
    title,
    data.name,
    value === null ? null : `Valor ${value}`,
    priceLine,
    contributed,
    gain?.text ?? null,
    ...notes,
  ].filter((t): t is string => t !== null);
  return {
    kind: "ready",
    title,
    name: data.name,
    value,
    priceLine,
    contributed,
    gain,
    notes,
    label: spoken(`${parts.join(". ")}.`),
  };
}

/** El tramo del saldo bajo la cifra: si cuenta el fondo y a qué precio (H8). */
function investmentsTramo(balance: PanelData["balance"]): string {
  if (balance.excludesInvestments) return TEXTS.noInvestments;
  return balance.investmentsPriceDate === null
    ? TEXTS.fundNoPrice
    : `con el fondo a precio del ${shortDate(balance.investmentsPriceDate)}`;
}

/** Como mucho estas filas de gasto; con más, `MAX_GROUPS − 1` y una fila «N grupos más». */
export const MAX_GROUPS = 7;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** «07:02» si es de hoy; «ayer 21:12»; «5 nov» si es más viejo. */
function when(iso: string, today: string): string {
  const at = localParts(new Date(iso));
  if (at.date === today) return at.time;
  if (at.date === previousDay(today)) return `ayer ${at.time}`;
  return shortDate(at.date);
}

/** «datos de las 07:02» o, si no son de hoy, «datos del jueves 5 nov a las 07:02». */
function dataLine(dataAsOf: string | null, today: string): string | null {
  if (dataAsOf === null) return null;
  const at = localParts(new Date(dataAsOf));
  return at.date === today
    ? `datos de las ${at.time}`
    : `datos del ${dayName(at.date)} a las ${at.time}`;
}

function balanceSpoken(panel: PanelData): string {
  const ref = reference(panel);
  return spoken(`Saldo total: ${formatEuros(panel.balance.totalCents)}${ref ? `, ${ref}` : ""}`);
}

function reference(panel: PanelData): string | null {
  const { totalCents, previousCloseCents, previousCloseDate } = panel.balance;
  return compareClose(totalCents, previousCloseCents, previousCloseDate);
}

interface Barred {
  categoryId: string | null;
  name: string;
  totalCents: number;
  averagePrevious3Cents: number | null;
  icon?: string | null;
}

const iconOf = (icon: string | null | undefined): IconName =>
  icon && Object.hasOwn(ICONS, icon) ? (icon as IconName) : "category";

function rowsOf(items: readonly Barred[], max: number, prefix: string): GroupRow[] {
  return items.map((g, i) => ({
    key: `${prefix}${g.categoryId ?? "none"}:${i}`,
    categoryId: g.categoryId,
    name: g.name,
    icon: iconOf(g.icon),
    value: formatEuros(g.totalCents),
    part: clamp01(g.totalCents / max),
    mark: g.averagePrevious3Cents === null ? null : clamp01(g.averagePrevious3Cents / max),
  }));
}

const maxOf = (items: readonly { totalCents: number; averagePrevious3Cents: number | null }[]) =>
  Math.max(1, ...items.flatMap((g) => [g.totalCents, g.averagePrevious3Cents ?? 0]));

/**
 * Grupos que se ven en el gasto del mes: los corrientes con gasto, de mayor a menor. Las cuotas de
 * préstamo (`section: "LOANS"`) van aparte, en `loansView`.
 */
export function spendGroups(panel: PanelData): PanelGroupData[] {
  return panel.groups.filter((g) => g.totalCents > 0 && g.section !== "LOANS");
}

const loansGroup = (panel: PanelData) => panel.groups.find((g) => g.section === "LOANS");

/** «Préstamos» del mes; `null` si no hay cuotas que contar. */
function loansView(panel: PanelData): LoansView | null {
  const payments = panel.loanPayments ?? [];
  const group = loansGroup(panel);
  if (payments.length === 0 && (group === undefined || group.totalCents === 0)) return null;
  const rows = payments.map((p): LoanPaymentRow => {
    const done = p.paidOn !== null;
    const returned = p.netCents !== p.paymentCents;
    const base = done ? `Cobrada el ${shortDate(p.paidOn as string)}` : "Aún sin cobrar este mes";
    let note: string | null = null;
    if (p.compensationPending && p.compensationName) {
      note =
        p.compensationExpectedCents == null
          ? `${p.compensationName} aún no ha pasado su parte`
          : `${p.compensationName} te devolverá ${formatEuros(p.compensationExpectedCents)}`;
    }
    return {
      key: p.loanId,
      loanId: p.loanId,
      name: p.name,
      value: formatEuros(p.netCents),
      line: returned ? `${base} · cuota de ${formatEuros(p.paymentCents)}` : base,
      done,
      note,
      capital: p.capitalCents == null ? null : formatCents(p.capitalCents),
      interest: p.interestCents == null ? null : formatCents(p.interestCents),
    };
  });
  const total = group?.totalCents ?? payments.reduce((n, p) => n + (p.paidOn ? p.netCents : 0), 0);
  return { title: TEXTS.loanFees, rows, total: formatEuros(total), note: TEXTS.loanFeesNote };
}

/** «Patrimonio neto» de Inicio; `null` sin préstamos ni vivienda. */
function worthView(panel: PanelData): WorthCardView | null {
  const w = panel.netWorth;
  if (w == null) return null;
  const reference = compareNet(w, panel.balance.previousCloseDate);
  // La palabra ya dice si suma o resta: sin otro signo (022).
  const tengo = formatEuros(w.assetsCents);
  const debo = formatEuros(w.debtsCents);
  return {
    title: TEXTS.worthTitle,
    net: formatEuros(w.netCents),
    tengo,
    debo,
    reference,
    label: spoken(
      `${TEXTS.worthTitle} ${formatEuros(w.netCents)}. ${TEXTS.have} ${tengo}, ${TEXTS.owe} ${debo}.${reference ? ` ${reference}.` : ""}`,
    ),
  };
}

/** El detalle de un grupo (H16 del 001), con sus textos. */
export function groupDetail(group: PanelGroupData, today: string): GroupDetailView {
  const range = `del 1 al ${shortDate(today)}`;
  let summary: string;
  if (group.averagePrevious3Cents === null || group.averagePrevious3Cents <= 0) {
    summary = "Es un grupo nuevo: aún no tengo media con la que compararlo.";
  } else {
    const percent = Math.round((Math.max(0, group.totalCents) * 100) / group.averagePrevious3Cents);
    summary = `Lo normal en un mes entero: ${formatEuros(group.averagePrevious3Cents)}. Llevas el ${formatPercent(percent)}, ${range}.`;
  }
  const details = group.details.filter((d) => d.totalCents !== 0 || d.averagePrevious3Cents);
  return {
    title: group.name,
    total: formatEuros(group.totalCents),
    summary,
    rows: rowsOf(details, maxOf(details), "d:"),
    noDetail: details.length === 0 ? `Todo va a ${group.name}, sin detalle.` : null,
  };
}

type PanelAccountData = PanelData["accounts"][number];

/**
 * La ficha de una cuenta (013): nombre, de dónde llega y cuándo, y el valor con el que cuenta en el
 * saldo total (así la suma de las fichas es el total). Sin `inTotalCents` (servidor anterior), el
 * fondo a su precio, la previsión o el saldo, como antes.
 */
function accountChip(
  a: PanelAccountData,
  today: string,
): { accountId: string; name: string; sub: string; value: string } {
  const base =
    a.updatedAt === null ? SOURCE[a.source] : `${SOURCE[a.source]} · ${when(a.updatedAt, today)}`;
  const head = { accountId: a.accountId, name: a.name };
  if (a.pending === true) return { ...head, sub: TEXTS.pendingAccount, value: "" };
  if (a.marketValueCents != null) {
    return {
      ...head,
      sub: "a precio del fondo",
      value: formatCents(a.inTotalCents ?? a.marketValueCents),
    };
  }
  if (a.projection != null) {
    return {
      ...head,
      sub: `${base} · previsto`,
      value: formatCents(a.inTotalCents ?? a.projection.cents),
    };
  }
  return { ...head, sub: base, value: formatCents(a.inTotalCents ?? a.balanceCents) };
}

/** La línea de los recibos que quedan este mes; `null` sin recibos ni nómina. */
function billsLine(bills: PanelData["bills"]): string | null {
  if (bills == null) return null;
  const n = bills.leftCount;
  if (bills.leftCents === 0 && (n === undefined || n === 0)) {
    return "Ya está todo pagado este mes";
  }
  // Recibos, cuotas y traspasos a tus cuentas: lo mismo que «Todo» en Recibos (022).
  if (n === undefined) return `Queda por pagar ${formatEuros(bills.leftCents)}`;
  return `Queda por pagar ${formatEuros(bills.leftCents)} en ${n} ${n === 1 ? "pago" : "pagos"}`;
}

/** «Cómo va el mes» (013): lo gastado frente a lo normal, lo que entra y sale, y los recibos. */
function monthSummary(panel: PanelData, month: string, averageCents: number): MonthSummaryView {
  const { incomeCents, expenseCents } = panel.incomeExpense;
  const spentCents = Math.max(0, expenseCents);
  const max = Math.max(1, spentCents, averageCents);
  const normal =
    averageCents > 0 ? `lo normal en un mes entero: ${formatEuros(averageCents)}` : null;
  const value = formatEuros(spentCents);
  // Sin repetir lo gastado (una cifra, un sitio): lo que entra y la diferencia con lo que sale.
  const net = incomeCents - spentCents;
  const io =
    incomeCents <= 0
      ? "Aún no ha entrado dinero este mes"
      : Math.abs(net) < 50
        ? `Entra ${formatEuros(incomeCents)} · lo mismo que sale`
        : net > 0
          ? `Entra ${formatEuros(incomeCents)} · ${formatEuros(net)} más de lo que sale`
          : `Entra ${formatEuros(incomeCents)} · sale ${formatEuros(-net)} más de lo que entra`;
  const bills = billsLine(panel.bills);
  const range = `del ${panel.period ? shortDate(panel.period.from) : "1"} al ${shortDate(panel.today)}`;
  const title = `Cómo va ${month}`;
  const parts = [title, `Gastado ${value}${normal ? `, ${normal}` : ""}`, io, bills].filter(
    (t): t is string => t !== null,
  );
  return {
    title,
    range,
    spent: {
      title: "Gastado",
      value,
      part: clamp01(spentCents / max),
      mark: averageCents > 0 ? clamp01(averageCents / max) : null,
      normal,
    },
    io,
    bills,
    label: spoken(`${parts.join(". ")}.`),
  };
}

function ready(panel: PanelData): ReadyView {
  const { today } = panel;
  const month = monthName(panel.month);
  const lastHistory = panel.history.at(-1);

  const shown = spendGroups(panel);
  const visible = shown.length > MAX_GROUPS ? shown.slice(0, MAX_GROUPS - 1) : shown;
  const rest = shown.slice(visible.length);
  const max = maxOf(shown);
  const { incomeCents, expenseCents, previous } = panel.incomeExpense;
  // La media del total la da el servidor (022); sin ella (uno de antes), la suma de los grupos.
  const expenseAverage =
    panel.spending === undefined
      ? panel.groups.reduce((n, g) => n + (g.averagePrevious3Cents ?? 0), 0)
      : (panel.spending.normalCents ?? 0);
  const loansCents = Math.max(0, loansGroup(panel)?.totalCents ?? 0);
  const currentCents = expenseCents - loansCents;

  const net = incomeCents - expenseCents;
  let result: string;
  if (incomeCents === 0 && expenseCents === 0) result = `Nada todavía en ${month}.`;
  else if (Math.abs(net) < 50) result = "Entra lo mismo que sale.";
  else if (net > 0) result = `Entra ${formatEuros(net)} más de lo que sale.`;
  else result = `Sale ${formatEuros(-net)} más de lo que entra.`;
  const ioMax = Math.max(1, incomeCents, expenseCents);

  const names = new Map(panel.accounts.map((a) => [a.accountId, a.name]));
  const pending = panel.reviewPendingCount;
  return {
    kind: "ready",
    monthTitle: monthTitle(panel.month),
    period: panel.period
      ? { label: periodLabel(panel.period), note: periodNote(panel.period) }
      : null,
    day: dayName(today),
    dateLine: `${monthTitle(panel.month)} · ${dayName(today)}`,
    balanceCents: panel.balance.totalCents,
    balanceSpoken: balanceSpoken(panel),
    balanceLine: [
      reference(panel),
      investmentsTramo(panel.balance),
      dataLine(panel.dataAsOf, today),
    ].filter((t): t is string => t !== null),
    history: panel.history.map((h) => ({
      date: h.date,
      cents: h.closeCents,
      label:
        h === lastHistory
          ? `Hoy, ${shortDate(h.date)}`
          : `Cierre del ${shortDate(h.date)}${h.atCost ? ", con las inversiones por lo aportado" : ""}${h.incomplete ? ", sin alguna cuenta que empieza después" : ""}`,
    })),
    historyLabel: "Saldo total al cierre de cada mes",
    reviewBanner:
      pending > 0
        ? {
            text: `Tengo ${pending} ${pending === 1 ? "movimiento" : "movimientos"} que no sé clasificar.`,
            action: { label: "Revisar", href: "#/cola" },
          }
        : null,
    spend: {
      subtitle:
        expenseCents < 0
          ? "Sin gasto este mes"
          : expenseAverage > 0
            ? `${formatEuros(expenseCents)} · lo normal en un mes entero: ${formatEuros(expenseAverage)}`
            : formatEuros(expenseCents),
      rows: currentCents > 0 ? rowsOf(visible, max, "g:") : [],
      more:
        currentCents > 0 && rest.length > 0
          ? {
              count: rest.length,
              text: `${rest.length} grupos más`,
              value: formatEuros(rest.reduce((n, g) => n + g.totalCents, 0)),
              rows: rowsOf(rest, max, "m:"),
            }
          : null,
      empty:
        expenseCents > 0
          ? null
          : expenseCents < 0
            ? "Este mes te han devuelto más de lo que has gastado."
            : expenseAverage > 0
              ? `Aún no has gastado nada este mes. Lo normal en un mes entero son ${formatEuros(expenseAverage)}.`
              : "Aún no has gastado nada este mes.",
      legend: { bar: "este mes", mark: "lo normal en un mes" },
      split:
        loansCents > 0 && expenseCents > 0
          ? {
              currentTitle: TEXTS.currentSpend,
              current: formatEuros(currentCents),
              loansTitle: TEXTS.loanFees,
              loans: formatEuros(loansCents),
              currentPart: clamp01(currentCents / expenseCents),
              loansPart: clamp01(loansCents / expenseCents),
              totalTitle: TEXTS.monthTotal,
              total: formatEuros(expenseCents),
            }
          : null,
    },
    incomeExpense: {
      range: `del ${panel.period ? shortDate(panel.period.from) : "1"} al ${shortDate(today)}`,
      income: { value: formatEuros(incomeCents), part: clamp01(incomeCents / ioMax) },
      expense: {
        value: formatEuros(Math.max(0, expenseCents)),
        part: clamp01(Math.max(0, expenseCents) / ioMax),
      },
      result,
      reference: previous
        ? `En ${monthName(previous.month)} entraron ${formatEuros(previous.incomeCents)} y salieron ${formatEuros(previous.expenseCents)}.`
        : null,
    },
    month: monthSummary(panel, month, expenseAverage),
    accounts: panel.accounts.map((a) => {
      const chip = accountChip(a, today);
      return {
        ...chip,
        label: spoken(
          chip.value === ""
            ? `${chip.name}: ${chip.sub}`
            : `${chip.name}: ${chip.value}, ${chip.sub}`,
        ),
      };
    }),
    recent: panel.recent.map((e) => ({
      id: e.id,
      date: shortDate(e.effectiveDate),
      description: e.description,
      account: names.get(e.accountId) ?? e.accountId,
      value: formatSignedCents(e.amountCents),
      incoming: e.amountCents > 0,
    })),
    investments: investmentsView(panel.investments),
    worth: worthView(panel),
    loans: loansView(panel),
  };
}

export function homeView(input: HomeInput, now: Date): HomeView {
  if (input.status === "loading") return { kind: "loading" };
  const today = input.status === "ok" ? input.panel.today : localParts(now).date;
  const head = { monthTitle: monthTitle(today), day: dayName(today) };
  if (input.status === "error") {
    return {
      kind: "error",
      ...head,
      title: TEXTS.errorTitle,
      text: TEXTS.errorText,
      cause: input.cause,
      retry: TEXTS.retry,
    };
  }
  if (input.panel.accounts.length === 0) {
    return {
      kind: "empty",
      ...head,
      title: TEXTS.noAccountsTitle,
      text: TEXTS.noAccountsText,
      actions: [{ label: "Abrir la web", href: "#/" }],
    };
  }
  if (input.panel.recent.length === 0) {
    return {
      kind: "empty",
      ...head,
      title: TEXTS.emptyTitle,
      text: TEXTS.emptyText,
      actions: [
        { label: "Importar un extracto", href: "#/importar" },
        { label: "Conectar el banco", href: "#/banco" },
      ],
    };
  }
  return ready(input.panel);
}
