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
import { useCallback, useEffect, useState } from "react";
import type { z } from "zod";
import { useApi } from "../ApiContext";
import { resolveLoanItem, undoLoanItem } from "../api";
import { Aviso, Cristal, Esqueleto } from "../cristal";
import { currentMonth, formatMonth } from "../format";
import { Cabecera, Empty, Status } from "../ui";
import { useLoad } from "../useLoad";
import { ClaudeProposals } from "./review/ClaudeProposals";
import { FundSection } from "./review/FundSection";
import { LoansSection } from "./review/LoanItem";
import { MatchesSection } from "./review/MatchesSection";
import { HiddenContentNotice, NotificationsSection } from "./review/Notifications";
import { PendingSection } from "./review/PendingSection";
import { ProposalNote } from "./review/ProposalNote";
import { TransfersSection } from "./review/TransfersSection";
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

/**
 * La cifra de Revisión (013): cuántas cosas quedan por decidir (del mes elegido o de todas; desde
 * 014, cada comercio y cada transferencia una vez, como la insignia), en cristal con su halo, y
 * debajo qué parte del mes fue a revisión.
 */
function HeroRevision({
  count,
  month,
  version,
}: {
  count: number;
  month: string;
  version: number;
}) {
  return (
    <Cristal as="section" halo className="hero tarjeta" aria-labelledby="rev-cifra">
      <div className="izq">
        <p className="que" id="rev-cifra">
          {month ? `Por revisar en ${formatMonth(month)}` : "Por revisar"}
        </p>
        <span className="cifra displayMedium" data-testid="review-count">
          {count}
        </span>
        <ReviewRateLine month={month} version={version} />
      </div>
    </Cristal>
  );
}

/** Selector de mes de la cola. El mes elegido sigue en la lista, con (0), aunque ya no tenga nada. */
function MonthSelect({
  months,
  value,
  onChange,
}: {
  months: ReviewMonth[];
  value: string;
  onChange: (month: string) => void;
}) {
  const total = months.reduce((n, m) => n + m.count, 0);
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

export function Review() {
  const api = useApi();
  // "" = todos los meses. Corregir o confirmar recarga la cola con el mismo mes.
  const [month, setMonth] = useState("");
  const review = useLoad(
    () => api.get("/api/review", ReviewResponse, { month }),
    `review:${month}`,
  );
  // Último resultado recibido: el selector sigue ahí si una carga falla, para poder volver a «Todos».
  const [loaded, setLoaded] = useState<{ month: string; months: ReviewMonth[] } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: los datos que llegan son siempre los del mes pedido, y `month` no debe disparar el efecto.
  useEffect(() => {
    if (review.data) setLoaded({ month, months: review.data.months });
  }, [review.data]);
  const monthOptions = review.data?.months ?? loaded?.months;
  const cats = useLoad(() => api.get("/api/categories", CategoriesResponse), "cats");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Lo último que se resolvió de un préstamo: el aviso ofrece «Deshacer».
  const [undo, setUndo] = useState<{ id: string } | null>(null);
  const closeMessage = useCallback(() => {
    setMessage(null);
    setUndo(null);
  }, []);
  const [error, setError] = useState<string | null>(null);
  // Cada acción hecha cambia el % del mes: la línea se vuelve a pedir.
  const [version, setVersion] = useState(0);

  async function act(run: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      setUndo(null);
      const r = await run();
      setMessage(typeof r === "string" ? r : null);
      review.reload();
      setVersion((v) => v + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const correct = (group: UncategorizedGroup, categoryId: string) =>
    act(async () => {
      const first = group.entries[0];
      if (!first) return;
      const r = await api.send(
        "POST",
        `/api/review/${encodeURIComponent(first.id)}/correct`,
        CorrectionResponse,
        {
          categoryId,
          applyToGroup: true,
        },
      );
      const name = cats.data?.categories.find((c) => c.id === categoryId)?.name ?? "la categoría";
      return r.rule
        ? `Apuntado en ${name}: «${group.merchant || first.description}». Regla ${r.ruleCreated ? "creada" : "actualizada"}; ${r.appliedCount} movimientos más categorizados.`
        : `Apuntado en ${name}. No hay comercio con el que crear una regla.`;
    });

  const accept = (group: UncategorizedGroup, proposal: CategoryProposal) =>
    act(async () => {
      const r = await api.send(
        "POST",
        `/api/review/proposals/${encodeURIComponent(proposal.id)}/accept`,
        AcceptProposalResponse,
      );
      const name =
        cats.data?.categories.find((c) => c.id === proposal.categoryId)?.name ?? "la categoría";
      return r.rule
        ? `Apuntado en ${name}: «${group.merchant || group.entries[0]?.description}». Regla ${r.ruleCreated ? "creada" : "actualizada"}; ${r.appliedCount} movimientos más categorizados.`
        : `Apuntado en ${name}. No hay comercio con el que crear una regla.`;
    });

  /** Resuelve un aviso de préstamo y deja a mano «Deshacer». */
  const resolveLoan = (item: ReviewLoanItem, r: z.input<typeof ResolveLoanItem>, text: string) =>
    act(async () => {
      await resolveLoanItem(api, item.id, r);
      setUndo({ id: item.id });
      return text;
    }).then(() => undefined);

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

  return (
    <section className="pantalla ancha">
      <Cabecera titulo="Revisión">
        {monthOptions && <MonthSelect months={monthOptions} value={month} onChange={setMonth} />}
      </Cabecera>
      {review.data && (
        <HeroRevision count={review.data.decisions} month={month} version={version} />
      )}
      {message && (
        <Aviso
          className="ok"
          texto={message}
          onClose={closeMessage}
          {...(undo
            ? {
                accion: {
                  label: "Deshacer",
                  onClick: () =>
                    void act(async () => {
                      await undoLoanItem(api, undo.id);
                      return "Deshecho: vuelve a la cola.";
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
                <Cristal>
                  {month ? (
                    <Empty>
                      No queda nada por revisar en {formatMonth(month)}.
                      {months.length > 0 &&
                        " Quedan movimientos en otros meses: elige otro mes o «Todos»."}
                    </Empty>
                  ) : (
                    <Empty>No hay nada que revisar. Todo lo importado está categorizado.</Empty>
                  )}
                </Cristal>
              </>
            );
          return (
            <>
              {budgetNotice}
              {/* La limpieza va primero: es lo que más hay (014). */}
              <UncategorizedSection
                uncategorized={uncategorized}
                categories={cats.data?.categories ?? []}
                busy={busy}
                act={act}
                correct={correct}
                accept={accept}
              />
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
    </section>
  );
}
