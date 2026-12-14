/**
 * Ajustes (encargo 021): una portada corta con entradas agrupadas por lo que uno quiere hacer, cada
 * una con lo que hay dentro y su estado. La web y el móvil usan este mismo orden y estos nombres.
 * Sin `@finanzas/schema`: los datos llegan con la forma mínima que hace falta.
 */
import { nombreConexion } from "./bancos";
import { shortDate } from "./format";
import type { IconName } from "./icons";

export type EntradaAjustesId =
  | "cuentas"
  | "bancos"
  | "importar"
  | "movimientos"
  | "categorias"
  | "plan"
  | "avisos"
  | "privacidad"
  | "asistente";

export interface EntradaAjustes {
  id: EntradaAjustesId;
  titulo: string;
  icono: IconName;
  /** Qué hay dentro, en una línea. */
  texto: string;
}

export interface GrupoAjustes {
  titulo: string;
  entradas: readonly EntradaAjustes[];
}

/** La portada de Ajustes, en orden. */
export const GRUPOS_AJUSTES: readonly GrupoAjustes[] = [
  {
    titulo: "Tu dinero",
    entradas: [
      {
        id: "cuentas",
        titulo: "Cuentas",
        icono: "account_balance",
        texto: "Las que llevas, su saldo de partida y su orden.",
      },
      {
        id: "bancos",
        titulo: "Bancos",
        icono: "sync",
        texto: "Conectar un banco para que traiga los movimientos solo.",
      },
      {
        id: "importar",
        titulo: "Importar un extracto",
        icono: "upload_file",
        texto: "Subir un CSV o un Norma 43 del banco.",
      },
    ],
  },
  {
    titulo: "Tus movimientos",
    entradas: [
      {
        id: "movimientos",
        titulo: "Movimientos",
        icono: "receipt_long",
        texto: "Todos, con filtros y CSV.",
      },
      {
        id: "categorias",
        titulo: "Categorías y reglas",
        icono: "category",
        texto: "Cómo se clasifica cada movimiento.",
      },
    ],
  },
  {
    titulo: "La app",
    entradas: [
      {
        id: "plan",
        titulo: "El mes y el techo",
        icono: "dashboard",
        texto: "Cuándo empieza tu mes, el techo de gasto y la cuenta común.",
      },
      {
        id: "avisos",
        titulo: "Avisos",
        icono: "notifications",
        texto: "Qué te aviso y cuándo.",
      },
      {
        id: "privacidad",
        titulo: "Privacidad",
        icono: "visibility_off",
        texto: "El modo privado tapa los importes.",
      },
      {
        id: "asistente",
        titulo: "Asistente",
        icono: "info",
        texto: "Lo que sabe Claude de ti.",
      },
    ],
  },
];

/** Todas las entradas, en el orden de la portada. */
export const ENTRADAS_AJUSTES: readonly EntradaAjustes[] = GRUPOS_AJUSTES.flatMap(
  (g) => g.entradas,
);

/** «4 cuentas»; sin ninguna, que aún no hay. */
export function estadoCuentas(n: number): string {
  if (n === 0) return "Ninguna todavía";
  return n === 1 ? "1 cuenta" : `${n} cuentas`;
}

/** Lo mínimo de una conexión con un banco para decir su estado. */
export interface ConexionEstado {
  name: string;
  label: string | null;
  status: string;
  validUntil: string | null;
}

/**
 * Qué bancos hay conectados y hasta cuándo: «BBVA hasta el 12 feb · ING: caducado». Sin ninguno,
 * que no hay.
 */
export function estadoBancos(conexiones: readonly ConexionEstado[]): string {
  if (conexiones.length === 0) return "Ninguno conectado";
  return conexiones
    .map((c) => {
      const nombre = nombreConexion(c);
      if ((c.status === "ACTIVE" || c.status === "EXPIRING") && c.validUntil !== null) {
        return `${nombre} hasta el ${shortDate(c.validUntil.slice(0, 10))}`;
      }
      return `${nombre}: ${ESTADO_BREVE[c.status] ?? "sin conectar"}`;
    })
    .join(" · ");
}

const ESTADO_BREVE: Record<string, string> = {
  ACTIVE: "conectado",
  EXPIRING: "a punto de caducar",
  EXPIRED: "caducado",
  REVOKED: "permiso retirado",
  ERROR: "con error",
};

/** Cuántos movimientos esperan a que los mires. */
export function estadoRevision(n: number): string {
  if (n === 0) return "Nada por revisar";
  return `${n} por revisar`;
}

/** «8 de 10 encendidos, de 09:00 a 21:00». */
export function estadoAvisos(ajustes: {
  enabled: Record<string, boolean>;
  window: { from: string; to: string };
}): string {
  const todos = Object.values(ajustes.enabled);
  const encendidos = todos.filter(Boolean).length;
  if (encendidos === 0) return "Todos apagados";
  return `${encendidos} de ${todos.length} encendidos, de ${ajustes.window.from} a ${ajustes.window.to}`;
}

/** El modo privado, en palabras. */
export function estadoPrivacidad(oculto: boolean): string {
  return oculto ? "Modo privado encendido" : "Modo privado apagado";
}
