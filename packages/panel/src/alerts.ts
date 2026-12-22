/**
 * Textos de Avisos y resumen (encargo 008), iguales en la web y en el móvil. Puro: no lee el reloj
 * ni depende de `@finanzas/schema`; recibe lo mínimo (los hechos de cada aviso). Sin IA: son
 * plantillas con cifras.
 *
 * Nada se entiende solo por color (H16): el nivel, el estado y el tipo se dicen con palabra y cada
 * aviso lleva su etiqueta completa para el lector de pantalla.
 */
import { formatCents, formatEuros, MINUS, monthName, shortDate } from "./format";
import { CURRENT_SPEND_NOTE } from "./goals";
import { spoken } from "./privacy";

export type AlertTypeName =
  | "PACE"
  | "BILL_LATE"
  | "BILL_UP"
  | "PAYDAY_SHORT"
  | "SAVINGS_RATE"
  | "IDLE_MONEY"
  | "MILESTONE"
  | "SPEND_CAP"
  | "GOALS_OVERUSED";

/** Lo que los textos necesitan de los hechos de un aviso (`AlertFacts` de `@finanzas/schema`). */
export type AlertFactsText =
  | {
      type: "PACE";
      month: string;
      pct: number;
      currentCents: number;
      baselineCents: number;
      topCategory: { name: string } | null;
      /** El periodo del ritmo (encargo 010); los avisos del 008 no lo traen. */
      from?: string | undefined;
      to?: string | undefined;
    }
  | {
      type: "BILL_LATE";
      billId?: string | undefined;
      billName: string;
      dueOn: string;
      expectedCents: number;
    }
  | {
      type: "BILL_UP";
      billId?: string | undefined;
      billName: string;
      fromCents: number;
      toCents: number;
      pct: number;
      chargeOn: string;
    }
  | {
      type: "PAYDAY_SHORT";
      paydayOn: string;
      balanceCents: number;
      pendingCents: number;
      shortCents: number;
    }
  | {
      type: "SAVINGS_RATE";
      from: string;
      to: string;
      ratePct: number;
      previousPct: number | null;
      reason: "NEGATIVE" | "CHANGE";
    }
  | { type: "IDLE_MONEY"; accountName: string; days: number; thresholdCents: number }
  | { type: "MILESTONE"; kind: "NET"; levelCents: number }
  | { type: "MILESTONE"; kind: "LOAN"; loanId: string; loanName: string; pct: number }
  | {
      type: "SPEND_CAP";
      month: string;
      from: string;
      to: string;
      step: 90 | 100;
      spentCents: number;
      capCents: number;
      pct: number;
    }
  | { type: "GOALS_OVERUSED"; accountName: string; savedCents: number; usedCents: number };

export interface AlertViewText {
  level: "IMPORTANT" | "INFO";
  state: "OPEN" | "RESOLVED" | "DISMISSED";
  createdOn: string;
  facts: AlertFactsText;
}

export const ALERT_TEXTS = {
  title: "Avisos",
  week: "Tu semana",
  level: { IMPORTANT: "Importante", INFO: "Informativo", RESOLVED: "Resuelto" },
  types: {
    PACE: "Ritmo de gasto",
    BILL_LATE: "Recibo",
    BILL_UP: "Recibo",
    PAYDAY_SHORT: "Nómina",
    SAVINGS_RATE: "Ahorro",
    IDLE_MONEY: "Dinero parado",
    MILESTONE: "Hito",
    SPEND_CAP: "Techo de gasto",
    GOALS_OVERUSED: "Cuenta común",
  } satisfies Record<AlertTypeName, string>,
  /** Los nueve tipos y el resumen, como se llaman en Ajustes. */
  settingNames: {
    PACE: "Gasto fuera de ritmo",
    BILL_LATE: "Recibo que no llega",
    BILL_UP: "Recibo que sube",
    PAYDAY_SHORT: "No llegas a la nómina",
    SAVINGS_RATE: "Tasa de ahorro",
    IDLE_MONEY: "Dinero parado",
    MILESTONE: "Hitos de patrimonio",
    SPEND_CAP: "Techo de gasto",
    GOALS_OVERUSED: "Cuenta común usada",
    WEEKLY: "Resumen de la semana",
  },
  understood: "Entendido",
  undo: "Deshacer",
  dismissed: "Entendido. No te lo vuelvo a decir",
  nothing: "Nada que mirar",
  important: "Importantes",
  calm: "Para mirar con calma",
  resolvedWeek: "Resueltos esta semana",
  readWeek: "Leer el resumen",
  on: "Activado",
  off: "Apagado",
  allOff: "Has apagado todos los avisos. Puedes volver a encenderlos en Ajustes de la web.",
  error: "No he podido calcular los avisos. No he cambiado nada.",
  offline: "El servidor de casa no contesta. Te enseño los avisos de la última vez.",
  retry: "Reintentar",
  noWeek: "Aún no hay una semana completa de datos para resumir.",
  permission: {
    off: "Las notificaciones están apagadas. Los avisos siguen saliendo aquí.",
    enable: "Activar",
    blocked:
      "Android no me deja preguntarlo otra vez. Puedes activarlas en los ajustes de Android.",
    openSettings: "Abrir ajustes de Android",
    on: "Las notificaciones están activadas.",
  },
} as const;

