import {
  estadoBancos,
  estadoCuentas,
  fadeThrough,
  homeLabel,
  PESTANA_MS,
  textoSinConexion,
} from "@finanzas/panel";
import * as Notifications from "expo-notifications";
import { StatusBar } from "expo-status-bar";
import * as WebBrowser from "expo-web-browser";
import { Fragment, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  Animated,
  AppState,
  BackHandler,
  Easing,
  Linking,
  Platform,
  StyleSheet,
  useColorScheme,
  View,
} from "react-native";
import FinanceWidgets from "./modules/finance-widgets";
import { opensAlertsCard } from "./src/alerts/notify";
import { createBankClient } from "./src/bank/client";
import { opensBanks } from "./src/bank/logic";
import {
  Banda,
  BarraPestanas,
  DesenfoqueContext,
  EjeX,
  Escena,
  type IconoName,
  Pildora,
  TemaContext,
  tema,
  useDesenfoque,
  useSinAnimaciones,
} from "./src/cristal";
import { notificationPermission, requestNotificationPermission, settingsStore } from "./src/device";
import type { PlanApi } from "./src/home/CuentaComun";
import { createPanelClient, toHomeInput } from "./src/home/client";
import { lastSeen } from "./src/home/lastSeen";
import type { MesApi } from "./src/home/Periodo";
import { movimientosCon } from "./src/home/sections";
import { tabsWith } from "./src/navigation";
import {
  abrirFicha,
  apuntar,
  atras,
  cerrarFicha,
  irA,
  type MesAbierto,
  type MovimientosAbiertos,
  PASEO,
  type Paseo,
  tocarPestana,
} from "./src/paseo";
import { BotonOjo, PrivacyProvider, usePrivacy } from "./src/privacy";
import { ToqueContext } from "./src/refresco";
import { type BillsApi, BillsScreen } from "./src/screens/BillsScreen";
import { EntriesScreen, type MovimientosApi } from "./src/screens/EntriesScreen";
import { HomeScreen, type HomeScreenProps } from "./src/screens/HomeScreen";
import { LoanScreen } from "./src/screens/LoanScreen";

import { type EstadosAjustes, SettingsScreen } from "./src/screens/SettingsScreen";
import { WorthScreen } from "./src/screens/WorthScreen";
import { cajaMovil, usarAlmacen } from "./src/sinServidor/caja";
import { conexion, useConexion, vigilarCon } from "./src/sinServidor/conexion";
import { almacenFichero } from "./src/sinServidor/fichero";
import { normalizeBaseUrl } from "./src/sync/connection";
import { type Notice, noticePage } from "./src/sync/notices";
import { useOverview } from "./src/useOverview";
import { syncWidgets } from "./src/widgets";

/** Avisos de la app: lo del banco y lo que pide actuar, en la banda amarilla; lo demás, en cristal. */
const BANDAS: Record<Notice["level"], { tipo: "aviso" | "cristal"; icono: IconoName }> = {
  info: { tipo: "cristal", icono: "info" },
  warning: { tipo: "aviso", icono: "warning" },
  error: { tipo: "aviso", icono: "error" },
};

// Sin servidor (019): las últimas respuestas se guardan en un fichero privado de la app.
usarAlmacen(almacenFichero);

/** El cliente del servidor con la dirección y el token de Ajustes, y la caja de últimas respuestas. */
async function cliente() {
  const settings = await settingsStore.load();
  return createPanelClient({
    baseUrl: settings.serverUrl,
    token: settings.token,
    fetch,
    caja: () => cajaMovil(settings.serverUrl, settings.token),
  });
}

/** Sin conexión, cada 15 s, al volver a la app y con «Reintentar»: ¿contesta ya el servidor? */
async function comprobarServidor(): Promise<void> {
  const base = normalizeBaseUrl((await settingsStore.load()).serverUrl);
  if (!base) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`${base}/health`, { signal: controller.signal });
    if (res.ok) conexion.enLinea();
  } catch {
    // Sigue sin contestar.
  } finally {
    clearTimeout(timer);
  }
}
vigilarCon(comprobarServidor);

/** Pide el panel con la dirección y el token de Ajustes. */
const cargarPanel: HomeScreenProps["cargar"] = async () =>
  toHomeInput(await (await cliente()).loadPanel());

