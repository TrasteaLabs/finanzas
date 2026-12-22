/**
 * Textos de objetivos, cuenta común y techo de gasto (encargo 010, P3), iguales en la web y en el
 * móvil. Puro: recibe lo mínimo (las vistas del servidor, que encajan tal cual) y no lee el reloj.
 *
 * Nada se entiende solo por color (H20): el estado del techo se dice con palabra y cada tarjeta lleva
 * su etiqueta completa para el lector de pantalla. Con el modo privado, `formatCents` ya tapa los
 * importes y `spoken` los dice como «importe oculto».
 */
import { formatCents, monthName } from "./format";
import { periodRange } from "./period";
import { spoken } from "./privacy";

export interface CapData {
  on: boolean;
  cents: number | null;
  suggestedCents: number | null;
  spentCents: number;
  leftCents: number;
  pct: number;
  state: "OK" | "NEAR" | "OVER";
  daysLeft: number;
  perDayCents: number | null;
  /** Los días que cuenta; ausente con un servidor de antes. */
  period?: { from: string; to: string; late?: boolean | undefined } | undefined;
}

export interface GoalData {
  name: string;
  targetCents: number;
  savedCents: number;
  dueOn: string | null;
  pct: number;
  done: boolean;
  overdue: boolean;
  perMonthCents: number | null;
  leftCents: number;
}

export interface SharedData {
  name: string;
  balanceCents: number;
  savedCents: number;
  freeCents: number;
  usedCents: number;
}

/**
 * Lo que no cuentan el techo, el aviso de ritmo ni el resumen semanal (022): los tres miden lo mismo
 * (`dailySpending`) y lo dicen igual, porque no es el «Gasto del mes» de Inicio.
 */
export const CURRENT_SPEND_NOTE = "sin préstamos ni lo que falta por clasificar";

export const GOAL_TEXTS = {
  capTitle: "Techo de gasto",
  capOff: "Poner un techo",
  capOffLine: "Ponle un techo a lo que gastas al mes y te aviso al acercarte.",
  /** Lo que mide, en Ajustes. */
  capHelp: `Lo que no quieres pasar de gasto en el mes, ${CURRENT_SPEND_NOTE}. Te aviso al 90 % y al pasarte.`,
  capState: { OK: "Vas bien", NEAR: "Al límite", OVER: "Te has pasado" },
  sharedTitle: "Cuenta común",
  noShared: "No sé cuál es tu cuenta común",
  chooseShared: "Elegir mi cuenta común",
  noGoals: "Aún no tienes objetivos. Crea el primero para apartar dinero.",
  newGoal: "Nuevo objetivo",
  done: "Conseguido",
} as const;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface CapText {
  title: string;
  /** «Llevas 450 € de 500 €, del 1 al 30 nov · quedan 15 días»; apagado, la invitación. */
  line: string;
  /** «Vas bien», «Al límite» o «Te has pasado»; `null` con el techo apagado. */
  state: string | null;
  /** «Puedes gastar 30 € al día» o «Te has pasado 20 €»; `null` si no hay nada que añadir. */
  hint: string | null;
  label: string;
}

export function capText(c: CapData): CapText {
  const title = GOAL_TEXTS.capTitle;
  if (!c.on || c.cents === null) {
    return {
      title,
      line: GOAL_TEXTS.capOffLine,
      state: null,
      hint: null,
      label: spoken(`${title}: apagado. ${GOAL_TEXTS.capOffLine}`),
    };
  }
  const days =
    c.daysLeft === 0
      ? "hoy es el último día"
      : `${c.daysLeft === 1 ? "queda" : "quedan"} ${plural(c.daysLeft, "día", "días")}`;
  const range = c.period === undefined ? "" : `, ${periodRange(c.period)}`;
  const line = `Llevas ${formatCents(c.spentCents)} de ${formatCents(c.cents)}${range} · ${days}`;
  const state = GOAL_TEXTS.capState[c.state];
  const hint =
    c.state === "OVER"
      ? `Te has pasado ${formatCents(c.spentCents - c.cents)}`
      : c.perDayCents !== null
        ? `Puedes gastar ${formatCents(c.perDayCents)} al día`
        : null;
  return {
    title,
    line,
    state,
    hint,
    label: spoken(`${title}: ${state}, el ${c.pct} %. ${line}.${hint ? ` ${hint}.` : ""}`),
  };
}

export interface GoalText {
  /** «150 € de 1.000 €». */
  amounts: string;
  /** «Te faltan 667 € al mes hasta julio 2027», «Conseguido», «Fecha pasada, te faltan 600 €» o `null`. */
  rate: string | null;
  label: string;
}

export function goalText(g: GoalData): GoalText {
  const amounts = `${formatCents(g.savedCents)} de ${formatCents(g.targetCents)}`;
  let rate: string | null = null;
  if (g.done) rate = GOAL_TEXTS.done;
  else if (g.overdue) rate = `Fecha pasada, te faltan ${formatCents(g.leftCents)}`;
  else if (g.perMonthCents !== null && g.dueOn !== null) {
    rate = `Te faltan ${formatCents(g.perMonthCents)} al mes hasta ${monthName(g.dueOn)} ${g.dueOn.slice(0, 4)}`;
  }
  return {
    amounts,
    rate,
    label: spoken(`${g.name}: ${amounts}, el ${g.pct} %.${rate ? ` ${rate}.` : ""}`),
  };
}

export interface SharedText {
  title: string;
  /** «Saldo 1.000 € · Apartado 600 € · Libre 400 €». */
  line: string;
  /** «Has usado 200 € de lo apartado» con libre negativo; si no, `null`. */
  used: string | null;
  label: string;
}

export function sharedText(s: SharedData): SharedText {
  const title = `${GOAL_TEXTS.sharedTitle} · ${s.name}`;
  const line = `Saldo ${formatCents(s.balanceCents)} · Apartado ${formatCents(s.savedCents)} · Libre ${formatCents(s.freeCents)}`;
  const used = s.usedCents > 0 ? `Has usado ${formatCents(s.usedCents)} de lo apartado` : null;
  return { title, line, used, label: spoken(`${title}. ${line}.${used ? ` ${used}.` : ""}`) };
}

/** «2 de 3 conseguidos» para el pie de la tarjeta de objetivos; `null` sin objetivos. */
export function goalsProgress(goals: readonly Pick<GoalData, "done">[]): string | null {
  if (goals.length === 0) return null;
  return `${goals.filter((g) => g.done).length} de ${goals.length} conseguidos`;
}
