import {
  ENTRIES_TEXTS,
  ENTRY_TEXTS,
  type ExplainTarget,
  type Explanation,
  explainMonth,
  explainNormal,
  type MonthCategoryRow,
  type MonthEntryRow,
  monthDetailView,
  monthName,
  monthTitle,
  shortDate,
  spoken,
  YEAR_CHART_TITLE,
} from "@finanzas/panel";
import type { MonthDetailResponse } from "@finanzas/schema/api";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, ScrollView, StyleSheet, View } from "react-native";
import {
  BARRA_ALTO,
  Cristal,
  Esqueleto,
  EstadoCentro,
  GraficaApilada,
  HUECO,
  Pildora,
  RADIO,
  Texto as Text,
  Tocable,
  texto,
  useTema,
} from "../cristal";
import { CifraTocable, HojaExplica } from "../explica";
import type { PanelApi } from "../home/client";
import type { MesAbierto } from "../paseo";
import { useAlVolverALaApp } from "../refresco";
import { HojaMovimiento, type HojaMovimientoApi } from "./mes/HojaMovimiento";

/**
 * Lo que el detalle del mes pide al servidor (en la app, el cliente del panel). Con `hoja`, tocar un
 * movimiento abre su hoja para corregirlo; sin ella, los movimientos solo se leen.
 */
export type DetalleMesApi = Pick<PanelApi, "getMonth"> & { hoja?: HojaMovimientoApi };

type Estado = {
  /** El mes de la última respuesta buena y sus datos. */
  datos: { mes: string; d: MonthDetailResponse } | null;
  error: string | null;
};

/**
 * Pide el mes y lo vuelve a pedir con `recargar`, **sin** pasar por «cargando» si ya había datos de
 * ese mismo mes (Finanzas 007: volver a «cargando» desmonta la pantalla y cierra la hoja abierta).
 * Solo cuenta la última petición.
 */
export function useMes(api: DetalleMesApi, mes: string) {
  const [estado, setEstado] = useState<Estado>({ datos: null, error: null });
  const [vez, setVez] = useState(0);
  const ultima = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `vez` vuelve a pedir el mismo mes.
  useEffect(() => {
    const esta = ++ultima.current;
    setEstado((e) => ({ ...e, error: null }));
    void api
      .getMonth(mes)
      .then((r) =>
        r.ok ? { datos: { mes, d: r.data }, error: null } : { datos: null, error: r.error.message },
      )
      .catch((e: unknown) => ({ datos: null, error: e instanceof Error ? e.message : String(e) }))
      .then((nuevo) => {
        if (esta !== ultima.current) return;
        // Un fallo al volver a pedir no borra lo que ya se veía de ese mes.
        setEstado((previo) =>
          nuevo.datos === null && previo.datos?.mes === mes
            ? { datos: previo.datos, error: nuevo.error }
            : nuevo,
        );
      });
  }, [api, mes, vez]);
  const recargar = useCallback(() => setVez((v) => v + 1), []);
  const datos = estado.datos?.mes === mes ? estado.datos.d : null;
  return { datos, error: estado.error, recargar };
}

/**
 * El detalle del mes en el móvil (015, el `#/mes` de la web del 014): «¿en qué se me ha ido?». El
 * selector de mes (los 12 de la gráfica), la cifra con lo normal (la misma que «Gasto de <mes>» de
 * Inicio), las categorías de mayor a menor con su barra y, al tocar una, se abre en su sitio con sus
 * detalles, comercios y movimientos (lo devuelto, a la vista). Debajo, los 12 meses (024). Entra por el eje X; «Atrás» de
 * Android y «Volver a Inicio» vuelven.
 */
