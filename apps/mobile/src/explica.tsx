import { EXPLAIN_TEXTS, type ExplainTarget, type Explanation, spoken } from "@finanzas/panel";
import type { ReactNode } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { Hoja, Texto as Text, Tocable, texto, useTema } from "./cristal";

/** El círculo con «?» que dice que una cifra se explica (022). */
function Interrogacion() {
  const t = useTema();
  const tx = texto(t);
  return (
    <View style={[styles.circulo, { backgroundColor: t.c.chip }]}>
      <Text style={[tx.boton, { color: t.c.ink2 }]}>?</Text>
    </View>
  );
}

/** El «?» suelto, junto a algo que ya se toca para otra cosa (las fichas del gasto). */
export function BotonExplica({
  e,
  onPress,
}: {
  e: Explanation;
  onPress: (e: Explanation) => void;
}) {
  return (
    <Tocable
      onPress={() => onPress(e)}
      accessibilityLabel={EXPLAIN_TEXTS.button(e.title)}
      alto={26}
      ancho={26}
      style={styles.redondo}
    >
      <Interrogacion />
    </Tocable>
  );
}

/**
 * Una cifra que se explica al tocarla: su título con el «?» y debajo la cifra. Para el lector es un
 * solo botón que dice la cifra entera y qué pasa al tocar.
 */
export function CifraTocable({
  titulo,
  etiqueta,
  onPress,
  style,
  children,
  testID,
}: {
  titulo: ReactNode;
  etiqueta: string;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  testID?: string;
}) {
  return (
    <Tocable
      onPress={onPress}
      accessibilityLabel={`${etiqueta.replace(/\.+$/, "")}. Toca para ver de dónde sale.`}
      style={style}
    >
      <View style={styles.titulo} {...(testID ? { testID } : {})}>
        {titulo}
        <Interrogacion />
      </View>
      {children}
    </Tocable>
  );
}

/**
 * Lo de dentro de la hoja: de qué fechas es, qué cuenta, qué no y la suma con sus partes. Va en un
 * hijo de la hoja para coger sus tintas. `onIr` dice cómo se va a la pantalla de una parte, o `null`
 * si el móvil no la tiene.
 */
export function CuerpoExplica({
  e,
  onIr,
}: {
  e: Explanation;
  onIr?: ((target: ExplainTarget) => (() => void) | null) | undefined;
}) {
  const t = useTema();
  const tx = texto(t);
  const linea = { borderTopColor: t.c.line, borderTopWidth: StyleSheet.hairlineWidth };
  return (
    <View style={styles.cuerpo} testID="explica">
      <View>
        <Text style={tx.pantalla}>{e.value}</Text>
        {e.note && <Text style={tx.sub}>{e.note}</Text>}
      </View>
      {(["dates", "includes", "excludes"] as const).map((k) => (
        <View key={k} style={styles.dato}>
          <Text style={tx.etiqueta}>{EXPLAIN_TEXTS[k]}</Text>
          <Text style={tx.cuerpo}>{e[k]}</Text>
        </View>
      ))}
      {e.parts.length > 0 && (
        <View>
          <Text style={tx.etiqueta}>{EXPLAIN_TEXTS.parts}</Text>
          {e.parts.map((p, i) => {
            const ir = p.target === null ? null : (onIr?.(p.target) ?? null);
            const fila = (
              <>
                <Text style={[tx.cuerpo, styles.flex, ir !== null && styles.enlace]}>
                  {p.label}
                </Text>
                <Text style={[tx.cuerpo, styles.cifra]}>{p.value}</Text>
              </>
            );
            const estilo = [styles.parte, i > 0 && linea];
            return ir === null ? (
              <View key={p.key} style={estilo}>
                {fila}
              </View>
            ) : (
              <Tocable
                key={p.key}
                onPress={ir}
                accessibilityLabel={spoken(`${p.label}: ${p.value}`)}
                style={estilo}
              >
                {fila}
              </Tocable>
            );
          })}
          {e.middle && <Text style={[tx.sub, styles.medio, linea]}>{e.middle}</Text>}
          <View style={[styles.parte, linea]}>
            <Text style={[tx.fuerte, styles.flex]}>{e.title}</Text>
            <Text style={[tx.fuerte, styles.cifra]}>{e.value}</Text>
          </View>
        </View>
      )}
    </View>
  );
}

/** La hoja «de dónde sale» de una cifra. Se pinta en la raíz de la pantalla, no en la tarjeta. */
export function HojaExplica({
  e,
  onIr,
  onClose,
}: {
  e: Explanation;
  onIr?: (target: ExplainTarget) => (() => void) | null;
  onClose: () => void;
}) {
  return (
    <Hoja titulo={e.title} onClose={onClose}>
      <CuerpoExplica e={e} onIr={onIr} />
    </Hoja>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  redondo: { borderRadius: 13 },
  circulo: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  titulo: { flexDirection: "row", alignItems: "center", gap: 8 },
  cuerpo: { gap: 16 },
  dato: { gap: 2 },
  parte: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: 44,
    paddingVertical: 8,
  },
  medio: { paddingVertical: 10 },
  enlace: { textDecorationLine: "underline" },
  cifra: { fontVariant: ["tabular-nums"] },
});
