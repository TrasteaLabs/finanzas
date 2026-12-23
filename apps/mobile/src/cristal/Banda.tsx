import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Cristal } from "./Cristal";
import { Icono, type IconoName } from "./Icono";
import { Texto as Text } from "./Texto";
import { Tocable } from "./Tocable";
import { TemaContext, tema, texto, useTema } from "./theme";

/**
 * Aviso en línea con icono, texto y, si hace falta, una píldora (diseno.md, «Banda»). `aviso` es
 * la banda amarilla del banco (`#F4C20D` con texto `#2A1804`, 10,2:1); `cristal`, la de la cola y
 * los avisos de la app. `discreta` es una sola línea pequeña que se toca entera, sin fondo: la de
 * los avisos que salen en todas las pantallas (sin conexión, el banco), para que no estorben.
 */
export function Banda({
  tipo = "cristal",
  icono = tipo === "aviso" ? "warning" : "info",
  texto: frase,
  accion,
  onPress,
  children,
}: {
  tipo?: "aviso" | "cristal" | "discreta";
  icono?: IconoName;
  texto: string;
  /** Solo en `discreta`: la palabra de la acción («Reintentar») y lo que hace al tocar la línea. */
  accion?: string;
  onPress?: () => void;
  /** La acción («Renovar», «Revisar»): una `Pildora`. */
  children?: ReactNode;
}) {
  const t = useTema();
  if (tipo === "discreta") {
    return (
      <Tocable
        {...(onPress ? { onPress } : {})}
        disabled={!onPress}
        alto={DISCRETA_ALTO}
        accessibilityRole={onPress ? "button" : "text"}
        accessibilityLabel={accion ? `${frase} ${accion}` : frase}
        style={styles.discreta}
      >
        <Icono name={icono} color={t.c.ink3} size={16} />
        <Text style={[texto(t).pie, styles.frase]} numberOfLines={1}>
          {frase}
        </Text>
        {accion ? <Text style={[texto(t).pie, { color: t.c.ink }]}>{accion}</Text> : null}
      </Tocable>
    );
  }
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

/** Alto de la línea discreta (dp); el margen táctil la lleva a 48. */
const DISCRETA_ALTO = 24;

const styles = StyleSheet.create({
  discreta: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: DISCRETA_ALTO },
  cristal: { paddingVertical: 12 },
  aviso: { borderRadius: 18, padding: 12, gap: 8 },
  fila: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  frase: { flex: 1 },
});
