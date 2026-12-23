import { type EntradaAjustesId, GRUPOS_AJUSTES, SELLO, versionTexto } from "@finanzas/panel";
import { type ComponentRef, type ReactNode, useEffect, useRef, useState } from "react";
import {
  Alert,
  BackHandler,
  Linking,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  View,
} from "react-native";
import {
  BARRA_ALTO,
  BarraSuperior,
  Cristal,
  campo,
  FilaDato,
  HUECO,
  type IconoName,
  Pildora,
  Texto as Text,
  texto,
  useTema,
  useTituloFuera,
} from "../cristal";
import { notificationPermission, requestNotificationPermission, settingsStore } from "../device";
import { CuentaComunAjustes, type PlanApi } from "../home/CuentaComun";
import { type MesApi, MesEmpieza } from "../home/Periodo";
import type { PaginaAjustes } from "../home/sections";
import { TechoAjuste, type TechoApi } from "../home/Techo";
import { usePrivacy } from "../privacy";
import { useAlTocarSuPestana, useAlVolverALaApp } from "../refresco";
import { useConexion } from "../sinServidor/conexion";
import { connectionState, maskToken, normalizeBaseUrl, testConnection } from "../sync/connection";
import { permissionState } from "./alerts/AlertsCards";
import { BankSection } from "./BankSection";

/** Las entradas del móvil: las de la web y, al final, la conexión con el servidor. */
export type EntradaMovil = EntradaAjustesId | "servidor";

/** El estado de cada entrada, en una línea (lo que no se sabe, no sale). */
export type EstadosAjustes = Partial<Record<EntradaMovil, string>>;

type Props = {
  onChanged: () => void;
  periodo?: MesApi;
  techo?: TechoApi;
  plan?: PlanApi;
  /** Abre una pantalla de la web del PC (Cuentas, Importar, Categorías, el asistente). */
  abrirWeb?: (path: string) => void;
  /** Los estados que hay que pedir al servidor (cuentas y bancos). */
  cargarEstados?: () => Promise<EstadosAjustes>;
  /** La página con la que se abre (Bancos, desde una banda o una notificación; 023). */
  abrir?: PaginaAjustes;
  /** Se ha vuelto a la portada: la próxima vez ya no se abre esa página sola. */
  onPortada?: () => void;
};

/** Lo que vive en la web del PC y se abre allí desde la portada (021, como en la web). */
export const EN_LA_WEB: Partial<Record<EntradaAjustesId, string>> = {
  cuentas: "#/ajustes/cuentas",
  importar: "#/importar",

  categorias: "#/categorias",
  asistente: "#/ajustes/asistente",
};

/** La entrada que solo tiene el móvil, al final de «La app». */
const SERVIDOR = {
  id: "servidor" as const,
  titulo: "Servidor",
  icono: "settings" as IconoName,
  texto: "La dirección y el token para hablar con tu servidor.",
};

/** La portada, como en la web (mismo orden y mismos nombres), con el servidor al final. */
export const GRUPOS_MOVIL = GRUPOS_AJUSTES.map((g, i, todos) => ({
  titulo: g.titulo,
  entradas: [
    ...g.entradas.map((e) => ({ ...e, icono: e.icono as IconoName })),
    ...(i === todos.length - 1 ? [SERVIDOR] : []),
  ],
}));

const TITULO: Record<EntradaMovil, string> = Object.fromEntries(
  GRUPOS_MOVIL.flatMap((g) => g.entradas.map((e) => [e.id, e.titulo])),
) as Record<EntradaMovil, string>;

/**
 * Ajustes del móvil (021): la portada con las mismas entradas que la web, cada una con su estado.
 * Lo que vive en el PC se abre en la web; lo demás, en su página aquí, con «Volver a Ajustes» (y
 * el botón atrás de Android).
 */
