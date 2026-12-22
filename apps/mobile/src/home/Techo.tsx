import { capText, type Explanation, explainCap, formatCents, GOAL_TEXTS } from "@finanzas/panel";
import type { SpendCapView } from "@finanzas/schema";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { campo, Pildora, Texto as Text, texto, useTema } from "../cristal";
import { CifraTocable, HojaExplica } from "../explica";
import type { PanelApi } from "./client";

export type TechoApi = Pick<PanelApi, "getPlan" | "putAppSettings">;

/** «450» o «450,50» → céntimos; `null` si no es un importe mayor que 0. */
export function eurosToCents(text: string): number | null {
  const t = text.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return cents > 0 ? cents : null;
}

const euros = (cents: number) =>
  cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace(".", ",");

/**
 * «Techo de gasto del mes» de Ajustes: encender o apagar, el importe y «Usar la media» si hay tres
 * meses de historia.
 */
export function TechoAjuste({ api, onChanged }: { api: TechoApi; onChanged?: () => void }) {
  const t = useTema();
  const tx = texto(t);
  const input = campo(t);
  const [cap, setCap] = useState<SpendCapView | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    const r = await api.getPlan();
    if (r.ok) {
      setCap(r.data.cap);
      setText(r.data.cap.cents === null ? "" : euros(r.data.cap.cents));
    } else setError(r.error.message);
  }, [api]);
  useEffect(() => {
    void load().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [load]);

  async function save(on: boolean, cents: number | null) {
    setError(null);
    setSaved(false);
    try {
      const r = await api.putAppSettings({ spendCap: { on, cents } });
      if (!r.ok) return setError(r.error.message);
      setSaved(true);
      await load();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  /** La hoja «de dónde sale» de lo que llevas (022). */
  const [explica, setExplica] = useState<Explanation | null>(null);

  if (!cap) return error ? <Text style={tx.sub}>{error}</Text> : null;
  return (
    <View style={styles.bloque}>
      <Text style={tx.sub}>{GOAL_TEXTS.capHelp}</Text>
      {cap.on && (
        <CifraTocable
          titulo={<Text style={[tx.cuerpo, styles.encoge]}>{capText(cap).line}</Text>}
          etiqueta={capText(cap).line}
          onPress={() => setExplica(explainCap(cap))}
          style={styles.linea}
        />
      )}
      {explica && <HojaExplica e={explica} onClose={() => setExplica(null)} />}
      <View style={styles.fila}>
        <Pildora
          escribe
          label="Techo activado"
          elegida={cap.on}
          onPress={() => {
            const cents = cap.cents ?? eurosToCents(text) ?? cap.suggestedCents;
            if (cap.on) void save(false, cap.cents);
            else if (cents === null) setError("Escribe primero el importe del techo.");
            else void save(true, cents);
          }}
        />
      </View>
      <Text style={tx.etiqueta}>Importe del techo (€)</Text>
      <TextInput
        {...input}
        value={text}
        onChangeText={setText}
        keyboardType="decimal-pad"
        placeholder="800"
        accessibilityLabel="Importe del techo en euros"
        autoCorrect={false}
      />
      <View style={styles.fila}>
        <Pildora
          mini
          variante="prim"
          escribe
          label="Guardar techo"
          onPress={() => {
            const cents = eurosToCents(text);
            if (cents === null) setError("Escribe un importe mayor que 0, por ejemplo 800.");
            else void save(true, cents);
          }}
        />
        {cap.suggestedCents !== null && (
          <Pildora
            mini
            escribe
            label={`Usar la media de los 3 últimos meses (${formatCents(cap.suggestedCents)})`}
            onPress={() => {
              setText(euros(cap.suggestedCents as number));
              void save(true, cap.suggestedCents);
            }}
          />
        )}
      </View>
      {saved && <Text style={tx.pie}>Guardado.</Text>}
      {error && (
        <Text style={tx.sub} accessibilityRole="alert">
          {error}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bloque: { gap: 8 },
  linea: { minHeight: 44, justifyContent: "center" },
  encoge: { flexShrink: 1 },
  fila: { flexDirection: "row", gap: 12, flexWrap: "wrap" },
  pista: { height: 10, borderRadius: 5, overflow: "hidden" },
  relleno: { height: 10 },
});
