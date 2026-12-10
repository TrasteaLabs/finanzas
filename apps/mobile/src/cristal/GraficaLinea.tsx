import { formatCents, mediaALaDerecha, referenciaLinea, spoken } from "@finanzas/panel";
import { useState } from "react";
import { type GestureResponderEvent, type LayoutChangeEvent, StyleSheet, View } from "react-native";
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from "react-native-svg";
import { useSvgId } from "./Cristal";
import { CristalOscuro } from "./CristalOscuro";
import { Texto as Text } from "./Texto";
import { texto, useTema } from "./theme";

export interface PuntoGrafica {
  /** Fecha del punto (`2026-10-31`); el último es hoy. */
  date: string;
  cents: number;
  /** Lo que dice la etiqueta al tocarlo: «Cierre del 31 oct». */
  label: string;
}

// Arriba cabe la cifra del máximo; abajo, la del mínimo (rótulos de 16 dp de alto).
const PAD = { top: 22, right: 10, bottom: 22, left: 10 };
/** Alto de una línea de rótulo (`labelMedium`, 12 sp). */
const ROTULO = 16;

/** Coordenadas de cada punto en un lienzo de `w` × `h` (el eje va del menor al mayor valor). */
export function trazado(puntos: readonly PuntoGrafica[], w: number, h: number) {
  const n = puntos.length;
  const values = puntos.map((p) => p.cents);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const innerW = w - PAD.left - PAD.right;
  const innerH = h - PAD.top - PAD.bottom;
  const r = (v: number) => Math.round(v * 10) / 10;
  const xy = puntos.map((p, i): [number, number] => [
    r(PAD.left + (n === 1 ? innerW : (innerW * i) / (n - 1))),
    r(PAD.top + innerH - ((p.cents - min) / span) * innerH * (max === min ? 0.5 : 1)),
  ]);
  const line = xy.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`).join(" ");
  const first = xy[0];
  const last = xy.at(-1);
  const area =
    first && last && n > 1
      ? `${line} L${last[0]} ${h - PAD.bottom} L${first[0]} ${h - PAD.bottom} Z`
      : "";
  const y = (cents: number) =>
    r(PAD.top + innerH - ((cents - min) / span) * innerH * (max === min ? 0.5 : 1));
  return { xy, line, area, y };
}

/**
 * Una serie, 2 dp, área muy suave y el punto canela en hoy (el último); al tocar y arrastrar, una
 * cruz y una etiqueta en cristal oscuro con el valor. Sin librería (diseno.md). Empieza donde
 * empiezan los datos: nunca rellena con ceros.
 *
 * Referencia discreta (012, Cristal 1.4 §4): con 3 puntos o más, una línea fina con la media y su
 * cifra, y el máximo y el mínimo rotulados sobre la línea, a 12 sp y más tenues que la serie.
 */
export function GraficaLinea({
  puntos,
  etiqueta,
  alto = 150,
  formato = formatCents,
}: {
  puntos: readonly PuntoGrafica[];
  /** Resumen para el lector de pantalla («Saldo en los últimos 12 meses»). */
  etiqueta: string;
  alto?: number;
  formato?: (cents: number) => string;
}) {
  const t = useTema();
  const area = useSvgId("area");
  const [ancho, setAncho] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const n = puntos.length;
  const { xy, line, area: areaPath, y } = trazado(puntos, ancho || 1, alto);
  const ref = referenciaLinea(puntos.map((p) => p.cents));
  const yMedia = ref ? y(ref.mediaCents) : null;
  const yMax = ref?.max ? xy[ref.max.index]?.[1] : undefined;
  // Dos rótulos y su hueco: más cerca, el de la media se pasa a la derecha.
  const mediaDerecha =
    ref !== null &&
    yMedia !== null &&
    yMax !== undefined &&
    mediaALaDerecha(ref, n, yMedia - yMax, 2 * ROTULO + 8);
  const last = xy.at(-1);
  const shown = active === null ? null : { p: puntos[active], at: xy[active] };

  const touch = (e: GestureResponderEvent) => {
    if (n === 0 || ancho === 0) return;
    const ratio = Math.min(1, Math.max(0, e.nativeEvent.locationX / ancho));
    setActive(Math.round(ratio * (n - 1)));
  };

  const ultimo = puntos.at(-1);
  const resumen = ultimo
    ? `${etiqueta}. Hoy, ${formato(ultimo.cents)}.${ref ? ` ${capital(ref.mediaTexto)}.` : ""}`
    : etiqueta;
  const tinta = texto(t).etiqueta;
  /** Un rótulo junto a un punto: centrado sobre él sin salirse por los lados. */
  const rotulo = (m: { index: number; texto: string }, arriba: boolean) => {
    const at = xy[m.index];
    if (!at) return null;
    const w = 72;
    const left = Math.min(Math.max(0, at[0] - w / 2), Math.max(0, ancho - w));
    const align = at[0] - w / 2 < 0 ? "left" : at[0] + w / 2 > ancho ? "right" : "center";
    return (
      <Text
        testID={arriba ? "maximo" : "minimo"}
        style={[
          tinta,
          styles.rotulo,
          { left, width: w, textAlign: align, top: arriba ? at[1] - ROTULO - 4 : at[1] + 4 },
        ]}
        numberOfLines={1}
      >
        {m.texto}
      </Text>
    );
  };

  return (
    <View
      style={{ height: alto }}
      onLayout={(e: LayoutChangeEvent) => setAncho(e.nativeEvent.layout.width)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={spoken(resumen)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={touch}
      onResponderMove={touch}
      onResponderRelease={() => setActive(null)}
      onResponderTerminate={() => setActive(null)}
    >
      {ancho > 0 && (
        <Svg width={ancho} height={alto}>
          <Defs>
            <LinearGradient id={area} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={t.c.ink} stopOpacity={0.12} />
              <Stop offset="1" stopColor={t.c.ink} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          {areaPath !== "" && <Path d={areaPath} fill={`url(#${area})`} />}
          {yMedia !== null && (
            <Line
              x1={PAD.left}
              x2={ancho - PAD.right}
              y1={yMedia}
              y2={yMedia}
              stroke={t.c.ink3}
              strokeWidth={1}
              strokeDasharray="3 4"
            />
          )}
          <Path d={line} stroke={t.c.ink2} strokeWidth={2} fill="none" strokeLinejoin="round" />
          {shown?.at && (
            <>
              <Line
                x1={shown.at[0]}
                x2={shown.at[0]}
                y1={0}
                y2={alto}
                stroke={t.c.ink3}
                strokeWidth={1}
              />
              <Line
                x1={0}
                x2={ancho}
                y1={shown.at[1]}
                y2={shown.at[1]}
                stroke={t.c.line}
                strokeWidth={1}
              />
            </>
          )}
          {last && <Circle cx={last[0]} cy={last[1]} r={5} fill={t.c.cinnamon} />}
        </Svg>
      )}
      {ancho > 0 && ref && yMedia !== null && (
        <View
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
        >
          <Text
            testID="media-texto"
            style={[
              tinta,
              styles.rotulo,
              mediaDerecha ? { right: PAD.right } : { left: PAD.left },
              { top: yMedia - ROTULO - 2 },
            ]}
            numberOfLines={1}
          >
            {ref.mediaTexto}
          </Text>
          {ref.max && rotulo(ref.max, true)}
          {ref.min && rotulo(ref.min, false)}
        </View>
      )}
      {shown?.p && shown.at && (
        <CristalOscuro
          style={[
            styles.etiqueta,
            { left: Math.min(Math.max(0, shown.at[0] - 80), Math.max(0, ancho - 160)) },
          ]}
        >
          <Etiqueta label={shown.p.label} valor={formato(shown.p.cents)} />
        </CristalOscuro>
      )}
    </View>
  );
}

function Etiqueta({ label, valor }: { label: string; valor: string }) {
  const t = useTema();
  return (
    <Text style={[texto(t).sub, styles.texto]} numberOfLines={1}>
      {label} · <Text style={{ color: t.c.ink }}>{valor}</Text>
    </Text>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const styles = StyleSheet.create({
  rotulo: { position: "absolute", lineHeight: ROTULO, fontVariant: ["tabular-nums"] },
  etiqueta: { position: "absolute", top: -6, width: 160, borderRadius: 12, paddingVertical: 4 },
  texto: { textAlign: "center", paddingHorizontal: 8 },
});