export function SettingsScreen({
  onChanged,
  periodo,
  techo,
  plan,
  abrirWeb,
  cargarEstados,
  abrir: inicial,
  onPortada,
}: Props) {
  const privacidad = usePrivacy();
  const t = useTema();
  const tx = texto(t);
  const input = campo(t);
  const [serverUrl, setServerUrl] = useState("");
  const [token, setToken] = useState("");
  const [savedToken, setSavedToken] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [permiso, setPermiso] = useState<{ granted: boolean; canAskAgain: boolean } | null>(null);
  const { fuera, alDesplazar } = useTituloFuera();
  const [abierta, setAbierta] = useState<EntradaMovil | null>(inicial ?? null);
  useEffect(() => {
    if (abierta === null) onPortada?.();
  }, [abierta, onPortada]);
  const [remotos, setRemotos] = useState<EstadosAjustes>({});
  /** Cómo está de verdad la conexión con el servidor; sin saberlo todavía, no se dice (023). */
  const [servidor, setServidor] = useState<string | null>(null);
  const { offline } = useConexion();
  /** Sube al volver a la app: los estados de la portada se piden otra vez. */
  const [vez, setVez] = useState(0);
  useAlVolverALaApp(() => setVez((v) => v + 1));
  const lista = useRef<ComponentRef<typeof ScrollView>>(null);
  useAlTocarSuPestana(() => {
    setAbierta(null);
    lista.current?.scrollTo({ y: 0 });
  });

  // Al enseñar la portada (también al volver de una página, p. ej. tras guardar el servidor).
  // biome-ignore lint/correctness/useExhaustiveDependencies: `vez` y `offline` hacen que se repita.
  useEffect(() => {
    if (abierta !== null) return;
    let vivo = true;
    void cargarEstados?.()
      .then((e) => vivo && setRemotos(e))
      .catch(() => undefined);
    void settingsStore
      .load()
      .then(async (s) =>
        s.token
          ? connectionState(await testConnection({ baseUrl: s.serverUrl, token: s.token, fetch }))
          : "Sin token guardado",
      )
      .then((e) => vivo && setServidor(e))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [cargarEstados, abierta, vez, offline]);

  useEffect(() => {
    if (abierta === null) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setAbierta(null);
      return true;
    });
    return () => sub.remove();
  }, [abierta]);

  useEffect(() => {
    void settingsStore.load().then((s) => {
      setServerUrl(s.serverUrl);
      setSavedToken(s.token);
    });
    void notificationPermission()
      .then(setPermiso)
      .catch(() => undefined);
  }, []);

  const save = async () => {
    const baseUrl = normalizeBaseUrl(serverUrl);
    if (!baseUrl) {
      Alert.alert("Dirección no válida", "Escribe algo como https://mi-pc.tu-red.ts.net");
      return false;
    }
    const nextToken = token.trim() || savedToken;
    await settingsStore.save({ serverUrl: baseUrl, token: nextToken });
    setServerUrl(baseUrl);
    setSavedToken(nextToken);
    setToken("");
    onChanged();
    return true;
  };

  const test = async () => {
    setTesting(true);
    setResult(null);
    const outcome = await testConnection({
      baseUrl: serverUrl,
      token: token.trim() || savedToken,
      fetch,
    });
    setTesting(false);
    setResult(outcome.ok ? "Conectado. Todo en orden." : outcome.message);
  };

  const notificaciones =
    permiso === null
      ? undefined
      : `Notificaciones ${permissionState(permiso) === "granted" ? "activadas" : "apagadas"}`;
  const estados: EstadosAjustes = {
    ...remotos,

    ...(notificaciones === undefined ? {} : { avisos: notificaciones }),
    ...(servidor === null ? {} : { servidor }),
  };
  const hayPlan = Boolean(periodo || techo || plan);

  const abrir = (id: EntradaMovil) => {
    const web = id === "servidor" ? undefined : EN_LA_WEB[id];
    if (web) abrirWeb?.(web);
    else setAbierta(id);
  };

  const portada = (
    <>
      <Text style={tx.pantalla} accessibilityRole="header">
        Ajustes
      </Text>
      {GRUPOS_MOVIL.map((g) => {
        const entradas = g.entradas.filter((e) => {
          if (e.id === "plan") return hayPlan;
          if (e.id !== "servidor" && EN_LA_WEB[e.id]) return Boolean(abrirWeb);
          return true;
        });
        if (entradas.length === 0) return null;
        return (
          <View key={g.titulo} style={styles.zona}>
            <Text style={[tx.titulo, styles.zonaT]} accessibilityRole="header">
              {g.titulo}
            </Text>
            <Cristal>
              {entradas.map((e) =>
                // El modo privado no tiene página: fila con su interruptor (024).
                e.id === "privacidad" ? (
                  <View key={e.id} style={styles.conInterruptor}>
                    <View style={styles.flex}>
                      <FilaDato icono={e.icono} nombre={e.titulo} sub={e.texto} lineasSub={2} />
                    </View>
                    <Switch
                      accessibilityLabel={e.titulo}
                      value={privacidad.hidden}
                      onValueChange={privacidad.toggle}
                      trackColor={{ false: t.c.chip, true: t.c.primary }}
                      thumbColor={privacidad.hidden ? t.c.primaryInk : t.c.ink2}
                    />
                  </View>
                ) : (
                  <FilaDato
                    key={e.id}
                    icono={e.icono}
                    nombre={e.titulo}
                    sub={estados[e.id] ?? e.texto}
                    lineasSub={2}
                    onPress={() => abrir(e.id)}
                  />
                ),
              )}
            </Cristal>
          </View>
        );
      })}
      {/* Acerca de (016): la versión y el sello, al pie de Ajustes. */}
      <View style={styles.acerca} accessible accessibilityLabel={`${versionTexto()}. ${SELLO}`}>
        <Text style={tx.pie}>{versionTexto()}</Text>
        <Text style={tx.pie}>{SELLO}</Text>
      </View>
    </>
  );

  const pagina = (id: EntradaMovil): ReactNode => {
    switch (id) {
      case "bancos":
        return <BankSection onChanged={onChanged} />;
      case "plan":
        return (
          <>
            {periodo && (
              <Cristal titulo="El mes empieza">
                <MesEmpieza api={periodo} onChanged={onChanged} />
              </Cristal>
            )}
            {techo && (
              <Cristal titulo="Techo de gasto del mes">
                <TechoAjuste api={techo} onChanged={onChanged} />
              </Cristal>
            )}
            {plan && <CuentaComunAjustes api={plan} />}
          </>
        );
      case "avisos":
        return (
          <Cristal titulo="Notificaciones">
            <Text style={tx.sub}>
              La app avisa con una notificación cuando hay algo que mirar (un recibo que no llega,
              un cargo que sube, el resumen del lunes) y cuando la conexión con el banco está a
              punto de caducar.
            </Text>
            {permiso !== null && (
              <Text
                style={tx.fuerte}
                accessibilityLabel={`Notificaciones: ${permissionState(permiso) === "granted" ? "activadas" : "apagadas"}`}
              >
                Notificaciones: {permissionState(permiso) === "granted" ? "activadas" : "apagadas"}
              </Text>
            )}
            {permissionState(permiso) === "ask" && (
              <View style={styles.buttons}>
                <Pildora
                  onPress={() =>
                    void requestNotificationPermission()
                      .then(() => notificationPermission())
                      .then(setPermiso)
                  }
                  label="Activar notificaciones"
                />
              </View>
            )}
            {permissionState(permiso) === "settings" && (
              <View style={styles.buttons}>
                <Pildora
                  onPress={() => void Linking.openSettings().catch(() => undefined)}
                  label="Abrir ajustes de Android"
                />
              </View>
            )}
            <Text style={tx.pie}>Qué te aviso y cuándo se cambia en Ajustes de la web.</Text>
            {abrirWeb && (
              <View style={styles.buttons}>
                <Pildora label="Abrir en la web" onPress={() => abrirWeb("#/ajustes/avisos")} />
              </View>
            )}
          </Cristal>
        );
      case "servidor":
        return (
          <Cristal>
            <Text style={tx.etiqueta}>Dirección (la de Tailscale)</Text>
            <TextInput
              {...input}
              value={serverUrl}
              onChangeText={setServerUrl}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder="https://mi-pc.tu-red.ts.net"
            />
            <Text style={tx.etiqueta}>
              Token {savedToken ? `(guardado: ${maskToken(savedToken)})` : "(sin guardar)"}
            </Text>
            <TextInput
              {...input}
              value={token}
              onChangeText={setToken}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              placeholder={savedToken ? "Déjalo vacío para conservar el actual" : "Pega el token"}
            />
            <View style={styles.buttons}>
              <Pildora variante="prim" onPress={() => void save()} label="Guardar" />
              <Pildora
                onPress={() => void test()}
                disabled={testing}
                label={testing ? "Probando…" : "Probar conexión"}
              />
            </View>
            {result !== null && <Text style={tx.fuerte}>{result}</Text>}
          </Cristal>
        );
      default:
        return null;
    }
  };

  return (
    <View style={styles.flex}>
      <ScrollView
        ref={lista}
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        onScroll={alDesplazar}
        scrollEventThrottle={16}
      >
        {abierta === null ? (
          portada
        ) : (
          <>
            <View style={styles.cabeza}>
              <Pildora label="Volver a Ajustes" onPress={() => setAbierta(null)} />
              <Text style={tx.pantalla} accessibilityRole="header">
                {TITULO[abierta]}
              </Text>
            </View>
            {pagina(abierta)}
          </>
        )}
      </ScrollView>
      <BarraSuperior titulo={abierta === null ? "Ajustes" : TITULO[abierta]} visible={fuera} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  conInterruptor: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  container: {
    paddingHorizontal: HUECO.pantalla,
    paddingBottom: BARRA_ALTO + 16,
    gap: HUECO.entre,
  },
  buttons: { flexDirection: "row", gap: 8, flexWrap: "wrap", marginVertical: 4 },
  zona: { gap: HUECO.entre },
  zonaT: { marginTop: 8 },
  acerca: { marginTop: 16 },
  cabeza: { gap: 8, alignItems: "flex-start" },
});
