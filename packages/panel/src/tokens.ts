/**
 * Tokens de Cristal para Finanzas (encargo 002, diseno.md y su maqueta). Los usan la web
 * (`apps/web/src/theme/tokens.css`, que un test compara con esto) y el móvil.
 *
 * Choques con el manual, a propósito: texto secundario al 76 % y terciario al 68 % (no al 50 %) y
 * cristal claro sobre el verde bosque con relleno blanco del 12 al 7 %; si no, no llega a 4,5:1.
 */
export interface CristalTokens {
  /** Fondo de la escena. */
  base: string;
  /** Tinta principal, secundaria (76 %) y terciaria (68 %). */
  ink: string;
  ink2: string;
  ink3: string;
  /** El único acento con significado: dinero que entra. */
  jade: string;
  /** La luz jade de la escena, arriba (respira). */
  jadeLight: string;
  /** El punto cálido: «hoy / ahora». */
  cinnamon: string;
  /** La luz canela de la escena, que se mueve con el mes. */
  cinnamonLight: string;
  /** La luz honda de abajo de la escena. */
  deepLight: string;
  /** Cristal: degradado de arriba abajo, borde, brillo del borde de arriba y sombra. */
  glassFill: readonly [string, string];
  glassBorder: string;
  glassHighlight: string;
  glassShadow: string;
  /**
   * El halo de la tarjeta protagonista (013): una luz de color en una esquina, por encima del
   * relleno. Jade en el saldo; canela en lo de «hoy». El contraste se mide con el halo entero.
   */
  halo: string;
  haloToday: string;
  /**
   * El relleno de la tarjeta con halo. En oscuro es más fino que el del cristal: el halo ya aclara y,
   * con el relleno de siempre, el texto terciario no llegaba a 4,5:1.
   */
  haloFill: readonly [string, string];
  /** Cristal oscuro (hojas, barra de pestañas, avisos flotantes), igual en claro y en oscuro. */
  glassDark: readonly [string, string];
  /** Cristal opaco: la caída cuando no hay desenfoque. */
  opaque: string;
  /** Líneas separadoras, pista de las barras y su relleno. */
  line: string;
  track: string;
  bar: string;
  /** Píldora principal. */
  primary: string;
  primaryInk: string;
  /** Fondo de iconos y píldoras secundarias. */
  chip: string;
  /** Esqueletos de carga. */
  skeleton: string;
  /** Aviso amarillo (banco) y su texto. */
  warning: string;
  warningInk: string;
}

export type Mode = "dark" | "light";

/**
 * El cristal de verdad (013): desenfoque y saturación de lo que hay detrás, en las tarjetas quietas
 * (web) y en el saldo y las fichas de cuentas (móvil). Lo que se mueve no desenfoca.
 */
export const VIDRIO = { blur: 22, saturate: 1.7, radius: 28 } as const;

const SHARED = {
  glassDark: ["rgba(18,46,39,.80)", "rgba(8,26,21,.92)"],
  warning: "#F4C20D",
  warningInk: "#2A1804",
} as const;

export const TOKENS: Readonly<Record<Mode, CristalTokens>> = {
  dark: {
    base: "#0A1F1A",
    ink: "rgba(255,255,255,.94)",
    ink2: "rgba(255,255,255,.76)",
    ink3: "rgba(255,255,255,.68)",
    jade: "#83DCC5",
    jadeLight: "rgba(111,208,184,.38)",
    cinnamon: "#F2A65A",
    cinnamonLight: "rgba(242,166,90,.15)",
    deepLight: "rgba(46,99,80,.55)",
    glassFill: ["rgba(255,255,255,.12)", "rgba(255,255,255,.07)"],
    glassBorder: "rgba(255,255,255,.16)",
    glassHighlight: "rgba(255,255,255,.30)",
    glassShadow: "0 2px 8px rgba(0,0,0,.22)",
    halo: "rgba(46,170,140,.15)",
    haloToday: "rgba(242,166,90,.12)",
    haloFill: ["rgba(255,255,255,.05)", "rgba(255,255,255,.03)"],
    opaque: "#17312A",
    line: "rgba(255,255,255,.12)",
    track: "rgba(255,255,255,.14)",
    bar: "rgba(255,255,255,.82)",
    primary: "#FFFFFF",
    primaryInk: "#0B201C",
    chip: "rgba(255,255,255,.10)",
    skeleton: "rgba(255,255,255,.10)",
    ...SHARED,
  },
  light: {
    base: "#E6EEE9",
    ink: "#11201A",
    ink2: "rgba(17,32,26,.76)",
    ink3: "rgba(17,32,26,.68)",
    jade: "#16624F",
    jadeLight: "rgba(63,150,120,.26)",
    cinnamon: "#D9822B",
    cinnamonLight: "rgba(242,166,90,.24)",
    deepLight: "rgba(255,255,255,.72)",
    glassFill: ["rgba(255,255,255,.72)", "rgba(255,255,255,.58)"],
    glassBorder: "rgba(255,255,255,.80)",
    glassHighlight: "rgba(255,255,255,.95)",
    glassShadow: "0 2px 8px rgba(24,60,48,.10)",
    halo: "rgba(63,150,120,.20)",
    haloToday: "rgba(242,166,90,.26)",
    haloFill: ["rgba(255,255,255,.72)", "rgba(255,255,255,.58)"],
    opaque: "#F6F9F7",
    line: "rgba(17,32,26,.10)",
    track: "rgba(17,32,26,.10)",
    bar: "rgba(17,32,26,.78)",
    primary: "#11201A",
    primaryInk: "#FFFFFF",
    chip: "rgba(17,32,26,.06)",
    skeleton: "rgba(17,32,26,.08)",
    ...SHARED,
  },
};