export function MesScreen({
  api,
  mes: inicial,
  categoria = null,
  cuenta = (id) => id,
  onBack,
  onChanged,
  onMovimientos,
  onEstado,
}: {
  api: DetalleMesApi;
  /** `YYYY-MM`. */
  mes: string;
  /** La categoría que llega abierta (la ficha Préstamos de Inicio, 022). */
  categoria?: string | null;
  /** El nombre de una cuenta (los movimientos dicen de cuál son). */
  cuenta?: (id: string) => string;
  onBack: () => void;
  /** Algo cambió en la hoja: quien abrió el mes (Inicio) vuelve a pedir sus cifras al volver. */
  onChanged?: () => void;
  /** Abre Movimientos con un enlace filtrado: los que suman una cifra de aquí (023). */
  onMovimientos?: (href: string) => void;
  /** El mes y la categoría que se ven, para volver a ellos desde sus movimientos (023). */
  onEstado?: (e: MesAbierto) => void;
}) {
  const tx = texto(useTema());
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);
  const [mes, setMes] = useState(inicial);
  const { datos, error, recargar } = useMes(api, mes);
  useAlVolverALaApp(recargar);
  const [abierta, setAbierta] = useState<string | null>(categoria);
  useEffect(() => onEstado?.({ mes, categoria: abierta }), [mes, abierta, onEstado]);
  /** El movimiento con la hoja abierta. */
  const [mov, setMov] = useState<string | null>(null);
  const hoja = api.hoja;
  const abrirMov = hoja ? (id: string) => setMov(id) : undefined;
  const ir = (m: string) => {
    setAbierta(null);
    setMes(m);
  };
  const v = datos ? monthDetailView(datos) : null;
  /** La hoja «de dónde sale» de la cifra del mes o de lo normal (022). */
  const [explica, setExplica] = useState<Explanation | null>(null);
  const alIrDeParte = (t: ExplainTarget): (() => void) | null => {
    if (t.kind !== "month" && t.kind !== "category") return null;
    return () => {
      setExplica(null);
      if (t.month !== mes) ir(t.month);
      if (t.kind === "category") setAbierta(t.id);
    };
  };
  return (
    <ScrollView contentContainerStyle={styles.lista} testID="detalle-mes">
      <View style={styles.cabeza}>
        <Pildora label="Volver a Inicio" onPress={onBack} style={styles.izquierda} />
        <Text style={tx.pantalla} accessibilityRole="header">
          {v?.title ?? `Gasto de ${monthName(mes)}`}
        </Text>
      </View>
      <View style={styles.selector}>
        <Pildora
          label="‹"
          mini
          accessibilityLabel="Mes anterior"
          disabled={!v?.previous}
          onPress={() => v?.previous && ir(v.previous)}
        />
        <Text style={[tx.fuerte, styles.flex, styles.centrado]} accessibilityLiveRegion="polite">
          {monthTitle(mes)} {mes.slice(0, 4)}
        </Text>
        <Pildora
          label="›"
          mini
          accessibilityLabel="Mes siguiente"
          disabled={!v?.next}
          onPress={() => v?.next && ir(v.next)}
        />
      </View>
      {!v && error && (
        <Cristal>
          <EstadoCentro icono="cloud_off" titulo="No he podido leer el mes" alerta>
            <Text style={[tx.sub, styles.centrado]}>No he cambiado nada. ({error})</Text>
            <Pildora label="Reintentar" variante="prim" onPress={recargar} />
          </EstadoCentro>
        </Cristal>
      )}
      {!v && !error && <Cargando />}
      {v && datos && (
        <>
          <View testID="mes-cifra">
            <CifraTocable
              titulo={<Text style={tx.sub}>{v.range}</Text>}
              etiqueta={spoken(`${v.title}, ${v.range}: ${v.total}`)}
              onPress={() => setExplica(explainMonth(datos))}
            >
              <Text style={[tx.pantalla, styles.cifra]} testID="mes-total">
                {v.total}
              </Text>
            </CifraTocable>
            {v.normal && (
              <CifraTocable
                titulo={<Text style={[tx.sub, styles.encoge]}>{v.normal}</Text>}
                etiqueta={spoken(v.normal)}
                onPress={() => setExplica(explainNormal(datos))}
                style={styles.normal}
              />
            )}
            <Enlace texto={v.income} href={v.incomeHref} onIr={onMovimientos} />
          </View>
          {explica && (
            <HojaExplica e={explica} onIr={alIrDeParte} onClose={() => setExplica(null)} />
          )}
          {error && (
            <Text style={tx.pie} accessibilityRole="alert">
              No he podido volver a leer el mes ({error}): lo de abajo es de antes.
            </Text>
          )}
          <Cristal titulo="En qué se ha ido">
            {v.empty !== null ? (
              <Text style={tx.sub}>{v.empty}</Text>
            ) : (
              v.rows.map((r, i) => (
                <Categoria
                  key={r.key}
                  row={r}
                  color={datos.categories[i]?.color ?? null}
                  abierta={abierta === r.key}
                  onToggle={() => setAbierta(abierta === r.key ? null : r.key)}
                  cuenta={cuenta}
                  {...(abrirMov ? { onMov: abrirMov } : {})}
                  onMovimientos={onMovimientos}
                />
              ))
            )}
          </Cristal>
          {v.year && (
            <Cristal titulo={YEAR_CHART_TITLE}>
              {v.year.averageNote && <Text style={tx.pie}>{v.year.averageNote}</Text>}
              <GraficaApilada chart={v.year} mes={mes} onMes={ir} />
            </Cristal>
          )}
          {v.excluded.length > 0 && (
            <Cristal titulo={ENTRY_TEXTS.excludedMark}>
              <Text style={tx.pie}>{ENTRY_TEXTS.excludedList}</Text>
              {v.excluded.map((e) => (
                <Movimiento
                  key={e.id}
                  e={e}
                  cuenta={cuenta}
                  apagado
                  {...(abrirMov ? { onPress: () => abrirMov(e.id) } : {})}
                />
              ))}
            </Cristal>
          )}
        </>
      )}
      {hoja && mov !== null && (
        <HojaMovimiento
          api={hoja}
          entryId={mov}
          cuenta={cuenta}
          onClose={() => setMov(null)}
          onChanged={() => {
            recargar();
            onChanged?.();
          }}
        />
      )}
    </ScrollView>
  );
}