/** «Ver todos (7)». */
export function seeAll(count: number): string {
  return `Ver todos (${count})`;
}

/** «Nada que mirar» con la hora de la última revisión (`HH:MM`), si se sabe. */
export function nothingToSee(time: string | null): string {
  return time === null
    ? "No hay ningún aviso."
    : `He revisado tus cuentas hoy a las ${time} y no hay ningún aviso.`;
}

/** La etiqueta de la pestaña o del raíl de Inicio, con los importantes abiertos. */
export function homeLabel(label: string, important: number): string {
  if (important <= 0) return label;
  return `${label}, ${important} ${important === 1 ? "aviso importante" : "avisos importantes"}`;
}

const euros = (cents: number) => formatEuros(cents);

/** Palabra del nivel visible de un aviso: «Resuelto» si ya no está abierto. */
export function levelWord(view: Pick<AlertViewText, "level" | "state">): string {
  return view.state === "OPEN" ? ALERT_TEXTS.level[view.level] : ALERT_TEXTS.level.RESOLVED;
}

export interface AlertText {
  title: string;
  detail: string;
  /** Palabra del nivel («Importante», «Informativo», «Resuelto»). */
  level: string;
  /** «Recibo», «Nómina»… */
  typeName: string;
  /** El `aria-label` / `content-desc` completo. */
  label: string;
}

function titleAndDetail(f: AlertFactsText): { title: string; detail: string } {
  switch (f.type) {
    case "PACE":
      return {
        title: `Vas un ${f.pct} % por encima de tu gasto habitual`,
        detail: `Llevas ${formatCents(f.currentCents)} este mes, ${CURRENT_SPEND_NOTE}; a estas alturas solías llevar ${formatCents(f.baselineCents)}.${
          f.topCategory ? ` Sobre todo en ${f.topCategory.name}.` : ""
        }`,
      };
    case "BILL_LATE":
      return {
        title: `El recibo de ${f.billName} no ha llegado`,
        detail: `Se esperaba el ${shortDate(f.dueOn)} (${formatCents(f.expectedCents)}).`,
      };
    case "BILL_UP":
      return {
        title: `${f.billName} ha subido de ${formatCents(f.fromCents)} a ${formatCents(f.toCents)} (+${f.pct} %)`,
        detail: `Cargo del ${shortDate(f.chargeOn)}.`,
      };
    case "PAYDAY_SHORT":
      return {
        title: `Te faltan ${formatCents(f.shortCents)} hasta la nómina`,
        detail: `Antes de la nómina del ${shortDate(f.paydayOn)} salen ${formatCents(f.pendingCents)} y en la cuenta hay ${formatCents(f.balanceCents)}.`,
      };
    case "SAVINGS_RATE": {
      const span = `De ${monthName(f.from)} a ${monthName(f.to)}`;
      return f.reason === "NEGATIVE"
        ? {
            title: "Estás gastando más de lo que ingresas",
            detail: `${span} tu tasa de ahorro ha sido del ${pct(f.ratePct)} %.`,
          }
        : {
            title: `Tu tasa de ahorro ha pasado del ${pct(f.previousPct as number)} % al ${pct(f.ratePct)} %`,
            detail: `${span}, frente a los tres meses anteriores.`,
          };
    }
    case "IDLE_MONEY":
      return {
        title: `En ${f.accountName} llevas ${f.days} días con más de ${euros(f.thresholdCents)}`,
        detail: "El saldo no ha bajado de ese importe en todo ese tiempo.",
      };
    case "SPEND_CAP":
      return f.step === 100
        ? {
            title: `Te has pasado del techo de gasto: ${formatCents(f.spentCents)} de ${formatCents(f.capCents)}`,
            detail: `Llevas el ${f.pct} % de tu techo del periodo, ${CURRENT_SPEND_NOTE}.`,
          }
        : {
            title: `Llevas el ${f.pct} % de tu techo de gasto`,
            detail: `${formatCents(f.spentCents)} de ${formatCents(f.capCents)} en este periodo, ${CURRENT_SPEND_NOTE}.`,
          };
    case "GOALS_OVERUSED":
      return {
        title: `Has usado ${formatCents(f.usedCents)} de lo apartado en ${f.accountName}`,
        detail: `Tenías ${formatCents(f.savedCents)} apartados para tus objetivos y el saldo ya no llega.`,
      };
    case "MILESTONE":
      if (f.kind === "NET") {
        return {
          title: `Tu patrimonio neto ha superado ${euros(f.levelCents)}`,
          detail: "Es la primera vez que pasa de ese importe.",
        };
      }
      return f.pct >= 100
        ? {
            title: `Has terminado de pagar ${f.loanName}`,
            detail: "Ya no debes nada de ese préstamo.",
          }
        : {
            title: `Has pagado el ${f.pct} % de ${f.loanName}`,
            detail: "Es la primera vez que llegas a ese porcentaje.",
          };
  }
}

