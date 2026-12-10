import { PESTANA_MS } from "@finanzas/panel";
import { type ReactNode, useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet } from "react-native";
import { useSinAnimaciones } from "./Escena";

/** Lo que se desplaza la pantalla al entrar (dp): el eje X de M3 (encargo 006, diseno.md §3). */
export const EJE_X_DP = 30;

/**
 * Entrar en una pantalla de detalle (la ficha de un préstamo, el detalle del mes) es el eje X de
 * M3: llega 30 dp desde la derecha mientras aparece, en 300 ms (`PESTANA_MS`, Cristal 1.6). Con
 * «Quitar animaciones», solo un fundido de 150 ms. Vuelve a entrar cada vez que cambia `clave`.
 */
export function EjeX({ clave, children }: { clave: string; children: ReactNode }) {
  const quieta = useSinAnimaciones();
  const u = useRef(new Animated.Value(0)).current;
  // biome-ignore lint/correctness/useExhaustiveDependencies: arranca al abrir cada pantalla.
  useEffect(() => {
    u.setValue(0);
    Animated.timing(u, {
      toValue: 1,
      duration: quieta ? 150 : PESTANA_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [clave]);
  return (
    <Animated.View
      style={[
        styles.screen,
        {
          opacity: u,
          transform: quieta
            ? []
            : [{ translateX: u.interpolate({ inputRange: [0, 1], outputRange: [EJE_X_DP, 0] }) }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1 } });
