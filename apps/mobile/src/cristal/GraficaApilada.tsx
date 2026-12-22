import {
  type ChartMonthView,
  type ChartSlot,
  segmentGrow,
  seriesColor,
  spoken,
  type YearChartView,
} from "@finanzas/panel";
import { useState } from "react";
import { type LayoutChangeEvent, StyleSheet, View, type ViewStyle } from "react-native";
import Svg, { Line } from "react-native-svg";
import { Pildora } from "./Pildora";
import { Texto as Text } from "./Texto";
import { Tocable } from "./Tocable";
import { estiloRol, type Tema, texto, useTema } from "./theme";

/** Alto del plano de las barras (dp) y de la fila de los meses debajo. */
const PLANO = 150;
const MESES = 22;
/** Ancho de la columna del eje, a la izquierda (cifras de 11 sp). */
const EJE = 44;
/** Alto de un rótulo del eje o de la media (`labelSmall`/`labelMedium`). */
const ROTULO = 14;

/** El relleno de un tramo: liso o, en «Sin clasificar», rayado con su borde fino. */
export function rellenoTramo(slot: ChartSlot, t: Tema): ViewStyle {
  const c = seriesColor(slot, t.mode);
  return slot === "NONE"
    ? {
        backgroundImage: `repeating-linear-gradient(135deg, ${c} 0px, ${c} 3px, transparent 3px, transparent 6px)`,
        borderWidth: 1,
        borderColor: c,
      }
    : { backgroundColor: c };
}

/** Lo que lee el lector en una barra: el mes con su total y sus tramos. */
export function etiquetaBarra(m: ChartMonthView): string {
  if (m.noData) return `${m.title.split(":")[0]}: sin datos`;
  const tramos = m.segments.map((s) => `${s.name} ${s.text}`).join(", ");
  return spoken(`${m.title}${tramos ? `: ${tramos}` : ""}. Toca para ver el desglose`);
}

/**
 * «Gasto de los últimos 12 meses» en el móvil (015): barras apiladas por categoría de los 12 meses, el mes en curso
 * marcado y la media punteada, con los colores de la web (`SERIES`). Tocar una columna (la columna
 * entera, de arriba abajo: 12 barras no caben a 48 dp) la elige y enseña debajo su desglose con
 * «Ver mes». Sin pasar el dedo por encima: no hay ratón.
 */
export function GraficaApilada({
  chart,
  onMes,
}: {
  chart: YearChartView;
  /** «Ver mes»: abre el detalle de ese mes. */
  onMes: (month: string) => void;
}) {
  const t = useTema();
  const tx = texto(t);
  const [ancho, setAncho] = useState(0);
  const ultimo = chart.months.length - 1;
  const [elegido, setElegido] = useState<number | null>(
    chart.months[ultimo] && !chart.months[ultimo].noData ? ultimo : null,
  );
  if (chart.empty) {
    return (
      <Text style={tx.sub}>Aún no hay gastos que enseñar. Importa un extracto y saldrán aquí.</Text>
    );
  }
  const tope = chart.axis.topCents || 1;
  const y = (cents: number) => PLANO - (cents / tope) * PLANO;
  const mes = elegido === null ? null : (chart.months[elegido] ?? null);
  return (
    <View style={styles.todo} testID="grafica-anual">
      <View
        style={styles.leyenda}
        accessible
        accessibilityLabel={`Categorías: ${chart.legend.map((l) => l.name).join(", ")}`}
      >
        {chart.legend.map((l) => (
          <View key={String(l.slot)} style={styles.leyendaTramo}>
            <View style={[styles.punto, rellenoTramo(l.slot, t)]} />
            <Text style={tx.etiqueta}>{l.name}</Text>
          </View>
        ))}
      </View>
      <View style={styles.grafica}>
        <View style={styles.eje} importantForAccessibility="no-hide-descendants">
          {chart.axis.ticks.map((k) => (
            <Text
              key={k.cents}
              style={[
                tx.insignia,
                styles.marcaEje,
                { color: t.c.ink3, top: y(k.cents) - ROTULO / 2 },
              ]}
              numberOfLines={1}
            >
              {k.text}
            </Text>
          ))}
        </View>
        <View
          style={styles.plano}
          onLayout={(e: LayoutChangeEvent) => setAncho(e.nativeEvent.layout.width)}
        >
          {ancho > 0 && (
            <Svg width={ancho} height={PLANO} style={StyleSheet.absoluteFill} pointerEvents="none">
              {chart.axis.ticks.map((k) => (
                <Line
                  key={k.cents}
                  x1={0}
                  x2={ancho}
                  y1={y(k.cents)}
                  y2={y(k.cents)}
                  stroke={t.c.line}
                  strokeWidth={1}
                />
              ))}
              {chart.averageCents !== null && (
                <Line
                  x1={0}
                  x2={ancho}
                  y1={y(chart.averageCents)}
                  y2={y(chart.averageCents)}
                  stroke={t.c.ink3}
                  strokeWidth={1}
                  strokeDasharray="3 4"
                />
              )}
            </Svg>
          )}
          {chart.averageText !== null && chart.averageCents !== null && (
            <Text
              testID="media-anual"
              style={[
                tx.etiqueta,
                styles.media,
                { top: Math.max(0, y(chart.averageCents) - ROTULO - 4) },
              ]}
              numberOfLines={1}
              importantForAccessibility="no"
            >
              {chart.averageText}
            </Text>
          )}
          <View style={styles.columnas}>
            {chart.months.map((m, i) => (
              <Columna
                key={m.month}
                m={m}
                alto={(m.totalCents / tope) * PLANO}
                elegida={elegido === i}
                onPress={() => setElegido(i)}
              />
            ))}
          </View>
        </View>
      </View>
      {mes && !mes.noData ? (
        <View style={[styles.desglose, { borderTopColor: t.c.line }]} testID="desglose-mes">
          <Text style={tx.fuerte} accessibilityLiveRegion="polite">
            {mes.title}
          </Text>
          {/* De mayor a menor, como la leyenda (la pila va al revés: lo grande abajo). */}
          {mes.segments.map((s) => (
            <View key={String(s.slot)} style={styles.tramo}>
              <View style={[styles.punto, rellenoTramo(s.slot, t)]} />
              <Text style={[tx.sub, styles.flex]}>{s.name}</Text>
              <Text style={[tx.sub, styles.cifra, { color: t.c.ink }]}>{s.text}</Text>
            </View>
          ))}
          {mes.segments.length === 0 && <Text style={tx.sub}>Sin gastos este mes.</Text>}
          <Pildora
            label="Ver mes"
            mini
            accessibilityLabel={`Ver el detalle de ${mes.title.split(":")[0]}`}
            onPress={() => onMes(mes.month)}
            style={styles.ver}
          />
        </View>
      ) : (
        <Text style={tx.pie}>Toca un mes para ver su desglose.</Text>
      )}
    </View>
  );
}

