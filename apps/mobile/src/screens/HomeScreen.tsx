import {
  type ExplainTarget,
  type Explanation,
  explainBalance,
  explainCard,
  explainNormal,
  explainSpent,
  type HomeInput,
  homeView,
  type ReadyView,
  type SpendingPlace,
  spendingView,
  spoken,
} from "@finanzas/panel";
import type { PanelAlerts } from "@finanzas/schema";
import { type ComponentRef, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import {
  BARRA_ALTO,
  BarraSuperior,
  Cifra,
  Cristal,
  EjeX,
  Esqueleto,
  EstadoCentro,
  GraficaLinea,
  HUECO,
  LineaDatos,
  Pildora,
  RADIO,
  Texto as Text,
  Tocable,
  texto,
  useTema,
  useTituloFuera,
} from "../cristal";
import { CifraTocable, HojaExplica } from "../explica";
import { GastoAno, GastoMes } from "../home/Gasto";
import {
  type HomeAction,
  type HomeTarget,
  homeSections,
  movimientosCon,
  spendingDestination,
  targetOf,
} from "../home/sections";
import type { MesAbierto } from "../paseo";
import { useAlTocarSuPestana, useRefresco } from "../refresco";
import {
  type AlertsApi,
  BurbujaAvisos,
  HojasAvisos,
  type Permiso,
  permissionState,
  useAvisos,
  usePermiso,
} from "./alerts/AlertsCards";
import { type DetalleMesApi, MesScreen } from "./MesScreen";

export interface HomeScreenProps {
  /** Pide el panel al servidor (en la app, `GET /api/panel`; en los tests, lo que diga el test). */
  cargar: () => Promise<HomeInput>;
  /** A dónde lleva un botón que no es «Reintentar»: una pestaña o la web del servidor. */
  ir: (target: Exclude<HomeTarget, { kind: "retry" }>) => void;
  /** El último saldo visto, para que la cifra viaje desde él. */
  saldoVisto?: { load: () => Promise<number | undefined>; save: (cents: number) => void };
  /** Cuántas cosas hay por decidir (el número de la pestaña Movimientos). */
  onPendientes?: (n: number) => void;

  /** Abre la ficha de un préstamo (desde el detalle de una cuota o un aviso). */
  onFicha?: (loanId: string) => void;
  /** Avisos (encargo 008, P4): el cliente y el permiso de notificaciones. */
  avisos?: {
    api: AlertsApi;
    permiso: {
      leer: () => Promise<Permiso>;
      pedir: () => Promise<unknown>;
      abrirAjustes: () => void;
    };
  };
  /** Cuántos avisos importantes siguen abiertos (la insignia de la pestaña Inicio). */
  onImportantes?: (n: number) => void;
  /** El detalle del mes y la hoja de un movimiento (015): el cliente del servidor. */
  detalleApi?: DetalleMesApi;
  /** Se ha corregido un movimiento en el detalle del mes: puede quedar menos por decidir (023). */
  onChanged?: () => void;
  /** El mes con el que se abre, al volver con «Atrás» de los movimientos de una de sus cifras. */
  mes?: MesAbierto;
  /** Qué mes se está viendo encima de Inicio, para poder volver a él (023). */
  onMes?: (mes: MesAbierto | null) => void;
  /** Se ha tocado una notificación: abre la hoja de avisos y lleva allí el foco. */
  foco?: boolean;
  /** Ya se hizo caso del foco. */
  alFocar?: () => void;
  now?: () => Date;
}

/** Sin cliente de avisos (los tests viejos): la burbuja sale con lo que trae el panel y no pide nada. */
const SIN_AVISOS: NonNullable<HomeScreenProps["avisos"]> = {
  api: {
    getAlerts: () => Promise.reject(new Error("sin cliente de avisos")),
    dismissAlert: () => Promise.reject(new Error("sin cliente de avisos")),
    undismissAlert: () => Promise.reject(new Error("sin cliente de avisos")),
    recomputeAlerts: () => Promise.reject(new Error("sin cliente de avisos")),
  },
  permiso: {
    leer: () => Promise.resolve({ granted: true, canAskAgain: true }),
    pedir: () => Promise.resolve(),
    abrirAjustes: () => undefined,
  },
};

/** Sin cliente del detalle (los tests que no lo abren): el mes dice que no llega al servidor. */
const SIN_DETALLE: DetalleMesApi = {
  getMonth: () => Promise.reject(new Error("sin cliente del detalle")),
};

/**
 * Inicio en el móvil (013; 015): de un vistazo, el saldo total, «Gasto de <mes>» con sus tres
 * fichas, la gráfica del año y las cuentas (fichas que se deslizan); los avisos, en la burbuja de la
 * cabecera. Tocar un mes (o la ficha del resto) abre su detalle encima de la pestaña, por el eje X.
 * Sin el gasto del servidor, «cómo va el mes» del 013. Los textos los deciden `homeView` y
 * `spendingView`; el orden, `homeSections`.
 */
export function HomeScreen({
  cargar,
  ir,
  saldoVisto,
  onPendientes,
  onFicha,
  avisos = SIN_AVISOS,
  detalleApi = SIN_DETALLE,
  mes,
  onMes,
  onChanged,
  onImportantes,
  foco = false,
  alFocar,
  now = () => new Date(),
}: HomeScreenProps) {
  const [input, setInput] = useState<HomeInput>({ status: "loading" });
  const [desde, setDesde] = useState<number | undefined>(undefined);
  /** El mes abierto encima de Inicio (`YYYY-MM`), o `null`. */
  const [detalle, abrirDetalle] = useState<string | null>(mes?.mes ?? null);
  /** La categoría con la que se abre ese mes (la ficha Préstamos, 022). */
  const [categoria, setCategoria] = useState<string | null>(mes?.categoria ?? null);
  useEffect(() => {
    if (detalle === null) onMes?.(null);
  }, [detalle, onMes]);
  const setDetalle = useCallback((mes: string | null, cat: string | null = null) => {
    setCategoria(cat);
    abrirDetalle(mes);
  }, []);

  // Solo cuenta la última petición; si `cargar` lanza (los ajustes no se leen), es el estado de error.
  const vez = useRef(0);
  /**
   * Algo se corrigió en el detalle del mes (015): al volver, Inicio pide sus cifras otra vez sin
   * vaciarse. Se apaga solo cuando una petición sale bien; si falla, se reintenta la próxima vez.
   */
  const cambiado = useRef(false);
  // `callado`: sin pasar por «cargando» (al volver del detalle tras corregir algo, 015).
  const pedir = useCallback(
    (callado = false): Promise<void> => {
      const esta = ++vez.current;
      if (!callado) setInput({ status: "loading" });
      return cargar()
        .catch(
          (e: unknown): HomeInput => ({
            status: "error",
            cause: e instanceof Error ? e.message : String(e),
          }),
        )
        .then((r) => {
          // Callado, un fallo no borra el Inicio que ya se veía.
          if (esta !== vez.current) return;
          if (r.status === "ok") cambiado.current = false;
          setInput((antes) => (callado && r.status !== "ok" && antes.status === "ok" ? antes : r));
        });
    },
    [cargar],
  );
  useEffect(() => {
    void pedir();
  }, [pedir]);
  const refresco = useRefresco(() => pedir(true));

  useEffect(() => {
    void saldoVisto?.load().then(setDesde);
  }, [saldoVisto]);

  const panel = input.status === "ok" ? input.panel : null;
  useEffect(() => {
    if (!panel) return;
    onPendientes?.(panel.reviewPendingCount);
    saldoVisto?.save(panel.balance.totalCents);
  }, [panel, onPendientes, saldoVisto]);

  // Avisos (008, P4): lo que trae el panel y, al tocar algo, lo que dice el servidor.
  const alertas = (panel as { alerts?: PanelAlerts | null } | null)?.alerts ?? null;
  const av = useAvisos({
    alerts: alertas,
    api: avisos.api,
    ir,
    onFicha: onFicha ?? (() => undefined),
    onMes: setDetalle,
  });
  const { permiso, activar, ajustes } = usePermiso(avisos.permiso);
  useEffect(() => {
    if (panel) onImportantes?.(av.important);
  }, [panel, av.important, onImportantes]);
  // Tocar una notificación de avisos abre la hoja de la burbuja (antes bajaba a la tarjeta).
  // biome-ignore lint/correctness/useExhaustiveDependencies: `av` cambia cada vez y no debe repetir el foco.
  useEffect(() => {
    if (!foco || !panel) return;
    setDetalle(null);
    if (cambiado.current) void pedir(true);
    const id = setTimeout(() => {
      av.openList();
      av.focus();
      alFocar?.();
    }, 150);
    return () => clearTimeout(id);
  }, [foco, panel, alFocar, setDetalle]);

  const cerrarDetalle = useCallback(() => {
    setDetalle(null);
    if (cambiado.current) void pedir(true);
  }, [pedir, setDetalle]);
  const alCambiar = useCallback(() => {
    cambiado.current = true;
    onChanged?.();
  }, [onChanged]);
  const { fuera, alDesplazar } = useTituloFuera();
  /** La hoja «de dónde sale» de la cifra que se ha tocado (022). */
  const [explica, setExplica] = useState<Explanation | null>(null);
  const lista = useRef<ComponentRef<typeof ScrollView>>(null);
  useAlTocarSuPestana(() => {
    setExplica(null);
    cerrarDetalle();
    lista.current?.scrollTo({ y: 0 });
  });
  const alIrDeParte = (t: ExplainTarget): (() => void) | null => {
    const con = (hacer: () => void) => () => {
      setExplica(null);
      hacer();
    };
    if (t.kind === "month") return con(() => setDetalle(t.month));
    if (t.kind === "category") return con(() => setDetalle(t.month, t.id));
    if (t.kind === "worth") return con(() => ir({ kind: "tab", tab: "worth" }));
    if (t.kind === "account") return con(() => ir(movimientosCon({ accountId: t.id })));
    return null;
  };
  const view = homeView(input, now());
  const datosGasto = panel?.spending;
  const gasto = datosGasto ? spendingView(datosGasto, panel?.period) : null;
  const mesEnCurso = panel?.spending?.month ?? panel?.month ?? null;
  const secciones = homeSections(view, gasto !== null);
  /** Un enlace a Movimientos («Ver en Movimientos», una ficha, una cuenta), en su pestaña (023). */
  const irAMovimientos = (href: string) => {
    const d = targetOf(href);
    if (d.kind !== "retry") ir(d);
  };
  const alFichaGasto = (place: SpendingPlace, entries: string | null) => {
    if (entries !== null) return irAMovimientos(entries);
    const d = spendingDestination(place);
    if (d.kind === "mes") setDetalle(mesEnCurso, d.categoria ?? null);
    else ir(d);
  };
  const titulo = secciones.find((s) => s.kind === "head");
  const pulsar = (a: HomeAction) => {
    if (a.target.kind === "retry") void pedir();
    else ir(a.target);
  };
  const hojas = (
    <HojasAvisos
      av={av}
      reviewPending={panel?.reviewPendingCount ?? 0}
      onRevision={() => {
        av.close();
        ir({ kind: "tab", tab: "entries", decidir: true });
      }}
      permiso={permissionState(permiso)}
      onActivar={activar}
      onAjustes={ajustes}
    />
  );

  if (detalle !== null && view.kind === "ready" && panel) {
    return (
      <View style={styles.flex}>
        <EjeX clave={detalle}>
          <MesScreen
            api={detalleApi}
            mes={detalle}
            categoria={categoria}
            cuenta={(id) => panel.accounts.find((a) => a.accountId === id)?.name ?? id}
            onBack={cerrarDetalle}
            onChanged={alCambiar}
            onMovimientos={irAMovimientos}
            {...(onMes ? { onEstado: onMes } : {})}
          />
        </EjeX>
        {hojas}
      </View>
    );
  }

  return (
    <View style={styles.flex}>
      <ScrollView
        ref={lista}
        refreshControl={refresco}
        contentContainerStyle={styles.lista}
        testID="inicio"
        onScroll={alDesplazar}
        scrollEventThrottle={16}
      >
        {secciones.map((s) => {
          switch (s.kind) {
            case "skeleton":
              return <Cargando key="esq" />;
            case "head":
              return (
                <Cabeza
                  key="cab"
                  monthTitle={s.monthTitle}
                  day={s.day}
                  burbuja={
                    view.kind === "ready" && panel ? (
                      <BurbujaAvisos av={av} reviewPending={panel.reviewPendingCount} />
                    ) : null
                  }
                />
              );
            case "state":
              return (
                <Cristal key="estado">
                  <EstadoCentro icono={s.icon} titulo={s.title} alerta={s.alert}>
                    <Frase texto={s.text} causa={s.cause} />
                    <View style={styles.acciones}>
                      {s.actions.map((a, j) => (
                        <Pildora
                          key={a.label}
                          label={a.label}
                          variante={j === 0 ? "prim" : "sec"}
                          onPress={() => pulsar(a)}
                        />
                      ))}
                    </View>
                  </EstadoCentro>
                </Cristal>
              );
            case "hero":
              return view.kind === "ready" && panel ? (
                <Saldo
                  key="hero"
                  view={view}
                  onExplica={() => setExplica(explainBalance(panel))}
                  {...(desde === undefined ? {} : { desde })}
                />
              ) : null;
            case "card":
              if (view.kind !== "ready" || !panel) return null;
              if (s.card === "gasto")
                return gasto && datosGasto ? (
                  <GastoMes
                    key="gasto"
                    view={gasto}
                    onFicha={alFichaGasto}
                    onExplica={setExplica}
                    explica={{
                      total: explainSpent(datosGasto, panel.period),
                      normal: explainNormal(datosGasto),
                      ficha: (target) => explainCard(datosGasto, target, panel.period),
                    }}
                  />
                ) : null;
              if (s.card === "ano")
                return gasto ? <GastoAno key="ano" view={gasto} onMes={setDetalle} /> : null;
              return s.card === "cuentas" ? (
                <Cuentas
                  key="cuentas"
                  view={view}
                  onCuenta={(accountId) => ir(movimientosCon({ accountId }))}
                />
              ) : (
                <MesCard key="mes" view={view} onPress={() => setDetalle(mesEnCurso)} />
              );
            default:
              return null;
          }
        })}
      </ScrollView>
      <BarraSuperior
        titulo={titulo?.kind === "head" ? titulo.monthTitle : "Inicio"}
        visible={fuera}
      />
      {explica && <HojaExplica e={explica} onIr={alIrDeParte} onClose={() => setExplica(null)} />}
      {hojas}
    </View>
  );
}

function Frase({ texto: frase, causa }: { texto: string; causa: string | null }) {
  const tx = texto(useTema());
  return (
    <Text style={[tx.sub, styles.centrado]}>
      {frase}
      {causa !== null && ` (${causa})`}
    </Text>
  );
}

/** Mes y día a la izquierda; a la derecha, la burbuja de avisos (deja sitio al ojo de la esquina). */
function Cabeza({
  monthTitle,
  day,
  burbuja,
}: {
  monthTitle: string;
  day: string;
  burbuja: ReactNode;
}) {
  const tx = texto(useTema());
  return (
    <View style={styles.cabeza}>
      <View style={styles.flex}>
        <Text style={tx.pantalla} accessibilityRole="header">
          {monthTitle}
        </Text>
        <Text style={tx.sub}>{day}</Text>
      </View>
      {burbuja}
    </View>
  );
}

/** El protagonista (013): el saldo total en cristal con su halo, la línea de datos y 12 meses. */
function Saldo({
  view,
  desde,
  onExplica,
}: {
  view: ReadyView;
  desde?: number;
  onExplica: () => void;
}) {
  const tx = texto(useTema());
  return (
    <Cristal desenfoque halo>
      {/* Un solo elemento para el lector (012): la frase con el valor final y la referencia, no
          los pasos de la cifra que viaja ni sus trozos. */}
      <CifraTocable
        titulo={<Text style={[tx.boton, { color: tx.sub.color }]}>Saldo total</Text>}
        etiqueta={view.balanceSpoken}
        onPress={onExplica}
        style={styles.heroCifra}
        testID="hero-saldo"
      >
        <Cifra cents={view.balanceCents} {...(desde === undefined ? {} : { desde })} />
        <LineaDatos tramos={view.balanceLine} />
      </CifraTocable>
      {view.history.length > 0 && (
        <GraficaLinea puntos={view.history} etiqueta={view.historyLabel} alto={110} />
      )}
    </Cristal>
  );
}

/**
 * Las cuentas (013): una ficha de cristal por cuenta (nombre, de dónde sale el dato y saldo), en
 * una fila que se desliza si no caben. Tocar una ficha lleva a los movimientos de esa cuenta (023),
 * como en la web.
 */
function Cuentas({ view, onCuenta }: { view: ReadyView; onCuenta: (id: string) => void }) {
  const tx = texto(useTema());
  return (
    <View style={styles.zona}>
      <Text style={tx.titulo} accessibilityRole="header">
        Cuentas
      </Text>
      {view.accounts.length === 0 ? (
        <Text style={tx.sub}>Aún no tienes cuentas. Se dan de alta en la web.</Text>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.fichas}
          style={styles.fueraDelBorde}
          testID="fichas-cuentas"
        >
          {view.accounts.map((a) => (
            <Tocable
              key={a.accountId}
              onPress={() => onCuenta(a.accountId)}
              accessibilityLabel={spoken(a.label)}
              style={styles.ficha}
            >
              <Cristal desenfoque style={styles.fichaCristal}>
                {/* Sin «…»: el nombre y el origen pasan a otra línea si no caben. */}
                <Text style={tx.fuerte}>{a.name}</Text>
                <Text style={tx.pie}>{a.sub}</Text>
                <Text style={[tx.titulo, styles.cifra]} numberOfLines={1}>
                  {a.value}
                </Text>
              </Cristal>
            </Tocable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

/**
 * «Cómo va el mes» (013): lo gastado frente a lo normal (cifra y barra con la marca), lo que entra
 * frente a lo que sale y los recibos que quedan. Todo el bloque es un botón que abre el detalle.
 */
function MesCard({ view, onPress }: { view: ReadyView; onPress: () => void }) {
  const t = useTema();
  const tx = texto(t);
  const m = view.month;
  return (
    <Tocable onPress={onPress} accessibilityLabel={spoken(`${m.label} Toca para ver el detalle.`)}>
      <Cristal>
        <View style={styles.mesCab} testID="como-va">
          <Text style={[tx.titulo, styles.flex]}>{m.title}</Text>
          <Text style={tx.pie}>{m.range}</Text>
        </View>
        <Text style={tx.etiqueta}>{m.spent.title}</Text>
        <Text style={tx.pantalla}>{m.spent.value}</Text>
        <View style={[styles.barra, { backgroundColor: t.c.track }]}>
          <View
            style={[
              styles.barraLlena,
              { width: `${Math.min(1, m.spent.part) * 100}%`, backgroundColor: t.c.bar },
            ]}
          />
          {m.spent.mark !== null && (
            <View
              style={[
                styles.marca,
                { left: `${Math.min(1, m.spent.mark) * 100}%`, backgroundColor: t.c.ink },
              ]}
            />
          )}
        </View>
        {m.spent.normal && <Text style={tx.sub}>{m.spent.normal}</Text>}
        <View style={[styles.fila, { borderTopColor: t.c.line }]}>
          <Text style={tx.cuerpo}>{m.io}</Text>
        </View>
        {m.bills && (
          <View style={[styles.fila, { borderTopColor: t.c.line }]}>
            <Text style={tx.cuerpo}>{m.bills}</Text>
          </View>
        )}
        <Text style={[tx.boton, { color: tx.sub.color }]}>Ver el detalle del mes</Text>
      </Cristal>
    </Tocable>
  );
}

/** Esqueletos del tamaño de cada pieza (cifra, gráfica, fichas y el mes), con un latido suave. */
function Cargando() {
  return (
    <View style={styles.cargando} accessibilityLabel="Cargando el panel">
      <Esqueleto alto={28} ancho="50%" />
      <Esqueleto alto={56} ancho="80%" />
      <Esqueleto alto={110} radio={16} />
      <View style={styles.fichas}>
        {[0, 1].map((i) => (
          <Esqueleto key={i} alto={88} ancho={150} radio={RADIO.tarjeta} />
        ))}
      </View>
      <Cristal>
        {[0, 1, 2, 3].map((i) => (
          <Esqueleto key={i} />
        ))}
      </Cristal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  lista: {
    paddingHorizontal: HUECO.pantalla,
    paddingBottom: BARRA_ALTO + 16,
    gap: HUECO.entre,
  },
  cabeza: { flexDirection: "row", alignItems: "center", gap: 8, paddingRight: 52 },
  heroCifra: { gap: 6 },
  acciones: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" },
  centrado: { textAlign: "center", maxWidth: 320 },
  zona: { gap: 10 },
  fueraDelBorde: { marginHorizontal: -HUECO.pantalla },
  fichas: { gap: 10, paddingHorizontal: HUECO.pantalla, flexDirection: "row" },
  ficha: { width: 168, borderRadius: RADIO.tarjeta },
  fichaCristal: { gap: 2, minHeight: 96, flexGrow: 1 },
  cifra: { fontVariant: ["tabular-nums"], marginTop: "auto", paddingTop: 6 },
  mesCab: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  barra: { height: 10, borderRadius: 5, overflow: "hidden", marginTop: 4 },
  barraLlena: { height: 10, borderRadius: 5 },
  marca: { position: "absolute", top: 0, bottom: 0, width: 2, marginLeft: -1 },
  fila: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8 },
  cargando: { gap: HUECO.entre },
});
