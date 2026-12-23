import { entriesLabel, MUELLES } from "@finanzas/panel";
import * as Haptics from "expo-haptics";
import { useEffect, useRef } from "react";
import { Animated, Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import { DESENFOQUE, Degradado, Desenfoque } from "./Cristal";
import { CristalOscuro } from "./CristalOscuro";
import { useSinAnimaciones } from "./Escena";
import { Icono, type IconoName } from "./Icono";
import { FUNDIDO_MS, muelleNativo } from "./movimiento";
import { Texto as Text } from "./Texto";
import { Tocable } from "./Tocable";
import { BARRA_ALTO, PILDORA_NAV, tema, texto, useTema } from "./theme";

const OSCURO = tema("dark");

export interface Pestana<Id extends string> {
  id: Id;
  label: string;
  icono: IconoName;
  /** El número de la insignia (Movimientos, Inicio); sin insignia si es 0 o no está. */
  numero?: number;
  /** `neutro`: la insignia en tinta invertida (los avisos de Inicio); sin él, canela (lo que pide decidir). */
  tono?: "neutro";
  /** El nombre accesible con la insignia («Inicio, 2 avisos importantes»); sin él, «<nombre>, N por decidir». */
  etiqueta?: string;
}

/** Con la letra del sistema por encima de esto, solo la pestaña elegida lleva nombre (H14). */
const LETRA_MUY_GRANDE = 1.5;

/** Si el desenfoque de la barra se pinta: Android 12 o superior (el método es el de SDK 31+) o iOS. */
const CON_DESENFOQUE =
  DESENFOQUE && (Platform.OS === "ios" || (Platform.OS === "android" && Platform.Version >= 31));

/** Alto de la barra de M3 sin el hueco del gesto del sistema. */
const ALTO_M3 = 80;

/**
 * Barra de navegación de M3 (D23, diseno.md «Navegación»): pegada abajo, de borde a borde, en
 * cristal oscuro, de 80 dp más el hueco del gesto. Cada pestaña lleva icono de 24 y nombre en
 * `labelMedium`; la elegida, la píldora de 56 × 32 detrás del icono (neutra), que crece desde el
 * centro con el muelle rápido. Sin indicador líquido. Cambiar de pestaña da un toque háptico de
 * selección.
 */
export function BarraPestanas<Id extends string>({
  pestanas,
  elegida,
  onChange,
}: {
  pestanas: readonly Pestana<Id>[];
  elegida: Id;
  /** También al tocar la que ya se ve: su pantalla vuelve a su portada (023). */
  onChange: (id: Id) => void;
}) {
  const soloLaElegida = useWindowDimensions().fontScale >= LETRA_MUY_GRANDE;
  return (
    <CristalOscuro
      style={
        CON_DESENFOQUE && Platform.OS === "ios" ? [styles.barra, styles.transparente] : styles.barra
      }
    >
      {CON_DESENFOQUE && <Desenfoque oscuro />}
      {CON_DESENFOQUE && <Degradado colors={OSCURO.c.glassDark} />}
      <View style={styles.dentro} accessibilityRole="tablist">
        {pestanas.map((p) => (
          <Boton
            key={p.id}
            pestana={p}
            on={p.id === elegida}
            rotulo={!soloLaElegida || p.id === elegida}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              onChange(p.id);
            }}
          />
        ))}
      </View>
    </CristalOscuro>
  );
}

function Boton<Id extends string>({
  pestana,
  on,
  rotulo,
  onPress,
}: {
  pestana: Pestana<Id>;
  on: boolean;
  rotulo: boolean;
  onPress: () => void;
}) {
  const t = useTema();
  const tx = texto(t);
  const quieta = useSinAnimaciones();
  const color = on ? t.c.ink : t.c.ink2;
  const numero = pestana.numero ?? 0;

  // La píldora crece desde el centro (escala horizontal) con el muelle rápido; con «Quitar
  // animaciones», solo un fundido de 150 ms.
  const crece = useRef(new Animated.Value(on ? 1 : 0)).current;
  const primera = useRef(true);
  useEffect(() => {
    if (primera.current) {
      primera.current = false;
      return;
    }
    if (quieta) {
      Animated.timing(crece, {
        toValue: on ? 1 : 0,
        duration: FUNDIDO_MS,
        useNativeDriver: true,
      }).start();
      return;
    }
    Animated.spring(crece, {
      ...muelleNativo(MUELLES.rapido, on ? 1 : 0),
      overshootClamping: true,
    }).start();
  }, [on, quieta, crece]);

  return (
    <Tocable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityLabel={
        numero > 0 ? (pestana.etiqueta ?? entriesLabel(pestana.label, numero)) : pestana.label
      }
      accessibilityState={{ selected: on }}
      style={styles.tab}
    >
      <View style={styles.indicador}>
        <Animated.View
          renderToHardwareTextureAndroid
          style={[
            styles.pildora,
            {
              opacity: crece,
              transform: [{ scaleX: quieta ? 1 : crece }],
            },
          ]}
        />
        <Icono name={pestana.icono} color={color} filled={on} size={24} />
        {numero > 0 && (
          <View
            style={[
              styles.insignia,
              { backgroundColor: pestana.tono === "neutro" ? t.c.primary : t.c.cinnamon },
            ]}
          >
            <Text
              style={[
                tx.insignia,
                styles.numero,
                pestana.tono === "neutro" && { color: t.c.primaryInk },
              ]}
            >
              {numero > 99 ? "99+" : numero}
            </Text>
          </View>
        )}
      </View>
      {rotulo && (
        <Text style={[tx.etiqueta, styles.rotulo, { color }]} numberOfLines={1}>
          {pestana.label}
        </Text>
      )}
    </Tocable>
  );
}

const styles = StyleSheet.create({
  transparente: { backgroundColor: "transparent" },
  barra: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: BARRA_ALTO,
    borderWidth: 0,
    borderTopWidth: StyleSheet.hairlineWidth * 2,
  },
  // El hueco del gesto del sistema queda debajo de las 80 dp de la barra.
  dentro: { height: ALTO_M3, flexDirection: "row", paddingTop: 12, paddingHorizontal: 2 },
  rotulo: { letterSpacing: 0 },
  // Cada pestaña parte del ancho de su nombre y se reparten lo que sobra: con cinco iguales, a
  // 360 dp «Movimientos» no cabía (024).
  tab: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "auto",
    alignItems: "center",
    gap: 4,
    borderRadius: 16,
  },
  indicador: { width: 56, height: 32, alignItems: "center", justifyContent: "center" },
  pildora: { ...StyleSheet.absoluteFill, borderRadius: 16, backgroundColor: PILDORA_NAV },
  insignia: {
    position: "absolute",
    // Sin salirse por arriba: la pestaña recorta lo que asoma (la onda al tocar) y la partía.
    top: 0,
    right: -2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  numero: { color: "#2A1804" },
});
