import { StyleSheet } from "react-native";
import { BARRA_ALTO, HUECO, RADIO } from "../../cristal";

export const styles = StyleSheet.create({
  flex: { flex: 1 },
  lista: { paddingHorizontal: HUECO.pantalla, paddingBottom: BARRA_ALTO + 16, gap: HUECO.entre },
  cargando: { gap: HUECO.entre },
  centrado: { textAlign: "center", maxWidth: 320 },
  controles: { gap: 12 },
  mes: { flexDirection: "row", alignItems: "center", gap: 12 },
  hero: { gap: 6, paddingVertical: 4 },
  libre: { borderRadius: RADIO.tarjeta, padding: 16, gap: 4, minHeight: 48 },
  dia: { gap: 4, paddingVertical: 4 },
  linea: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  propuesta: { gap: 8, paddingVertical: 4 },
  botones: { flexDirection: "row", gap: 12 },
  pestanas: { gap: 6 },
  pildoras: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
