/**
 * Empezar a usar la app (encargo 018): la forma de empezar, las plantillas de cuenta por entidad y
 * los cuerpos de `POST /api/accounts`, `PATCH /api/accounts/:id` y `PUT /api/setup`.
 *
 * - **De cero** (`FROM_ZERO`): el saldo de cada cuenta a una fecha de corte; la cuenta se abre el día
 *   siguiente y solo cuenta lo que llega desde entonces.
 * - **Con el historial** (`WITH_HISTORY`): el saldo de inicio sale del primer extracto que se sube,
 *   como siempre (saldo tras el primer movimiento menos su importe).
 */
import { z } from "zod";

// `Cents` vive en index.ts, que reexporta este fichero: se repite para no crear un ciclo.
const Cents = z.int();

export const StartMode = z.enum(["FROM_ZERO", "WITH_HISTORY"]);
export type StartMode = z.infer<typeof StartMode>;

/** Cómo se empezó. Va dentro de los ajustes de la app (`app_settings`). */
export const StartSettings = z.object({
  mode: StartMode,
  /** De cero: el día de los saldos (incluido); las cuentas se abren el día siguiente. */
  cutoffDate: z.iso.date().nullable(),
  /** Cuándo se terminó el asistente; `null` mientras se está empezando. */
  finishedAt: z.iso.datetime().nullable(),
});
export type StartSettings = z.infer<typeof StartSettings>;

/**
 * Plantilla de cuenta por entidad, en datos. `fixedId` es el identificador que el resto del código
 * espera (el fondo cuelga de `myinvestor-cuenta`, la valoración de `bbva-pias`); sin él, la cuenta
 * se llama `<idPrefix>-<nombre>`. `parsers` son los formatos de extracto que admite (ausente: todos).
 */
export interface AccountTemplate {
  id: string;
  /** Cómo sale en la lista. */
  label: string;
  /** Una frase llana de qué es. */
  hint: string;
  /** Nombre que se propone. */
  defaultName: string;
  institution: string | null;
  fixedId: string | null;
  idPrefix: string;
  parsers: readonly string[] | null;
  /**
   * Su extracto trae el saldo tras cada movimiento, así que «con el historial» puede sacar de él el
   * saldo de inicio. Sin él (PIAS, MyInvestor, Norma 43, efectivo), el saldo se pone a una fecha.
   */
  fromExtract: boolean;
  /** Banco de Enable Banking con el que se puede conectar (`aspsp`), o `null`. */
  bank: string | null;
}

export const ACCOUNT_TEMPLATES: readonly AccountTemplate[] = [
  {
    id: "bbva",
    label: "BBVA",
    hint: "Cuenta corriente o de ahorro. Se puede conectar al banco.",
    defaultName: "BBVA cuenta",
    institution: "BBVA",
    fixedId: null,
    idPrefix: "bbva",
    parsers: ["bbva-cuenta", "bbva-cuenta-fecha-valor", "n43"],
    fromExtract: true,
    bank: "bbva",
  },
  {
    id: "bbva-pias",
    label: "BBVA PIAS",
    hint: "El plan de ahorro de BBVA. Su valor se apunta a mano.",
    defaultName: "BBVA PIAS",
    institution: "BBVA",
    fixedId: "bbva-pias",
    idPrefix: "bbva",
    parsers: ["bbva-pias"],
    fromExtract: false,
    bank: null,
  },
  {
    id: "myinvestor",
    label: "MyInvestor",
    hint: "La cuenta de efectivo. El fondo se añade solo.",
    defaultName: "MyInvestor cuenta",
    institution: "MyInvestor",
    fixedId: "myinvestor-cuenta",
    idPrefix: "myinvestor",
    parsers: ["myinvestor"],
    fromExtract: false,
    bank: null,
  },
  {
    id: "other",
    label: "Otro banco",
    hint: "Cualquier otra cuenta. Sus movimientos, con extractos en Norma 43.",
    defaultName: "",
    institution: null,
    fixedId: null,
    idPrefix: "cuenta",
    parsers: ["n43"],
    fromExtract: false,
    bank: null,
  },
  {
    id: "cash",
    label: "Efectivo",
    hint: "El dinero en mano. Sin extractos.",
    defaultName: "Efectivo",
    institution: null,
    fixedId: "efectivo",
    idPrefix: "efectivo",
    parsers: null,
    fromExtract: false,
    bank: null,
  },
];

