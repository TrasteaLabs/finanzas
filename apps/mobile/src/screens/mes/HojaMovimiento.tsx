import {
  BILL_PERIOD_OPTIONS,
  categorySavedText,
  ENTRY_TEXTS,
  entryReason,
  entrySheetOffers,
  formatCents,
  formatSignedCents,
  maskText,
  merchantScopeNote,
  refundLine,
  ruleLine,
  SHARE_LABEL,
  shortDate,
} from "@finanzas/panel";
import type { Category } from "@finanzas/schema";
import type {
  EntryDetail,
  MerchantImpact,
  ReimbursementCandidatesResponse,
  RuleImpact,
} from "@finanzas/schema/api";
import { type ReactNode, useEffect, useState } from "react";
import { ScrollView, StyleSheet, TextInput, View } from "react-native";
import {
  campo,
  Esqueleto,
  Hoja,
  Pildora,
  RADIO,
  Texto as Text,
  Tocable,
  texto,
  useTema,
} from "../../cristal";
import type { PanelApi } from "../../home/client";
import type { Result } from "../../http";
import { searchCategories } from "../../review/controller";

/** Lo que la hoja de un movimiento pide al servidor: las mismas rutas que `EntrySheet` de la web. */
export type HojaMovimientoApi = Pick<
  PanelApi,
  | "getEntry"
  | "getCategories"
  | "getMerchantImpact"
  | "patchEntry"
  | "getRuleImpact"
  | "recategorizeRule"
  | "deleteRule"
  | "getRefundCandidates"
  | "createRefund"
  | "deleteRefund"
  | "markTransfer"
  | "unmarkTransfer"
  | "createBill"
>;

type Hecho = (msg: string) => void;
type Scope = "ONE" | "MERCHANT";

/**
 * Una acción contra el servidor: el error, tal cual lo dice el servidor (no se reescriben sus
 * reglas aquí: «la devolución pasa del gasto», «no es un traspaso marcado a mano»…).
 */
function useAccion() {
  const [error, setError] = useState<string | null>(null);
  const [ocupada, setOcupada] = useState(false);
  const correr = async <T,>(llamada: () => Promise<Result<T>>): Promise<T | null> => {
    setError(null);
    setOcupada(true);
    try {
      const r = await llamada();
      if (r.ok) return r.data;
      setError(r.error.message);
      return null;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setOcupada(false);
    }
  };
  return { error, ocupada, correr };
}

/** El nombre de una categoría con su madre («Comida › Restaurantes»), como en la web. */
export function nombreCategoria(id: string | null, categorias: readonly Category[]): string {
  if (id === null) return "Sin categoría";
  const c = categorias.find((x) => x.id === id);
  if (!c) return id;
  const madre = c.parentId === undefined ? undefined : categorias.find((x) => x.id === c.parentId);
  return madre ? `${madre.name} › ${c.name}` : c.name;
}

/**
 * La hoja de un movimiento en el móvil (015), lo mismo que `EntrySheet` de la web (014): la
 * categoría («solo este» o «todos los de este comercio», diciendo cuántos antes), por qué la tiene y
 * la regla que la puso (cambiarla o quitarla), las devoluciones, si es un traspaso y convertirlo en
 * recibo. Tras cada cambio vuelve a pedir el movimiento **sin** vaciar la hoja y avisa con
 * `onChanged` para que el mes (e Inicio) vuelvan a pedir sus cifras.
 */
