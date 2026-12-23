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
  pairLine,
  refundCategoryNote,
  refundLine,
  ruleLine,
  SHARE_LABEL,
  shortDate,
} from "@finanzas/panel";
import type { Category } from "@finanzas/schema";
import type {
  EntryDetail,
  EntrySummary,
  LinkedEntry,
  MerchantImpact,
  ReimbursementCandidatesResponse,
  RuleImpact,
} from "@finanzas/schema/api";
import { type ReactNode, useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import {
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
import { SelectorCategoria } from "../SelectorCategoria";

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
  | "getTransferCandidates"
  | "markTransfer"
  | "unmarkTransfer"
  | "confirmTransfer"
  | "rejectTransfer"
  | "setExcluded"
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
 * La hoja de un movimiento en el móvil (015), lo mismo que `EntrySheet` de la web (014, 020): la
 * categoría («solo este» o «todos los de este comercio», diciendo cuántos antes), por qué la tiene y
 * la regla que la puso (cambiarla o quitarla), atarlo con otro movimiento (devolución o traspaso),
 * dejarlo fuera del análisis y convertirlo en recibo. Tras cada cambio vuelve a pedir el movimiento **sin** vaciar la hoja y avisa con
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

/** Lo que casi nunca se toca, en una fila que se abre en su sitio (024, como en la web). */
function Plegado({
  titulo,
  abierto = false,
  children,
}: {
  titulo: string;
  abierto?: boolean;
  children: ReactNode;
}) {
  const t = useTema();
  const tx = texto(t);
  const [ver, setVer] = useState(abierto);
  return (
    <View style={[styles.plegado, { borderTopColor: t.c.line }]}>
      <Tocable
        onPress={() => setVer(!ver)}
        accessibilityRole="button"
        accessibilityState={{ expanded: ver }}
        accessibilityLabel={titulo}
        style={styles.fila}
      >
        <Text style={[tx.cuerpo, styles.flex]}>{titulo}</Text>
        <Text style={tx.sub}>{ver ? "Cerrar" : "Ver"}</Text>
      </Tocable>
      {ver && children}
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
  const devuelto = d.reimbursedCents && d.amountCents < 0 ? d.reimbursedCents : null;
  const notaDevolucion = refundCategoryNote(
    d.amountCents,
    categorias.find((c) => c.id === d.categoryId),
  );
  return (
    <View style={styles.contenido} testID="hoja-movimiento">
      <Text style={tx.sub}>
        {/* Una sola cadena: así `Texto` lee «importe oculto» en modo privado. */}
        {`${shortDate(d.effectiveDate)} · ${cuenta(d.accountId)}${devuelto ? ` · ${ENTRY_TEXTS.refunded(devuelto)}` : ""}`}
      </Text>
      {/* La marca en su propia línea: en una fila de dos columnas se cortaría («…»). */}
      {d.excludedFromAnalysis && <Text style={tx.etiqueta}>{ENTRY_TEXTS.excludedMark}</Text>}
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
            {d.categorySource === "AI" && d.explanation && !d.categoryFromEntryId
              ? ` ${maskText(d.explanation)}`
              : ""}
          </Nota>
          {notaDevolucion && <Nota>{notaDevolucion}</Nota>}
          {offers.changeCategory && (
            <CambiarCategoria
              key={`c-${version}`}
              api={api}
              d={d}
              categorias={categorias}
              hecho={hecho}
            />
          )}
        </Bloque>
      )}
      {offers.rule && d.ruleId && (
        <Plegado titulo={ENTRY_TEXTS.sections.rule}>
          <LaRegla
            key={`r-${d.ruleId}-${version}`}
            api={api}
            ruleId={d.ruleId}
            categorias={categorias}
            hecho={hecho}
          />
        </Plegado>
      )}
      {(offers.link || offers.refunds || offers.pendingTransfer || d.type === "TRANSFER") && (
        <Plegado
          titulo={ENTRY_TEXTS.sections.link}
          // Con algo que contestar, ya atado o siendo un traspaso, a la vista.
          abierto={offers.pendingTransfer || offers.refunds || d.type === "TRANSFER"}
        >
          <Atar key={`a-${version}`} api={api} d={d} cuenta={cuenta} hecho={hecho} />
        </Plegado>
      )}
      {(offers.exclude || offers.include) && (
        <Plegado titulo={ENTRY_TEXTS.sections.analysis} abierto={offers.include}>
          <Analisis key={`f-${version}`} api={api} d={d} hecho={hecho} />
        </Plegado>
      )}
      {offers.bill && (
        <Plegado titulo={ENTRY_TEXTS.sections.bill}>
          <ConvertirEnRecibo api={api} entryId={d.id} onChanged={hecho} />
        </Plegado>
      )}
      {d.sourceEvents.length > 0 && (
        <Plegado titulo={ENTRY_TEXTS.sections.raw}>
          {d.sourceEvents.map((ev) => (
            <Nota key={ev.id}>{maskText(ev.rawText)}</Nota>
          ))}
        </Plegado>
      )}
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
      <SelectorCategoria
        categorias={categorias}
        amountCents={d.amountCents}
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
          <SelectorCategoria
            categorias={categorias.filter((c) => c.kind === tipo)}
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

/** Un movimiento candidato: descripción y, debajo, fecha · cuenta · importe; a la derecha, la acción. */
function Candidato({
  titulo,
  linea,
  accion,
}: {
  titulo: string;
  linea: string;
  accion: ReactNode;
}) {
  const tx = texto(useTema());
  return (
    <View style={styles.fila}>
      <View style={styles.flex}>
        <Text style={tx.cuerpo}>{titulo}</Text>
        <Text style={tx.pie}>{linea}</Text>
      </View>
      {accion}
    </View>
  );
}

/**
 * «Atar con otro movimiento» (encargo 020), lo mismo que la web: lo ya atado (devoluciones con
 * «Desatar», o la otra pata del traspaso con «No es un traspaso») y las dos formas de atar dichas
 * en llano: es la devolución de un gasto (desde el ingreso) o es un traspaso entre mis cuentas (con
 * su otra pata, o solo este). Si está en un traspaso propuesto, se decide aquí mismo. Qué sale lo
 * decide `entrySheetOffers`.
 */
function Atar({
  api,
  d,
  cuenta,
  hecho,
}: {
  api: HojaMovimientoApi;
  d: EntryDetail;
  cuenta: (id: string) => string;
  hecho: Hecho;
}) {
  const [devoluciones, setDevoluciones] = useState<ReimbursementCandidatesResponse | null>(null);
  const [parejas, setParejas] = useState<EntrySummary[] | null>(null);
  const tx = texto(useTema());
  const accion = useAccion();
  const offers = entrySheetOffers(d);
  const ingreso = d.amountCents > 0;
  const linea = (o: LinkedEntry) =>
    `${pairLine(o)}${o.accountId ? ` · ${cuenta(o.accountId)}` : ""}`;
  const hacer = async <T,>(llamada: () => Promise<Result<T>>, frase: string) => {
    if (await accion.correr(llamada)) hecho(frase);
  };
  const marcar = (otra?: string) =>
    hacer(
      () => api.markTransfer(d.id, otra),
      otra === undefined ? ENTRY_TEXTS.marked : ENTRY_TEXTS.markedPair,
    );

  if (offers.pendingTransfer && d.pendingTransfer) {
    const tc = d.pendingTransfer.id;
    return (
      <View style={styles.bloque}>
        <Nota>{maskText(ENTRY_TEXTS.pending(linea(d.pendingTransfer.other)))}</Nota>
        <Acciones>
          <Pildora
            mini
            escribe
            variante="prim"
            label={ENTRY_TEXTS.confirmPending}
            disabled={accion.ocupada}
            onPress={() => void hacer(() => api.confirmTransfer(tc), ENTRY_TEXTS.pendingConfirmed)}
          />
          <Pildora
            mini
            escribe
            label={ENTRY_TEXTS.rejectPending}
            disabled={accion.ocupada}
            onPress={() => void hacer(() => api.rejectTransfer(tc), ENTRY_TEXTS.pendingRejected)}
          />
        </Acciones>
        {accion.error && <Aviso texto={accion.error} />}
      </View>
    );
  }

  if (d.type === "TRANSFER") {
    return (
      <View style={styles.bloque}>
        <Nota>
          {d.transferPair
            ? maskText(ENTRY_TEXTS.pairWith(linea(d.transferPair.other)))
            : entryReason(d)}
        </Nota>
        {/* Solo lo marcado a mano se desmarca aquí (`entrySheetOffers`: el servidor lo exige). */}
        {offers.unmarkTransfer && (
          <>
            {d.transferPair && <Nota>{ENTRY_TEXTS.unmarkPairNote}</Nota>}
            <Acciones>
              <Pildora
                mini
                escribe
                label={ENTRY_TEXTS.unmarkTransfer}
                disabled={accion.ocupada}
                onPress={() => void hacer(() => api.unmarkTransfer(d.id), ENTRY_TEXTS.unmarked)}
              />
            </Acciones>
          </>
        )}
        {accion.error && <Aviso texto={accion.error} />}
      </View>
    );
  }

  const cerrado = devoluciones === null && parejas === null;
  return (
    <View style={styles.bloque}>
      {offers.refunds &&
        d.reimbursements.map((r) => (
          <View key={r.id} style={styles.fila}>
            <Text style={[tx.sub, styles.flex]}>
              {maskText(refundLine(ingreso, r.other, r.cents))}
            </Text>
            <Pildora
              mini
              escribe
              label={ENTRY_TEXTS.unlink}
              accessibilityLabel={`Desatar la devolución de ${formatCents(r.cents)}`}
              disabled={accion.ocupada}
              onPress={() => void hacer(() => api.deleteRefund(r.id), ENTRY_TEXTS.unlinked)}
            />
          </View>
        ))}
      {offers.link && !offers.refunds && cerrado && <Nota>{ENTRY_TEXTS.linkNote}</Nota>}
      {(offers.findRefund || offers.markTransfer) && cerrado && (
        <Acciones>
          {offers.findRefund && (
            <Pildora
              mini
              label={ENTRY_TEXTS.findRefund}
              disabled={accion.ocupada}
              onPress={() =>
                void accion
                  .correr(() => api.getRefundCandidates(d.id))
                  .then((r) => r && setDevoluciones(r))
              }
            />
          )}
          {offers.markTransfer && (
            <Pildora
              mini
              label={ENTRY_TEXTS.markTransfer}
              disabled={accion.ocupada}
              onPress={() =>
                void accion
                  .correr(() => api.getTransferCandidates(d.id))
                  .then((r) => r && setParejas(r.candidates))
              }
            />
          )}
        </Acciones>
      )}
      {devoluciones !== null && (
        <>
          <Nota>{ENTRY_TEXTS.findRefundNote}</Nota>
          {devoluciones.candidates.length === 0 ? (
            <Nota>{ENTRY_TEXTS.noCandidates}</Nota>
          ) : (
            devoluciones.candidates.map((c) => (
              <Candidato
                key={c.entry.id}
                titulo={maskText(c.entry.description)}
                linea={`${shortDate(c.entry.effectiveDate)} · ${formatCents(c.entry.amountCents)}${c.share ? ` · es ${SHARE_LABEL[c.share]}` : ""}`}
                accion={
                  <Pildora
                    mini
                    escribe
                    label={ENTRY_TEXTS.link}
                    accessibilityLabel={`Atar a ${maskText(c.entry.description)}, ${formatCents(c.entry.amountCents)}`}
                    disabled={accion.ocupada}
                    onPress={() =>
                      void hacer(
                        () => api.createRefund({ incomeEntryId: d.id, expenseEntryId: c.entry.id }),
                        ENTRY_TEXTS.linked(maskText(c.entry.description)),
                      )
                    }
                  />
                }
              />
            ))
          )}
          <Acciones>
            <Pildora mini label={ENTRY_TEXTS.cancel} onPress={() => setDevoluciones(null)} />
          </Acciones>
        </>
      )}
      {parejas !== null && (
        <>
          <Nota>{ENTRY_TEXTS.transferNote}</Nota>
          <Nota>{parejas.length === 0 ? ENTRY_TEXTS.noPair : ENTRY_TEXTS.pickPair}</Nota>
          {parejas.map((p) => (
            <Candidato
              key={p.id}
              titulo={maskText(p.description)}
              linea={`${shortDate(p.effectiveDate)} · ${cuenta(p.accountId)} · ${formatSignedCents(p.amountCents)}`}
              accion={
                <Pildora
                  mini
                  escribe
                  label={ENTRY_TEXTS.markPair}
                  accessibilityLabel={`${ENTRY_TEXTS.markPair}: este y ${maskText(p.description)}`}
                  disabled={accion.ocupada}
                  onPress={() => void marcar(p.id)}
                />
              }
            />
          ))}
          <Acciones>
            <Pildora
              mini
              escribe
              label={ENTRY_TEXTS.onlyThisLeg}
              disabled={accion.ocupada}
              onPress={() => void marcar()}
            />
            <Pildora mini label={ENTRY_TEXTS.cancel} onPress={() => setParejas(null)} />
          </Acciones>
        </>
      )}
      {offers.refundHint && cerrado && <Nota>{ENTRY_TEXTS.refundHint}</Nota>}
      {accion.error && <Aviso texto={accion.error} />}
    </View>
  );
}

/** Fuera del análisis (020): sacarlo o volver a contarlo, diciendo qué cambia. */
function Analisis({ api, d, hecho }: { api: HojaMovimientoApi; d: EntryDetail; hecho: Hecho }) {
  const accion = useAccion();
  const dentro = !entrySheetOffers(d).include;
  const cambiar = async () => {
    if (await accion.correr(() => api.setExcluded(d.id, dentro))) {
      hecho(dentro ? ENTRY_TEXTS.excludedDone : ENTRY_TEXTS.includedDone);
    }
  };
  return (
    <View style={styles.bloque}>
      <Nota>{dentro ? ENTRY_TEXTS.excludeNote : ENTRY_TEXTS.excludedNote}</Nota>
      <Acciones>
        <Pildora
          mini
          escribe
          label={dentro ? ENTRY_TEXTS.exclude : ENTRY_TEXTS.include}
          disabled={accion.ocupada}
          onPress={() => void cambiar()}
        />
      </Acciones>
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
  plegado: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 4, gap: 8 },
  acciones: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  periodos: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  fila: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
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
