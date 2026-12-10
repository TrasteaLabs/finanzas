import { amortiguacion, type Muelle } from "@finanzas/panel";
import type { Animated } from "react-native";

/** «Quitar animaciones»: fundido corto en vez de muelle (spec, casos límite). */
export const FUNDIDO_MS = 150;

/**
 * La configuración de un muelle de `@finanzas/panel` para `Animated.spring` en el hilo nativo:
 * su rigidez, su amortiguación (`amortiguacion`), masa 1. Todos los muelles del móvil salen de aquí.
 */
export function muelleNativo(
  m: Muelle,
  toValue: number,
  velocity = 0,
): Animated.SpringAnimationConfig {
  return {
    toValue,
    velocity,
    stiffness: m.stiffness,
    damping: amortiguacion(m),
    mass: 1,
    useNativeDriver: true,
  };
}
