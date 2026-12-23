import {
  categorySavedText,
  ENTRY_TEXTS,
  entryReason,
  entrySheetOffers,
  maskText,
  merchantScopeNote,
  pairLine,
  refundCategoryNote,
  refundLine,
  ruleLine,
  SHARE_LABEL,
} from "@finanzas/panel";
import type { Category } from "@finanzas/schema";
import {
  CorrectionResponse,
  EntryDetail,
  EntrySummary,
  type LinkedEntry,
  MerchantImpact,
  OkResponse,
  RecategorizeRuleResponse,
  ReimbursementCandidatesResponse,
  ReimbursementResponse,
  RuleImpact,
  TransferCandidatesResponse,
  TransferResponse,
} from "@finanzas/schema/api";
import { type ReactNode, useState } from "react";
import { useApi } from "../ApiContext";
import { notifyEntriesChanged } from "../api";
import { CategoryPicker, categoryLabel } from "../CategoryPicker";
import { Hoja, Pildora } from "../cristal";
import { formatDate } from "../format";
import { Money } from "../ui";
import { useLoad } from "../useLoad";
import { ConvertirEnRecibo } from "./ConvertirEnRecibo";

type Scope = "ONE" | "MERCHANT";

/** Un bloque de la hoja con su título. */
function Bloque({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="hm-bloque" aria-label={titulo}>
      <h3>{titulo}</h3>
      {children}
    </section>
  );
}

/** Lo que casi nunca se toca, en una fila que se abre en su sitio (024). */
function Plegado({
  titulo,
  abierto = false,
  children,
}: {
  titulo: string;
  abierto?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="hm-bloque" aria-label={titulo}>
      <details open={abierto}>
        <summary>
          <h3>{titulo}</h3>
        </summary>
        <div className="hm-dentro">{children}</div>
      </details>
    </section>
  );
}

