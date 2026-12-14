/**
 * «Bancos» (encargo 021), lo que comparten web y móvil: buscar en la lista de Enable Banking, cómo
 * se llama cada conexión y su estado en palabras, y los textos que explican lo que no se puede
 * conectar por esta vía.
 */

/** Lo que hace falta de un banco de la lista (`BankAspsp` de `@finanzas/schema/api`). */
export interface BancoLista {
  name: string;
  country: string;
}

/** Lo que hace falta de una conexión (`BankConnection` de `@finanzas/schema/api`). */
export interface ConexionBanco {
  name: string;
  country: string;
  label: string | null;
}

type EstadoConexion = "ACTIVE" | "EXPIRING" | "EXPIRED" | "REVOKED" | "ERROR" | "NOT_CONFIGURED";

/** Sin tildes, sin mayúsculas y con los espacios juntos: «Caixa  Bank» y «caixabank» se encuentran. */
export function plegar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9ñ]+/g, " ")
    .trim();
}

/**
 * Bancos que casan con lo escrito. Cada palabra tiene que estar en el nombre (en cualquier orden);
 * primero los que empiezan por lo escrito y, dentro, por orden alfabético. Sin texto, todos.
 */
export function buscarBancos<B extends BancoLista>(lista: readonly B[], consulta: string): B[] {
  const q = plegar(consulta);
  if (q === "") return [...lista];
  const palabras = q.split(" ");
  const juntas = q.replace(/ /g, "");
  const casan = lista.filter((b) => {
    const nombre = plegar(b.name);
    const pegado = nombre.replace(/ /g, "");
    return palabras.every((p) => nombre.includes(p)) || pegado.includes(juntas);
  });
  const empieza = (b: B) => {
    const n = plegar(b.name);
    return n.startsWith(q) || n.replace(/ /g, "").startsWith(juntas);
  };
  return casan.sort(
    (a, b) => Number(empieza(b)) - Number(empieza(a)) || a.name.localeCompare(b.name, "es"),
  );
}

/** «BBVA» o, si se dijo de quién es, «BBVA · de mi pareja». */
export function nombreConexion(c: Pick<ConexionBanco, "name" | "label">): string {
  return c.label ? `${c.name} · ${c.label}` : c.name;
}

/** El estado de una conexión en palabras (nunca el código). */
export const ESTADO_CONEXION: Record<EstadoConexion, string> = {
  ACTIVE: "Conectado",
  EXPIRING: "A punto de caducar",
  EXPIRED: "Caducado",
  REVOKED: "Permiso retirado",
  ERROR: "Con error",
  NOT_CONFIGURED: "Sin configurar",
};

/** Si ya hay una conexión con ese banco, para avisar antes de añadir otra. */
export function conexionesDe(conexiones: readonly ConexionBanco[], banco: BancoLista): string[] {
  return conexiones
    .filter((c) => c.name === banco.name && c.country === banco.country)
    .map((c) => nombreConexion(c));
}

/** Panel de Enable Banking donde se vinculan las cuentas (modo restringido). */
export const PANEL_ENABLE_BANKING = "https://enablebanking.com/cp/applications";

export const TEXTOS_BANCOS = {
  /** Debajo del buscador. */
  noEsta:
    "La lista es la de Enable Banking. Si tu banco no está, sus movimientos entran subiendo el extracto en Importar.",
  /** Antes de conectar: el modo restringido (gratuito) de Enable Banking. */
  vincular:
    "Enable Banking, en su modo gratuito, solo deja leer las cuentas que hayas vinculado antes en su panel. Si al volver no aparece una cuenta, vincúlala allí y conecta otra vez.",
  /** El banco de otra persona. */
  otraPersona:
    "Ese modo es para uso personal: solo permite leer cuentas tuyas. Para el banco de otra persona de la casa, Enable Banking pide un contrato.",
  /** Ya hay una conexión con ese banco. */
  yaConectado: (nombres: readonly string[]) =>
    `Ya tienes ${nombres.join(" y ")}. Para renovarlo, usa «Renovar» en su tarjeta; añadir otro es para otro usuario del mismo banco.`,
  /** Cuenta del banco sin pareja en el libro. */
  sinPareja: "Sin pareja en el libro: no se sincroniza hasta que la asocies o la des de alta.",
  /** Lista de bancos vieja (Enable Banking no contestó). */
  listaVieja: (cuando: string) => `Enable Banking no contesta: es la lista guardada el ${cuando}.`,
} as const;