/** Con el signo menos tipográfico para los negativos. */
function pct(n: number): string {
  return n < 0 ? `${MINUS}${-n}` : String(n);
}

/** Frase, detalle, nivel y etiqueta completa de un aviso (H10, H16). */
export function alertText(view: AlertViewText): AlertText {
  const { title, detail } = titleAndDetail(view.facts);
  const level = levelWord(view);
  const typeName = ALERT_TEXTS.types[view.facts.type];
  const target = alertTarget(view);
  return {
    title,
    detail,
    level,
    typeName,
    label: spoken(
      `${level}, ${typeName}: ${title}. ${detail} ${shortDate(view.createdOn)}. ${target.label}.`,
    ),
  };
}

/** Adónde lleva un aviso: la ruta de la web (sin `#`) y lo que hace falta para llegar. */
export interface AlertTarget {
  /** `recibos`, `patrimonio`, `movimientos` o `cuentas`. */
  route: "recibos" | "patrimonio" | "movimientos" | "cuentas";
  /** Mes `YYYY-MM` para filtrar los movimientos. */
  month?: string;
  /** El periodo del ritmo (con el mes de nómina), `YYYY-MM-DD`: gana al mes si vienen los dos. */
  from?: string;
  to?: string;
  loanId?: string;
  /** El recibo del aviso: la web abre su hoja. */
  billId?: string;
  /** Lo que dice el botón de ir. */
  label: string;
}

export function alertTarget(view: Pick<AlertViewText, "facts">): AlertTarget {
  const f = view.facts;
  switch (f.type) {
    case "BILL_LATE":
    case "BILL_UP":
      return {
        route: "recibos",
        ...(f.billId !== undefined ? { billId: f.billId } : {}),
        label: "Ver el recibo",
      };
    case "PAYDAY_SHORT":
      return { route: "recibos", label: "Ver el desglose" };
    case "PACE":
      return {
        route: "movimientos",
        month: f.month,
        ...(f.from !== undefined && f.to !== undefined ? { from: f.from, to: f.to } : {}),
        label: "Ver los movimientos del mes",
      };
    case "SPEND_CAP":
      return {
        route: "movimientos",
        month: f.month,
        from: f.from,
        to: f.to,
        label: "Ver los movimientos del mes",
      };
    case "GOALS_OVERUSED":
      return { route: "cuentas", label: "Ver las cuentas" };
    case "SAVINGS_RATE":
      return { route: "movimientos", month: f.to, label: "Ver los movimientos" };
    case "IDLE_MONEY":
      return { route: "cuentas", label: "Ver las cuentas" };
    case "MILESTONE":
      return f.kind === "NET"
        ? { route: "patrimonio", label: "Ver Patrimonio" }
        : { route: "patrimonio", loanId: f.loanId, label: "Ver el préstamo" };
  }
}

