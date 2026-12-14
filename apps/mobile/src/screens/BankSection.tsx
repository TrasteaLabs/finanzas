/**
 * «Bancos» en Ajustes del móvil (fase 4e; encargo 021): las conexiones con su estado, asociar las
 * cuentas que llegan sin pareja, añadir cualquier banco de la lista de Enable Banking con un
 * buscador, y sincronizar. Dar de alta una cuenta nueva se hace en la web (necesita su saldo).
 */
import {
  buscarBancos,
  conexionesDe,
  nombreConexion,
  PANEL_ENABLE_BANKING,
  TEXTOS_BANCOS,
} from "@finanzas/panel";
import {
  type AccountSummary,
  BANK_COUNTRIES,
  type BankAspsp,
  type BankConnection,
} from "@finanzas/schema/api";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Linking, StyleSheet, TextInput, View } from "react-native";
import { type BankController, type BankState, canAct, initialBankState } from "../bank/controller";
import { createDeviceBankController } from "../bank/device";
import { daysLeftAt, neverConnected } from "../bank/logic";
import {
  Banda,
  Cristal,
  campo,
  Esqueleto,
  FilaDato,
  Pildora,
  Texto as Text,
  texto,
  useTema,
} from "../cristal";
import { formatSince } from "../sync/notices";

const noopSubscribe = () => () => {};
/** Cuántos bancos se ven a la vez: el resto, escribiendo. */
const MAX_VISIBLES = 8;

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

function statusLine(connection: BankConnection) {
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
  const [anadiendo, setAnadiendo] = useState(false);

  const { status } = state;
  const actionable = canAct(state);

  return (
    <Cristal titulo="Tus bancos">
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
        <Text style={tx.sub}>
          El servidor no tiene Enable Banking configurado. Los movimientos entran subiendo el
          extracto desde la web.
        </Text>
      )}
      {status?.configured && status.connections.length === 0 && status.authorizing.length === 0 && (
        <Text style={tx.sub}>Aún no hay ningún banco conectado.</Text>
      )}
      {status?.authorizing.map((a) => (
        <Text key={`${a.name}-${a.since}`} style={tx.sub}>
          Autorización en marcha con {a.name}. Cuando vuelvas del banco, pulsa «Actualizar».
        </Text>
      ))}

      {status?.connections.map((connection) => (
        <View key={connection.aspsp} style={[styles.card, { borderColor: t.c.line }]}>
          <Text style={tx.fuerte}>{nombreConexion(connection)}</Text>
          <Text style={tx.cuerpo}>{statusLine(connection)}</Text>
          {connection.accounts.length > 0 && (
            <Text style={tx.sub}>
              {connection.accounts
                .map((a) => (a.ibanLast4 ? `${a.name} (···${a.ibanLast4})` : a.name))
                .join(", ")}
            </Text>
          )}
          {connection.lastSyncAt !== null && (
            <Text style={tx.pie}>
              Última sincronización {connection.lastSyncOk === false ? "fallida" : "buena"}:{" "}
              {formatSince(Date.parse(connection.lastSyncAt), Date.now())}
            </Text>
          )}
          {connection.unlinkedAccounts.map((a) => (
            <SinPareja
              key={a.ref}
              aspsp={connection.aspsp}
              cuenta={a}
              status={status}
              controller={controller}
              actionable={actionable}
            />
          ))}
          {guideFor === connection.aspsp ? (
            <View style={[styles.guide, { backgroundColor: t.c.chip }]}>
              <Text style={tx.fuerte}>Antes de empezar</Text>
              <Text style={tx.cuerpo}>
                Te pedirá el usuario y la contraseña de {connection.name}. Luego aprueba el aviso en
                la app del banco y vuelve aquí.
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
                label="Renovar"
                accessibilityLabel={`Renovar ${nombreConexion(connection)}`}
              />
            </View>
          )}
        </View>
      ))}

      {status?.configured &&
        (anadiendo ? (
          <AnadirBanco
            controller={controller}
            conexiones={status.connections}
            actionable={actionable}
            onClose={() => setAnadiendo(false)}
          />
        ) : (
          <View style={styles.buttons}>
            <Pildora
              icono="add"
              disabled={!actionable}
              onPress={() => setAnadiendo(true)}
              label="Añadir un banco"
            />
          </View>
        ))}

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

