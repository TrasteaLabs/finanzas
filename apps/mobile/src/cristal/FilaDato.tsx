import { formatSignedCents } from "@finanzas/panel";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Icono, type IconoName } from "./Icono";
import { Texto as Text } from "./Texto";
import { Tocable } from "./Tocable";
import { RADIO, texto, useTema } from "./theme";

/**
 * Icono + nombre + sub + importe (diseno.md, «FilaDato»). Lo largo se corta con «…»; el importe,
 * nunca. Lo que entra va en jade; lo que sale, en tinta (nunca en rojo).
 *
 * Un movimiento se pasa en `movimiento` (céntimos): sale firmado («+» al entrar, «−» al salir) y en
 * jade si entra (Cristal §5). Saldos y totales van en `importe`, sin «+».
 */
export function FilaDato({
  icono,
  logo,
  nombre,
  sub,
  importe: importeTexto,
  movimiento,
  entra: entraDado = false,
  lineas = 1,
  lineasSub = 1,
  onPress,
}: {
  icono?: IconoName;
  /** Un logo (`Logo`): ocupa el sitio del icono y este pasa a insignia pequeña en su esquina. */
  logo?: ReactNode;
  nombre: string;
  sub?: string;
  importe?: string;
  /** Céntimos de un movimiento: se firman y colorean aquí. */
  movimiento?: number;
  entra?: boolean;
  /** Líneas del nombre antes de cortar. */
  lineas?: number;
  /** Líneas del texto pequeño antes de cortar. */
  lineasSub?: number;
  onPress?: () => void;
}) {
  const t = useTema();
  const importe = movimiento !== undefined ? formatSignedCents(movimiento) : importeTexto;
  const entra = movimiento !== undefined ? movimiento > 0 : entraDado;
  const tx = texto(t);
  const cuerpo = (
    <>
      {logo ? (
        <View style={styles.logo}>
          {logo}
          {icono && (
            // Opaca (el fondo de la escena con el chip encima): si no, el blanco del logo se ve a través.
            <View style={[styles.insignia, { backgroundColor: t.c.base }]}>
              <View style={[StyleSheet.absoluteFill, { backgroundColor: t.c.chip }]} />
              <Icono name={icono} color={t.c.ink2} size={16} />
            </View>
          )}
        </View>
      ) : (
        icono && (
          <View style={[styles.ico, { backgroundColor: t.c.chip }]}>
            <Icono name={icono} color={t.c.ink2} size={18} />
          </View>
        )
      )}
      <View style={styles.centro}>
        <Text style={tx.cuerpo} numberOfLines={lineas}>
          {nombre}
        </Text>
        {sub !== undefined && (
          <Text style={tx.pie} numberOfLines={lineasSub}>
            {sub}
          </Text>
        )}
      </View>
      {importe !== undefined && (
        <Text style={[tx.fuerte, styles.importe, entra && { color: t.c.jade }]}>{importe}</Text>
      )}
    </>
  );
  if (!onPress) return <View style={styles.fila}>{cuerpo}</View>;
  return (
    <Tocable onPress={onPress} style={styles.fila}>
      {cuerpo}
    </Tocable>
  );
}

const styles = StyleSheet.create({
  fila: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 48,
    paddingVertical: 4,
    borderRadius: RADIO.fila,
  },
  ico: {
    width: 34,
    height: 34,
    borderRadius: RADIO.chip,
    alignItems: "center",
    justifyContent: "center",
  },
  logo: { width: 34, height: 34, justifyContent: "center", alignItems: "center" },
  insignia: {
    position: "absolute",
    right: -4,
    bottom: -4,
    width: 20,
    height: 20,
    borderRadius: 10,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  centro: { flex: 1, gap: 2 },
  importe: { fontVariant: ["tabular-nums"], flexShrink: 0 },
});