/** «El mes empieza» (encargo 010, P2): el ajuste y el periodo, con la dirección y el token de Ajustes. */
const periodoApi: MesApi = {
  getAppSettings: async () => (await cliente()).getAppSettings(),
  putAppSettings: async (body) => (await cliente()).putAppSettings(body),
  getPeriod: async (month) => (await cliente()).getPeriod(month),
};

/** Techo, cuenta común y objetivos (encargo 010, P3): el plan y sus escrituras (nada toca el libro). */
const planApi: PlanApi = {
  getPlan: async () => (await cliente()).getPlan(),
  putAppSettings: async (body) => (await cliente()).putAppSettings(body),
  createGoal: async (body) => (await cliente()).createGoal(body),
  patchGoal: async (id, body) => (await cliente()).patchGoal(id, body),
  deleteGoal: async (id) => (await cliente()).deleteGoal(id),
  restoreGoal: async (id) => (await cliente()).restoreGoal(id),
  saveToGoal: async (id, cents) => (await cliente()).saveToGoal(id, cents),
  releaseFromGoal: async (id, cents) => (await cliente()).releaseFromGoal(id, cents),
};

/** Patrimonio (encargo 006): Tengo, Debo y el neto. */
const cargarPatrimonio = async () => (await cliente()).getNetWorth();
const cargarCuentas = async () => (await cliente()).getAccounts();

/** Los estados de la portada de Ajustes (021): cuentas y bancos. Lo que falle se queda sin estado. */
const cargarEstadosAjustes = async (): Promise<EstadosAjustes> => {
  const settings = await settingsStore.load();
  const banco = createBankClient({ baseUrl: settings.serverUrl, token: settings.token, fetch });
  const [cuentas, bancos] = await Promise.all([banco.accounts(), banco.status()]);
  const estados: EstadosAjustes = {};
  if (cuentas.ok) estados.cuentas = estadoCuentas(cuentas.data.accounts.length);
  if (bancos.ok) {
    estados.bancos = bancos.data.configured
      ? estadoBancos(bancos.data.connections)
      : "Sin configurar en el servidor";
  }
  return estados;
};

/** Recibos (encargo 007): cada llamada pide el cliente con la dirección y el token de Ajustes. */
const billsApi: BillsApi = {
  getBills: async (month) => (await cliente()).getBills(month),
  getBill: async (id) => (await cliente()).getBill(id),
  getBillProposals: async () => (await cliente()).getBillProposals(),
  createBill: async (body) => (await cliente()).createBill(body),
  patchBill: async (id, body) => (await cliente()).patchBill(id, body),
  deleteBill: async (id, dismiss) => (await cliente()).deleteBill(id, dismiss),
  undo: async (id) => (await cliente()).undo(id),
  dismissProposal: async (key, band) => (await cliente()).dismissProposal(key, band),
  undismissProposal: async (key, band) => (await cliente()).undismissProposal(key, band),
  getCategories: async () => (await cliente()).getCategories(),
};

/** Avisos (encargo 008, P4): el cliente de la hoja y las tarjetas, con la dirección y el token de Ajustes. */
const avisosApi: NonNullable<HomeScreenProps["avisos"]>["api"] = {
  getAlerts: async () => (await cliente()).getAlerts(),
  dismissAlert: async (id) => (await cliente()).dismissAlert(id),
  undismissAlert: async (id) => (await cliente()).undismissAlert(id),
  recomputeAlerts: async () => (await cliente()).recomputeAlerts(),
};

/** El permiso de notificaciones: leerlo, pedirlo y, si Android ya no deja, abrir sus ajustes. */
const avisosPermiso: NonNullable<HomeScreenProps["avisos"]>["permiso"] = {
  leer: notificationPermission,
  pedir: requestNotificationPermission,
  abrirAjustes: () => void Linking.openSettings().catch(() => undefined),
};
const AVISOS: NonNullable<HomeScreenProps["avisos"]> = { api: avisosApi, permiso: avisosPermiso };

