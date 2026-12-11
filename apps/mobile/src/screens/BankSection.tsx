import { useEffect, useState, useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";
import { type BankController, type BankState, canAct, initialBankState } from "../bank/controller";
import { createDeviceBankController } from "../bank/device";
import { daysLeftAt, neverConnected } from "../bank/logic";
import { Banda, Cristal, Esqueleto, Pildora, Texto as Text, texto, useTema } from "../cristal";
import { formatSince } from "../sync/notices";

const noopSubscribe = () => () => {};

function useBank(onChanged: () => void) {
  const [controller, setController] = useState<BankController | null>(null);

  useEffect(() => {
    let cancelled = false;
    void createDeviceBankController().then((created) => {
      if (cancelled) return;
      setController(created);
      void created.load();
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const state = useSyncExternalStore(
    controller ? controller.subscribe : noopSubscribe,
    controller ? controller.getState : () => initialBankState,
  );
  // Tras conectar, renovar o sincronizar, la banda de arriba se recalcula.
  const [lastFetched, setLastFetched] = useState<number | null>(null);
  useEffect(() => {
    if (state.fetchedAt !== null && state.fetchedAt !== lastFetched && state.phase === "READY") {
      if (lastFetched !== null) onChanged();
      setLastFetched(state.fetchedAt);
    }
  }, [state.fetchedAt, state.phase, lastFetched, onChanged]);
  return { controller, state };
}

function statusLine(connection: NonNullable<BankState["status"]>["connections"][number]) {
  if (neverConnected(connection)) return "Sin conectar.";
  const days = daysLeftAt(connection, Date.now());
  switch (connection.status) {
    case "REVOKED":
      return "Sin conexión: el permiso se retiró desde la app del banco.";
    case "EXPIRED":
      return "Sin conexión: el permiso caducó.";
    case "ERROR":
      return `Conectado, pero la última sincronización falló${connection.lastError ? `: ${connection.lastError}` : "."}`;
    default:
      return days === null
        ? "Conectado."
        : days <= 0
          ? "Conectado. El permiso caduca hoy."
          : `Conectado. El permiso caduca en ${days === 1 ? "1 día" : `${days} días`}.`;
  }
}

export function BankSection({ onChanged }: { onChanged: () => void }) {
  const { controller, state } = useBank(onChanged);
  const t = useTema();
  const tx = texto(t);
  const [guideFor, setGuideFor] = useState<string | null>(null);

  const { status } = state;
  const actionable = canAct(state);

  return (
    <Cristal titulo="Banco">
      {state.phase === "LOADING" && !status && (
        <View style={styles.cargando}>
          <Esqueleto alto={18} ancho="60%" />
          <Esqueleto alto={14} />
        </View>
      )}
      {state.phase === "NOT_CONFIGURED" && !status && (
        <Text style={tx.sub}>Pon antes la dirección del servidor y el token (arriba).</Text>
      )}
      {state.phase === "UNAUTHORIZED" && (
        <Text style={tx.sub}>El servidor no acepta el token: no puedo ver el estado.</Text>
      )}
      {state.phase === "OFFLINE" && (
        <Banda
          tipo="aviso"
          icono="cloud_off"
          texto={`Sin conexión con el servidor.${
            state.fetchedAt !== null
              ? ` Estado de ${formatSince(state.fetchedAt, Date.now())}.`
              : ""
          } No se puede conectar ni sincronizar hasta que vuelva.`}
        />
      )}
      {state.phase === "ERROR" && state.error && (
        <Banda tipo="aviso" icono="error" texto={state.error} />
      )}

      {status && !status.configured && (
        <Text style={tx.sub}>El servidor no tiene Enable Banking configurado.</Text>
      )}

      {status?.connections.map((connection) => {
        const never = neverConnected(connection);
        return (
          <View key={connection.aspsp} style={[styles.card, { borderColor: t.c.line }]}>
            <Text style={tx.fuerte}>{connection.name}</Text>
            <Text style={tx.cuerpo}>{statusLine(connection)}</Text>
            {connection.accounts.length > 0 && (
              <Text style={tx.sub}>
                {connection.accounts.map((a) => `${a.name} (···${a.ibanLast4})`).join(", ")}
              </Text>
            )}
            {connection.lastSyncAt !== null && (
              <Text style={tx.pie}>
                Última sincronización {connection.lastSyncOk === false ? "fallida" : "buena"}:{" "}
                {formatSince(Date.parse(connection.lastSyncAt), Date.now())}
              </Text>
            )}
            {guideFor === connection.aspsp ? (
              <View style={[styles.guide, { backgroundColor: t.c.chip }]}>
                <Text style={tx.fuerte}>Antes de empezar</Text>
                <Text style={tx.cuerpo}>
                  Te pedirá usuario y contraseña de BBVA. Luego aprueba el aviso en la app de BBVA y
                  vuelve aquí.
                </Text>
                <View style={styles.buttons}>
                  <Pildora
                    variante="prim"
                    escribe
                    disabled={!actionable}
                    onPress={() => {
                      setGuideFor(null);
                      void controller?.connect(connection.aspsp);
                    }}
                    label="Continuar"
                  />
                  <Pildora onPress={() => setGuideFor(null)} label="Cancelar" />
                </View>
              </View>
            ) : (
              <View style={styles.buttons}>
                <Pildora
                  variante="prim"
                  disabled={!actionable}
                  onPress={() => setGuideFor(connection.aspsp)}
                  label={never ? `Conectar ${connection.name}` : "Renovar"}
                />
              </View>
            )}
          </View>
        );
      })}

      <View style={styles.buttons}>
        <Pildora
          icono="sync"
          escribe
          disabled={!actionable || !status?.connections.some((c) => !neverConnected(c))}
          onPress={() => void controller?.sync()}
          label={state.busy ? "Un momento…" : "Sincronizar ahora"}
        />
        <Pildora
          icono="refresh"
          disabled={state.busy || !controller}
          onPress={() => void controller?.load()}
          label="Actualizar"
        />
      </View>

      {state.message && <Text style={[tx.fuerte, { color: t.c.jade }]}>{state.message}</Text>}
      {state.error && state.phase === "READY" && (
        <Banda tipo="aviso" icono="error" texto={state.error} />
      )}
    </Cristal>
  );
}

const styles = StyleSheet.create({
  cargando: { gap: 8 },
  card: { borderWidth: 1, borderRadius: 18, padding: 12, gap: 4 },
  guide: { borderRadius: 12, padding: 10, gap: 6, marginTop: 6 },
  buttons: { flexDirection: "row", gap: 8, flexWrap: "wrap", marginVertical: 4 },
});
