import {
  countedCents,
  createEntriesList,
  dayName,
  decideText,
  ENTRIES_TEXTS,
  type EntriesListState,
  type EntriesSummary,
  type EntryDay,
  type EntryFilters,
  entriesSummary,
  entryDays,
  entryMarks,
  filterTags,
  formatSignedCents,
  hasEntryFilters,
  localDate,
  maskText,
  monthFilter,
  monthTitle,
  NO_ENTRY_FILTERS,
  shiftMonth,
  spoken,
  wholeMonth,
} from "@finanzas/panel";
import type { Category } from "@finanzas/schema";
import type {
  AccountSummary,
  EntriesResponse,
  EntrySummary,
  EntryTotals,
} from "@finanzas/schema/api";
import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  BackHandler,
  FlatList,
  Keyboard,
  Platform,
  type RefreshControlProps,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import {
  BARRA_ALTO,
  Banda,
  BarraSuperior,
  Cristal,
  campo,
  EjeX,
  Esqueleto,
  EstadoCentro,
  Hoja,
  HUECO,
  Pildora,
  RADIO,
  Texto as Text,
  Tocable,
  texto,
  useTema,
  useTituloFuera,
} from "../cristal";
import type { PanelApi } from "../home/client";
import { useAlTocarSuPestana, useRefresco } from "../refresco";
import { HojaMovimiento, type HojaMovimientoApi, nombreCategoria } from "./mes/HojaMovimiento";
import { ReviewScreen } from "./ReviewScreen";
import { SelectorCategoria } from "./SelectorCategoria";

/** Lo que Movimientos pide al servidor; `hoja`, para corregir un movimiento al tocarlo. */
export type MovimientosApi = Pick<PanelApi, "getEntries" | "getAccounts" | "getCategories"> & {
  hoja: HojaMovimientoApi;
};

/** Lo que se espera a que se deje de escribir antes de buscar (ms). */
const ESPERA_MS = 300;
/** Los meses que se pueden elegir: dos años. */
const MESES = 24;

type Elegir = "cuenta" | "categoria" | "mes" | "tipo" | "mas";

/** Lo que se hace con los movimientos y vive en la web, como en Ajustes. */
const EN_LA_WEB = [
  { id: "#/importar", label: "Importar un extracto" },
  { id: "#/categorias", label: "Categorías y reglas" },
];
type Lista = EntriesListState<EntrySummary, EntryTotals>;

/** La lista por páginas: vuelve a empezar al cambiar los filtros y no se vacía al recargar. */
function useMovimientos(api: MovimientosApi, filtros: EntryFilters) {
  const [estado, setEstado] = useState<Lista | null>(null);
  const lista = useMemo(
    () =>
      createEntriesList<EntrySummary, EntryTotals>(async (f, page): Promise<EntriesResponse> => {
        const r = await api.getEntries(f, page);
        if (!r.ok) throw new Error(r.error.message);
        return r.data;
      }, setEstado),
    [api],
  );
  useEffect(() => {
    void lista.load(filtros);
  }, [lista, filtros]);
  return { lista, estado };
}

/** Las cuentas (con su saldo) y las categorías, para los filtros y los nombres de las filas. */
function useNombres(api: MovimientosApi) {
  const [cuentas, setCuentas] = useState<readonly AccountSummary[]>([]);
  const [categorias, setCategorias] = useState<readonly Category[]>([]);
  const pedir = useCallback(() => {
    void api
      .getAccounts()
      .then((r) => r.ok && setCuentas(r.data.accounts))
      .catch(() => undefined);
    void api
      .getCategories()
      .then((r) => r.ok && setCategorias(r.data.categories))
      .catch(() => undefined);
  }, [api]);
  useEffect(pedir, [pedir]);
  return { cuentas, categorias, pedir };
}

/**
 * Movimientos en el móvil (023), lo mismo que en la web: arriba lo que hay por decidir y el buscador
 * con sus filtros; debajo, el total de lo filtrado y la lista por días. Tocar una fila abre su hoja.
 * Los filtros, el total y lo que cuenta cada día salen de `@finanzas/panel`.
 */
