import type { ReactNode } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { TemaContext, tema } from "./theme";

const OSCURO = tema("dark");

/** El color de abajo del degradado oscuro, sin transparencia (el de la web sin `backdrop-filter`). */
export const OSCURO_OPACO = "#0f2520";

/**
 * Cristal oscuro, opaco (D24): verde bosque `OSCURO_OPACO`, igual en claro y en oscuro, sin
 * desenfoque. Para hojas, la barra superior, avisos flotantes y etiquetas de gráfica; la barra de
 * pestañas pinta su propio fondo con desenfoque.
 * Lo de dentro se pinta siempre con las tintas del modo oscuro.
 */
export function CristalOscuro({
  style,
  children,
}: {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  return (
    <View
      style={[
        styles.base,
        { backgroundColor: OSCURO_OPACO, borderColor: OSCURO.c.glassBorder },
        style,
      ]}
    >
      <TemaContext.Provider value={OSCURO}>{children}</TemaContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  base: { overflow: "hidden", borderWidth: StyleSheet.hairlineWidth * 2 },
});