/** Cambiar la categoría: «solo este» o «todos los de este comercio», diciendo cuántos antes. */
function CambiarCategoria({
  d,
  categories,
  onDone,
}: {
  d: EntryDetail;
  categories: Category[];
  onDone: (msg: string) => void;
}) {
  const api = useApi();
  const impact = useLoad(
    () => api.get(`/api/entries/${encodeURIComponent(d.id)}/merchant`, MerchantImpact),
    `comercio-${d.id}`,
  );
  const [picked, setPicked] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>("ONE");
  const [error, setError] = useState<string | null>(null);
  const name = (id: string) => {
    const c = categories.find((x) => x.id === id);
    return c ? categoryLabel(c, categories) : id;
  };
  const m = impact.data;
  async function save() {
    if (picked === null) return;
    setError(null);
    try {
      const r = await api.send(
        "PATCH",
        `/api/entries/${encodeURIComponent(d.id)}`,
        CorrectionResponse,
        {
          categoryId: picked,
          createRule: scope === "MERCHANT",
          allOfMerchant: scope === "MERCHANT",
        },
      );
      onDone(categorySavedText(scope, name(picked), r.appliedCount, m?.merchant ?? null));
      setPicked(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <div className="hm-cambiar">
      <CategoryPicker
        categories={categories}
        amountCents={d.amountCents}
        label={picked ? `Categoría nueva: ${name(picked)}` : "Cambiar la categoría"}
        onPick={setPicked}
      />
      {picked && (
        <>
          <fieldset className="hm-alcance">
            <legend className="sr-only">¿A cuáles?</legend>
            <label>
              <input
                type="radio"
                name={`alcance-${d.id}`}
                checked={scope === "ONE"}
                onChange={() => setScope("ONE")}
              />
              Solo este movimiento
            </label>
            {m?.merchant && (
              <label>
                <input
                  type="radio"
                  name={`alcance-${d.id}`}
                  checked={scope === "MERCHANT"}
                  onChange={() => setScope("MERCHANT")}
                />
                Todos los de {m.merchant}
                <span className="hm-nota"> ({merchantScopeNote(m.others, m.manual)})</span>
              </label>
            )}
          </fieldset>
          <div className="hm-acciones">
            <Pildora variante="prim" escribe onClick={() => void save()}>
              Guardar
            </Pildora>
            <Pildora onClick={() => setPicked(null)}>Cancelar</Pildora>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}

/** La regla que puso la categoría: cambiarla con sus movimientos o quitarla. */
function LaRegla({
  ruleId,
  categories,
  onDone,
}: {
  ruleId: string;
  categories: Category[];
  onDone: (msg: string) => void;
}) {
  const api = useApi();
  const s = useLoad(
    () => api.get(`/api/rules/${encodeURIComponent(ruleId)}/impact`, RuleImpact),
    `regla-${ruleId}`,
  );
  const [mode, setMode] = useState<"idle" | "edit" | "remove">("idle");
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!s.data) return null;
  const { rule, entries } = s.data;
  const cat = categories.find((c) => c.id === rule.action.categoryId);
  const kind = cat?.kind ?? "EXPENSE";
  const name = (id: string) => categories.find((c) => c.id === id)?.name ?? id;
  const run = async (fn: () => Promise<string>) => {
    setError(null);
    try {
      onDone(await fn());
      setMode("idle");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="hm-regla" data-testid="la-regla">
      <p>{ruleLine(rule.match.value, cat?.name ?? null, entries)}</p>
      {mode === "idle" && (
        <div className="hm-acciones">
          <Pildora mini onClick={() => setMode("edit")}>
            Cambiar la regla
          </Pildora>
          <Pildora mini onClick={() => setMode("remove")}>
            Quitar la regla
          </Pildora>
        </div>
      )}
      {mode === "edit" && (
        <>
          <CategoryPicker
            categories={categories.filter((c) => c.kind === kind)}
            label={picked ? `La regla irá a ${name(picked)}` : "Nueva categoría de la regla"}
            onPick={setPicked}
          />
          <p className="hm-nota">{ENTRY_TEXTS.editRuleNote(entries)}</p>
          <div className="hm-acciones">
            <Pildora
              variante="prim"
              escribe
              disabled={picked === null}
              onClick={() =>
                void run(async () => {
                  const r = await api.send(
                    "POST",
                    `/api/rules/${encodeURIComponent(ruleId)}/recategorize`,
                    RecategorizeRuleResponse,
                    { categoryId: picked },
                  );
                  return ENTRY_TEXTS.ruleChanged(name(picked as string), r.changed);
                })
              }
            >
              Cambiar {entries}
            </Pildora>
            <Pildora onClick={() => setMode("idle")}>Cancelar</Pildora>
          </div>
        </>
      )}
      {mode === "remove" && (
        <>
          <p className="hm-nota">{ENTRY_TEXTS.removeRuleNote(entries)}</p>
          <div className="hm-acciones">
            <Pildora
              variante="prim"
              escribe
              onClick={() =>
                void run(async () => {
                  await api.send("DELETE", `/api/rules/${encodeURIComponent(ruleId)}`, OkResponse);
                  return ENTRY_TEXTS.ruleRemoved;
                })
              }
            >
              Quitar la regla
            </Pildora>
            <Pildora onClick={() => setMode("idle")}>Cancelar</Pildora>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * «Atar con otro movimiento» (encargo 020): lo ya atado (devoluciones con «Desatar», o la otra pata
 * del traspaso con «No es un traspaso») y las dos formas de atar dichas en llano: es la devolución
 * de un gasto (desde el ingreso) o es un traspaso entre mis cuentas (con su otra pata, o solo este).
 * Si está en un traspaso propuesto, se decide aquí mismo. Qué sale lo decide `entrySheetOffers`.
 */
function Atar({
  d,
  accountName,
  onDone,
}: {
  d: EntryDetail;
  accountName: (id: string) => string;
  onDone: (msg: string) => void;
}) {
  const api = useApi();
  const [refunds, setRefunds] = useState<ReimbursementCandidatesResponse | null>(null);
  const [pairs, setPairs] = useState<EntrySummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const offers = entrySheetOffers(d);
  const income = d.amountCents > 0;
  const id = encodeURIComponent(d.id);
  const run = async (fn: () => Promise<string>) => {
    setError(null);
    try {
      onDone(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const load = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const line = (o: LinkedEntry) =>
    `${pairLine(o)}${o.accountId ? ` · ${accountName(o.accountId)}` : ""}`;
  const mark = (otherEntryId?: string) =>
    run(async () => {
      await api.send(
        "POST",
        `/api/entries/${id}/transfer`,
        EntrySummary,
        otherEntryId === undefined ? undefined : { otherEntryId },
      );
      return otherEntryId === undefined ? ENTRY_TEXTS.marked : ENTRY_TEXTS.markedPair;
    });

  if (offers.pendingTransfer && d.pendingTransfer) {
    const tc = encodeURIComponent(d.pendingTransfer.id);
    return (
      <div className="hm-devol">
        <p className="hm-nota">{ENTRY_TEXTS.pending(line(d.pendingTransfer.other))}</p>
        <div className="hm-acciones">
          <Pildora
            mini
            escribe
            variante="prim"
            onClick={() =>
              void run(async () => {
                await api.send("POST", `/api/review/transfers/${tc}/confirm`, TransferResponse);
                return ENTRY_TEXTS.pendingConfirmed;
              })
            }
          >
            {ENTRY_TEXTS.confirmPending}
          </Pildora>
          <Pildora
            mini
            escribe
            onClick={() =>
              void run(async () => {
                await api.send("POST", `/api/review/transfers/${tc}/reject`, TransferResponse);
                return ENTRY_TEXTS.pendingRejected;
              })
            }
          >
            {ENTRY_TEXTS.rejectPending}
          </Pildora>
        </div>
        <Fallo error={error} />
      </div>
    );
  }

  if (d.type === "TRANSFER") {
    return (
      <div className="hm-devol">
        <p className="hm-nota">
          {d.transferPair ? ENTRY_TEXTS.pairWith(line(d.transferPair.other)) : entryReason(d)}
        </p>
        {offers.unmarkTransfer && (
          <>
            {d.transferPair && <p className="hm-nota">{ENTRY_TEXTS.unmarkPairNote}</p>}
            <Pildora
              mini
              escribe
              onClick={() =>
                void run(async () => {
                  await api.send("DELETE", `/api/entries/${id}/transfer`, EntrySummary);
                  return ENTRY_TEXTS.unmarked;
                })
              }
            >
              {ENTRY_TEXTS.unmarkTransfer}
            </Pildora>
          </>
        )}
        <Fallo error={error} />
      </div>
    );
  }

  return (
    <div className="hm-devol">
      {offers.refunds && (
        <ul className="hm-lista">
          {d.reimbursements.map((r) => (
            <li key={r.id}>
              <span>{refundLine(income, r.other, r.cents)}</span>
              <Pildora
                mini
                escribe
                onClick={() =>
                  void run(async () => {
                    await api.send(
                      "DELETE",
                      `/api/reimbursements/${encodeURIComponent(r.id)}`,
                      OkResponse,
                    );
                    return ENTRY_TEXTS.unlinked;
                  })
                }
              >
                {ENTRY_TEXTS.unlink}
              </Pildora>
            </li>
          ))}
        </ul>
      )}
      {offers.link && !offers.refunds && <p className="hm-nota">{ENTRY_TEXTS.linkNote}</p>}
      {(offers.findRefund || offers.markTransfer) && refunds === null && pairs === null && (
        <div className="hm-acciones">
          {offers.findRefund && (
            <Pildora
              mini
              onClick={() =>
                void load(async () =>
                  setRefunds(
                    await api.get(
                      `/api/entries/${id}/reimbursement-candidates`,
                      ReimbursementCandidatesResponse,
                    ),
                  ),
                )
              }
            >
              {ENTRY_TEXTS.findRefund}
            </Pildora>
          )}
          {offers.markTransfer && (
            <Pildora
              mini
              onClick={() =>
                void load(async () =>
                  setPairs(
                    (
                      await api.get(
                        `/api/entries/${id}/transfer-candidates`,
                        TransferCandidatesResponse,
                      )
                    ).candidates,
                  ),
                )
              }
            >
              {ENTRY_TEXTS.markTransfer}
            </Pildora>
          )}
        </div>
      )}
      {refunds !== null && (
        <>
          <p className="hm-nota">{ENTRY_TEXTS.findRefundNote}</p>
          {refunds.candidates.length === 0 ? (
            <p className="hm-nota">{ENTRY_TEXTS.noCandidates}</p>
          ) : (
            <ul className="hm-lista">
              {refunds.candidates.map((c) => (
                <li key={c.entry.id}>
                  <span>
                    {formatDate(c.entry.effectiveDate)} · {maskText(c.entry.description)} ·{" "}
                    <Money cents={c.entry.amountCents} />
                    {c.share && <span className="hm-nota"> · es {SHARE_LABEL[c.share]}</span>}
                  </span>
                  <Pildora
                    mini
                    escribe
                    onClick={() =>
                      void run(async () => {
                        await api.send("POST", "/api/reimbursements", ReimbursementResponse, {
                          incomeEntryId: d.id,
                          expenseEntryId: c.entry.id,
                        });
                        setRefunds(null);
                        return ENTRY_TEXTS.linked(c.entry.description);
                      })
                    }
                  >
                    {ENTRY_TEXTS.link}
                  </Pildora>
                </li>
              ))}
            </ul>
          )}
          <Pildora mini onClick={() => setRefunds(null)}>
            {ENTRY_TEXTS.cancel}
          </Pildora>
        </>
      )}
      {pairs !== null && (
        <>
          <p className="hm-nota">{ENTRY_TEXTS.transferNote}</p>
          {pairs.length === 0 ? (
            <p className="hm-nota">{ENTRY_TEXTS.noPair}</p>
          ) : (
            <>
              <p className="hm-nota">{ENTRY_TEXTS.pickPair}</p>
              <ul className="hm-lista">
                {pairs.map((p) => (
                  <li key={p.id}>
                    <span>
                      {formatDate(p.effectiveDate)} · {maskText(p.description)} ·{" "}
                      {accountName(p.accountId)} · <Money cents={p.amountCents} />
                    </span>
                    <Pildora mini escribe onClick={() => void mark(p.id)}>
                      {ENTRY_TEXTS.markPair}
                    </Pildora>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="hm-acciones">
            <Pildora mini escribe onClick={() => void mark()}>
              {ENTRY_TEXTS.onlyThisLeg}
            </Pildora>
            <Pildora mini onClick={() => setPairs(null)}>
              {ENTRY_TEXTS.cancel}
            </Pildora>
          </div>
        </>
      )}
      {offers.refundHint && refunds === null && pairs === null && (
        <p className="hm-nota">{ENTRY_TEXTS.refundHint}</p>
      )}
      <Fallo error={error} />
    </div>
  );
}

/** Fuera del análisis (020): sacarlo o volver a contarlo, diciendo qué cambia. */
function Analisis({ d, onDone }: { d: EntryDetail; onDone: (msg: string) => void }) {
  const api = useApi();
  const [error, setError] = useState<string | null>(null);
  const offers = entrySheetOffers(d);
  const set = async (excluded: boolean) => {
    setError(null);
    try {
      await api.send("PATCH", `/api/entries/${encodeURIComponent(d.id)}`, EntrySummary, {
        excludedFromAnalysis: excluded,
      });
      onDone(excluded ? ENTRY_TEXTS.excludedDone : ENTRY_TEXTS.includedDone);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="hm-devol">
      <p className="hm-nota">
        {offers.include ? ENTRY_TEXTS.excludedNote : ENTRY_TEXTS.excludeNote}
      </p>
      <Pildora mini escribe onClick={() => void set(!offers.include)}>
        {offers.include ? ENTRY_TEXTS.include : ENTRY_TEXTS.exclude}
      </Pildora>
      <Fallo error={error} />
    </div>
  );
}

function Fallo({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="error">
      {error}
    </p>
  ) : null;
}

/**
 * La hoja de un movimiento (encargo 014): todo editable. La categoría («solo este» o «todos los de
 * este comercio»), por qué la tiene y la regla que la puso, las devoluciones y si es un traspaso.
 * La misma hoja se abre desde Movimientos y desde el detalle del mes. `onChanged` avisa para que
 * quien la abre vuelva a pedir sus cifras.
 */
export function EntrySheet({
  entryId,
  categories,
  accountName,
  onClose,
  onChanged,
}: {
  entryId: string;
  categories: Category[];
  accountName: (id: string) => string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const api = useApi();
  const [version, setVersion] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const s = useLoad(
    () => api.get(`/api/entries/${encodeURIComponent(entryId)}`, EntryDetail),
    `${entryId}-${version}`,
  );
  const done = (text: string) => {
    setMsg(text);
    setVersion((v) => v + 1);
    onChanged();
    notifyEntriesChanged();
  };
  const d = s.data;
  const offers = d ? entrySheetOffers(d) : null;
  const catName = (id: string | null) =>
    id ? (categories.find((c) => c.id === id)?.name ?? id) : "Sin categoría";
  const refundNote = d
    ? refundCategoryNote(
        d.amountCents,
        categories.find((c) => c.id === d.categoryId),
      )
    : null;
  return (
    <Hoja
      titulo={d ? maskText(d.description) : "Movimiento"}
      extra={d ? <Money cents={d.amountCents} movimiento /> : undefined}
      onClose={onClose}
    >
      {!d || !offers ? (
        s.error ? (
          <p role="alert" className="error">
            {s.error}
          </p>
        ) : (
          <div className="esq" aria-busy="true" />
        )
      ) : (
        <div className="hoja-mov" data-testid="hoja-movimiento">
          <p className="hm-sub">
            {formatDate(d.effectiveDate)} · {accountName(d.accountId)}
            {d.reimbursedCents && d.amountCents < 0 && (
              <> · {ENTRY_TEXTS.refunded(d.reimbursedCents)}</>
            )}
            {d.excludedFromAnalysis && <> · {ENTRY_TEXTS.excludedMark}</>}
          </p>
          {msg && (
            <p role="status" className="hm-ok">
              {msg}
            </p>
          )}
          {offers.category && (
            <Bloque titulo={ENTRY_TEXTS.sections.category}>
              <p className="hm-cat">
                <strong>{catName(d.categoryId)}</strong>
              </p>
              <p className="hm-nota">
                {entryReason(d)}
                {d.categorySource === "AI" && d.explanation && !d.categoryFromEntryId
                  ? ` ${maskText(d.explanation)}`
                  : ""}
              </p>
              {refundNote && <p className="hm-nota">{refundNote}</p>}
              {offers.changeCategory && (
                <CambiarCategoria
                  d={d}
                  categories={categories}
                  onDone={done}
                  key={`c-${version}`}
                />
              )}
            </Bloque>
          )}
          {offers.rule && d.ruleId && (
            <Plegado titulo={ENTRY_TEXTS.sections.rule}>
              <LaRegla
                ruleId={d.ruleId}
                categories={categories}
                onDone={done}
                key={`${d.ruleId}-${version}`}
              />
            </Plegado>
          )}
          {(offers.link || offers.refunds || offers.pendingTransfer || d.type === "TRANSFER") && (
            <Plegado
              titulo={ENTRY_TEXTS.sections.link}
              // Con algo que contestar, algo ya atado o sin categoría que enseñar, a la vista.
              abierto={offers.pendingTransfer || offers.refunds || d.type === "TRANSFER"}
            >
              <Atar d={d} accountName={accountName} onDone={done} key={`a-${version}`} />
            </Plegado>
          )}
          {(offers.exclude || offers.include) && (
            <Plegado titulo={ENTRY_TEXTS.sections.analysis} abierto={offers.include}>
              <Analisis d={d} onDone={done} key={`f-${version}`} />
            </Plegado>
          )}
          {offers.bill && (
            <Plegado titulo={ENTRY_TEXTS.sections.bill}>
              <ConvertirEnRecibo entryId={d.id} />
            </Plegado>
          )}
          {d.sourceEvents.length > 0 && (
            <Plegado titulo={ENTRY_TEXTS.sections.raw}>
              {d.sourceEvents.map((ev) => (
                <p key={ev.id} className="hm-nota">
                  <code>{maskText(ev.rawText)}</code>
                </p>
              ))}
            </Plegado>
          )}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </div>
      )}
    </Hoja>
  );
}