export function EntriesScreen({
  api,
  filtros: iniciales = NO_ENTRY_FILTERS,
  decidir: abierta = false,
  pendientes = 0,
  onPendientes,
  onChanged,
  onEstado,
  abrirWeb,
  now = () => new Date(),
}: {
  api: MovimientosApi;
  /** Con los que se llega desde una cifra, una cuenta o un aviso. */
  filtros?: EntryFilters;
  /** Llegar con «Por decidir» abierto. */
  decidir?: boolean;
  pendientes?: number;
  onPendientes?: (n: number) => void;
  /** Se ha corregido un movimiento: puede haber cambiado lo que queda por decidir. */
  onChanged?: () => void;
  /** Lo que se está viendo, para volver a abrirlo igual si la app monta la pantalla de nuevo. */
  onEstado?: (e: { filtros: EntryFilters; decidir: boolean }) => void;
  /** Abre una pantalla de la web: importar un extracto, y las categorías y reglas. */
  abrirWeb?: (path: string) => void;
  now?: () => Date;
}) {
  const [filtros, setFiltros] = useState(iniciales);
  const [decidir, setDecidir] = useState(abierta);
  useEffect(() => onEstado?.({ filtros, decidir }), [filtros, decidir, onEstado]);
  const { lista, estado } = useMovimientos(api, filtros);
  const { cuentas, categorias, pedir } = useNombres(api);
  const recargar = useCallback(() => {
    pedir();
    return lista.reload();
  }, [lista, pedir]);
  const refresco = useRefresco(recargar);
  /** Cuenta las vueltas a la portada: la lista empieza de nuevo, arriba y sin nada escrito. */
  const [vuelta, setVuelta] = useState(0);
  useAlTocarSuPestana(() => {
    if (decidir) void recargar();
    setDecidir(false);
    if (hasEntryFilters(filtros)) setFiltros(NO_ENTRY_FILTERS);
    setVuelta((v) => v + 1);
  });

  if (decidir) {
    return (
      <PorDecidir
        {...(onPendientes ? { onPendientes } : {})}
        onBack={() => {
          setDecidir(false);
          void recargar();
        }}
      />
    );
  }
  return (
    <ListaMovimientos
      key={vuelta}
      refresco={refresco}
      api={api}
      filtros={filtros}
      onFiltros={setFiltros}
      estado={estado}
      cuentas={cuentas}
      categorias={categorias}
      pendientes={pendientes}
      onDecidir={() => setDecidir(true)}
      onMas={() => void lista.more()}
      onRecargar={() => void recargar()}
      {...(onChanged ? { onChanged } : {})}
      {...(abrirWeb ? { abrirWeb } : {})}
      mes={localDate(now()).slice(0, 7)}
    />
  );
}

/** «Por decidir» encima de la lista: «Atrás» de Android y «Volver a Movimientos» vuelven a ella. */
function PorDecidir({
  onBack,
  onPendientes,
}: {
  onBack: () => void;
  onPendientes?: (n: number) => void;
}) {
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);
  return (
    <EjeX clave="decidir">
      <ReviewScreen onBack={onBack} {...(onPendientes ? { onPendientes } : {})} />
    </EjeX>
  );
}

