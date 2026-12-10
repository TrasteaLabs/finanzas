import { spoken } from "@finanzas/panel";
import { StyleSheet, View } from "react-native";
import { Icono, type IconoName } from "./Icono";
import { Texto as Text } from "./Texto";
import { Tocable } from "./Tocable";
import { RADIO, texto, useTema } from "./theme";

/**
 * Icono + nombre + importe + barra proporcional con la marca de «lo normal en un mes»
 * (diseno.md, «FilaGrupo»). Con `onPress` es un botón (abre el detalle); sin él, una fila quieta.
 * `parte` y `media` van de 0 a 1 respecto al mayor de la lista.
 */
export function FilaGrupo({
  icono,
  nombre,
  importe,
  parte,
  media,
  sub,
  onPress,
}: {
  icono: IconoName;
  nombre: string;
  importe: string;
  parte: number;
  media?: number | null;
  sub?: string;
  onPress?: () => void;
}) {
  const t = useTema();
  const tx = texto(t);
  const pct = (v: number) => `${Math.max(0, Math.min(1, v)) * 100}%` as const;
  const cuerpo = (
    <>
      <View style={[styles.ico, { backgroundColor: t.c.chip }]}>
        <Icono name={icono} color={t.c.ink2} size={18} />
      </View>
      <View style={styles.centro}>
        <View style={styles.linea}>
          <Text style={[tx.fuerte, styles.nombre]} numberOfLines={1}>
            {nombre}
          </Text>
          <Text style={[tx.fuerte, styles.importe]}>{importe}</Text>
        </View>
        <View style={[styles.pista, { backgroundColor: t.c.track }]}>
          <View style={[styles.relleno, { width: pct(parte), backgroundColor: t.c.bar }]} />
          {media !== undefined && media !== null && (
            <View style={[styles.marca, { left: pct(media), backgroundColor: t.c.ink2 }]} />
          )}
        </View>
        {sub !== undefined && <Text style={tx.pie}>{sub}</Text>}
      </View>
    </>
  );
  if (!onPress) return <View style={styles.fila}>{cuerpo}</View>;
  return (
    <Tocable
      onPress={onPress}
      style={styles.fila}
      accessibilityLabel={spoken(`${nombre}, ${importe}`)}
    >
      {cuerpo}
    </Tocable>
  );
}

const styles = StyleSheet.create({
  fila: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 52,
    paddingVertical: 6,
    borderRadius: RADIO.fila,
  },
  ico: {
    width: 34,
    height: 34,
    borderRadius: RADIO.chip,
    alignItems: "center",
    justifyContent: "center",
  },
  centro: { flex: 1, gap: 6 },
  linea: { flexDirection: "row", gap: 8 },
  nombre: { flex: 1 },
  importe: { fontVariant: ["tabular-nums"] },
  pista: { height: 4, borderRadius: 2 },
  relleno: { position: "absolute", left: 0, top: 0, bottom: 0, borderRadius: 2 },
  marca: { position: "absolute", top: -4, width: 2, height: 12, marginLeft: -1, borderRadius: 1 },
});
