import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Icono, type IconoName } from "./Icono";
import { Texto as Text } from "./Texto";
import { texto, useTema } from "./theme";

/**
 * Vacío o error: icono, frase y, si hay, el siguiente paso (píldoras en `children`). Con `alerta`,
 * el lector de pantalla lo anuncia (los errores).
 */
export function EstadoCentro({
  icono,
  titulo,
  frase,
  alerta = false,
  children,
}: {
  icono: IconoName;
  titulo?: string;
  frase?: string;
  alerta?: boolean;
  children?: ReactNode;
}) {
  const t = useTema();
  const tx = texto(t);
  return (
    <View style={styles.centro} {...(alerta ? { accessibilityRole: "alert" as const } : {})}>
      <View style={[styles.ico, { backgroundColor: t.c.chip }]}>
        <Icono name={icono} color={t.c.ink2} size={28} />
      </View>
      {titulo !== undefined && <Text style={[tx.titulo, styles.texto]}>{titulo}</Text>}
      {frase !== undefined && <Text style={[tx.sub, styles.texto]}>{frase}</Text>}
      {children !== undefined && <View style={styles.acciones}>{children}</View>}
    </View>
  );
}

const styles = StyleSheet.create({
  centro: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 },
  ico: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center" },
  texto: { textAlign: "center", maxWidth: 320 },
  acciones: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" },
});