function ListaMovimientos({
  refresco,
  api,
  filtros: f,
  onFiltros,
  estado,
  cuentas,
  categorias,
  pendientes,
  onDecidir,
  onMas,
  onRecargar,
  onChanged,
  abrirWeb,
  mes,
}: {
  refresco: ReactElement<RefreshControlProps>;
  api: MovimientosApi;
  filtros: EntryFilters;
  onFiltros: (f: EntryFilters) => void;
  estado: Lista | null;
  cuentas: readonly AccountSummary[];
  categorias: readonly Category[];
  pendientes: number;
  onDecidir: () => void;
  onMas: () => void;
  onRecargar: () => void;
  onChanged?: () => void;
  abrirWeb?: (path: string) => void;
  mes: string;
}) {
  const t = useTema();
  const tx = texto(t);
  const { fuera, alDesplazar } = useTituloFuera();
  const [busca, setBusca] = useState(f.q);
  const [eligiendo, setEligiendo] = useState<Elegir | null>(null);
  const [abierto, setAbierto] = useState<string | null>(null);
  // Se busca al dejar de escribir, no con cada letra.
  useEffect(() => {
    const q = busca.trim();
    if (q === f.q) return;
    const id = setTimeout(() => onFiltros({ ...f, q }), ESPERA_MS);
    return () => clearTimeout(id);
  }, [busca, f, onFiltros]);
  /** Cambia filtros; si toca lo que se busca, también lo escrito. */
  const poner = (cambio: Partial<EntryFilters>) => {
    if (cambio.q !== undefined) setBusca(cambio.q);
    onFiltros({ ...f, q: busca.trim(), ...cambio });
  };
  const elegir = (cambio: Partial<EntryFilters>) => {
    setEligiendo(null);
    poner(cambio);
  };

  const cuenta = useCallback(
    (id: string) => cuentas.find((a) => a.id === id)?.name ?? id,
    [cuentas],
  );
  const categoria = useCallback((id: string) => nombreCategoria(id, categorias), [categorias]);
  const etiquetas = filterTags(f, { account: cuenta, category: categoria });
  const suCuenta = cuentas.find((a) => a.id === f.accountId);
  const filtrado = hasEntryFilters(f);
  const listo = estado?.phase === "ready";
  const dias = useMemo(() => entryDays(estado?.entries ?? []), [estado?.entries]);
  const color = useMemo(() => new Map(categorias.map((c) => [c.id, c.color])), [categorias]);

  // Al abrir una hoja se suelta el buscador: con él enfocado, al cerrarla la lista daba un salto.
  const abrirMovimiento = (id: string) => {
    Keyboard.dismiss();
    setAbierto(id);
  };
  const abrirFiltro = (cual: NonNullable<typeof eligiendo>) => {
    Keyboard.dismiss();
    setEligiendo(cual);
  };

  const cabecera = (
    <View style={styles.cabecera}>
      <Text style={[tx.pantalla, styles.titulo]} accessibilityRole="header">
        Movimientos
      </Text>
      {pendientes > 0 && (
        <Banda icono="fact_check" texto={decideText(pendientes)}>
          <Pildora
            mini
            variante="prim"
            label="Decidir"
            accessibilityLabel={`Decidir: ${pendientes} por decidir`}
            style={styles.decidir}
            onPress={onDecidir}
          />
        </Banda>
      )}
      <TextInput
        {...campo(t)}
        value={busca}
        onChangeText={setBusca}
        placeholder="Buscar un movimiento"
        accessibilityLabel="Buscar un movimiento"
        autoCorrect={false}
        autoComplete="off"
        returnKeyType="search"
        testID="buscar-movimiento"
      />
      <View style={styles.pildoras}>
        <Pildora mini label="Cuenta" onPress={() => abrirFiltro("cuenta")} />
        <Pildora mini label="Categoría" onPress={() => abrirFiltro("categoria")} />
        <Pildora mini label="Mes" onPress={() => abrirFiltro("mes")} />
        <Pildora mini label="Tipo" onPress={() => abrirFiltro("tipo")} />
        {abrirWeb && (
          <Pildora
            mini
            label="Más"
            accessibilityLabel="Más: importar un extracto, y categorías y reglas"
            onPress={() => abrirFiltro("mas")}
          />
        )}
      </View>
      {etiquetas.length > 0 && (
        <View style={styles.pildoras} testID="filtros-puestos">
          {etiquetas.map((e) => (
            <Pildora
              key={e.key}
              mini
              elegida
              icono="close"
              label={e.label}
              accessibilityLabel={`Quitar el filtro ${e.label}`}
              onPress={() => poner(e.clear)}
            />
          ))}
          <Pildora mini label={ENTRIES_TEXTS.clear} onPress={() => poner(NO_ENTRY_FILTERS)} />
        </View>
      )}
      {filtrado && estado?.totals && (
        <View style={!listo && styles.tenue}>
          <Resumen s={entriesSummary(estado.totals, f, suCuenta)} />
        </View>
      )}
    </View>
  );

  return (
    <View style={styles.flex}>
      <FlatList
        data={dias}
        keyExtractor={(d) => d.date}
        renderItem={({ item }) => (
          <Dia
            dia={item}
            apagado={!listo}
            cuenta={cuenta}
            categoria={(id) => nombreCategoria(id, categorias)}
            color={(id) => color.get(id)}
            onAbrir={abrirMovimiento}
          />
        )}
        ListHeaderComponent={cabecera}
        ListEmptyComponent={
          estado?.phase === "error" ? (
            <EstadoCentro
              icono="cloud_off"
              titulo="No he podido leer los movimientos"
              {...(estado.error === null ? {} : { frase: estado.error })}
              alerta
            >
              <Pildora label="Reintentar" variante="prim" onPress={onRecargar} />
              {filtrado && (
                <Pildora label={ENTRIES_TEXTS.clear} onPress={() => poner(NO_ENTRY_FILTERS)} />
              )}
            </EstadoCentro>
          ) : listo ? (
            <EstadoCentro
              icono="receipt_long"
              frase={filtrado ? ENTRIES_TEXTS.noneFiltered : ENTRIES_TEXTS.none}
            >
              {filtrado && (
                <Pildora
                  label={ENTRIES_TEXTS.clear}
                  variante="prim"
                  onPress={() => poner(NO_ENTRY_FILTERS)}
                />
              )}
            </EstadoCentro>
          ) : (
            <Cargando />
          )
        }
        {...(listo ? { ListFooterComponent: <Pie estado={estado} onMas={onMas} /> } : {})}
        refreshControl={refresco}
        contentContainerStyle={styles.lista}
        keyboardShouldPersistTaps="handled"
        onScroll={alDesplazar}
        scrollEventThrottle={16}
        initialNumToRender={6}
        windowSize={7}
        removeClippedSubviews={Platform.OS === "android"}
        testID="lista-movimientos"
      />
      <BarraSuperior titulo="Movimientos" visible={fuera} />
      {eligiendo === "cuenta" && (
        <Opciones
          titulo="Cuenta"
          opciones={[
            { id: "", label: "Todas las cuentas" },
            ...cuentas.map((a) => ({ id: a.id, label: a.name })),
          ]}
          elegida={f.accountId}
          onPick={(accountId) => elegir({ accountId })}
          onClose={() => setEligiendo(null)}
        />
      )}
      {eligiendo === "mes" && (
        <Opciones
          titulo="Mes"
          opciones={[
            { id: "", label: "Todos los meses" },
            ...Array.from({ length: MESES }, (_, i) => shiftMonth(mes, -i)).map((m) => ({
              id: m,
              label: `${monthTitle(m)} de ${m.slice(0, 4)}`,
            })),
          ]}
          elegida={f.from === "" && f.to === "" ? "" : wholeMonth(f.from, f.to) || null}
          onPick={(m) => elegir(monthFilter(m))}
          onClose={() => setEligiendo(null)}
        />
      )}
      {eligiendo === "mas" && (
        <Opciones
          titulo="En la web"
          opciones={EN_LA_WEB}
          elegida={null}
          onPick={(ruta) => {
            setEligiendo(null);
            abrirWeb?.(ruta);
          }}
          onClose={() => setEligiendo(null)}
        />
      )}
      {eligiendo === "tipo" && (
        <Opciones
          titulo="Tipo"
          opciones={[
            { id: "", label: "Gastos, ingresos y traspasos" },
            { id: "EXPENSE", label: `Solo ${ENTRIES_TEXTS.flows.EXPENSE.toLowerCase()}` },
            { id: "INCOME", label: `Solo ${ENTRIES_TEXTS.flows.INCOME.toLowerCase()}` },
          ]}
          elegida={f.flow}
          onPick={(flow) => elegir({ flow: flow as EntryFilters["flow"] })}
          onClose={() => setEligiendo(null)}
        />
      )}
      {eligiendo === "categoria" && (
        <Hoja titulo="Categoría" onClose={() => setEligiendo(null)} desplazable={false}>
          <View style={styles.pildoras}>
            <Pildora
              mini
              label="Todas"
              elegida={f.categoryId === ""}
              onPress={() => elegir({ categoryId: "" })}
            />
            <Pildora
              mini
              label={ENTRIES_TEXTS.uncategorized}
              elegida={f.categoryId === "none"}
              onPress={() => elegir({ categoryId: "none" })}
            />
          </View>
          <SelectorCategoria
            categorias={categorias}
            elegida={f.categoryId}
            onPick={(categoryId) => elegir({ categoryId })}
          />
        </Hoja>
      )}
      {abierto !== null && (
        <HojaMovimiento
          api={api.hoja}
          entryId={abierto}
          cuenta={cuenta}
          onClose={() => setAbierto(null)}
          onChanged={() => {
            onRecargar();
            onChanged?.();
          }}
        />
      )}
    </View>
  );
}

