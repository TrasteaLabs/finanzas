import { formatCents } from "@finanzas/panel";
import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import {
  buildCashEvent,
  displayedCashBalance,
  madridDate,
  newUuid,
  previousDay,
} from "../cash/cash";
import {
  cashAvailable,
  enqueueCash,
  failedCount,
  loadCategories,
  loadServerBalance,
  pendingCash,
  type ServerBalance,
  sendNow,
} from "../cash/device";
import type { CashCategory } from "../cash/server";
import {
  BARRA_ALTO,
  Banda,
  Cristal,
  campo,
  EstadoCentro,
  HUECO,
  Pildora,
  texto,
  useTema,
} from "../cristal";

/** «−12,50 €»: el formato de cifras común de Cristal (signo menos tipográfico). */
const euros = formatCents;

export function CashScreen() {
  const t = useTema();
  const tx = texto(t);
  const input = campo(t);
  const [kind, setKind] = useState<"EXPENSE" | "INCOME">("EXPENSE");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [dayChoice, setDayChoice] = useState<"today" | "yesterday" | "other">("today");
  const [otherDate, setOtherDate] = useState("");
  const [categoryId, setCategoryId] = useState<string | undefined>();
  const [categories, setCategories] = useState<CashCategory[]>([]);
  const [server, setServer] = useState<ServerBalance | null>(null);
  const [pending, setPending] = useState(pendingCash());
  const [failed, setFailed] = useState(failedCount());
  const saving = useRef(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  // Estable mientras se rellena el formulario: un reintento no duplica el pago.
  const localEventId = useRef(newUuid());

  const refresh = useCallback(async () => {
    // Primero el saldo del servidor y después lo pendiente: si un envío acaba entre medias, no se cuenta dos veces.
    const balance = await loadServerBalance();
    setServer(balance);
    setPending(pendingCash());
    setFailed(failedCount());
  }, []);

  useEffect(() => {
    void refresh();
    void loadCategories().then(setCategories);
  }, [refresh]);

  const save = async () => {
    if (saving.current) return;
    saving.current = true;
    try {
      await saveOnce();
    } finally {
      saving.current = false;
    }
  };

  const saveOnce = async () => {
    const now = Date.now();
    const date =
      dayChoice === "today"
        ? madridDate(now)
        : dayChoice === "yesterday"
          ? previousDay(madridDate(now))
          : otherDate.trim();
    const result = buildCashEvent({
      localEventId: localEventId.current,
      now,
      kind,
      amount,
      description,
      date,
      ...(categoryId ? { categoryId } : {}),
    });
    if ("error" in result) {
      setMessage({ text: result.error.message, error: true });
      return;
    }
    try {
      enqueueCash(result.event);
    } catch (error) {
      setMessage({
        text: error instanceof Error ? error.message : "No se pudo guardar.",
        error: true,
      });
      return;
    }
    localEventId.current = newUuid();
    setAmount("");
    setDescription("");
    setCategoryId(undefined);
    setDayChoice("today");
    setOtherDate("");
    setPending(pendingCash());
    setMessage({ text: "Guardado. Enviando…", error: false });
    const outcome = await sendNow();
    await refresh();
    setMessage({
      text:
        outcome === "DONE"
          ? "Guardado y enviado al servidor."
          : "Guardado; se enviará cuando haya red.",
      error: false,
    });
  };

  if (!cashAvailable) {
    return (
      <EstadoCentro
        icono="payments"
        frase="El efectivo solo se puede apuntar desde el móvil Android."
      />
    );
  }

  const balance = displayedCashBalance({ serverCents: server?.cents ?? null, pending });
  const shownCategories = categories.filter((c) => c.kind === kind);

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={tx.pantalla} accessibilityRole="header">
        Efectivo
      </Text>
      <Cristal>
        <Text style={tx.sub}>Efectivo</Text>
        {balance.known ? (
          <Text style={[tx.pantalla, styles.balance]}>{euros(balance.cents)}</Text>
        ) : (
          <Text style={[tx.titulo, { color: t.c.ink2 }]}>
            {server?.noAccount ? "Sin cuenta de efectivo en el servidor" : "Saldo sin conocer"}
          </Text>
        )}
        {server?.stale && balance.known && (
          <Text style={tx.pie}>Último saldo conocido (sin conexión con el servidor)</Text>
        )}
        {balance.pendingCount > 0 && (
          <Text style={tx.pie}>
            {balance.known ? "Incluye" : "Hay"} {balance.pendingCount} sin enviar (
            {euros(balance.known ? pending.cents : balance.pendingCents)})
          </Text>
        )}
      </Cristal>

      <Cristal>
        <View style={styles.row}>
          <Pildora
            elegida={kind === "EXPENSE"}
            onPress={() => {
              setKind("EXPENSE");
              setCategoryId(undefined);
            }}
            label="Gasto"
          />
          <Pildora
            elegida={kind === "INCOME"}
            onPress={() => {
              setKind("INCOME");
              setCategoryId(undefined);
            }}
            label="Entrada"
          />
        </View>

        <TextInput
          {...input}
          style={[input.style, styles.amount]}
          value={amount}
          onChangeText={setAmount}
          placeholder="Importe (12,50)"
          keyboardType="decimal-pad"
          accessibilityLabel="Importe"
        />
        <TextInput
          {...input}
          value={description}
          onChangeText={setDescription}
          placeholder="Comercio o concepto"
          maxLength={200}
          accessibilityLabel="Comercio o concepto"
        />

        <Text style={tx.etiqueta}>Día</Text>
        <View style={styles.row}>
          <Pildora
            elegida={dayChoice === "today"}
            onPress={() => setDayChoice("today")}
            label="Hoy"
          />
          <Pildora
            elegida={dayChoice === "yesterday"}
            onPress={() => setDayChoice("yesterday")}
            label="Ayer"
          />
          <Pildora
            elegida={dayChoice === "other"}
            onPress={() => setDayChoice("other")}
            label="Otro"
          />
        </View>
        {dayChoice === "other" && (
          <TextInput
            {...input}
            value={otherDate}
            onChangeText={setOtherDate}
            placeholder="AAAA-MM-DD"
            accessibilityLabel="Fecha"
          />
        )}

        <Text style={tx.etiqueta}>Categoría (opcional)</Text>
        {shownCategories.length === 0 ? (
          <Text style={tx.sub}>Sin lista de categorías todavía: se guardará sin categoría.</Text>
        ) : (
          <View style={styles.wrap}>
            {shownCategories.map((c) => (
              <Pildora
                key={c.id}
                mini
                elegida={categoryId === c.id}
                onPress={() => setCategoryId(categoryId === c.id ? undefined : c.id)}
                label={c.name}
              />
            ))}
          </View>
        )}
      </Cristal>

      {failed > 0 && (
        <Banda
          tipo="aviso"
          texto={`Hay ${failed} pagos apartados por error de envío (no cuentan en este saldo). Revísalos en Pagos.`}
        />
      )}
      {message &&
        (message.error ? (
          <Banda tipo="aviso" icono="error" texto={message.text} />
        ) : (
          <Text style={[tx.fuerte, { color: t.c.jade }]} accessibilityLiveRegion="polite">
            {message.text}
          </Text>
        ))}
      <Pildora
        variante="prim"
        icono="check"
        onPress={() => void save()}
        style={styles.save}
        label="Guardar"
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: HUECO.pantalla, paddingBottom: BARRA_ALTO + 16, gap: 12 },
  balance: { fontVariant: ["tabular-nums"] },
  row: { flexDirection: "row", gap: 8 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  amount: { fontSize: 24 },
  save: { minHeight: 52 },
});
