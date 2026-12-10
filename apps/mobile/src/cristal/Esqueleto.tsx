import { useEffect, useRef } from "react";
import { Animated, type DimensionValue, Easing, StyleSheet } from "react-native";
import { useSinAnimaciones } from "./Escena";
import { useTema } from "./theme";

/** Hueco de carga del tamaño de la pieza, con un latido suave (nada de «Cargando…»). */
export function Esqueleto({
  alto = 16,
  ancho = "100%",
  radio = 8,
}: {
  alto?: number;
  ancho?: DimensionValue;
  radio?: number;
}) {
  const t = useTema();
  const quieta = useSinAnimaciones();
  const latido = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (quieta) return;
    const ease = Easing.inOut(Easing.ease);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(latido, {
          toValue: 0.5,
          duration: 700,
          easing: ease,
          useNativeDriver: true,
        }),
        Animated.timing(latido, { toValue: 1, duration: 700, easing: ease, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [quieta, latido]);
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.base,
        {
          height: alto,
          width: ancho,
          borderRadius: radio,
          backgroundColor: t.c.skeleton,
          opacity: latido,
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({ base: { overflow: "hidden" } });