/** Lo que suma lo filtrado: la cifra que se tocó para llegar aquí, y cuántos son. */
function Resumen({ s }: { s: EntriesSummary }) {
  const tx = texto(useTema());
  return (
    <Cristal>
      <View testID="total-filtrado" accessibilityLiveRegion="polite">
        {s.figures.map((x, i) => (
          <View
            key={x.key}
            style={styles.linea}
            accessible
            accessibilityLabel={spoken(`${x.label}: ${x.value}`)}
          >
            <Text style={[tx.sub, styles.flex]}>{x.label}</Text>
            <Text style={[i === 0 ? tx.pantalla : tx.fuerte, styles.cifra]}>{x.value}</Text>
          </View>
        ))}
        <Text style={tx.sub}>{s.count}</Text>
        {s.note !== null && <Text style={tx.pie}>{s.note}</Text>}
      </View>
    </Cristal>
  );
}

function Pie({ estado, onMas }: { estado: Lista; onMas: () => void }) {
  const tx = texto(useTema());
  return (
    <View style={styles.pie}>
      {estado.error !== null && (
        <Text style={[tx.sub, styles.centrado]} accessibilityRole="alert">
          {estado.error}
        </Text>
      )}
      {estado.next !== null ? (
        <Pildora label={ENTRIES_TEXTS.more} disabled={estado.busy} onPress={onMas} />
      ) : (
        estado.entries.length > 0 && (
          <Text style={[tx.pie, styles.centrado]}>{ENTRIES_TEXTS.allLoaded}</Text>
        )
      )}
    </View>
  );
}