/** Una cifra pequeña que lleva a los movimientos que la forman; sin ellos, solo se lee (023). */
function Enlace({
  texto: frase,
  href,
  onIr,
}: {
  texto: string;
  href: string | null;
  onIr: ((href: string) => void) | undefined;
}) {
  const t = useTema();
  const tx = texto(t);
  if (href === null || !onIr) return <Text style={tx.pie}>{frase}</Text>;
  return (
    <Tocable
      onPress={() => onIr(href)}
      accessibilityRole="link"
      accessibilityLabel={`${frase}. ${ENTRIES_TEXTS.see}`}
      style={styles.enlace}
    >
      <Text style={[tx.sub, styles.subrayado]}>{frase}</Text>
    </Tocable>
  );
}

function Cargando() {
  return (
    <View style={styles.cargando} accessibilityLabel="Leyendo el mes">
      <Esqueleto alto={56} ancho="60%" radio={RADIO.fila} />
      <Cristal>
        {[0, 1, 2, 3].map((i) => (
          <Esqueleto key={i} alto={40} radio={RADIO.fila} />
        ))}
      </Cristal>
    </View>
  );
}

/** Una categoría: su fila con barra y, abierta, sus detalles, comercios y movimientos. */
function Categoria({
  row,
  color,
  abierta,
  onToggle,
  cuenta,
  onMov,
  onMovimientos,
}: {
  row: MonthCategoryRow;
  color: string | null;
  abierta: boolean;
  onToggle: () => void;
  cuenta: (id: string) => string;
  onMov?: (entryId: string) => void;
  onMovimientos: ((href: string) => void) | undefined;
}) {
  const t = useTema();
  const tx = texto(t);
  const relleno = row.categoryId === null ? t.c.ink3 : t.c.bar;
  const pct = (x: number) => `${Math.min(1, Math.max(0, x)) * 100}%` as const;
  return (
    <View style={[styles.categoria, { borderTopColor: t.c.line }]}>
      <Tocable
        onPress={onToggle}
        accessibilityLabel={`${row.name}: ${row.value}, ${row.compare}`}
        accessibilityState={{ expanded: abierta }}
        style={styles.catFila}
      >
        <View style={styles.catCab} testID="mes-categoria">
          <View
            style={[
              styles.punto,
              { backgroundColor: row.categoryId === null ? t.c.ink3 : (color ?? t.c.ink2) },
            ]}
          />
          {/* Sin «…»: un nombre largo pasa a otra línea (015). */}
          <Text style={[tx.cuerpo, styles.flex]}>{row.name}</Text>
          <Text style={[tx.fuerte, styles.cifra]}>{row.value}</Text>
        </View>
        <View style={[styles.pista, { backgroundColor: t.c.track }]}>
          <View
            style={[
              styles.relleno,
              { width: row.cut ? "86%" : pct(row.part), backgroundColor: relleno },
            ]}
          />
          {/* Se sale de la escala: la barra va llena y con un corte (024). */}
          {row.cut && (
            <View
              style={[styles.relleno, styles.trasElCorte, { backgroundColor: relleno }]}
              testID="barra-cortada"
            />
          )}
          {row.mark !== null && (
            <View style={[styles.marca, { left: pct(row.mark), backgroundColor: t.c.ink }]} />
          )}
        </View>
        <Text style={tx.pie}>{row.compare}</Text>
      </Tocable>
      {abierta && (
        <View style={styles.abierta} testID={`mes-abierta-${row.key}`}>
          {onMovimientos && (
            <Pildora
              mini
              label={ENTRIES_TEXTS.see}
              accessibilityLabel={`${ENTRIES_TEXTS.see}: ${row.name}`}
              style={styles.izquierda}
              onPress={() => onMovimientos(row.href)}
            />
          )}
          {row.details.length > 1 && (
            <Bloque titulo="Por detalle">
              {row.details.map((d) => (
                <Linea
                  key={d.key}
                  a={d.name}
                  b={d.value}
                  {...(onMovimientos ? { onPress: () => onMovimientos(d.href) } : {})}
                />
              ))}
            </Bloque>
          )}
          {row.merchants.length > 0 && (
            <Bloque titulo="Comercios">
              {row.merchants.map((m) => (
                <Linea key={m.key} a={`${m.name} · ${m.count}`} b={m.value} />
              ))}
            </Bloque>
          )}
          {row.entries.length > 0 && (
            <Bloque titulo="Movimientos">
              {row.entries.map((e) => (
                <Movimiento
                  key={e.id}
                  e={e}
                  cuenta={cuenta}
                  {...(onMov ? { onPress: () => onMov(e.id) } : {})}
                />
              ))}
            </Bloque>
          )}
        </View>
      )}
    </View>
  );
}

