import {
  categorySections,
  flatOptions,
  PICKER_TEXTS,
  type PickerSection,
  plainSections,
} from "@finanzas/panel";
import type { Category } from "@finanzas/schema";
import { type ComponentRef, type RefObject, useState } from "react";
import { ScrollView, StyleSheet, TextInput, View } from "react-native";
import { campo, RADIO, Texto as Text, Tocable, texto, useTema } from "../cristal";

/**
 * El selector de categoría del móvil (encargo 020), el mismo que el de la web: al abrirlo se ven
 * todas las que valen para el movimiento, agrupadas en sus dos niveles, sin escribir nada; escribir
 * acorta la lista. Con `amountCents`, un gasto ve las de gasto y un ingreso primero las de ingreso
 * y, aparte, «Es la devolución de un gasto de…» (`categorySections` de `@finanzas/panel`); sin él,
 * todas en una lista (para la regla, que ya llega filtrada por su tipo).
 *
 * Va en su sitio, no en otra hoja (no hay hojas dentro de hojas). Las tintas salen de `useTema()`
 * aquí dentro: dentro de una hoja nativa son las de la hoja.
 */
export function SelectorCategoria({
  categorias,
  amountCents,
  elegida,
  onPick,
  buscador,
}: {
  categorias: readonly Category[];
  amountCents?: number;
  elegida: string | null;
  onPick: (id: string) => void;
  /** Para enfocar el buscador cuando la hoja ha acabado de subir. */
  buscador?: RefObject<ComponentRef<typeof TextInput> | null>;
}) {
  const t = useTema();
  const tx = texto(t);
  const [busca, setBusca] = useState("");
  const secciones: PickerSection[] =
    amountCents === undefined
      ? plainSections(categorias, busca)
      : categorySections(categorias, amountCents, busca);
  const color = new Map(categorias.map((c) => [c.id, c.color]));
  return (
    <View style={styles.bloque}>
      <TextInput
        {...campo(t)}
        value={busca}
        onChangeText={setBusca}
        placeholder={PICKER_TEXTS.placeholder}
        accessibilityLabel="Buscar categoría"
        autoCorrect={false}
        autoComplete="off"
        {...(buscador ? { ref: buscador } : {})}
      />
      <ScrollView
        style={[styles.lista, { borderColor: t.c.line }]}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        testID="elegir-categoria"
      >
        {flatOptions(secciones).length === 0 && (
          <Text style={[tx.sub, styles.vacio]}>{PICKER_TEXTS.empty}</Text>
        )}
        {secciones.map((s) => (
          <View key={s.title ?? "todas"}>
            {s.title && (
              <Text style={[tx.etiqueta, styles.titulo]} accessibilityRole="header">
                {s.title}
              </Text>
            )}
            {s.options.map((o) => (
              <Tocable
                key={o.id}
                onPress={() => onPick(o.id)}
                accessibilityState={{ selected: elegida === o.id }}
                accessibilityLabel={o.label}
                style={[
                  styles.fila,
                  o.depth === 1 && styles.detalle,
                  elegida === o.id && { backgroundColor: t.c.chip },
                ]}
              >
                <View style={[styles.punto, { backgroundColor: color.get(o.id) ?? t.c.line }]} />
                <Text style={[o.depth === 0 ? tx.fuerte : tx.cuerpo, styles.flex]}>{o.name}</Text>
              </Tocable>
            ))}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bloque: { gap: 8 },
  lista: { maxHeight: 320, borderWidth: 1, borderRadius: RADIO.fila },
  vacio: { padding: 12 },
  titulo: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 4 },
  fila: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: RADIO.fila,
  },
  detalle: { paddingLeft: 32 },
  punto: { width: 10, height: 10, borderRadius: 5 },
});
