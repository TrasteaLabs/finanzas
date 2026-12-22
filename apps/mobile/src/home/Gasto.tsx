import {
  type Explanation,
  type SpendingPlace,
  type SpendingTarget,
  type SpendingView,
  spoken,
  YEAR_CHART_TITLE,
} from "@finanzas/panel";
import { StyleSheet, View } from "react-native";
import { Cristal, GraficaApilada, RADIO, Texto as Text, Tocable, texto, useTema } from "../cristal";
import { BotonExplica, CifraTocable } from "../explica";

/** Lo que hace tocar la cifra del mes, para el lector de pantalla. */
const VER_MES = "Toca para ver el detalle del mes";

/**
 * «Gasto de <mes>» en el móvil (015), resumen del panel del PC (014): la cifra neta del mes con «lo
 * normal» y sus tres fichas (Préstamos, Suscripciones y el resto), cada una una fila que lleva a
 * donde se explica: los textos y las cifras son los de `spendingView`, los mismos que en la web.
 */
export function GastoMes({
  view,
  onFicha,
  explica,
  onExplica,
}: {
  view: SpendingView;
  /** `entries`: los movimientos que suman la ficha, que van por delante de su página (023). */
  onFicha: (place: SpendingPlace, entries: string | null) => void;
  /** De dónde sale cada cifra (022). */
  explica: {
    total: Explanation;
    normal: Explanation | null;
    ficha: (target: SpendingTarget) => Explanation;
  };
  onExplica: (e: Explanation) => void;
}) {
  const t = useTema();
  const tx = texto(t);
  return (
    <Cristal>
      <View testID="gasto-mes">
        {/* La cifra abre el detalle del mes (023); de dónde sale, en su «?», como en las fichas. */}
        <View style={styles.fila}>
          <Tocable
            onPress={() => onFicha("MONTH", null)}
            accessibilityLabel={spoken(
              `${view.title}${view.range ? `, ${view.range}` : ""}: ${view.amount}. ${VER_MES}.`,
            )}
            style={styles.total}
          >
            <Text style={tx.titulo}>{view.title}</Text>
            <Text style={[tx.pantalla, styles.cifra]}>{view.amount}</Text>
            {view.range && <Text style={tx.sub}>{view.range}</Text>}
          </Tocable>
          <BotonExplica e={explica.total} onPress={onExplica} />
        </View>
        {view.normal && explica.normal && (
          <CifraTocable
            titulo={<Text style={[tx.sub, styles.encoge]}>{view.normal}</Text>}
            etiqueta={spoken(view.normal)}
            onPress={() => explica.normal && onExplica(explica.normal)}
            style={styles.normal}
          />
        )}
      </View>
      <View style={styles.fichas}>
        {view.cards.map((c, i) => (
          <View
            key={c.target}
            style={[styles.fila, i > 0 && { borderTopColor: t.c.line, borderTopWidth: 1 }]}
          >
            <Tocable
              onPress={() => onFicha(c.goesTo, c.entries)}
              accessibilityLabel={`${c.title}: ${c.amount}. ${c.line}`}
              style={styles.ficha}
            >
              <View style={styles.centro} testID={`ficha-${c.target}`}>
                {/* Sin «…»: los nombres y la línea pasan a otra línea si no caben (015). */}
                <Text style={tx.cuerpo}>{c.title}</Text>
                <Text style={tx.pie}>{c.line}</Text>
              </View>
              <Text style={[tx.fuerte, styles.cifra]}>{c.amount}</Text>
            </Tocable>
            <BotonExplica e={explica.ficha(c.target)} onPress={onExplica} />
          </View>
        ))}
      </View>
    </Cristal>
  );
}

/** «Gasto de los últimos 12 meses» (015): la gráfica apilada de 12 meses con su media; «Ver mes» abre el detalle. */
export function GastoAno({ view, onMes }: { view: SpendingView; onMes: (month: string) => void }) {
  const tx = texto(useTema());
  return (
    <Cristal titulo={YEAR_CHART_TITLE}>
      {view.year.averageNote && <Text style={tx.pie}>{view.year.averageNote}</Text>}
      <GraficaApilada chart={view.year} onMes={onMes} />
    </Cristal>
  );
}

const styles = StyleSheet.create({
  cifra: { fontVariant: ["tabular-nums"] },
  encoge: { flexShrink: 1 },
  normal: { minHeight: 40, justifyContent: "center" },
  total: { flex: 1, borderRadius: RADIO.fila },
  fichas: { marginTop: 4 },
  fila: { flexDirection: "row", alignItems: "center", gap: 10 },
  ficha: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 56,
    paddingVertical: 8,
    borderRadius: RADIO.fila,
  },
  centro: { flex: 1, gap: 2 },
});