function Columna({
  m,
  alto,
  elegida,
  onPress,
}: {
  m: ChartMonthView;
  alto: number;
  elegida: boolean;
  onPress: () => void;
}) {
  const t = useTema();
  const tx = texto(t);
  const pila = (
    <>
      <View style={styles.hueco}>
        {!m.noData && alto > 0 && (
          <View style={[styles.pila, { height: Math.max(2, alto) }]}>
            {[...m.segments].reverse().map((s) => (
              <View
                key={String(s.slot)}
                style={[{ flexGrow: segmentGrow(s) }, rellenoTramo(s.slot, t)]}
              />
            ))}
          </View>
        )}
      </View>
      <Text
        style={[
          m.current ? estiloRol("labelSmall", t.c.ink, 700) : tx.insignia,
          styles.mes,
          !m.current && { color: m.noData ? t.c.ink3 : t.c.ink2 },
        ]}
        numberOfLines={1}
      >
        {m.label}
      </Text>
      {m.current && <View style={[styles.hoyPunto, { backgroundColor: t.c.cinnamon }]} />}
    </>
  );
  if (m.noData) {
    return (
      <View
        style={styles.columna}
        accessible
        accessibilityLabel={etiquetaBarra(m)}
        testID={`barra-${m.month}`}
      >
        {pila}
      </View>
    );
  }
  return (
    <Tocable
      onPress={onPress}
      accessibilityLabel={etiquetaBarra(m)}
      accessibilityState={{ selected: elegida }}
      style={[styles.columna, elegida && { backgroundColor: t.c.chip }]}
    >
      <View testID={`barra-${m.month}`} style={styles.dentro}>
        {pila}
      </View>
    </Tocable>
  );
}

const styles = StyleSheet.create({
  todo: { gap: 10 },
  flex: { flex: 1 },
  // Estirada a lo ancho: con `alignItems: center` de la columna, sin esto mide 0 y la barra es un hilo.
  dentro: { flex: 1, alignSelf: "stretch", alignItems: "center" },
  leyenda: { flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 6 },
  leyendaTramo: { flexDirection: "row", alignItems: "center", gap: 6 },
  punto: { width: 10, height: 10, borderRadius: 3 },
  grafica: { flexDirection: "row" },
  eje: { width: EJE, height: PLANO },
  marcaEje: {
    position: "absolute",
    right: 6,
    lineHeight: ROTULO,
    fontVariant: ["tabular-nums"],
  },
  plano: { flex: 1, height: PLANO + MESES },
  media: { position: "absolute", right: 0, lineHeight: ROTULO, fontVariant: ["tabular-nums"] },
  columnas: { flexDirection: "row", height: PLANO + MESES },
  columna: { flex: 1, height: PLANO + MESES, borderRadius: 6, alignItems: "center" },
  hueco: { height: PLANO, width: "100%", justifyContent: "flex-end", alignItems: "center" },
  pila: {
    width: "62%",
    maxWidth: 18,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
    overflow: "hidden",
    flexDirection: "column",
  },
  mes: { lineHeight: 16, marginTop: 2 },
  hoyPunto: { width: 4, height: 4, borderRadius: 2, marginTop: 1 },
  desglose: { gap: 6, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  tramo: { flexDirection: "row", alignItems: "center", gap: 8 },
  cifra: { fontVariant: ["tabular-nums"] },
  ver: { alignSelf: "flex-start", marginTop: 4 },
});