/** La hoja de un movimiento (015), con la dirección y el token de Ajustes. */
const hojaApi: MovimientosApi["hoja"] = {
  getEntry: async (id) => (await cliente()).getEntry(id),
  getCategories: async () => (await cliente()).getCategories(),
  getMerchantImpact: async (id) => (await cliente()).getMerchantImpact(id),
  patchEntry: async (id, body) => (await cliente()).patchEntry(id, body),
  getRuleImpact: async (id) => (await cliente()).getRuleImpact(id),
  recategorizeRule: async (id, categoryId) => (await cliente()).recategorizeRule(id, categoryId),
  deleteRule: async (id) => (await cliente()).deleteRule(id),
  getRefundCandidates: async (id) => (await cliente()).getRefundCandidates(id),
  createRefund: async (body) => (await cliente()).createRefund(body),
  deleteRefund: async (id) => (await cliente()).deleteRefund(id),
  getTransferCandidates: async (id) => (await cliente()).getTransferCandidates(id),
  markTransfer: async (id, otherEntryId) => (await cliente()).markTransfer(id, otherEntryId),
  unmarkTransfer: async (id) => (await cliente()).unmarkTransfer(id),
  confirmTransfer: async (id) => (await cliente()).confirmTransfer(id),
  rejectTransfer: async (id) => (await cliente()).rejectTransfer(id),
  setExcluded: async (id, excluded) => (await cliente()).setExcluded(id, excluded),
  createBill: async (body) => (await cliente()).createBill(body),
};

/** El detalle del mes (015). */
const detalleApi: NonNullable<HomeScreenProps["detalleApi"]> = {
  getMonth: async (month) => (await cliente()).getMonth(month),
  hoja: hojaApi,
};

/** Movimientos (023): la lista con sus filtros, las cuentas y las categorías. */
const movimientosApi: MovimientosApi = {
  getEntries: async (filters, page) => (await cliente()).getEntries(filters, page),
  getAccounts: cargarCuentas,
  getCategories: async () => (await cliente()).getCategories(),
  hoja: hojaApi,
};

/** Lo que el móvil no tiene (importar) se abre en la web del servidor. */
async function abrirWeb(path: string) {
  const base = normalizeBaseUrl((await settingsStore.load()).serverUrl);
  if (base) await WebBrowser.openBrowserAsync(`${base}/${path}`);
}

/** Lo que vive en la web del PC, desde Ajustes (013). */
function abrirEnWeb(path: string) {
  void abrirWeb(path).catch(() => undefined);
}

/** Al arrancar y al pulsar el ojo, los widgets (Kotlin) se enteran del modo privado. */
function alCambiarPrivado(hidden: boolean) {
  void settingsStore
    .load()
    .then((s) => syncWidgets(Platform.OS === "android" ? FinanceWidgets : null, s, hidden))
    .catch(() => undefined);
}

/** Modo privado (010, P1): lo lee antes de pintar la primera cifra y repinta todo al cambiarlo. */
export default function App() {
  return (
    <PrivacyProvider onChange={alCambiarPrivado}>
      <Contenido />
    </PrivacyProvider>
  );
}

