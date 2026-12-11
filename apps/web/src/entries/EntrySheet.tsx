import {
  categorySavedText,
  ENTRY_TEXTS,
  entryReason,
  entrySheetOffers,
  maskText,
  merchantScopeNote,
  refundLine,
  ruleLine,
  SHARE_LABEL,
} from "@finanzas/panel";
import type { Category } from "@finanzas/schema";
import {
  CorrectionResponse,
  EntryDetail,
  EntrySummary,
  MerchantImpact,
  OkResponse,
  RecategorizeRuleResponse,
  ReimbursementCandidatesResponse,
  ReimbursementResponse,
  RuleImpact,
} from "@finanzas/schema/api";
import { type ReactNode, useState } from "react";
import { useApi } from "../ApiContext";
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
  const kind = d.amountCents < 0 ? "EXPENSE" : "INCOME";
  const usable = categories.filter((c) => c.kind === kind);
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
        categories={usable}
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

/** Devoluciones: las enganchadas (con «Quitar») y, en un ingreso, enganchar a un gasto. */
function Devoluciones({ d, onDone }: { d: EntryDetail; onDone: (msg: string) => void }) {
  const api = useApi();
  const [candidates, setCandidates] = useState<ReimbursementCandidatesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<string>) => {
    setError(null);
    try {
      onDone(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const loadCandidates = async () => {
    setError(null);
    try {
      setCandidates(
        await api.get(
          `/api/entries/${encodeURIComponent(d.id)}/reimbursement-candidates`,
          ReimbursementCandidatesResponse,
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const income = d.amountCents > 0;
  const offers = entrySheetOffers(d);
  return (
    <div className="hm-devol">
      {d.reimbursements.length > 0 && (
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
      {offers.findRefund &&
        (candidates === null ? (
          <Pildora mini onClick={() => void loadCandidates()}>
            {ENTRY_TEXTS.findRefund}
          </Pildora>
        ) : candidates.candidates.length === 0 ? (
          <p className="hm-nota">{ENTRY_TEXTS.noCandidates}</p>
        ) : (
          <ul className="hm-lista">
            {candidates.candidates.map((c) => (
              <li key={c.entry.id}>
                <span>
                  {formatDate(c.entry.effectiveDate)} · {c.entry.description} ·{" "}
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
                      setCandidates(null);
                      return ENTRY_TEXTS.linked(c.entry.description);
                    })
                  }
                >
                  {ENTRY_TEXTS.link}
                </Pildora>
              </li>
            ))}
          </ul>
        ))}
      {offers.refundHint && <p className="hm-nota">{ENTRY_TEXTS.refundHint}</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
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
  };
  const d = s.data;
  const offers = d ? entrySheetOffers(d) : null;
  const catName = (id: string | null) =>
    id ? (categories.find((c) => c.id === id)?.name ?? id) : "Sin categoría";
  const transfer = async (mark: boolean) => {
    setError(null);
    try {
      await api.send(
        mark ? "POST" : "DELETE",
        `/api/entries/${encodeURIComponent(entryId)}/transfer`,
        EntrySummary,
      );
      done(mark ? ENTRY_TEXTS.marked : ENTRY_TEXTS.unmarked);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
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
                {d.categorySource === "AI" && d.explanation ? ` ${maskText(d.explanation)}` : ""}
              </p>
              {offers.rule && d.ruleId && (
                <LaRegla
                  ruleId={d.ruleId}
                  categories={categories}
                  onDone={done}
                  key={`${d.ruleId}-${version}`}
                />
              )}
              <CambiarCategoria d={d} categories={categories} onDone={done} key={`c-${version}`} />
            </Bloque>
          )}
          {(offers.refunds || offers.link) && (
            <Bloque titulo={ENTRY_TEXTS.sections.refunds}>
              <Devoluciones d={d} onDone={done} key={`d-${version}`} />
            </Bloque>
          )}
          <Bloque titulo={ENTRY_TEXTS.sections.transfer}>
            {d.type === "TRANSFER" ? (
              <>
                <p className="hm-nota">{entryReason(d)}</p>
                {/* Solo lo marcado a mano se desmarca aquí (`entrySheetOffers`: el servidor lo exige). */}
                {offers.unmarkTransfer && (
                  <Pildora mini escribe onClick={() => void transfer(false)}>
                    {ENTRY_TEXTS.unmarkTransfer}
                  </Pildora>
                )}
              </>
            ) : (
              <>
                <p className="hm-nota">{ENTRY_TEXTS.transferNote}</p>
                <Pildora mini escribe onClick={() => void transfer(true)}>
                  {ENTRY_TEXTS.markTransfer}
                </Pildora>
              </>
            )}
          </Bloque>
          {offers.bill && (
            <Bloque titulo={ENTRY_TEXTS.sections.bill}>
              <ConvertirEnRecibo entryId={d.id} />
            </Bloque>
          )}
          {d.sourceEvents.length > 0 && (
            <Bloque titulo={ENTRY_TEXTS.sections.raw}>
              {d.sourceEvents.map((ev) => (
                <p key={ev.id} className="hm-nota">
                  <code>{maskText(ev.rawText)}</code>
                </p>
              ))}
            </Bloque>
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
