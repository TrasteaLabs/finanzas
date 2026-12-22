import { type SpendingTarget, type SpendingView, spoken, YEAR_CHART_TITLE } from "@finanzas/panel";
import { StyleSheet, View } from "react-native";
import { Cristal, GraficaApilada, RADIO, Texto as Text, Tocable, texto, useTema } from "../cristal";

/**
 * «Gasto de <mes>» en el móvil (015), resumen del panel del PC (014): la cifra neta del mes con «lo
 * normal» y sus tres fichas (Préstamos, Suscripciones y el resto), cada una una fila que lleva a
 * donde se explica: los textos y las cifras son los de `spendingView`, los mismos que en la web.
 */
export function GastoMes({
  view,
  onFicha,
}: {
  view: SpendingView;
  onFicha: (target: SpendingTarget) => void;
}) {
  const t = useTema();
  const tx = texto(t);
  return (
    <Cristal>
      <View
        accessible
        accessibilityLabel={spoken(
          `${view.title}${view.range ? `, ${view.range}` : ""}: ${view.amount}. ${view.normal ?? ""}`,
        )}
        testID="gasto-mes"
      >
        <Text style={tx.titulo} accessibilityRole="header">
          {view.title}
        </Text>
        <Text style={[tx.pantalla, styles.cifra]}>{view.amount}</Text>
        {view.range && <Text style={tx.sub}>{view.range}</Text>}
        {view.normal && <Text style={tx.sub}>{view.normal}</Text>}
      </View>
      <View style={styles.fichas}>
        {view.cards.map((c, i) => (
          <Tocable
            key={c.target}
            onPress={() => onFicha(c.target)}
            accessibilityLabel={`${c.title}: ${c.amount}. ${c.line}`}
            style={[styles.ficha, i > 0 && { borderTopColor: t.c.line, borderTopWidth: 1 }]}
          >
            <View style={styles.centro} testID={`ficha-${c.target}`}>
              {/* Sin «…»: los nombres y la línea pasan a otra línea si no caben (015). */}
              <Text style={tx.cuerpo}>{c.title}</Text>
              <Text style={tx.pie}>{c.line}</Text>
            </View>
            <Text style={[tx.fuerte, styles.cifra]}>{c.amount}</Text>
          </Tocable>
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
  fichas: { marginTop: 4 },
  ficha: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 56,
    paddingVertical: 8,
    borderRadius: RADIO.fila,
  },
  centro: { flex: 1, gap: 2 },
});
