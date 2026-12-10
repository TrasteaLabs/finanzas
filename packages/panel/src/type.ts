/**
 * Escala de letra de Cristal 1.2 (D23, manual §4): los 15 roles de Material 3, con sus tamaños,
 * líneas y pesos, iguales en la web (px de CSS) y en el móvil (dp). Puro, sin E/S.
 */

/** Solo estos pesos: nada de 450, 510 ni 590 (son de Apple). */
export type Peso = 300 | 400 | 500 | 600 | 700;
export const PESOS: readonly Peso[] = [300, 400, 500, 600, 700];

export type RolTipo =
  | "displayLarge"
  | "displayMedium"
  | "displaySmall"
  | "headlineLarge"
  | "headlineMedium"
  | "headlineSmall"
  | "titleLarge"
  | "titleMedium"
  | "titleSmall"
  | "bodyLarge"
  | "bodyMedium"
  | "bodySmall"
  | "labelLarge"
  | "labelMedium"
  | "labelSmall";

export const TIPO: Readonly<Record<RolTipo, { size: number; line: number; weight: Peso }>> = {
  displayLarge: { size: 57, line: 64, weight: 300 },
  displayMedium: { size: 45, line: 52, weight: 400 },
  displaySmall: { size: 36, line: 44, weight: 400 },
  headlineLarge: { size: 32, line: 40, weight: 700 },
  headlineMedium: { size: 28, line: 36, weight: 700 },
  headlineSmall: { size: 24, line: 32, weight: 500 },
  titleLarge: { size: 22, line: 28, weight: 500 },
  titleMedium: { size: 16, line: 24, weight: 600 },
  titleSmall: { size: 14, line: 20, weight: 500 },
  bodyLarge: { size: 16, line: 24, weight: 400 },
  bodyMedium: { size: 14, line: 20, weight: 400 },
  bodySmall: { size: 12, line: 16, weight: 400 },
  labelLarge: { size: 14, line: 20, weight: 500 },
  labelMedium: { size: 12, line: 16, weight: 500 },
  labelSmall: { size: 11, line: 16, weight: 500 },
};

/** Espaciado entre letras de todos los roles. */
export const ESPACIADO = 0;

/**
 * Tope de `maxFontSizeMultiplier` con la letra del sistema grande: 2 hasta 16; por encima, lo que
 * crece como mucho 16. Así, a cualquier escala, el orden de la escala no se invierte.
 */
export const maxEscala = (size: number): number => (size <= 16 ? 2 : (size + 16) / size);

/** Una cifra que no cabe baja de rol: displayLarge → displayMedium → displaySmall → nada. */
export function bajarRol(r: RolTipo): RolTipo | null {
  if (r === "displayLarge") return "displayMedium";
  if (r === "displayMedium") return "displaySmall";
  return null;
}