/** Texto y título de la notificación del móvil con los avisos importantes nuevos, agrupados. */
export function notificationText(alerts: readonly AlertViewText[]): {
  title: string;
  body: string;
} {
  const texts = alerts.map((a) => titleAndDetail(a.facts));
  if (texts.length === 1) {
    const only = texts[0] as { title: string; detail: string };
    return { title: only.title, body: only.detail };
  }
  return {
    title: `${texts.length} avisos nuevos`,
    body: texts.map((t) => t.title).join(" · "),
  };
}

/** Lo que los textos necesitan del resumen de la semana (`WeekFacts` de `@finanzas/schema`). */
export interface WeekFactsText {
  weekStart: string;
  weekEnd: string;
  spentCents: number;
  avg4Cents: number | null;
  billsPaid: { count: number; cents: number };
  billsComing: { count: number; cents: number };
  alertsCreated: number;
  alertsOpen: number;
  netChangeCents: number | null;
  good: readonly (
    | { kind: "BELOW_PACE"; pct: number }
    | { kind: "BILL_DOWN"; billName: string; fromCents: number; toCents: number }
  )[];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Las 4 a 6 líneas del resumen del lunes, con plantilla y sin IA (H13). */
export function weekLines(w: WeekFactsText): string[] {
  const span = `del ${shortDate(w.weekStart)} al ${shortDate(w.weekEnd)}`;
  const lines: string[] = [];

  let spent = `Gastaste ${formatCents(w.spentCents)} ${span}, ${CURRENT_SPEND_NOTE}`;
  if (w.avg4Cents !== null && w.avg4Cents > 0) {
    const diff = Math.round(((w.spentCents - w.avg4Cents) * 100) / w.avg4Cents);
    spent +=
      diff === 0
        ? ", como la media de las 4 semanas anteriores"
        : `, un ${Math.abs(diff)} % ${diff > 0 ? "más" : "menos"} que la media de las 4 anteriores`;
  }
  lines.push(`${spent}.`);

  lines.push(
    w.billsPaid.count === 0
      ? "No se cobró ningún recibo ni cuota."
      : `${w.billsPaid.count === 1 ? "Se cobró" : "Se cobraron"} ${plural(w.billsPaid.count, "recibo o cuota", "recibos y cuotas")} por ${formatCents(w.billsPaid.cents)}.`,
  );
  lines.push(
    w.billsComing.count === 0
      ? "Esta semana no viene ningún recibo."
      : `Esta semana ${w.billsComing.count === 1 ? "viene" : "vienen"} ${plural(w.billsComing.count, "recibo", "recibos")} por ${formatCents(w.billsComing.cents)}.`,
  );
  lines.push(
    w.alertsCreated === 0
      ? "No salió ningún aviso."
      : `${w.alertsCreated === 1 ? "Salió" : "Salieron"} ${plural(w.alertsCreated, "aviso", "avisos")} y ${
          w.alertsOpen === 0
            ? "ninguno sigue abierto"
            : `${w.alertsOpen} ${w.alertsOpen === 1 ? "sigue abierto" : "siguen abiertos"}`
        }.`,
  );
  if (w.netChangeCents !== null) {
    lines.push(
      w.netChangeCents === 0
        ? "Tu patrimonio neto se queda igual."
        : `Tu patrimonio neto ${w.netChangeCents > 0 ? "sube" : "baja"} ${formatCents(Math.abs(w.netChangeCents))}.`,
    );
  }
  if (w.good.length > 0) {
    const parts = w.good.map((g) =>
      g.kind === "BELOW_PACE"
        ? `vas un ${g.pct} % por debajo de tu gasto habitual`
        : `${g.billName} baja de ${formatCents(g.fromCents)} a ${formatCents(g.toCents)}`,
    );
    const joined = parts.join("; ");
    lines.push(`Buenas noticias: ${joined}.`);
  }
  return lines;
}

/** Notificación del lunes: «Tu semana: 214,60 € gastados». */
export function weekNotificationText(w: WeekFactsText): { title: string; body: string } {
  return {
    title: `Tu semana: ${formatCents(w.spentCents)} gastados`,
    body: "Toca para leer el resumen.",
  };
}