/** Una cuenta del banco sin pareja: se asocia a una del libro que aún no tenga banco. */
function SinPareja({
  aspsp,
  cuenta,
  status,
  controller,
  actionable,
}: {
  aspsp: string;
  cuenta: BankConnection["unlinkedAccounts"][number];
  status: NonNullable<BankState["status"]>;
  controller: BankController | null;
  actionable: boolean;
}) {
  const t = useTema();
  const tx = texto(t);
  const [abierta, setAbierta] = useState(false);
  const [cuentas, setCuentas] = useState<AccountSummary[] | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const nombre = cuenta.name ?? "Cuenta sin nombre";
  const linked = new Set(status.connections.flatMap((c) => c.accounts.map((a) => a.accountId)));

  useEffect(() => {
    if (!abierta || cuentas !== null || !controller) return;
    void controller.listAccounts().then((r) => {
      if (r.ok) setCuentas(r.data.accounts);
      else setFallo(r.error.message);
    });
  }, [abierta, cuentas, controller]);

  const libres = (cuentas ?? []).filter((a) => a.imported && !linked.has(a.id));
  return (
    <View style={[styles.sinPareja, { borderTopColor: t.c.line }]}>
      <Text style={tx.cuerpo} numberOfLines={2}>
        {nombre}
        {cuenta.ibanLast4 ? ` (···${cuenta.ibanLast4})` : ""}
      </Text>
      <Text style={tx.pie}>{TEXTOS_BANCOS.sinPareja}</Text>
      {abierta ? (
        <View style={styles.elegir}>
          {cuentas === null && !fallo && <Esqueleto alto={14} />}
          {fallo && <Text style={tx.sub}>{fallo}</Text>}
          {cuentas !== null && libres.length === 0 && (
            <Text style={tx.sub}>No queda ninguna cuenta libre.</Text>
          )}
          {libres.map((a) => (
            <Pildora
              key={a.id}
              mini
              escribe
              disabled={!actionable}
              label={a.name}
              accessibilityLabel={`Asociar ${nombre} a ${a.name}`}
              onPress={() => {
                setAbierta(false);
                void controller?.link(aspsp, cuenta.ref, a.id);
              }}
            />
          ))}
          <Text style={tx.pie}>
            Para darla de alta como cuenta nueva, en la web: Ajustes → Bancos.
          </Text>
          <Pildora mini label="Cancelar" onPress={() => setAbierta(false)} />
        </View>
      ) : (
        <View style={styles.buttons}>
          <Pildora
            mini
            disabled={!actionable}
            label="Asociar"
            accessibilityLabel={`Asociar ${nombre}`}
            onPress={() => setAbierta(true)}
          />
        </View>
      )}
    </View>
  );
}