function Contenido() {
  const t = tema(useColorScheme() === "light" ? "light" : "dark");
  /** Qué pestaña se ve, con qué abierto y a dónde vuelve «Atrás» (023). */
  const [paseo, setPaseo] = useState<Paseo>(PASEO);
  const { lugar, ficha, vez, toque } = paseo;
  const tab = lugar.tab;
  const [pendientes, setPendientes] = useState(0);
  /** Avisos importantes abiertos: el número neutro sobre «Inicio». */
  const [importantes, setImportantes] = useState(0);
  /** Se ha tocado una notificación de avisos y Inicio aún no ha llevado el foco a su tarjeta. */
  const [foco, setFoco] = useState(false);
  const alFocar = useCallback(() => setFoco(false), []);
  const setFicha = useCallback((id: string) => setPaseo((p) => abrirFicha(p, id)), []);
  const cargarFicha = useCallback(async () => (await cliente()).getLoan(ficha ?? ""), [ficha]);
  const simularFicha = useCallback(
    async (request: Parameters<Awaited<ReturnType<typeof cliente>>["simulateLoan"]>[1]) =>
      (await cliente()).simulateLoan(ficha ?? "", request),
    [ficha],
  );

  const volverDeFicha = useCallback(() => setPaseo(cerrarFicha), []);
  const irAPatrimonio = useCallback(() => setPaseo((p) => irA(p, { tab: "worth" })), []);
  // «Atrás» en Android: lo abierto, de donde se vino y, si no, Inicio; solo desde allí se sale. Se
  // apunta una vez, al arrancar: lo que una pantalla tenga abierto se apunta después y va antes.
  const ultimoPaseo = useRef(paseo);
  ultimoPaseo.current = paseo;
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      const siguiente = atras(ultimoPaseo.current);
      if (siguiente === null) return false;
      setPaseo(siguiente);
      return true;
    });
    return () => sub.remove();
  }, []);
  // Tocar una notificación (con la app abierta, en segundo plano o cerrada) lleva a lo suyo: la de
  // avisos, a su hoja en Inicio; la de caducidad del banco, a Ajustes > Bancos (023).
  useEffect(() => {
    const atendidas = new Set<string>();
    const abrir = (r: Notifications.NotificationResponse | null) => {
      const data = r?.notification.request.content.data;
      const banco = opensBanks(data);
      if (!r || !(banco || opensAlertsCard(data))) return;
      const id = r.notification.request.identifier;
      if (atendidas.has(id)) return;
      atendidas.add(id);
      // Sin esto, cada arranque en frío volvería a ver esta respuesta como «la última».
      void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
      if (banco) {
        setPaseo((p) => irA(p, { tab: "settings", abrir: "bancos" }));
        return;
      }
      setPaseo((p) => (p.lugar.tab === "home" ? cerrarFicha(p) : tocarPestana(p, "home")));
      setFoco(true);
    };
    void Notifications.getLastNotificationResponseAsync()
      .then(abrir)
      .catch(() => undefined);
    const sub = Notifications.addNotificationResponseReceivedListener(abrir);
    return () => sub.remove();
  }, []);
  const ir = useCallback<HomeScreenProps["ir"]>((target) => {
    if (target.kind === "web") {
      void abrirWeb(target.path).catch(() => undefined);
      return;
    }
    const { kind: _, filtros, decidir, ...sitio } = target;
    setPaseo((p) =>
      irA(p, {
        ...sitio,
        movs: { ...(filtros ? { filtros } : {}), ...(decidir ? { decidir } : {}) },
      }),
    );
  }, []);
  // Lo que cada pantalla tiene abierto, para volver a ella igual.
  const apuntarMes = useCallback(
    (mes: MesAbierto | null) => setPaseo((p) => apuntar(p, "home", { mes: mes ?? undefined })),
    [],
  );
  const apuntarMovs = useCallback(
    (movs: MovimientosAbiertos) => setPaseo((p) => apuntar(p, "entries", { movs })),
    [],
  );
  const olvidarPagina = useCallback(
    () => setPaseo((p) => apuntar(p, "settings", { abrir: undefined })),
    [],
  );
  const abrirCuenta = useCallback((id: string) => ir(movimientosCon({ accountId: id })), [ir]);
  const { overview, refresh } = useOverview();
  const bandas = overview.notices;
  // Al abrir y al volver a la app, el número de Movimientos sale de la propia cola.
  useEffect(() => {
    if (overview.pendientes !== null) setPendientes(overview.pendientes);
  }, [overview]);
  const { hidden } = usePrivacy();
  // Sin servidor (019): la banda con la hora de lo que se ve; al volver el servidor, cada pestaña
  // vuelve a pedir lo suyo (se monta de nuevo) y la banda se va sola.
  const estado = useConexion();
  const [vuelta, setVuelta] = useState(0);
  useEffect(
    () =>
      conexion.alVolver(() => {
        setVuelta((v) => v + 1);
        void refresh();
      }),
    [refresh],
  );
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active" && conexion.get().offline) void comprobarServidor();
    });
    return () => sub.remove();
  }, []);
  // Los avisos del banco llevan importes: al cambiar el modo se vuelven a componer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo reacciona al modo.
  useEffect(() => {
    void refresh();
  }, [hidden]);

  return (
    <TemaContext.Provider value={t}>
      <StatusBar style={t.statusBar} />
      <Escena>
        <View style={styles.container}>
          <View style={styles.ojo}>
            <BotonOjo />
          </View>
          {(bandas.length > 0 || estado.offline) && (
            <View style={styles.notices}>
              {estado.offline && (
                <Banda
                  tipo="aviso"
                  icono="cloud_off"
                  texto={textoSinConexion(estado.desde, new Date())}
                >
                  <Pildora
                    mini
                    variante="prim"
                    label="Reintentar"
                    style={styles.reintentar}
                    onPress={() => void comprobarServidor()}
                  />
                </Banda>
              )}
              {bandas.map((notice) => (
                <Banda key={notice.id} texto={notice.text} {...BANDAS[notice.level]}>
                  <Pildora
                    mini
                    label={noticePage(notice.id) === "bancos" ? "Ir a Bancos" : "Ir a Servidor"}
                    style={styles.reintentar}
                    onPress={() =>
                      setPaseo((p) => irA(p, { tab: "settings", abrir: noticePage(notice.id) }))
                    }
                  />
                </Banda>
              ))}
            </View>
          )}
          <Fragment key={`${hidden ? "oculto" : "visible"}-${vuelta}`}>
            {ficha !== null ? (
              <EjeX clave={ficha}>
                <LoanScreen
                  cargar={cargarFicha}
                  simular={simularFicha}
                  onBack={volverDeFicha}
                  onOpenWorth={irAPatrimonio}
                />
              </EjeX>
            ) : (
              <FadeThrough clave={tab}>
                {(mostrada) => {
                  return (
                    <ToqueContext.Provider key={vez} value={toque}>
                      {mostrada === "home" && (
                        <HomeScreen
                          cargar={cargarPanel}
                          ir={ir}
                          saldoVisto={lastSeen}
                          onPendientes={setPendientes}
                          onFicha={setFicha}
                          avisos={AVISOS}
                          detalleApi={detalleApi}
                          recibos={billsApi}
                          {...(lugar.mes ? { mes: lugar.mes } : {})}
                          onMes={apuntarMes}
                          onChanged={() => void refresh()}
                          onImportantes={setImportantes}
                          foco={foco}
                          alFocar={alFocar}
                        />
                      )}
                      {mostrada === "bills" && (
                        <BillsScreen
                          api={billsApi}
                          onFicha={setFicha}
                          {...(lugar.ver ? { ver: lugar.ver } : {})}
                        />
                      )}
                      {mostrada === "worth" && (
                        <WorthScreen
                          cargar={cargarPatrimonio}
                          cargarCuentas={cargarCuentas}
                          onCuenta={abrirCuenta}
                          onFicha={setFicha}
                          {...(lugar.zona ? { zona: lugar.zona } : {})}
                        />
                      )}
                      {mostrada === "settings" && (
                        <SettingsScreen
                          onChanged={() => void refresh()}
                          periodo={periodoApi}
                          techo={planApi}
                          plan={planApi}
                          abrirWeb={abrirEnWeb}
                          cargarEstados={cargarEstadosAjustes}
                          {...(lugar.abrir ? { abrir: lugar.abrir } : {})}
                          onPortada={olvidarPagina}
                        />
                      )}
                      {mostrada === "entries" && (
                        <EntriesScreen
                          api={movimientosApi}
                          {...lugar.movs}
                          pendientes={pendientes}
                          onPendientes={setPendientes}
                          onChanged={() => void refresh()}
                          onEstado={apuntarMovs}
                          abrirWeb={abrirEnWeb}
                        />
                      )}
                    </ToqueContext.Provider>
                  );
                }}
              </FadeThrough>
            )}
          </Fragment>
        </View>
        <BarraPestanas
          pestanas={tabsWith(pendientes).map((p) =>
            // En Inicio el número ya está en la campana de la cabecera (013).
            p.id === "home" && importantes > 0 && tab !== "home"
              ? {
                  ...p,
                  numero: importantes,
                  tono: "neutro" as const,
                  etiqueta: homeLabel(p.label, importantes),
                }
              : p,
          )}
          elegida={tab}
          onChange={(siguiente) => setPaseo((p) => tocarPestana(p, siguiente))}
        />
      </Escena>
    </TemaContext.Provider>
  );
}