function Bloque({ titulo, children }: { titulo: string; children: ReactNode }) {
  const tx = texto(useTema());
  return (
    <View style={styles.bloque}>
      <Text style={tx.etiqueta} accessibilityRole="header">
        {titulo}
      </Text>
      {children}
    </View>
  );
}

function Linea({ a, b, onPress }: { a: string; b: string; onPress?: () => void }) {
  const tx = texto(useTema());
  const cuerpo = (
    <>
      <Text style={[tx.sub, styles.flex, onPress && styles.subrayado]}>{a}</Text>
      <Text style={[tx.sub, styles.cifra]}>{b}</Text>
    </>
  );
  if (!onPress) return <View style={styles.linea}>{cuerpo}</View>;
  return (
    <Tocable
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={`${a}: ${b}. ${ENTRIES_TEXTS.see}`}
      style={[styles.linea, styles.enlace]}
    >
      {cuerpo}
    </Tocable>
  );
}

/** Un gasto del mes: fecha, descripción y cuenta; a la derecha, lo que cuenta y lo devuelto. */
export function Movimiento({
  e,
  cuenta,
  apagado = false,
  onPress,
}: {
  e: MonthEntryRow;
  cuenta: (id: string) => string;
  /** Fuera del análisis (020): atenuado, en la tinta secundaria. */
  apagado?: boolean;
  onPress?: () => void;
}) {
  const t = useTema();
  const tx = texto(t);
  const tinta = apagado ? { color: t.c.ink3 } : null;
  const cuerpo = (
    <>
      <View style={styles.flex}>
        <Text style={[tx.cuerpo, tinta]}>{e.description}</Text>
        <Text style={tx.pie}>
          {shortDate(e.date)} · {cuenta(e.accountId)}
        </Text>
      </View>
      <View style={styles.derecha}>
        <Text style={[tx.fuerte, styles.cifra, tinta]}>{e.value}</Text>
        {e.refund && <Text style={[tx.pie, styles.derechaTexto]}>{e.refund}</Text>}
      </View>
    </>
  );
  const etiqueta = `${e.description}, ${shortDate(e.date)}: ${e.value}${e.refund ? `, ${e.refund}` : ""}${apagado ? `, ${ENTRY_TEXTS.excludedMark.toLowerCase()}` : ""}`;
  if (!onPress) {
    return (
      <View style={styles.mov} accessible accessibilityLabel={spoken(etiqueta)}>
        {cuerpo}
      </View>
    );
  }
  return (
    <Tocable onPress={onPress} accessibilityLabel={etiqueta} style={styles.mov}>
      {cuerpo}
    </Tocable>
  );
}

