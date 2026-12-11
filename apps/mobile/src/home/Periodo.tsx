import { periodLabel, periodNote } from "@finanzas/panel";
import type { MonthStart, Period } from "@finanzas/schema";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Hoja, Pildora, Texto as Text, Tocable, texto, useTema } from "../cristal";
import type { PanelApi } from "./client";

export type MesApi = Pick<PanelApi, "getAppSettings" | "putAppSettings" | "getPeriod">;

const OPCIONES: readonly { value: MonthStart; label: string }[] = [
  { value: "DAY_1", label: "El día 1" },
  { value: "PAYDAY", label: "El día que cobro" },
];

/** Las tintas del tema de dentro de la hoja (oscuro): se calculan en un hijo, no en quien la abre. */
function ConTinta({ children }: { children: (tx: ReturnType<typeof texto>) => React.ReactNode }) {
  return <>{children(texto(useTema()))}</>;
}

/**
 * «El mes empieza» (encargo 010, H22): el día 1 o el día que cobro, con el mes que sale. La usan la
 * hoja del chip de Inicio y Ajustes. Con `oscuro` (dentro de la hoja) las tintas son las del oscuro.
 */
export function MesEmpieza({ api, onChanged }: { api: MesApi; onChanged?: () => void }) {
  const [monthStart, setMonthStart] = useState<MonthStart | null>(null);
  const [period, setPeriod] = useState<Period | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const [s, p] = await Promise.all([api.getAppSettings(), api.getPeriod()]);
    if (s.ok) setMonthStart(s.data.monthStart);
    else setError(s.error.message);
    if (p.ok) setPeriod(p.data);
  }, [api]);
  useEffect(() => {
    void load().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [load]);

  const elegir = async (value: MonthStart) => {
    setError(null);
    setSaving(true);
    try {
      const r = await api.putAppSettings({ monthStart: value });
      if (!r.ok) setError(r.error.message);
      else {
        await load();
        onChanged?.();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const nota = period ? periodNote(period) : null;
  return (
    <ConTinta>
      {(tx) => (
        <View style={styles.bloque}>
          <Text style={tx.etiqueta}>El mes empieza</Text>
          <View style={styles.opciones}>
            {OPCIONES.map((o) => (
              <Pildora
                key={o.value}
                escribe
                label={o.label}
                disabled={saving || monthStart === null}
                elegida={monthStart === o.value}
                onPress={() => void elegir(o.value)}
              />
            ))}
          </View>
          {period && <Text style={tx.sub}>Ahora: {periodLabel(period)}</Text>}
          {nota && <Text style={tx.pie}>{nota}.</Text>}
          {error && <Text style={tx.sub}>{error}</Text>}
        </View>
      )}
    </ConTinta>
  );
}

/** El chip del mes de Inicio: «Noviembre · 30 oct – 27 nov». Abre la hoja «El mes empieza». */
export function ChipMes({
  label,
  api,
  onChanged,
}: {
  label: string;
  api: MesApi;
  onChanged: () => void;
}) {
  const [abierta, setAbierta] = useState(false);
  const tx = texto(useTema());
  return (
    <>
      <Tocable
        onPress={() => setAbierta(true)}
        accessibilityLabel={`${label}. Cambiar cuándo empieza el mes`}
        alto={28}
        style={styles.chip}
      >
        <Text style={tx.boton}>{label}</Text>
      </Tocable>
      {abierta && (
        <Hoja titulo="El mes empieza" onClose={() => setAbierta(false)} contenido="periodo">
          <MesEmpieza api={api} onChanged={onChanged} />
        </Hoja>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  bloque: { gap: 8 },
  opciones: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  chip: { alignSelf: "flex-start", minHeight: 28, justifyContent: "center", paddingVertical: 4 },
});
