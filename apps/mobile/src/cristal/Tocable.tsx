import { spoken } from "@finanzas/panel";
import type { ReactNode } from "react";
import {
  type AccessibilityRole,
  type AccessibilityState,
  Pressable,
  type StyleProp,
  StyleSheet,
  type ViewStyle,
} from "react-native";
import { margenTactil, useTema } from "./theme";

/** La tinta del tema de cada modo al 10 % (blanca sobre oscuro, la tinta verde sobre claro). */
const ONDA = {
  dark: "rgba(255, 255, 255, 0.10)",
  light: "rgba(17, 32, 26, 0.10)",
} as const;

/**
 * Lo que se toca (encargo 005, P2): un `Pressable` con la onda de Android (`android_ripple`),
 * recortada al radio de la pieza (`overflow: "hidden"`, sin `borderless`). La pinta el sistema, sin
 * estado en JavaScript, y al desplazar una lista se apaga sola. Con `fondo`, la onda va por encima
 * del contenido (`foreground`): las piezas con fondo propio (píldoras, la cruz de la hoja) la
 * tapan si no.
 *
 * Zona táctil (Cristal 1.4): lo pequeño por diseño (píldora mini, chip, cruz) dice su `alto` (y su
 * `ancho` si es fijo) visual, y el `hitSlop` lo lleva hasta 48 dp sin cambiar el aspecto.
 */
export function Tocable({
  onPress,
  disabled = false,
  fondo = false,
  style,
  children,
  accessibilityRole = "button",
  accessibilityLabel,
  accessibilityState,
  alto,
  ancho,
}: {
  onPress?: () => void;
  disabled?: boolean;
  fondo?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
  accessibilityRole?: AccessibilityRole;
  accessibilityLabel?: string;
  accessibilityState?: AccessibilityState;
  /** Alto visual en dp, si es menor de 48: gana margen táctil hasta 48. */
  alto?: number;
  /** Ancho visual fijo en dp, si es menor de 48. */
  ancho?: number;
}) {
  const t = useTema();
  return (
    <Pressable
      {...(onPress ? { onPress } : {})}
      disabled={disabled}
      {...(alto === undefined && ancho === undefined
        ? {}
        : { hitSlop: margenTactil(alto ?? 48, ancho ?? 48) })}
      android_ripple={{ color: ONDA[t.mode], foreground: fondo, borderless: false }}
      accessibilityRole={accessibilityRole}
      {...(accessibilityLabel === undefined
        ? {}
        : { accessibilityLabel: spoken(accessibilityLabel) })}
      accessibilityState={{ disabled, ...accessibilityState }}
      style={[styles.pieza, style, disabled && styles.apagada]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pieza: { overflow: "hidden" },
  apagada: { opacity: 0.45 },
});
