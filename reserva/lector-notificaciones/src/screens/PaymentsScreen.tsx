import { FlatList, StyleSheet, Text, View } from "react-native";
import type { CapturedNotification } from "../../modules/notification-listener";
import { BARRA_ALTO, Cristal, EstadoCentro, HUECO, Pildora, texto, useTema } from "../cristal";
import type { Overview } from "../useOverview";

type Props = { overview: Overview; onSend: () => void };

function statusOf(item: CapturedNotification): string {
  if (item.sentAt !== null) return "Enviado";
  if (item.sendError !== null) return "Apartado por error";
  return "Sin enviar";
}

function Row({ item }: { item: CapturedNotification }) {
  const t = useTema();
  const tx = texto(t);
  const when = new Date(item.postedAt).toLocaleString("es-ES");
  return (
    <Cristal style={styles.row}>
      <Text style={tx.pie}>
        {when} · {item.package} · {statusOf(item)}
      </Text>
      {item.otpDetected ? (
        <Text style={tx.sub}>Código de un solo uso: texto no guardado</Text>
      ) : (
        <>
          <Text style={tx.fuerte}>{item.title}</Text>
          <Text style={tx.cuerpo}>{item.bigText ?? item.text}</Text>
        </>
      )}
      {item.sendError !== null && (
        <Text
          style={[tx.sub, styles.error, { backgroundColor: t.c.warning, color: t.c.warningInk }]}
        >
          {item.sendError}
        </Text>
      )}
    </Cristal>
  );
}

export function PaymentsScreen({ overview, onSend }: Props) {
  const t = useTema();
  const tx = texto(t);
  if (!overview.captureAvailable) {
    return (
      <EstadoCentro icono="notifications" frase="La captura de pagos solo funciona en Android." />
    );
  }
  const { stats } = overview;
  return (
    <FlatList
      data={overview.recent}
      keyExtractor={(item) => item.localEventId}
      renderItem={({ item }) => <Row item={item} />}
      contentContainerStyle={styles.lista}
      ListHeaderComponent={
        <View style={styles.cabeza}>
          <Text style={tx.pantalla} accessibilityRole="header">
            Pagos capturados
          </Text>
          <Text style={tx.sub}>
            Sin enviar: {stats.pending}
            {stats.failed > 0 ? ` · Apartados: ${stats.failed}` : ""}
          </Text>
          <View style={styles.buttons}>
            <Pildora
              variante="prim"
              icono="sync"
              onPress={onSend}
              disabled={overview.syncing}
              label={overview.syncing ? "Enviando…" : "Enviar ahora"}
            />
          </View>
        </View>
      }
      ListEmptyComponent={<Text style={tx.sub}>Todavía no hay notificaciones.</Text>}
    />
  );
}

const styles = StyleSheet.create({
  lista: { paddingHorizontal: HUECO.pantalla, paddingBottom: BARRA_ALTO + 16, gap: 10 },
  cabeza: { gap: 6, marginBottom: 6 },
  buttons: { flexDirection: "row", gap: 8, flexWrap: "wrap", marginVertical: 6 },
  row: { gap: 4, paddingVertical: 12 },
  error: { alignSelf: "flex-start", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
});
