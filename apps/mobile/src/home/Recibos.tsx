import { BILL_TABLE_TEXTS, nextBills } from "@finanzas/panel";
import { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";
import {
  Cristal,
  Esqueleto,
  FilaDato,
  Logo,
  Pildora,
  RADIO,
  Texto as Text,
  Tocable,
  texto,
  useTema,
} from "../cristal";
import { useCarga } from "../screens/bills/carga";
import type { PanelApi } from "./client";

/** Lo único que esta zona pide al servidor: los recibos del mes. */
export type RecibosInicioApi = Pick<PanelApi, "getBills">;

/**
 * «Próximos recibos» en Inicio (024), los mismos que en la web: lo que falta por pasar, el retrasado
 * primero. Tocar uno o «Ver todos» lleva a Recibos. `vez` cambia cada vez que Inicio trae sus cifras,
 * y estos se vuelven a pedir con ellas.
 */
export function ProximosRecibos({
  api,
  vez,
  onVer,
}: {
  api: RecibosInicioApi;
  vez: unknown;
  onVer: () => void;
}) {
  const tx = texto(useTema());
  const { estado, recargar } = useCarga(api.getBills);
  const vista = useRef(vez);
  useEffect(() => {
    if (vista.current === vez) return;
    vista.current = vez;
    void recargar();
  }, [vez, recargar]);
  const v = estado.status === "ok" ? nextBills(estado.data) : null;
  const total = v ? v.rows.length + v.hidden : 0;
  return (
    <Cristal titulo={BILL_TABLE_TEXTS.title}>
      <View testID="recibos-inicio" style={styles.lista}>
        {estado.status === "loading" && [0, 1, 2].map((i) => <Esqueleto key={i} alto={40} />)}
        {estado.status === "error" && (
          <>
            <Text style={tx.sub}>No he podido traer los recibos. ({estado.cause})</Text>
            <Pildora mini label="Reintentar" onPress={() => void recargar()} style={styles.boton} />
          </>
        )}
        {v?.empty && <Text style={tx.sub}>{v.empty}</Text>}
        {v?.rows.map((r) => (
          <Tocable
            key={r.id}
            onPress={onVer}
            accessibilityLabel={r.label}
            style={{ borderRadius: RADIO.fila }}
          >
            <FilaDato
              logo={<Logo name={r.name} />}
              icono={r.tone === "late" ? "warning" : "schedule"}
              nombre={r.name}
              lineas={2}
              sub={`${r.status} · ${r.date}${r.up ? ` · ${BILL_TABLE_TEXTS.up}` : ""}`}
              lineasSub={2}
              importe={r.amount}
            />
          </Tocable>
        ))}
        {v && total > 0 && (
          <Pildora
            mini
            label={`${BILL_TABLE_TEXTS.seeAll}${v.hidden > 0 ? ` (${total})` : ""}`}
            onPress={onVer}
            style={styles.boton}
          />
        )}
      </View>
    </Cristal>
  );
}

const styles = StyleSheet.create({
  lista: { gap: 6 },
  boton: { alignSelf: "flex-start", marginTop: 4 },
});
