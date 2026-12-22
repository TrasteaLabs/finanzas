import { DECIDE_TITLE, decideCount, REVIEW_TEXTS } from "@finanzas/panel";
import type { ResolveLoanItem } from "@finanzas/schema";
import {
  AcceptProposalResponse,
  CategoriesResponse,
  type CategoryProposal,
  type ConfirmExactTransfersResponse,
  CorrectionResponse,
  type IgnoreResponse,
  type OkResponse,
  type ReviewEntryResponse,
  type ReviewLoanItem,
  type ReviewMonth,
  ReviewRateResponse,
  ReviewResponse,
  type TransferResponse,
  type UncategorizedGroup,
} from "@finanzas/schema/api";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import type { z } from "zod";
import { useApi } from "../ApiContext";
import {
  ENTRIES_CHANGED,
  notifyEntriesChanged,
  resolveLoanItem,
  undoAction,
  undoLoanItem,
} from "../api";
import { Aviso, Cristal, Esqueleto } from "../cristal";
import { currentMonth, formatMonth } from "../format";
import { Empty, Status } from "../ui";
import { useLoad } from "../useLoad";
import { ClaudeProposals } from "./review/ClaudeProposals";
import { FundSection } from "./review/FundSection";
import { LoansSection } from "./review/LoanItem";
import { MatchesSection } from "./review/MatchesSection";
import { HiddenContentNotice, NotificationsSection } from "./review/Notifications";
import { PendingSection } from "./review/PendingSection";
import { ProposalNote } from "./review/ProposalNote";
import { TransfersSection } from "./review/TransfersSection";
import type { Act, Hecho } from "./review/tipos";
import { UncategorizedSection } from "./review/UncategorizedSection";

export { ClaudeProposals, HiddenContentNotice, ProposalNote };

/**
 * «Octubre de 2026: el 12 % necesitó tu ayuda» (encargo 001, H8): el mes elegido o, con «Todos», el actual.
 * Si la estadística no llega o no trae ese mes, no sale nada: no es lo importante de la pantalla.
 */
function ReviewRateLine({ month, version }: { month: string; version: number }) {
  const api = useApi();
  const rate = useLoad(
    () => api.get("/api/stats/review-rate", ReviewRateResponse, { months: "12" }),
    `review-rate:${version}`,
  );
  const shown = month || currentMonth();
  const row = rate.data?.find((m) => m.month === shown);
  if (!row) return null;
  const name = formatMonth(shown);
  const label = name.charAt(0).toUpperCase() + name.slice(1);
  return (
    <p className="muted small" data-testid="review-rate">
      {row.total === 0
        ? `${label}: sin movimientos del banco`
        : `${label}: el ${Math.round(row.rateBp / 100)} % necesitó tu ayuda`}
    </p>
  );
}

/** Selector de mes de la cola. El mes elegido sigue en la lista, con (0), aunque ya no tenga nada. */
function MonthSelect({
  months,
  total,
  value,
  onChange,
}: {
  months: ReviewMonth[];
  total: number;
  value: string;
  onChange: (month: string) => void;
}) {
  const options =
    value && !months.some((m) => m.month === value)
      ? [...months, { month: value, count: 0 }].sort((a, b) => (a.month < b.month ? 1 : -1))
      : months;
  return (
    <label className="month">
      Mes
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Todos ({total})</option>
        {options.map((m) => (
          <option key={m.month} value={m.month}>
            {formatMonth(m.month)} ({m.count})
          </option>
        ))}
      </select>
    </label>
  );
}

/** Lo que cuenta una respuesta: el total de toda la cola. */
type Contado = { month: string; months: ReviewMonth[]; total: number };

/**
 * «Por decidir» (023): lo que era la pantalla Revisión, como una zona arriba de Movimientos. Es una
 * línea con cuántas cosas esperan (cada comercio y cada transferencia una vez, el mismo número del
 * menú); al abrirla salen todas en su sitio. Sin nada que decidir no ocupa sitio.
 */