/** «Añadir un banco» (021): país, buscador y, al elegir uno, lo que hay que saber antes de ir. */
function AnadirBanco({
  controller,
  conexiones,
  actionable,
  onClose,
}: {
  controller: BankController | null;
  conexiones: readonly BankConnection[];
  actionable: boolean;
  onClose: () => void;
}) {
  const t = useTema();
  const tx = texto(t);
  const [pais, setPais] = useState("ES");
  const [cambiandoPais, setCambiandoPais] = useState(false);
  const [lista, setLista] = useState<{ aspsps: BankAspsp[]; stale: boolean } | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [elegido, setElegido] = useState<BankAspsp | null>(null);
  const [quien, setQuien] = useState("");
  const [intento, setIntento] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: «intento» es el disparador de «Reintentar».
  useEffect(() => {
    if (!controller) return;
    let vivo = true;
    setLista(null);
    setFallo(null);
    void controller.listBanks(pais).then((r) => {
      if (!vivo) return;
      if (r.ok) setLista({ aspsps: r.data.aspsps, stale: r.data.stale });
      else setFallo(r.error.message);
    });
    return () => {
      vivo = false;
    };
  }, [controller, pais, intento]);

  const nombrePais = BANK_COUNTRIES.find((c) => c.code === pais)?.name ?? pais;
  const encontrados = lista ? buscarBancos(lista.aspsps, q) : [];

  if (elegido) {
    const ya = conexionesDe(conexiones, elegido);
    return (
      <View style={[styles.guide, { backgroundColor: t.c.chip }]}>
        <Text style={tx.fuerte} accessibilityRole="header">
          Conectar {elegido.name}
        </Text>
        {ya.length > 0 && <Text style={tx.cuerpo}>{TEXTOS_BANCOS.yaConectado(ya)}</Text>}
        <Text style={tx.sub}>{TEXTOS_BANCOS.vincular}</Text>
        <Pildora
          mini
          label="Panel de Enable Banking"
          onPress={() => void Linking.openURL(PANEL_ENABLE_BANKING)}
        />
        <Text style={tx.sub}>{TEXTOS_BANCOS.otraPersona}</Text>
        <Text style={tx.etiqueta}>De quién es (opcional)</Text>
        <TextInput
          {...campo(t)}
          value={quien}
          onChangeText={setQuien}
          maxLength={40}
          placeholder="Por ejemplo, «mía» o «de casa»"
          accessibilityLabel="De quién es (opcional)"
        />
        <View style={styles.buttons}>
          <Pildora
            variante="prim"
            escribe
            disabled={!actionable}
            label={`Ir a ${elegido.name}`}
            onPress={() => {
              const label = quien.trim();
              void controller?.connectNew({
                name: elegido.name,
                country: elegido.country,
                ...(label === "" ? {} : { label }),
              });
              onClose();
            }}
          />
          <Pildora label="Atrás" onPress={() => setElegido(null)} />
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.guide, { backgroundColor: t.c.chip }]}>
      <Text style={tx.fuerte} accessibilityRole="header">
        Añadir un banco
      </Text>
      <Text style={tx.sub}>{TEXTOS_BANCOS.noEsta}</Text>
      <View style={styles.buttons}>
        <Pildora
          mini
          label={`País: ${nombrePais}`}
          accessibilityLabel={`País: ${nombrePais}. Cambiar`}
          onPress={() => setCambiandoPais(!cambiandoPais)}
        />
      </View>
      {cambiandoPais && (
        <View style={styles.buttons}>
          {BANK_COUNTRIES.map((c) => (
            <Pildora
              key={c.code}
              mini
              elegida={c.code === pais}
              label={c.name}
              onPress={() => {
                setPais(c.code);
                setCambiandoPais(false);
              }}
            />
          ))}
        </View>
      )}
      <TextInput
        {...campo(t)}
        value={q}
        onChangeText={setQ}
        placeholder="Buscar banco"
        accessibilityLabel="Buscar banco"
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
      />
      {fallo && (
        <View style={styles.buttons}>
          <Text style={tx.sub}>{fallo}</Text>
          <Pildora
            mini
            icono="refresh"
            label="Reintentar"
            onPress={() => setIntento(intento + 1)}
          />
        </View>
      )}
      {!lista && !fallo && <Esqueleto alto={14} />}
      {lista && (
        <>
          {lista.stale && (
            <Text style={tx.pie}>Enable Banking no contesta: es la lista guardada.</Text>
          )}
          <Text style={tx.pie} accessibilityLiveRegion="polite">
            {encontrados.length === 0
              ? "Ningún banco con ese nombre."
              : encontrados.length === 1
                ? "1 banco."
                : `${encontrados.length} bancos.`}
            {encontrados.length > MAX_VISIBLES
              ? ` Se ven ${MAX_VISIBLES}: escribe para acotar.`
              : ""}
          </Text>
          {encontrados.slice(0, MAX_VISIBLES).map((b) => (
            <FilaDato
              key={b.name}
              icono="account_balance"
              nombre={b.name}
              {...(b.beta ? { sub: "En pruebas" } : {})}
              lineas={2}
              onPress={() => setElegido(b)}
            />
          ))}
        </>
      )}
      <View style={styles.buttons}>
        <Pildora label="Cancelar" onPress={onClose} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  cargando: { gap: 8 },
  card: { borderWidth: 1, borderRadius: 18, padding: 12, gap: 4 },
  guide: { borderRadius: 12, padding: 10, gap: 6, marginTop: 6 },
  buttons: { flexDirection: "row", gap: 8, flexWrap: "wrap", marginVertical: 4 },
  sinPareja: { borderTopWidth: 1, paddingTop: 6, marginTop: 4, gap: 2 },
  elegir: { gap: 6, marginTop: 4 },
});