/** Hasta aquí (del progreso 0 a 1) se apaga la que sale; desde aquí aparece la que entra. */
const SALE_HASTA = 0.35;
/** Puntos de la tabla: de 0 a 1 de 0,05 en 0,05 (el 0,35, donde cambian las dos mitades, es uno). */
const PUNTOS = Array.from({ length: 21 }, (_, i) => i / 20);
/**
 * Tablas del *fade through* (`fadeThrough` de @finanzas/panel) calculadas una vez: la opacidad es la
 * de la que sale hasta el 35 % y la de la que entra después (una de las dos es 0); la que sale no
 * cambia de tamaño (como en pantallas-de-lado.html), la que entra crece de 0,92 a 1.
 */
const TABLA = {
  u: PUNTOS,
  opacidad: PUNTOS.map((u) => {
    const f = fadeThrough(u);
    return u <= SALE_HASTA ? f.sale : f.entra;
  }),
  escala: PUNTOS.map((u) => (u < SALE_HASTA ? 1 : fadeThrough(u).escala)),
};

/**
 * Cambiar de pestaña es el *fade through* de M3 (D23): 300 ms; la que sale se apaga en el primer 35 %
 * y la que entra aparece entre el 35 y el 100 % creciendo de 0,92 a 1. Solo hay una montada a la vez
 * (la de antes se quita al llegar al 35 %, cuando ya no se ve) y un solo progreso de 0 a 1, lineal,
 * del que salen la opacidad y la escala. Va en su capa mientras dura. Con «Quitar animaciones», un
 * fundido de 150 ms sin escala. Se puede interrumpir con otro toque.
 */
