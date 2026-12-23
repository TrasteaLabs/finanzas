import { StyleSheet } from "react-native";
import { BARRA_ALTO, HUECO } from "../../cristal";

export const styles = StyleSheet.create({
  flex: { flex: 1 },
  lista: { paddingHorizontal: HUECO.pantalla, paddingBottom: BARRA_ALTO + 16, gap: HUECO.entre },
  cargando: { gap: HUECO.entre },
  centrado: { textAlign: "center", maxWidth: 320 },
  controles: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  mes: { flexDirection: "row", alignItems: "center", gap: 10 },
  hero: { gap: 6, paddingVertical: 4 },
  libre: {
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: 8,
    paddingTop: 8,
    minHeight: 48,
    justifyContent: "center",
  },
  grupos: { gap: 18 },
  izquierda: { alignSelf: "flex-start" },
  grupo: { gap: 2 },
  rotulo: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 },
  mas: { gap: 8, paddingHorizontal: 4 },
  dia: { gap: 4, paddingVertical: 4 },
  linea: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  propuesta: { gap: 8, paddingVertical: 4 },
  botones: { flexDirection: "row", gap: 12 },
  pildoras: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