export const AccountTemplateId = z.enum(["bbva", "bbva-pias", "myinvestor", "other", "cash"]);
export type AccountTemplateId = z.infer<typeof AccountTemplateId>;

export function accountTemplate(id: string): AccountTemplate | undefined {
  return ACCOUNT_TEMPLATES.find((t) => t.id === id);
}

const AccountName = z.string().trim().min(1, "Ponle un nombre").max(60);
const Iban = z
  .string()
  .transform((s) => s.replace(/\s+/g, "").toUpperCase())
  .pipe(z.string().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/, "El IBAN no es válido"));

/**
 * Los últimos dígitos del número de cuenta (de 4 a 10), para reconocer sus extractos cuando no se
 * escribe el IBAN entero (encargo 019).
 */
export const AccountDigits = z
  .string()
  .transform((s) => s.replace(/\s+/g, ""))
  .pipe(z.string().regex(/^\d{4,10}$/, "Escribe de 4 a 10 dígitos"));

/**
 * El inicio de una cuenta. `CUTOFF`: su saldo al terminar `balanceAsOf`; la cuenta se abre el día
 * siguiente. `FROM_EXTRACT`: lo pone el primer extracto que se suba.
 */
export const AccountOpening = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("CUTOFF"), balanceAsOf: z.iso.date(), balanceCents: Cents }),
  z.object({ kind: z.literal("FROM_EXTRACT") }),
]);
export type AccountOpening = z.infer<typeof AccountOpening>;

/** `POST /api/accounts`. */
export const AccountCreate = z.object({
  template: AccountTemplateId,
  name: AccountName,
  /** Para conectar con el banco (se empareja por IBAN) y reconocer sus extractos. */
  iban: Iban.optional(),
  /** Sin IBAN, los últimos dígitos de la cuenta: también reconocen sus extractos (019). */
  digits: AccountDigits.optional(),
  /** Una tarjeta de crédito es una deuda: `LIABILITY`. Por defecto, `ASSET`. */
  type: z.enum(["ASSET", "LIABILITY"]).default("ASSET"),
  opening: AccountOpening,
});
export type AccountCreate = z.input<typeof AccountCreate>;

/**
 * `PATCH /api/accounts/:id`: el nombre y archivarla, siempre; el IBAN y los dígitos, en las de la
 * app; el inicio, mientras se está empezando o la cuenta no tiene movimientos.
 */
export const AccountPatch = z
  .object({
    name: AccountName.optional(),
    iban: Iban.nullable().optional(),
    digits: AccountDigits.nullable().optional(),
    opening: AccountOpening.optional(),
    /** Archivada: deja de salir y de contar (019). Solo sin saldo o sin movimientos. */
    archived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "No hay nada que guardar" });
export type AccountPatch = z.input<typeof AccountPatch>;

/** `PUT /api/setup`: cómo se empieza. De cero exige la fecha de corte. */
export const SetupPut = z
  .object({ mode: StartMode, cutoffDate: z.iso.date().nullable().default(null) })
  .refine((v) => v.mode !== "FROM_ZERO" || v.cutoffDate !== null, {
    message: "Para empezar de cero hace falta la fecha de los saldos",
    path: ["cutoffDate"],
  });
export type SetupPut = z.input<typeof SetupPut>;

/**
 * En qué punto está el arranque. `NEEDED`: no hay ninguna cuenta ni se ha empezado (la web enseña el
 * asistente). `IN_PROGRESS`: se eligió cómo empezar y aún no se terminó. `DONE`: terminado, o una
 * instalación de antes que ya tiene cuentas.
 */
export const SetupState = z.enum(["NEEDED", "IN_PROGRESS", "DONE"]);
export type SetupState = z.infer<typeof SetupState>;

/** Día siguiente a `date` (YYYY-MM-DD), en UTC: sin zonas horarias de por medio. */
export function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Día anterior a `date` (YYYY-MM-DD). */
export function previousDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