function Cargando() {
  return (
    <View style={styles.cargando} accessibilityLabel="Leyendo los movimientos">
      {[0, 1].map((i) => (
        <Cristal key={i}>
          <Esqueleto alto={18} ancho="40%" />
          <Esqueleto alto={40} radio={RADIO.fila} />
          <Esqueleto alto={40} radio={RADIO.fila} />
        </Cristal>
      ))}
    </View>
  );
}

/** Un día: su fecha, lo que suma lo que cuenta y sus movimientos, en filas sin caja (024). */
function Dia({
  dia,
  apagado,
  cuenta,
  categoria,
  color,
  onAbrir,
}: {
  dia: EntryDay<EntrySummary>;
  /** Es de los filtros de antes: mientras llega lo nuevo se ve atenuado. */
  apagado: boolean;
  cuenta: (id: string) => string;
  categoria: (id: string | null) => string;
  color: (id: string) => string | undefined;
  onAbrir: (id: string) => void;
}) {
  const tx = texto(useTema());
  return (
    <View style={[styles.dia, apagado && styles.tenue]}>
      <View style={styles.diaCab}>
        <Text style={[tx.etiqueta, styles.flex]} accessibilityRole="header">
          {dayName(dia.date)}
        </Text>
        {/* Con un solo movimiento, su total ya está en la fila (024). */}
        {dia.total !== null && dia.entries.length > 1 && (
          <Text style={[tx.sub, styles.cifra]} testID={`dia-${dia.date}`}>
            {formatSignedCents(dia.total)}
          </Text>
        )}
      </View>
      {dia.entries.map((e) => (
        <Fila
          key={e.id}
          e={e}
          cuenta={cuenta(e.accountId)}
          categoria={e.type === "TRANSFER" ? "Traspaso" : categoria(e.categoryId)}
          color={e.categoryId === null ? undefined : color(e.categoryId)}
          onPress={() => onAbrir(e.id)}
        />
      ))}
    </View>
  );
}

