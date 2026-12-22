import {
  type CristalTokens,
  ESPACIADO,
  type Mode,
  maxEscala,
  PESOS,
  type Peso,
  type RolTipo,
  TIPO,
  TOKENS,
} from "@finanzas/panel";
import { createContext, useContext } from "react";

/**
 * Tema de Cristal del móvil (encargo 002, P3): los mismos tokens que la web, de `@finanzas/panel`,
 * y la letra Google Sans Flex en instancias fijas (redondez 0) que enlaza `app.json` con
 * `expo-font`. Sin `react-native` aquí, para poder probarlo con Vitest: el modo lo decide `App.tsx`
 * con `useColorScheme()` y lo reparte con `TemaContext`.
 */

export const MODES: readonly Mode[] = ["dark", "light"];

/** Pesos de la letra que hay en `assets/fonts/` (los saca `scripts/fonts/instance-google-sans-flex.py`). */
export const FONT_WEIGHTS = PESOS;
export type { Peso };

/** Cada peso es su propia familia: Android no aplica ejes variables ni mezcla pesos de un fichero. */
export const fontFamily = (weight: Peso): string => `GoogleSansFlex-${weight}`;

export interface Tema {
  mode: Mode;
  c: CristalTokens;
  /** Color de la barra de estado sobre la escena. */
  statusBar: "light" | "dark";
}

export const tema = (mode: Mode): Tema => ({
  mode,
  c: TOKENS[mode],
  statusBar: mode === "dark" ? "light" : "dark",
});

/** Radios y huecos comunes (los de la web, en dp). */
export const RADIO = { tarjeta: 28, pildora: 18, fila: 12, chip: 12 } as const;
export const HUECO = { pantalla: 16, tarjeta: 16, entre: 12 } as const;
/**
 * Alto que ocupa la barra de navegación pegada abajo (D23): 80 dp de M3 más el hueco del gesto del
 * sistema, fijo (22 dp, el que deja la barra en un móvil Android). Las pantallas dejan este hueco abajo.
 */
export const BARRA_ALTO = 80 + 22;
/** Zona táctil mínima (Cristal 1.4, §5): 48 dp en cada sentido. */
export const ZONA_TACTIL = 48;
/**
 * Margen táctil (`hitSlop`) que lleva una pieza de `alto` × `ancho` dp hasta `ZONA_TACTIL` sin
 * cambiar su aspecto. Lo que ya mide 48 o más no gana margen.
 */
export function margenTactil(alto: number, ancho: number = ZONA_TACTIL) {
  const v = Math.max(0, (ZONA_TACTIL - alto) / 2);
  const h = Math.max(0, (ZONA_TACTIL - ancho) / 2);
  return { top: v, bottom: v, left: h, right: h };
}
/** Píldora de la pestaña elegida: neutra (blanco al 16 %); el jade es solo para lo que entra. */
export const PILDORA_NAV = "rgba(255,255,255,.16)";

/** Lo que dura el fundido de la barra superior (ms, `curva.estandar`). */
export const FUNDIDO_MS = 200;

interface EstiloTexto {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  maxFontSizeMultiplier: number;
  color: string;
}

/** Un rol de la escala de M3 (D23) con su letra y su tinta; `peso` cambia el del rol (nunca fuera de PESOS). */
export const estiloRol = (rol: RolTipo, color: string, peso?: Peso): EstiloTexto => {
  const r = TIPO[rol];
  return {
    fontFamily: fontFamily(peso ?? r.weight),
    fontSize: r.size,
    lineHeight: r.line,
    letterSpacing: ESPACIADO,
    maxFontSizeMultiplier: maxEscala(r.size),
    color,
  };
};

/**
 * Estilos de texto con la letra y la tinta del tema, cada uno un rol de la escala de M3 (D23,
 * plan «Letra»). Nunca mayúsculas con espaciado.
 */
export const texto = (t: Tema) => ({
  /** Cifra protagonista (el saldo): `displayLarge`. Si no cabe, `Cifra` baja de rol. */
  cifra: estiloRol("displayLarge", t.c.ink),
  /** Título de pantalla. */
  pantalla: estiloRol("headlineMedium", t.c.ink),
  /** Título de tarjeta. */
  titulo: estiloRol("titleMedium", t.c.ink),
  /** Texto normal. */
  cuerpo: estiloRol("bodyLarge", t.c.ink),
  /** Texto con algo de peso (nombres en filas, importes). */
  fuerte: estiloRol("bodyLarge", t.c.ink, 500),
  /** Botones. */
  boton: estiloRol("labelLarge", t.c.ink),
  /** Texto secundario. */
  sub: estiloRol("bodyMedium", t.c.ink2),
  /** Pies y notas. */
  pie: estiloRol("bodySmall", t.c.ink3),
  /** Etiquetas pequeñas (pestañas, campos). */
  etiqueta: estiloRol("labelMedium", t.c.ink2),
  /** Título de hoja y de la barra superior. */
  tituloHoja: estiloRol("titleLarge", t.c.ink),
  /** La frase del mes: se lee como texto. */
  frase: estiloRol("titleLarge", t.c.ink, 400),
  /** El número de la insignia de Movimientos. */
  insignia: estiloRol("labelSmall", t.c.ink),
});
export type EstilosTexto = ReturnType<typeof texto>;

/** Campo de texto sobre cristal: relleno de chip, borde de línea y la letra del cuerpo (16). */
export const campo = (t: Tema) => ({
  style: {
    ...texto(t).cuerpo,
    lineHeight: undefined,
    backgroundColor: t.c.chip,
    borderColor: t.c.line,
    borderWidth: 1,
    borderRadius: RADIO.fila,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: ZONA_TACTIL,
  },
  maxFontSizeMultiplier: maxEscala(TIPO.bodyLarge.size),
  placeholderTextColor: t.c.ink3,
  selectionColor: t.c.jade,
});

export const TemaContext = createContext<Tema>(tema("dark"));

/** El tema en curso (claro u oscuro, según el sistema). */
export const useTema = (): Tema => useContext(TemaContext);
