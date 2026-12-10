import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Cristal } from "./Cristal";
import { Icono, type IconoName } from "./Icono";
import { Texto as Text } from "./Texto";
import { TemaContext, tema, texto, useTema } from "./theme";

/**
 * Aviso en línea con icono, texto y, si hace falta, una píldora (diseno.md, «Banda»). `aviso` es
 * la banda amarilla del banco (`#F4C20D` con texto `#2A1804`, 10,2:1); `cristal`, la de la cola y
 * los avisos de la app.
 */
export function Banda({
  tipo = "cristal",
  icono = tipo === "aviso" ? "warning" : "info",
  texto: frase,
  children,
}: {
  tipo?: "aviso" | "cristal";
  icono?: IconoName;
  texto: string;
  /** La acción («Renovar», «Revisar»): una `Pildora`. */
  children?: ReactNode;
}) {
  const t = useTema();
  if (tipo === "cristal") {
    return (
      <Cristal style={styles.cristal}>
        <View style={styles.fila}>
          <Icono name={icono} color={t.c.ink} />
          <Text style={[texto(t).cuerpo, styles.frase]}>{frase}</Text>
        </View>
        {children}
      </Cristal>
    );
  }
  // Sobre el amarillo, la píldora va en claro: tinta oscura y relleno de tinta.
  const claro = tema("light");
  return (
    <View
      style={[styles.aviso, { backgroundColor: t.c.warning }]}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      <View style={styles.fila}>
        <Icono name={icono} color={t.c.warningInk} />
        <Text style={[texto(t).fuerte, styles.frase, { color: t.c.warningInk }]}>{frase}</Text>
      </View>
      <TemaContext.Provider value={claro}>{children}</TemaContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  cristal: { paddingVertical: 12 },
  aviso: { borderRadius: 18, padding: 12, gap: 8 },
  fila: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  frase: { flex: 1 },
});