export function PorDecidir({ open, onOpen }: { open: boolean; onOpen: (open: boolean) => void }) {
  const api = useApi();
  // "" = todos los meses. Corregir o confirmar recarga la cola con el mismo mes.
  const [month, setMonth] = useState("");
  const review = useLoad(
    () => api.get("/api/review", ReviewResponse, { month }),
    `review:${month}`,
  );
  // Último resultado recibido: el selector sigue ahí si una carga falla, para poder volver a «Todos».
  // Antes de pintar: si no, la lista del mes nuevo sale un instante con el selector de antes.
  const [loaded, setLoaded] = useState<Contado | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: los datos que llegan son siempre los del mes pedido, y `month` no debe disparar el efecto.
  useLayoutEffect(() => {
    if (review.data)
      setLoaded({ month, months: review.data.months, total: decideCount(review.data) });
  }, [review.data]);
  const total = loaded?.total ?? 0;
  const { reload } = review;
  const cats = useLoad(() => api.get("/api/categories", CategoriesResponse), "cats");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Lo último que se hizo de un toque: el aviso ofrece «Deshacer» (préstamos y, desde el 023, las
  // categorías y los grupos).
  const [undo, setUndo] = useState<{ run: () => Promise<unknown> } | null>(null);
  const closeMessage = useCallback(() => {
    setMessage(null);
    setUndo(null);
  }, []);
  const [error, setError] = useState<string | null>(null);
  // Cada acción hecha cambia el % del mes: la línea se vuelve a pedir.
  const [version, setVersion] = useState(0);
  // Lo que cambia aquí o en la hoja de un movimiento: la zona, la lista y el menú, a la vez.
  useEffect(() => {
    const on = () => {
      reload();
      setVersion((v) => v + 1);
    };
    window.addEventListener(ENTRIES_CHANGED, on);
    return () => window.removeEventListener(ENTRIES_CHANGED, on);
  }, [reload]);

  const act: Act = async (run) => {
    setBusy(true);
    setError(null);
    try {
      setUndo(null);
      const r = await run();
      const undoId = typeof r === "object" ? r.undo : undefined;
      if (undoId !== undefined) setUndo({ run: () => undoAction(api, undoId) });
      setMessage((typeof r === "object" ? r.texto : r) ?? null);
      notifyEntriesChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  /** Lo que se dice al poner una categoría, y con qué se deshace. */
  const corregido = (
    r: CorrectionResponse,
    categoryId: string | null,
    comercio: string | undefined,
  ): Hecho => {
    const name = cats.data?.categories.find((c) => c.id === categoryId)?.name ?? "la categoría";
    return {
      texto: r.rule
        ? `Apuntado en ${name}: «${comercio}». Regla ${r.ruleCreated ? "creada" : "actualizada"}; ${r.appliedCount} movimientos más categorizados.`
        : `Apuntado en ${name}. No hay comercio con el que crear una regla.`,
      undo: r.undo,
    };
  };

  const correct = (group: UncategorizedGroup, categoryId: string) =>
    act(async () => {
      const first = group.entries[0];
      if (!first) return undefined;
      const r = await api.send(
        "POST",
        `/api/review/${encodeURIComponent(first.id)}/correct`,
        CorrectionResponse,
        {
          categoryId,
          applyToGroup: true,
        },
      );
      return corregido(r, categoryId, group.merchant || first.description);
    });

  const accept = (group: UncategorizedGroup, proposal: CategoryProposal) =>
    act(async () => {
      const r = await api.send(
        "POST",
        `/api/review/proposals/${encodeURIComponent(proposal.id)}/accept`,
        AcceptProposalResponse,
      );
      return corregido(r, proposal.categoryId, group.merchant || group.entries[0]?.description);
    });

  /** Resuelve un aviso de préstamo y deja a mano «Deshacer». */
  const resolveLoan = (item: ReviewLoanItem, r: z.input<typeof ResolveLoanItem>, text: string) =>
    act(async () => {
      await resolveLoanItem(api, item.id, r);
      setUndo({ run: () => undoLoanItem(api, item.id) });
      return text;
    });

  const post = (
    path: string,
    schema:
      | typeof ReviewEntryResponse
      | typeof IgnoreResponse
      | typeof TransferResponse
      | typeof OkResponse
      | typeof ConfirmExactTransfersResponse,
    text: string,
  ) =>
    act(async () => {
      await api.send("POST", path, schema);
      return text;
    });

  const avisos = (
    <>
      {message && (
        <Aviso
          className="ok"
          texto={message}
          onClose={closeMessage}
          {...(undo
            ? {
                accion: {
                  label: REVIEW_TEXTS.undo,
                  onClick: () =>
                    void act(async () => {
                      await undo.run();
                      return REVIEW_TEXTS.undone;
                    }),
                },
              }
            : {})}
        />
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  );
  const lista = (
    <>
      <HiddenContentNotice />
      <ClaudeProposals
        version={version}
        busy={busy}
        categories={cats.data?.categories ?? []}
        act={act}
      />
      <Status s={review}>
        {({
          uncategorized,
          pending,
          transfers,
          matches,
          notifications,
          fund = [],
          loans = [],
          months,
          aiBudgetReached,
          aiWaiting,
        }) => {
          // Al cambiar de mes, `review.data` sigue siendo el del mes anterior hasta que llega el nuevo.
          if (review.loading && loaded?.month !== month) return <Esqueleto />;
          const budgetNotice = aiBudgetReached ? (
            <p role="status" className="warning" data-testid="ai-budget">
              Se ha llegado al tope de gasto de la IA de este mes: lo nuevo que no reconozca una
              regla se queda aquí sin propuesta hasta el mes que viene
              {aiWaiting > 0 ? ` (${aiWaiting} comercios esperan)` : ""}.
            </p>
          ) : (
            aiWaiting > 0 && (
              <p role="status" className="muted small" data-testid="ai-waiting">
                La IA está mirando {aiWaiting} {aiWaiting === 1 ? "comercio" : "comercios"}: sus
                propuestas irán apareciendo aquí.
              </p>
            )
          );
          const proposed = transfers.filter((t) => t.status === "PROPOSED");
          const proposedMatches = matches.filter((m) => m.status === "PROPOSED");
          if (
            uncategorized.length +
              pending.length +
              proposed.length +
              proposedMatches.length +
              notifications.length +
              fund.length +
              loans.length ===
            0
          )
            return (
              <>
                {budgetNotice}
                {/* Sin mes, lo que queda es lo del asistente, que ya sale arriba. */}
                {month && (
                  <Cristal>
                    <Empty>
                      No queda nada por decidir en {formatMonth(month)}.
                      {months.length > 0 && " Queda en otros meses: elige otro o «Todos»."}
                    </Empty>
                  </Cristal>
                )}
              </>
            );
          return (
            <>
              {budgetNotice}
              {/* La limpieza va primero: es lo que más hay (014). */}
              {uncategorized.length > 0 && (
                <UncategorizedSection
                  uncategorized={uncategorized}
                  categories={cats.data?.categories ?? []}
                  busy={busy}
                  act={act}
                  correct={correct}
                  accept={accept}
                />
              )}
              {proposedMatches.length > 0 && (
                <MatchesSection matches={proposedMatches} busy={busy} post={post} />
              )}
              {fund.length > 0 && <FundSection fund={fund} busy={busy} act={act} />}
              {loans.length > 0 && <LoansSection loans={loans} busy={busy} resolve={resolveLoan} />}
              {notifications.length > 0 && (
                <NotificationsSection notifications={notifications} busy={busy} post={post} />
              )}
              {pending.length > 0 && <PendingSection pending={pending} busy={busy} post={post} />}
              {proposed.length > 0 && (
                <TransfersSection proposed={proposed} busy={busy} post={post} />
              )}
            </>
          );
        }}
      </Status>
    </>
  );
  // Cerrada o sin nada, un fallo de la cola no se cuenta aquí: la lista de abajo ya dirá el suyo.
  if (total === 0 && open && review.error) return <Status s={review}>{() => null}</Status>;

  // Los avisos van siempre en el mismo sitio: al resolver lo último, «Deshacer» no pierde el foco.
  return (
    <>
      {avisos}
      {total > 0 && (
        <section className="decidir" aria-label={DECIDE_TITLE}>
          <Cristal className="decidir-cab">
            <h3>
              <button
                type="button"
                className="decidir-abrir t"
                aria-expanded={open}
                aria-controls="decidir-lista"
                onClick={() => onOpen(!open)}
              >
                <span className="decidir-t">{DECIDE_TITLE}</span>
                <span className="insignia" data-testid="review-count">
                  {total}
                </span>
                <span className="decidir-v">{open ? "Cerrar" : "Revisar"}</span>
              </button>
            </h3>
            {open && (
              <div className="decidir-mes">
                <MonthSelect
                  months={loaded?.months ?? []}
                  total={total}
                  value={month}
                  onChange={setMonth}
                />
                <ReviewRateLine month={month} version={version} />
              </div>
            )}
          </Cristal>
          <div id="decidir-lista" className="decidir-lista" hidden={!open}>
            {open && lista}
          </div>
        </section>
      )}
    </>
  );
}
