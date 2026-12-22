/**
 * Avisos y resumen en Inicio del móvil (encargo 008, P4; 013): la burbuja de la cabecera y su hoja
 * nativa con la fila de «Por decidir», todos los avisos, la banda del permiso de notificaciones y, debajo,
 * «Tu semana».
 *
 * El servidor decide qué avisa y cuándo; el móvil solo enseña y confirma «Entendido». No guarda
 * nada de avisos (R2): lo que ve viene del panel y de `GET /api/alerts`. Los textos son los de
 * `@finanzas/panel` (los mismos que la web) y nada se entiende solo por color: el nivel va con
 * palabra e icono (H16). Las tintas de las hojas se calculan dentro de ellas (cada pieza llama a
 * `useTema()` bajo la hoja, que pone el tema oscuro).
 */
import {
  ALERT_TEXTS,
  alertsBubble,
  alertTarget,
  alertText,
  formatCents,
  type IconName,
  nothingToSee,
  shortDate,
  spoken,
  weekLines,
} from "@finanzas/panel";
import type {
  AlertsResponse,
  AlertView,
  PanelAlerts,
  RecomputeResult,
  WeekSummary,
} from "@finanzas/schema";
import {
  type ComponentRef,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { AccessibilityInfo, AppState, findNodeHandle, StyleSheet, View } from "react-native";
import {
  Aviso,
  Esqueleto,
  Hoja,
  Icono,
  Pildora,
  RADIO,
  Texto as Text,
  Tocable,
  texto,
  useTema,
} from "../../cristal";
import { type AlertDestination, alertDestination, type HomeTarget } from "../../home/sections";
import type { Result } from "../../http";
import { useSinServidor } from "../../sinServidor/conexion";

/** Lo que el móvil le pide al servidor sobre avisos (`createPanelClient` lo cumple). */
export interface AlertsApi {
  getAlerts: () => Promise<Result<AlertsResponse>>;
  dismissAlert: (id: number) => Promise<Result<AlertView>>;
  undismissAlert: (id: number) => Promise<Result<AlertView>>;
  recomputeAlerts: () => Promise<Result<RecomputeResult>>;
}

type Problem = "error" | "offline";
type Ir = (target: Exclude<HomeTarget, { kind: "retry" }>) => void;

const problemOf = (r: { ok: false; error: { kind: string } }): Problem =>
  r.error.kind === "OFFLINE" ? "offline" : "error";

/** `HH:MM` de Madrid de una marca de tiempo ISO (la hora de la última revisión). */
function madridTime(iso: string | null): string | null {
  if (iso === null) return null;
  return new Intl.DateTimeFormat("es-ES", {
    timeZone: "Europe/Madrid",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

// ---------------------------------------------------------------------------------------------
// Permiso de notificaciones
// ---------------------------------------------------------------------------------------------

/** El permiso tal como está en Android. */
export interface Permiso {
  granted: boolean;
  /** Si Android todavía deja preguntar; si no, solo queda abrir sus ajustes. */
  canAskAgain: boolean;
}

export type PermisoEstado = "granted" | "ask" | "settings" | "unknown";

/** Los tres casos de la banda (y «aún no se sabe», en el que no sale nada). */
export function permissionState(p: Permiso | null): PermisoEstado {
  if (p === null) return "unknown";
  if (p.granted) return "granted";
  return p.canAskAgain ? "ask" : "settings";
}

/**
 * El permiso, vuelto a leer al abrir la pantalla y al volver de los ajustes de Android; `activar`
 * lo pide y `ajustes` abre los de Android.
 */
export function usePermiso(deps: {
  leer: () => Promise<Permiso>;
  pedir: () => Promise<unknown>;
  abrirAjustes: () => void;
}) {
  const { leer, pedir, abrirAjustes } = deps;
  const [permiso, setPermiso] = useState<Permiso | null>(null);
  const releer = useCallback(() => {
    void leer()
      .then(setPermiso)
      .catch(() => undefined);
  }, [leer]);
  useEffect(releer, [releer]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") releer();
    });
    return () => sub.remove();
  }, [releer]);
  const activar = useCallback(() => {
    void pedir()
      .catch(() => undefined)
      .then(releer);
  }, [pedir, releer]);
  return { permiso, activar, ajustes: abrirAjustes };
}

/** La banda de la tarjeta cuando las notificaciones están apagadas (H12). */
export function BandaPermiso({
  estado,
  onActivar,
  onAjustes,
}: {
  estado: PermisoEstado;
  onActivar: () => void;
  onAjustes: () => void;
}) {
  const t = useTema();
  const tx = texto(t);
  if (estado === "granted" || estado === "unknown") return null;
  const frase = estado === "ask" ? ALERT_TEXTS.permission.off : ALERT_TEXTS.permission.blocked;
  return (
    <View style={[styles.banda, { backgroundColor: t.c.chip }]}>
      <View style={styles.bandaFila}>
        <Icono name="notifications" color={t.c.ink} />
        <Text style={[tx.cuerpo, styles.flexible]} accessibilityLabel={spoken(frase)}>
          {frase}
        </Text>
      </View>
      <Pildora
        mini
        variante="prim"
        label={
          estado === "ask" ? ALERT_TEXTS.permission.enable : ALERT_TEXTS.permission.openSettings
        }
        onPress={estado === "ask" ? onActivar : onAjustes}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Estado compartido por las dos tarjetas y las hojas
// ---------------------------------------------------------------------------------------------

export interface Avisos {
  list: AlertView[];
  count: number;
  allOff: boolean;
  lastRunAt: string | null;
  week: WeekSummary | null;
  problem: Problem | null;
  data: AlertsResponse | null;
  undo: AlertView | null;
  /** La hoja de la burbuja está abierta. */
  abierta: boolean;
  /** Avisos importantes abiertos: el número de la campana. */
  important: number;
  tituloRef: Ref<ComponentRef<typeof View>>;
  dismiss: (view: AlertView) => void;
  undismiss: () => void;
  retry: () => void;
  openList: () => void;
  close: () => void;
  closeUndo: () => void;
  go: (view: AlertView) => void;
  /** Lleva el foco del lector de pantalla al título de la tarjeta (tras tocar una notificación). */
  focus: () => void;
}

/**
 * `alerts` es lo que trae el panel; en cuanto se toca algo, la lista se vuelve a pedir al
 * servidor (`GET /api/alerts`). Sin `alerts` (panel viejo), todo queda vacío y las tarjetas no salen.
 */
export function useAvisos({
  alerts,
  api,
  ir,
  onFicha,
  onMes,
}: {
  alerts: PanelAlerts | null;
  api: AlertsApi;
  ir: Ir;
  onFicha: (loanId: string) => void;
  /** Abre el detalle de un mes (los avisos de gasto, 023). */
  onMes: (mes: string) => void;
}): Avisos {
  const [data, setData] = useState<AlertsResponse | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [undo, setUndo] = useState<AlertView | null>(null);
  const [abierta, setAbierta] = useState(false);
  const tituloRef = useRef<ComponentRef<typeof View>>(null);
  /** El «Entendido» que no se pudo guardar: «Reintentar» lo repite. */
  const pendiente = useRef<AlertView | null>(null);

  const refresh = useCallback(async () => {
    const r = await api.getAlerts();
    if (r.ok) {
      setData(r.data);
      setProblem(null);
    } else setProblem(problemOf(r));
  }, [api]);

  // Si Inicio vuelve a pedir el panel (al volver a la app o al tirar), la lista que ya se había
  // pedido aparte también se pone al día: si no, taparía lo nuevo.
  const pedida = useRef(false);
  pedida.current = data !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo reacciona a un panel nuevo.
  useEffect(() => {
    if (pedida.current) void refresh().catch(() => undefined);
  }, [alerts]);

  const dismiss = (view: AlertView) => {
    void (async () => {
      const r = await api.dismissAlert(view.id);
      if (!r.ok) {
        pendiente.current = view;
        setProblem(problemOf(r));
        return;
      }
      pendiente.current = null;
      setUndo(view);
      // Ya descartado: se quita de lo que se ve aunque falle volver a pedir la lista.
      setData((prev) => ({
        open: (prev?.open ?? alerts?.top ?? []).filter((a) => a.id !== view.id),
        recent: prev?.recent ?? [],
        importantCount: Math.max(
          0,
          (prev?.importantCount ?? alerts?.importantCount ?? 0) -
            (view.level === "IMPORTANT" ? 1 : 0),
        ),
        lastRunAt: prev?.lastRunAt ?? alerts?.lastRunAt ?? null,
        allOff: prev?.allOff ?? alerts?.allOff ?? false,
      }));
      await refresh();
    })();
  };

  const undismiss = () => {
    const view = undo;
    setUndo(null);
    if (!view) return;
    void (async () => {
      const r = await api.undismissAlert(view.id);
      if (!r.ok) {
        setProblem(problemOf(r));
        return;
      }
      await refresh();
    })();
  };

  /** Sin conexión basta volver a pedir; si falló el cálculo, se recalcula antes. */
  const retry = () => {
    void (async () => {
      // Si lo que falló fue un «Entendido», se repite ese en vez de recalcular.
      if (pendiente.current) {
        dismiss(pendiente.current);
        return;
      }
      if (problem === "error") {
        const r = await api.recomputeAlerts();
        if (!r.ok) {
          setProblem(problemOf(r));
          return;
        }
      }
      await refresh();
    })();
  };

  const go = (view: AlertView) => {
    const d: AlertDestination = alertDestination(alertTarget(view));
    if (d.kind === "loan") onFicha(d.loanId);
    else if (d.kind === "mes") {
      setAbierta(false);
      onMes(d.mes);
    } else if (d.kind === "tab") ir({ kind: "tab", tab: d.tab });
    else ir({ kind: "web", path: d.path });
  };

  const focus = () => {
    try {
      const nodo = tituloRef.current ? findNodeHandle(tituloRef.current) : null;
      if (nodo) AccessibilityInfo.setAccessibilityFocus(nodo);
    } catch {
      // Sin foco accesible (o en un entorno sin él): no pasa nada.
    }
  };

  return {
    list: data ? data.open : (alerts?.top ?? []),
    count: data ? data.open.length : (alerts?.openCount ?? 0),
    allOff: data ? data.allOff : (alerts?.allOff ?? false),
    lastRunAt: data ? data.lastRunAt : (alerts?.lastRunAt ?? null),
    important: data ? data.importantCount : (alerts?.importantCount ?? 0),
    week: alerts?.week ?? null,
    problem,
    data,
    undo,
    abierta,
    tituloRef,
    dismiss,
    undismiss,
    retry,
    openList: () => {
      setAbierta(true);
      void refresh();
    },
    close: () => setAbierta(false),
    closeUndo: () => setUndo(null),
    go,
    focus,
  };
}

// ---------------------------------------------------------------------------------------------
// Piezas
// ---------------------------------------------------------------------------------------------

const LEVEL_ICON: Record<"IMPORTANT" | "INFO" | "RESOLVED", IconName> = {
  IMPORTANT: "priority_high",
  INFO: "info",
  RESOLVED: "check",
};

/** «Importante» (relleno invertido), «Informativo» (contorno) o «Resuelto» (borde discontinuo). */
export function ChipNivel({ view }: { view: AlertView }) {
  const t = useTema();
  const tx = texto(t);
  const kind = view.state === "OPEN" ? view.level : "RESOLVED";
  const color = kind === "IMPORTANT" ? t.c.primaryInk : t.c.ink;
  return (
    <View
      style={[
        styles.chip,
        kind === "IMPORTANT"
          ? { backgroundColor: t.c.primary }
          : {
              borderWidth: 1,
              borderColor: t.c.ink2,
              borderStyle: kind === "RESOLVED" ? "dashed" : "solid",
            },
      ]}
    >
      <Icono name={LEVEL_ICON[kind]} color={color} size={14} />
      <Text style={[tx.etiqueta, { color }]}>{alertText(view).level}</Text>
    </View>
  );
}

/** Un aviso: toda la fila lleva a su pantalla y «Entendido» es un botón aparte (48 dp). */
export function FilaAviso({
  view,
  compacta,
  onIr,
  onEntendido,
}: {
  view: AlertView;
  /** En la tarjeta el detalle se recorta a 2 líneas; en la lista va entero. */
  compacta: boolean;
  onIr: (view: AlertView) => void;
  onEntendido: (view: AlertView) => void;
}) {
  const t = useTema();
  const tx = texto(t);
  const txt = alertText(view);
  const sinServidor = useSinServidor();
  return (
    <View style={styles.fila}>
      <Tocable
        onPress={() => onIr(view)}
        accessibilityLabel={spoken(txt.label)}
        style={[styles.ir, { borderRadius: RADIO.fila }]}
      >
        <ChipNivel view={view} />
        <Text style={tx.fuerte}>{txt.title}</Text>
        <Text style={tx.sub} {...(compacta ? { numberOfLines: 2 } : {})}>
          {txt.detail}
        </Text>
      </Tocable>
      {view.state === "OPEN" && (
        <Tocable
          fondo
          disabled={sinServidor}
          onPress={() => onEntendido(view)}
          accessibilityLabel={spoken(`${ALERT_TEXTS.understood}: ${txt.title}`)}
          style={[styles.entendido, { backgroundColor: t.c.chip }]}
        >
          <Text style={tx.boton}>{ALERT_TEXTS.understood}</Text>
        </Tocable>
      )}
    </View>
  );
}

function Problema({ kind, onRetry }: { kind: Problem; onRetry: () => void }) {
  const t = useTema();
  const tx = texto(t);
  const frase = kind === "offline" ? ALERT_TEXTS.offline : ALERT_TEXTS.error;
  return (
    <View style={[styles.banda, { backgroundColor: t.c.chip }]} accessibilityRole="alert">
      <View style={styles.bandaFila}>
        <Icono name={kind === "offline" ? "cloud_off" : "warning"} color={t.c.ink} />
        <Text style={[tx.cuerpo, styles.flexible]}>{frase}</Text>
      </View>
      <Pildora mini variante="prim" icono="refresh" label={ALERT_TEXTS.retry} onPress={onRetry} />
    </View>
  );
}

function Titulo({
  children,
  refTitulo,
}: {
  children: string;
  refTitulo?: Ref<ComponentRef<typeof View>>;
}) {
  const tx = texto(useTema());
  return (
    <View
      ref={refTitulo}
      accessible
      accessibilityRole="header"
      accessibilityLabel={spoken(children)}
    >
      <Text style={tx.titulo}>{children}</Text>
    </View>
  );
}

/** La comparación con la media de las 4 semanas anteriores, con las mismas palabras que el resumen. */
function reference(w: WeekSummary["facts"]): string | null {
  if (w.avg4Cents === null || w.avg4Cents <= 0) return null;
  const diff = Math.round(((w.spentCents - w.avg4Cents) * 100) / w.avg4Cents);
  return diff === 0
    ? "como la media de las 4 anteriores"
    : `un ${Math.abs(diff)} % ${diff > 0 ? "más" : "menos"} que la media de las 4 anteriores`;
}

const span = (w: WeekSummary["facts"]) =>
  `del ${shortDate(w.weekStart)} al ${shortDate(w.weekEnd)}`;

/**
 * La burbuja de avisos de la cabecera de Inicio (013): la campana con el número de avisos
 * importantes (sin avisos, la campana sola). Tocarla abre la hoja con todos los avisos, la fila de
 * «Por decidir» si hay algo y «Tu semana». Lleva la referencia del foco (tras tocar una notificación).
 */
export function BurbujaAvisos({ av, reviewPending }: { av: Avisos; reviewPending: number }) {
  const t = useTema();
  const tx = texto(t);
  const b = alertsBubble(av.important, reviewPending);
  return (
    <View ref={av.tituloRef} collapsable={false} testID="burbuja-avisos">
      <Tocable
        onPress={av.openList}
        accessibilityLabel={b.label}
        alto={44}
        ancho={44}
        style={[styles.burbuja, { backgroundColor: t.c.chip }]}
      >
        <Icono name="notifications" color={t.c.ink} filled={b.count > 0} size={22} />
      </Tocable>
      {/* Fuera del botón (que recorta su ripple): el número sobresale del círculo sin cortarse. */}
      {b.count > 0 && (
        <View pointerEvents="none" style={[styles.insignia, { backgroundColor: t.c.primary }]}>
          <Text style={[tx.insignia, { color: t.c.primaryInk }]}>
            {b.count > 99 ? "99+" : b.count}
          </Text>
        </View>
      )}
    </View>
  );
}

function Lista({ items, av }: { items: AlertView[]; av: Avisos }) {
  return (
    <View style={styles.lista}>
      {items.map((a) => (
        <FilaAviso key={a.id} view={a} compacta={false} onIr={av.go} onEntendido={av.dismiss} />
      ))}
    </View>
  );
}

function Seccion({ titulo, children }: { titulo: string; children: ReactNode }) {
  const tx = texto(useTema());
  return (
    <View style={styles.seccion}>
      <Text style={tx.fuerte} accessibilityRole="header">
        {titulo}
      </Text>
      {children}
    </View>
  );
}

function Resueltos({ items, av }: { items: AlertView[]; av: Avisos }) {
  const [plegado, setPlegado] = useState(true);
  const tx = texto(useTema());
  return (
    <View style={styles.seccion}>
      <Tocable
        onPress={() => setPlegado((p) => !p)}
        accessibilityLabel={spoken(`${ALERT_TEXTS.resolvedWeek}, ${items.length}`)}
        accessibilityState={{ expanded: !plegado }}
        style={styles.plegable}
      >
        <Text style={tx.fuerte}>
          {ALERT_TEXTS.resolvedWeek} · {items.length}
        </Text>
      </Tocable>
      {!plegado && <Lista items={items} av={av} />}
    </View>
  );
}

/** Lo que la hoja necesita de fuera: lo que hay por decidir y el permiso de notificaciones. */
export interface HojaAvisosProps {
  av: Avisos;
  reviewPending: number;
  onRevision: () => void;
  permiso: PermisoEstado;
  onActivar: () => void;
  onAjustes: () => void;
}

/** La hoja de la burbuja: la fila de «Por decidir», los avisos y, debajo, «Tu semana». */
function HojaAvisos(p: HojaAvisosProps) {
  return (
    <Hoja
      titulo={ALERT_TEXTS.title}
      onClose={p.av.close}
      pie={
        p.av.undo ? (
          <Aviso
            enHoja
            texto={ALERT_TEXTS.dismissed}
            onClose={p.av.closeUndo}
            accion={{ label: ALERT_TEXTS.undo, onPress: p.av.undismiss }}
          />
        ) : undefined
      }
    >
      <ContenidoAvisos {...p} />
    </Hoja>
  );
}

/** Dentro de la hoja: `useTema()` aquí da las tintas oscuras de la hoja (no las de fuera). */
function ContenidoAvisos({
  av,
  reviewPending,
  onRevision,
  permiso,
  onActivar,
  onAjustes,
}: HojaAvisosProps) {
  const t = useTema();
  const tx = texto(t);
  const review = alertsBubble(av.important, reviewPending).review;
  const important = av.list.filter((a) => a.level === "IMPORTANT");
  const calm = av.list.filter((a) => a.level === "INFO");
  return (
    <View style={styles.hoja}>
      {review && (
        <View testID="fila-revision">
          <Tocable
            onPress={onRevision}
            accessibilityLabel={spoken(`${review.text} Revisar`)}
            style={[styles.revision, { backgroundColor: t.c.chip }]}
          >
            <Icono name="fact_check" color={t.c.ink} />
            <Text style={[tx.cuerpo, styles.flexible]}>{review.text}</Text>
            <Text style={tx.fuerte}>Revisar</Text>
          </Tocable>
        </View>
      )}
      {av.problem !== null && <Problema kind={av.problem} onRetry={av.retry} />}
      <BandaPermiso estado={permiso} onActivar={onActivar} onAjustes={onAjustes} />
      {av.allOff ? (
        <Text style={tx.sub}>{ALERT_TEXTS.allOff}</Text>
      ) : av.data === null && av.problem === null ? (
        <Esqueleto alto={72} />
      ) : av.list.length === 0 ? (
        <View style={styles.vacio}>
          <Icono name="check" color={t.c.ink} size={22} />
          <View style={styles.flexible}>
            <Text style={tx.fuerte}>{ALERT_TEXTS.nothing}</Text>
            <Text style={tx.sub}>{nothingToSee(madridTime(av.lastRunAt))}</Text>
          </View>
        </View>
      ) : (
        <>
          {important.length > 0 && (
            <Seccion titulo={ALERT_TEXTS.important}>
              <Lista items={important} av={av} />
            </Seccion>
          )}
          {calm.length > 0 && (
            <Seccion titulo={ALERT_TEXTS.calm}>
              <Lista items={calm} av={av} />
            </Seccion>
          )}
        </>
      )}
      {av.data && av.data.recent.length > 0 && <Resueltos items={av.data.recent} av={av} />}
      <Semana week={av.week} />
    </View>
  );
}

function Linea({ icono, children }: { icono: IconName; children: string }) {
  const t = useTema();
  const tx = texto(t);
  return (
    <View style={styles.linea}>
      <Icono name={icono} color={t.c.ink2} size={18} />
      <Text style={[tx.cuerpo, styles.flexible]}>{children}</Text>
    </View>
  );
}

/**
 * «Tu semana», debajo de los avisos en la misma hoja (013): el gasto con su gráfica (esta semana y
 * la media), lo que ha pasado y lo bueno. Dentro de la hoja: las tintas son las oscuras de la hoja.
 */
function Semana({ week }: { week: WeekSummary | null }) {
  const t = useTema();
  const tx = texto(t);
  if (week === null) {
    return (
      <Seccion titulo={ALERT_TEXTS.week}>
        <Text style={tx.sub}>{ALERT_TEXTS.noWeek}</Text>
      </Seccion>
    );
  }
  const f = week.facts;
  const lines = weekLines(f);
  const good =
    f.good.length > 0 ? lines[lines.length - 1]?.replace(/^Buenas noticias: /, "") : null;
  const happened = lines.slice(1, f.good.length > 0 ? -1 : undefined);
  const ref = reference(f);
  const max = Math.max(f.spentCents, f.avg4Cents ?? 0, 1);
  const bars: { label: string; cents: number; now: boolean }[] = [
    ...(f.avg4Cents !== null ? [{ label: "media de 4", cents: f.avg4Cents, now: false }] : []),
    { label: "esta semana", cents: f.spentCents, now: true },
  ];
  const resumen = `Gastaste ${formatCents(f.spentCents)} ${span(f)}${ref ? `, ${ref}` : ""}${
    f.avg4Cents !== null ? ` (media: ${formatCents(f.avg4Cents)})` : ""
  }.`;
  return (
    <View style={styles.semana} testID="tu-semana">
      <Seccion titulo={ALERT_TEXTS.week}>
        <Text style={tx.pantalla}>{formatCents(f.spentCents)}</Text>
        <Text style={tx.sub}>
          {`gastado ${span(f)}${ref ? ` · ${ref}` : ""}`}
          {f.alertsOpen > 0 && ` · siguen abiertos ${f.alertsOpen} avisos`}
        </Text>
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={spoken(resumen)}
          style={styles.barras}
        >
          {bars.map((b) => (
            <View key={b.label} style={styles.barraFila}>
              <Text style={[tx.pie, styles.barraEt]}>{b.label}</Text>
              <View style={styles.pista}>
                <View
                  style={[
                    styles.barra,
                    {
                      width: `${Math.max(4, Math.round((b.cents / max) * 100))}%`,
                      backgroundColor: b.now ? t.c.primary : t.c.ink2,
                    },
                  ]}
                />
              </View>
            </View>
          ))}
        </View>
      </Seccion>
      {happened.length > 0 && (
        <Seccion titulo="Lo que ha pasado">
          {happened.map((l) => (
            <Linea key={l} icono="info">
              {l}
            </Linea>
          ))}
        </Seccion>
      )}
      {good && (
        <Seccion titulo="Buenas noticias">
          <Linea icono="check">{good}</Linea>
        </Seccion>
      )}
    </View>
  );
}

/** La hoja de la burbuja y el «Entendido… Deshacer», que van al final de Inicio. */
export function HojasAvisos(p: HojaAvisosProps) {
  return (
    <>
      {p.av.abierta && <HojaAvisos {...p} />}
      {p.av.undo && !p.av.abierta && (
        <Aviso
          texto={ALERT_TEXTS.dismissed}
          onClose={p.av.closeUndo}
          accion={{ label: ALERT_TEXTS.undo, onPress: p.av.undismiss }}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  burbuja: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  insignia: {
    position: "absolute",
    top: -2,
    right: -2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  revision: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIO.fila,
  },
  semana: { gap: 16, paddingTop: 8 },
  flexible: { flex: 1 },
  lista: { gap: 12 },
  hoja: { gap: 16, paddingBottom: 24 },
  seccion: { gap: 8 },
  fila: { flexDirection: "row", alignItems: "center", gap: 8 },
  ir: { flex: 1, gap: 4, paddingVertical: 6, minHeight: 48 },
  entendido: {
    minHeight: 48,
    minWidth: 48,
    paddingHorizontal: 14,
    borderRadius: RADIO.pildora,
    alignItems: "center",
    justifyContent: "center",
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 4,
    borderRadius: RADIO.chip,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  banda: { borderRadius: RADIO.fila, padding: 12, gap: 8 },
  bandaFila: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  vacio: { flexDirection: "row", gap: 10, alignItems: "center" },
  acciones: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  plegable: { minHeight: 48, justifyContent: "center", borderRadius: RADIO.fila },
  linea: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  barras: { gap: 8, paddingTop: 4 },
  barraFila: { flexDirection: "row", alignItems: "center", gap: 8 },
  barraEt: { width: 84 },
  pista: { flex: 1, height: 12, borderRadius: 6, overflow: "hidden" },
  barra: { height: 12, borderRadius: 6 },
});