export function HojaMovimiento({
  api,
  entryId,
  cuenta,
  onClose,
  onChanged,
}: {
  api: HojaMovimientoApi;
  entryId: string;
  cuenta: (id: string) => string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [version, setVersion] = useState(0);
  const [d, setD] = useState<EntryDetail | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [categorias, setCategorias] = useState<Category[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let viva = true;
    void api
      .getCategories()
      .then((r) => {
        if (viva && r.ok) setCategorias(r.data.categories);
      })
      .catch(() => undefined);
    return () => {
      viva = false;
    };
  }, [api]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` vuelve a pedir el mismo.
  useEffect(() => {
    let viva = true;
    void api
      .getEntry(entryId)
      .then((r) => {
        if (!viva) return;
        if (r.ok) {
          setD(r.data);
          setErrorCarga(null);
        } else setErrorCarga(r.error.message);
      })
      .catch((e: unknown) => {
        if (viva) setErrorCarga(e instanceof Error ? e.message : String(e));
      });
    return () => {
      viva = false;
    };
  }, [api, entryId, version]);
  const hecho: Hecho = (texto) => {
    setMsg(texto);
    setVersion((v) => v + 1);
    onChanged();
  };
  return (
    <Hoja
      titulo={d ? maskText(d.description) : "Movimiento"}
      extra={d ? <Importe cents={d.amountCents} /> : undefined}
      onClose={onClose}
    >
      {d ? (
        <Contenido
          api={api}
          d={d}
          categorias={categorias}
          cuenta={cuenta}
          msg={msg}
          errorCarga={errorCarga}
          version={version}
          hecho={hecho}
        />
      ) : errorCarga ? (
        <Aviso texto={`No he podido leer el movimiento (${errorCarga}).`} />
      ) : (
        <View accessibilityLabel="Leyendo el movimiento" style={styles.bloque}>
          <Esqueleto alto={20} ancho="60%" radio={RADIO.fila} />
          <Esqueleto alto={48} radio={RADIO.fila} />
          <Esqueleto alto={48} radio={RADIO.fila} />
        </View>
      )}
    </Hoja>
  );
}

function Importe({ cents }: { cents: number }) {
  const tx = texto(useTema());
  return <Text style={[tx.fuerte, styles.cifra]}>{formatSignedCents(cents)}</Text>;
}

function Aviso({ texto: t }: { texto: string }) {
  const tx = texto(useTema());
  return (
    <Text style={tx.sub} accessibilityRole="alert">
      {t}
    </Text>
  );
}

function Nota({ children }: { children: ReactNode }) {
  const tx = texto(useTema());
  return <Text style={tx.pie}>{children}</Text>;
}

function Acciones({ children }: { children: ReactNode }) {
  return <View style={styles.acciones}>{children}</View>;
}

function Bloque({ titulo, children }: { titulo: string; children: ReactNode }) {
  const t = useTema();
  const tx = texto(t);
  return (
    <View style={[styles.bloque, styles.seccion, { borderTopColor: t.c.line }]}>
      <Text style={tx.etiqueta} accessibilityRole="header">
        {titulo}
      </Text>
      {children}
    </View>
  );
}

function Contenido({
  api,
  d,
  categorias,
  cuenta,
  msg,
  errorCarga,
  version,
  hecho,
}: {
  api: HojaMovimientoApi;
  d: EntryDetail;
  categorias: Category[];
  cuenta: (id: string) => string;
  msg: string | null;
  errorCarga: string | null;
  version: number;
  hecho: Hecho;
}) {
  const tx = texto(useTema());
  const offers = entrySheetOffers(d);
  const traspaso = useAccion();
  const marcar = async (si: boolean) => {
    const r = await traspaso.correr(() => (si ? api.markTransfer(d.id) : api.unmarkTransfer(d.id)));
    if (r) hecho(si ? ENTRY_TEXTS.marked : ENTRY_TEXTS.unmarked);
  };
  const devuelto = d.reimbursedCents && d.amountCents < 0 ? d.reimbursedCents : null;
  return (
    <View style={styles.contenido} testID="hoja-movimiento">
      <Text style={tx.sub}>
        {/* Una sola cadena: así `Texto` lee «importe oculto» en modo privado. */}
        {`${shortDate(d.effectiveDate)} · ${cuenta(d.accountId)}${devuelto ? ` · ${ENTRY_TEXTS.refunded(devuelto)}` : ""}`}
      </Text>
      {msg && (
        <Text style={tx.cuerpo} accessibilityLiveRegion="polite" testID="hoja-hecho">
          {msg}
        </Text>
      )}
      {errorCarga && <Aviso texto={`No he podido volver a leer el movimiento (${errorCarga}).`} />}
      {offers.category && (
        <Bloque titulo={ENTRY_TEXTS.sections.category}>
          <Text style={tx.fuerte}>{nombreCategoria(d.categoryId, categorias)}</Text>
          <Nota>
            {entryReason(d)}
            {d.categorySource === "AI" && d.explanation ? ` ${maskText(d.explanation)}` : ""}
          </Nota>
          {offers.rule && d.ruleId && (
            <LaRegla
              key={`r-${d.ruleId}-${version}`}
              api={api}
              ruleId={d.ruleId}
              categorias={categorias}
              hecho={hecho}
            />
          )}
          <CambiarCategoria
            key={`c-${version}`}
            api={api}
            d={d}
            categorias={categorias}
            hecho={hecho}
          />
        </Bloque>
      )}
      {(offers.refunds || offers.link) && (
        <Bloque titulo={ENTRY_TEXTS.sections.refunds}>
          <Devoluciones key={`d-${version}`} api={api} d={d} hecho={hecho} />
        </Bloque>
      )}
      <Bloque titulo={ENTRY_TEXTS.sections.transfer}>
        {d.type === "TRANSFER" ? (
          <>
            <Nota>{entryReason(d)}</Nota>
            {/* Solo lo marcado a mano se desmarca aquí (`entrySheetOffers`: el servidor lo exige). */}
            {offers.unmarkTransfer && (
              <Acciones>
                <Pildora
                  mini
                  escribe
                  label={ENTRY_TEXTS.unmarkTransfer}
                  disabled={traspaso.ocupada}
                  onPress={() => void marcar(false)}
                />
              </Acciones>
            )}
          </>
        ) : (
          <>
            <Nota>{ENTRY_TEXTS.transferNote}</Nota>
            <Acciones>
              <Pildora
                mini
                escribe
                label={ENTRY_TEXTS.markTransfer}
                disabled={traspaso.ocupada}
                onPress={() => void marcar(true)}
              />
            </Acciones>
          </>
        )}
        {traspaso.error && <Aviso texto={traspaso.error} />}
      </Bloque>
      {offers.bill && (
        <Bloque titulo={ENTRY_TEXTS.sections.bill}>
          <ConvertirEnRecibo api={api} entryId={d.id} onChanged={hecho} />
        </Bloque>
      )}
      {d.sourceEvents.length > 0 && (
        <Bloque titulo={ENTRY_TEXTS.sections.raw}>
          {d.sourceEvents.map((ev) => (
            <Nota key={ev.id}>{maskText(ev.rawText)}</Nota>
          ))}
        </Bloque>
      )}
    </View>
  );
}

/**
 * Elegir categoría dentro de la hoja: un buscador y la lista en su sitio (no hay hojas dentro de
 * hojas). Solo las del mismo tipo: de gasto para un cargo, de ingreso para un abono.
 */
function ElegirCategoria({
  categorias,
  todas,
  elegida,
  onPick,
}: {
  categorias: Category[];
  todas: Category[];
  elegida: string | null;
  onPick: (id: string) => void;
}) {
  const t = useTema();
  const tx = texto(t);
  const [busca, setBusca] = useState("");
  const halladas = searchCategories(categorias, busca);
  return (
    <View style={styles.bloque}>
      <TextInput
        {...campo(t)}
        value={busca}
        onChangeText={setBusca}
        placeholder="Buscar categoría"
        accessibilityLabel="Buscar categoría"
        autoCorrect={false}
        autoComplete="off"
      />
      <ScrollView
        style={[styles.elegir, { borderColor: t.c.line }]}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        testID="elegir-categoria"
      >
        {halladas.length === 0 && <Text style={tx.sub}>Ninguna categoría coincide.</Text>}
        {halladas.map((c) => (
          <Tocable
            key={c.id}
            onPress={() => onPick(c.id)}
            accessibilityState={{ selected: elegida === c.id }}
            accessibilityLabel={nombreCategoria(c.id, todas)}
            style={[styles.filaCat, elegida === c.id && { backgroundColor: t.c.chip }]}
          >
            <View style={[styles.punto, { backgroundColor: c.color }]} />
            <Text style={[tx.cuerpo, styles.flex]}>{nombreCategoria(c.id, todas)}</Text>
          </Tocable>
        ))}
      </ScrollView>
    </View>
  );
}

/** Una opción de «¿a cuáles?»: fila entera tocable con su círculo (los nombres largos bajan de línea). */
function Opcion({
  label,
  nota,
  elegida,
  onPress,
}: {
  label: string;
  nota?: string;
  elegida: boolean;
  onPress: () => void;
}) {
  const t = useTema();
  const tx = texto(t);
  return (
    <Tocable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: elegida }}
      accessibilityLabel={nota ? `${label} (${nota})` : label}
      style={styles.opcion}
    >
      <View style={[styles.aro, { borderColor: t.c.ink }]}>
        {elegida && <View style={[styles.lleno, { backgroundColor: t.c.ink }]} />}
      </View>
      <View style={styles.flex}>
        <Text style={tx.cuerpo}>{label}</Text>
        {nota && <Text style={tx.pie}>{nota}</Text>}
      </View>
    </Tocable>
  );
}

/** Cambiar la categoría: «solo este» o «todos los de este comercio», diciendo cuántos antes. */
function CambiarCategoria({
  api,
  d,
  categorias,
  hecho,
}: {
  api: HojaMovimientoApi;
  d: EntryDetail;
  categorias: Category[];
  hecho: Hecho;
}) {
  const [abierta, setAbierta] = useState(false);
  const [impacto, setImpacto] = useState<MerchantImpact | null>(null);
  const [elegida, setElegida] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>("ONE");
  const accion = useAccion();
  const tipo = d.amountCents < 0 ? "EXPENSE" : "INCOME";
  const abrir = async () => {
    setAbierta(true);
    const m = await accion.correr(() => api.getMerchantImpact(d.id));
    if (m) setImpacto(m);
  };
  const guardar = async () => {
    if (elegida === null) return;
    const r = await accion.correr(() =>
      api.patchEntry(d.id, {
        categoryId: elegida,
        createRule: scope === "MERCHANT",
        allOfMerchant: scope === "MERCHANT",
      }),
    );
    if (r) {
      hecho(
        categorySavedText(
          scope,
          nombreCategoria(elegida, categorias),
          r.appliedCount,
          impacto?.merchant ?? null,
        ),
      );
    }
  };
  if (!abierta) {
    return (
      <Acciones>
        <Pildora mini label={ENTRY_TEXTS.changeCategory} onPress={() => void abrir()} />
      </Acciones>
    );
  }
  return (
    <View style={styles.bloque}>
      <ElegirCategoria
        categorias={categorias.filter((c) => c.kind === tipo)}
        todas={categorias}
        elegida={elegida}
        onPick={setElegida}
      />
      {elegida !== null && (
        <View accessibilityRole="radiogroup" accessibilityLabel="¿A cuáles?">
          <Opcion
            label={ENTRY_TEXTS.onlyThis}
            elegida={scope === "ONE"}
            onPress={() => setScope("ONE")}
          />
          {impacto?.merchant && (
            <Opcion
              label={ENTRY_TEXTS.allOf(impacto.merchant)}
              nota={merchantScopeNote(impacto.others, impacto.manual)}
              elegida={scope === "MERCHANT"}
              onPress={() => setScope("MERCHANT")}
            />
          )}
        </View>
      )}
      <Acciones>
        <Pildora
          label={ENTRY_TEXTS.save}
          variante="prim"
          escribe
          disabled={elegida === null || accion.ocupada}
          onPress={() => void guardar()}
        />
        <Pildora
          label={ENTRY_TEXTS.cancel}
          onPress={() => {
            setAbierta(false);
            setElegida(null);
            setScope("ONE");
          }}
        />
      </Acciones>
      {accion.error && <Aviso texto={accion.error} />}
    </View>
  );
}

/** La regla que puso la categoría: cambiarla con sus movimientos o quitarla, con la cuenta antes. */
function LaRegla({
  api,
  ruleId,
  categorias,
  hecho,
}: {
  api: HojaMovimientoApi;
  ruleId: string;
  categorias: Category[];
  hecho: Hecho;
}) {
  const tx = texto(useTema());
  const [s, setS] = useState<RuleImpact | null>(null);
  const [modo, setModo] = useState<"idle" | "edit" | "remove">("idle");
  const [elegida, setElegida] = useState<string | null>(null);
  const accion = useAccion();
  const carga = useAccion();
  // biome-ignore lint/correctness/useExhaustiveDependencies: una vez por regla (la clave la remonta).
  useEffect(() => {
    void carga.correr(() => api.getRuleImpact(ruleId)).then((r) => r && setS(r));
  }, [api, ruleId]);
  if (!s) return carga.error ? <Aviso texto={carga.error} /> : null;
  const { rule, entries } = s;
  const cat = categorias.find((c) => c.id === rule.action.categoryId);
  const tipo = cat?.kind ?? "EXPENSE";
  const cambiar = async () => {
    if (elegida === null) return;
    const r = await accion.correr(() => api.recategorizeRule(ruleId, elegida));
    if (r) hecho(ENTRY_TEXTS.ruleChanged(nombreCategoria(elegida, categorias), r.changed));
  };
  const quitar = async () => {
    const r = await accion.correr(() => api.deleteRule(ruleId));
    if (r) hecho(ENTRY_TEXTS.ruleRemoved);
  };
  return (
    <View style={styles.bloque} testID="la-regla">
      <Text style={tx.sub}>{ruleLine(maskText(rule.match.value), cat?.name ?? null, entries)}</Text>
      {modo === "idle" && (
        <Acciones>
          <Pildora mini label={ENTRY_TEXTS.editRule} onPress={() => setModo("edit")} />
          <Pildora mini label={ENTRY_TEXTS.removeRule} onPress={() => setModo("remove")} />
        </Acciones>
      )}
      {modo === "edit" && (
        <>
          <ElegirCategoria
            categorias={categorias.filter((c) => c.kind === tipo)}
            todas={categorias}
            elegida={elegida}
            onPick={setElegida}
          />
          <Nota>{ENTRY_TEXTS.editRuleNote(entries)}</Nota>
          <Acciones>
            <Pildora
              label={`Cambiar ${entries}`}
              variante="prim"
              escribe
              disabled={elegida === null || accion.ocupada}
              onPress={() => void cambiar()}
            />
            <Pildora label={ENTRY_TEXTS.cancel} onPress={() => setModo("idle")} />
          </Acciones>
        </>
      )}
      {modo === "remove" && (
        <>
          <Nota>{ENTRY_TEXTS.removeRuleNote(entries)}</Nota>
          <Acciones>
            <Pildora
              label={ENTRY_TEXTS.removeRule}
              variante="prim"
              escribe
              disabled={accion.ocupada}
              onPress={() => void quitar()}
            />
            <Pildora label={ENTRY_TEXTS.cancel} onPress={() => setModo("idle")} />
          </Acciones>
        </>
      )}
      {accion.error && <Aviso texto={accion.error} />}
    </View>
  );
}

/** Devoluciones: las enganchadas (con «Quitar») y, en un ingreso, engancharlo a un gasto. */
function Devoluciones({ api, d, hecho }: { api: HojaMovimientoApi; d: EntryDetail; hecho: Hecho }) {
  const t = useTema();
  const tx = texto(t);
  const [candidatos, setCandidatos] = useState<ReimbursementCandidatesResponse | null>(null);
  const accion = useAccion();
  const ingreso = d.amountCents > 0;
  const offers = entrySheetOffers(d);
  const quitar = async (id: string) => {
    if (await accion.correr(() => api.deleteRefund(id))) hecho(ENTRY_TEXTS.unlinked);
  };
  const buscar = async () => {
    const r = await accion.correr(() => api.getRefundCandidates(d.id));
    if (r) setCandidatos(r);
  };
  const enganchar = async (expenseEntryId: string, descripcion: string) => {
    const r = await accion.correr(() => api.createRefund({ incomeEntryId: d.id, expenseEntryId }));
    if (r) hecho(ENTRY_TEXTS.linked(maskText(descripcion)));
  };
  return (
    <View style={styles.bloque}>
      {d.reimbursements.map((r) => (
        <View key={r.id} style={styles.fila}>
          <Text style={[tx.sub, styles.flex]}>
            {maskText(refundLine(ingreso, r.other, r.cents))}
          </Text>
          <Pildora
            mini
            escribe
            label={ENTRY_TEXTS.unlink}
            accessibilityLabel={`Quitar la devolución de ${formatCents(r.cents)}`}
            disabled={accion.ocupada}
            onPress={() => void quitar(r.id)}
          />
        </View>
      ))}
      {offers.findRefund &&
        (candidatos === null ? (
          <Acciones>
            <Pildora
              mini
              label={ENTRY_TEXTS.findRefund}
              disabled={accion.ocupada}
              onPress={() => void buscar()}
            />
          </Acciones>
        ) : candidatos.candidates.length === 0 ? (
          <Nota>{ENTRY_TEXTS.noCandidates}</Nota>
        ) : (
          candidatos.candidates.map((c) => (
            <View key={c.entry.id} style={styles.fila}>
              <View style={styles.flex}>
                <Text style={tx.cuerpo}>{maskText(c.entry.description)}</Text>
                <Text style={tx.pie}>
                  {`${shortDate(c.entry.effectiveDate)} · ${formatCents(c.entry.amountCents)}${c.share ? ` · es ${SHARE_LABEL[c.share]}` : ""}`}
                </Text>
              </View>
              <Pildora
                mini
                escribe
                label={ENTRY_TEXTS.link}
                accessibilityLabel={`Enganchar a ${maskText(c.entry.description)}, ${formatCents(c.entry.amountCents)}`}
                disabled={accion.ocupada}
                onPress={() => void enganchar(c.entry.id, c.entry.description)}
              />
            </View>
          ))
        ))}
      {offers.refundHint && <Nota>{ENTRY_TEXTS.refundHint}</Nota>}
      {accion.error && <Aviso texto={accion.error} />}
    </View>
  );
}

/** «Convertir en recibo» (007): el cargo se vuelve recibo, con su periodo (de mensual a anual). */
function ConvertirEnRecibo({
  api,
  entryId,
  onChanged,
}: {
  api: HojaMovimientoApi;
  entryId: string;
  onChanged: Hecho;
}) {
  const [periodo, setPeriodo] = useState<(typeof BILL_PERIOD_OPTIONS)[number][0]>("MONTHLY");
  const accion = useAccion();
  const convertir = async () => {
    const bill = await accion.correr(() => api.createBill({ entryId, period: periodo }));
    if (bill) onChanged(ENTRY_TEXTS.billDone(bill.name));
  };
  return (
    <View style={styles.bloque}>
      <View style={styles.periodos} accessibilityRole="radiogroup" accessibilityLabel="Periodo">
        {BILL_PERIOD_OPTIONS.map(([v, l]) => (
          <Pildora key={v} mini label={l} elegida={periodo === v} onPress={() => setPeriodo(v)} />
        ))}
      </View>
      <Acciones>
        <Pildora
          mini
          escribe
          label={ENTRY_TEXTS.toBill}
          disabled={accion.ocupada}
          onPress={() => void convertir()}
        />
      </Acciones>
      {accion.error && <Aviso texto={accion.error} />}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  cifra: { fontVariant: ["tabular-nums"] },
  contenido: { gap: 12 },
  bloque: { gap: 8 },
  seccion: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  acciones: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  periodos: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  fila: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  elegir: { maxHeight: 264, borderWidth: 1, borderRadius: RADIO.fila },
  filaCat: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: RADIO.fila,
  },
  punto: { width: 10, height: 10, borderRadius: 5 },
  opcion: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  aro: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  lleno: { width: 10, height: 10, borderRadius: 5 },
});