function FadeThrough({
  clave,
  children,
}: {
  clave: string;
  children: (mostrada: string) => ReactNode;
}) {
  const quieta = useSinAnimaciones();
  const blur = useDesenfoque();
  const [mostrada, setMostrada] = useState(clave);
  const [moviendo, setMoviendo] = useState(true);
  const u = useRef(new Animated.Value(SALE_HASTA)).current;
  const total = quieta ? 150 : PESTANA_MS;
  const vez = useRef(0);

  // Una animación del progreso: lineal, por tiempo (el reparto lo hacen las tablas).
  const correr = useCallback(
    (hasta: number, ms: number, fin: () => void) =>
      Animated.timing(u, {
        toValue: hasta,
        duration: ms,
        easing: Easing.linear,
        useNativeDriver: true,
      }).start(({ finished }) => finished && fin()),
    [u],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: solo reacciona a la pestaña pedida.
  useEffect(() => {
    const esta = ++vez.current;
    const entrar = (desde: number) => {
      setMostrada(clave);
      u.setValue(desde);
      correr(1, (1 - desde) * total, () => esta === vez.current && setMoviendo(false));
    };
    setMoviendo(true);
    u.stopAnimation((actual) => {
      if (esta !== vez.current) return;
      // En reposo (1), la que está empieza a apagarse desde 0.
      const v = actual >= 1 ? 0 : actual;
      if (actual >= 1) u.setValue(0);
      if (v >= SALE_HASTA) {
        // La anterior ya casi no se ve (o es la primera vez): se cambia al momento y entra la nueva.
        entrar(SALE_HASTA);
        return;
      }
      correr(
        SALE_HASTA,
        (SALE_HASTA - v) * total,
        () => esta === vez.current && entrar(SALE_HASTA),
      );
    });
  }, [clave]);

  return (
    <Animated.View
      renderToHardwareTextureAndroid={moviendo}
      style={
        moviendo
          ? [
              styles.screen,
              {
                opacity: u.interpolate({ inputRange: TABLA.u, outputRange: TABLA.opacidad }),
                transform: quieta
                  ? []
                  : [{ scale: u.interpolate({ inputRange: TABLA.u, outputRange: TABLA.escala }) }],
              },
            ]
          : styles.screen
      }
    >
      {/* Mientras dura el paso el cristal va sin desenfoque (medido en un móvil Android: con él, el paso pasa del 15 % de fotogramas lentos). */}
      <DesenfoqueContext.Provider value={moviendo ? null : blur}>
        {children(mostrada)}
      </DesenfoqueContext.Provider>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingTop: 48 },
  /** A la derecha deja sitio al ojo (44 px + 8 + 8), que se pinta encima de la primera banda. */
  notices: { paddingLeft: 16, paddingRight: 60, gap: 8, paddingBottom: 8 },
  screen: { flex: 1 },
  /** El ojo, en la esquina de cada pantalla (con la ficha de un préstamo también). */
  ojo: { position: "absolute", top: 48, right: 8, zIndex: 10 },
  /** Debajo de la frase, alineada con ella (el icono mide 24 y deja 10 de hueco). */
  reintentar: { alignSelf: "flex-start", marginLeft: 34 },
});