const styles = StyleSheet.create({
  encoge: { flexShrink: 1 },
  normal: { minHeight: 40, justifyContent: "center" },
  lista: {
    paddingHorizontal: HUECO.pantalla,
    paddingBottom: BARRA_ALTO + 16,
    gap: HUECO.entre,
  },
  flex: { flex: 1 },
  cabeza: { gap: 6 },
  izquierda: { alignSelf: "flex-start" },
  selector: { flexDirection: "row", alignItems: "center", gap: 8 },
  centrado: { textAlign: "center" },
  cifra: { fontVariant: ["tabular-nums"] },
  cargando: { gap: HUECO.entre },
  categoria: { borderTopWidth: StyleSheet.hairlineWidth },
  catFila: { minHeight: 48, paddingVertical: 10, gap: 6, borderRadius: RADIO.fila },
  catCab: { flexDirection: "row", alignItems: "center", gap: 10 },
  punto: { width: 10, height: 10, borderRadius: 5 },
  pista: { height: 8, borderRadius: 4, overflow: "hidden" },
  relleno: { position: "absolute", left: 0, top: 0, bottom: 0, borderRadius: 4 },
  trasElCorte: { left: "88%", right: 0 },
  marca: { position: "absolute", top: 0, bottom: 0, width: 2, marginLeft: -1 },
  abierta: { gap: 12, paddingBottom: 12 },
  bloque: { gap: 4 },
  linea: { flexDirection: "row", gap: 12, alignItems: "center" },
  enlace: { minHeight: 48, justifyContent: "center", borderRadius: RADIO.fila },
  subrayado: { textDecorationLine: "underline" },
  mov: {
    flexDirection: "row",
    gap: 12,
    minHeight: 48,
    paddingVertical: 6,
    alignItems: "center",
    borderRadius: RADIO.fila,
  },
  derecha: { alignItems: "flex-end", maxWidth: "45%" },
  derechaTexto: { textAlign: "right" },
});