/** Una fila: comercio, categoría, cuenta y lo que haya que saber; a la derecha, el importe. */
function Fila({
  e,
  cuenta,
  categoria,
  color,
  onPress,
}: {
  e: EntrySummary;
  cuenta: string;
  categoria: string;
  color: string | undefined;
  onPress: () => void;
}) {
  const t = useTema();
  const tx = texto(t);
  const nombre = maskText(e.description);
  const importe = formatSignedCents(e.amountCents);
  const marcas = entryMarks(e);
  const apagada = e.excludedFromAnalysis === true;
  const entra = e.amountCents > 0 && countedCents(e) !== null;
  return (
    <Tocable
      onPress={onPress}
      accessibilityLabel={[nombre, importe, categoria, cuenta, ...marcas].join(", ")}
      style={styles.fila}
    >
      <View style={styles.flex}>
        <Text style={[tx.cuerpo, apagada && { color: t.c.ink3 }]} numberOfLines={2}>
          {nombre}
        </Text>
        <View style={styles.debajo}>
          <View
            style={[styles.punto, { backgroundColor: color ?? t.c.ink3 }, apagada && styles.tenue]}
          />
          <Text style={[tx.pie, styles.encoge]}>{[categoria, cuenta, ...marcas].join(" · ")}</Text>
        </View>
      </View>
      <Text
        style={[
          tx.fuerte,
          styles.cifra,
          entra && { color: t.c.jade },
          apagada && { color: t.c.ink3 },
        ]}
      >
        {importe}
      </Text>
    </Tocable>
  );
}

/** Una hoja para elegir una cosa de una lista corta. */
function Opciones(props: {
  titulo: string;
  opciones: readonly { id: string; label: string }[];
  elegida: string | null;
  onPick: (id: string) => void;
  onClose: () => void;
}): ReactNode {
  return (
    <Hoja titulo={props.titulo} onClose={props.onClose}>
      <View>
        {props.opciones.map((o) => (
          <Opcion
            key={o.id}
            label={o.label}
            elegida={props.elegida === o.id}
            onPress={() => props.onPick(o.id)}
          />
        ))}
      </View>
    </Hoja>
  );
}

/** Dentro de la hoja: `useTema()` aquí da las tintas de la hoja. */
function Opcion({
  label,
  elegida,
  onPress,
}: {
  label: string;
  elegida: boolean;
  onPress: () => void;
}) {
  const t = useTema();
  return (
    <Tocable
      onPress={onPress}
      accessibilityState={{ selected: elegida }}
      style={[styles.opcion, elegida && { backgroundColor: t.c.chip }]}
    >
      <Text style={elegida ? texto(t).fuerte : texto(t).cuerpo}>{label}</Text>
    </Tocable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  encoge: { flexShrink: 1 },
  centrado: { textAlign: "center" },
  cifra: { fontVariant: ["tabular-nums"], flexShrink: 0 },
  lista: { paddingHorizontal: HUECO.pantalla, paddingBottom: BARRA_ALTO + 16 },
  cabecera: { gap: HUECO.entre, paddingBottom: HUECO.entre },
  /** Deja sitio al ojo de la esquina. */
  titulo: { paddingRight: 48 },
  decidir: { alignSelf: "flex-start", marginLeft: 30 },
  pildoras: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  linea: { flexDirection: "row", alignItems: "baseline", gap: 12 },
  pie: { alignItems: "center", gap: 8, paddingTop: 4 },
  cargando: { gap: HUECO.entre },
  dia: { paddingBottom: HUECO.entre },
  diaCab: { flexDirection: "row", alignItems: "baseline", gap: 12 },
  fila: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 56,
    paddingVertical: 6,
    borderRadius: RADIO.fila,
  },
  debajo: { flexDirection: "row", alignItems: "center", gap: 6 },
  punto: { width: 8, height: 8, borderRadius: 4 },
  tenue: { opacity: 0.5 },
  opcion: {
    minHeight: 48,
    justifyContent: "center",
    paddingHorizontal: 12,
    borderRadius: RADIO.fila,
  },
});
