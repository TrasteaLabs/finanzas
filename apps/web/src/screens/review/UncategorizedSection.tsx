/**
 * La limpieza de Revisión (encargo 014): lo que está sin categoría, agrupado por la categoría que
 * propone la IA, con «Aceptar» de un clic (ese clic es la confirmación humana); los que no tienen
 * propuesta, donde se marcan varios comercios y se les pone categoría a la vez; y los Bizum y
 * transferencias de personas: los recibidos se atan a un gasto y los
 * enviados se categorizan sin regla.
 */
import { ENTRY_TEXTS, maskText, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import type { Category } from "@finanzas/schema";
import {
  AcceptBatchResponse,
  type CategoryProposal,
  CorrectionResponse,
  type EntrySummary,
  ReimbursementCandidatesResponse,
  ReimbursementResponse,
  ReviewEntryResponse,
  type UncategorizedGroup,
} from "@finanzas/schema/api";
import { useState } from "react";
import { useApi } from "../../ApiContext";
import { CategoryPicker, categoryLabel } from "../../CategoryPicker";
import { useSinServidor } from "../../conexion";
import { Pildora } from "../../cristal";
import { formatDate } from "../../format";
import { Money } from "../../ui";
import { Decision, nombres } from "./Decision";
import { ProposalNote } from "./ProposalNote";
import type { Act } from "./tipos";

type Props = {
  uncategorized: UncategorizedGroup[];
  categories: Category[];
  busy: boolean;
  act: Act;
  correct: (group: UncategorizedGroup, categoryId: string) => Promise<void>;
  accept: (group: UncategorizedGroup, proposal: CategoryProposal) => Promise<void>;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const nameOf = (g: UncategorizedGroup) =>
  maskText(g.merchant || g.entries[0]?.description || "este grupo");

/** Bloques por categoría propuesta, los de más comercios primero; «Sin propuesta» aparte. */
export function blocksOf(groups: readonly UncategorizedGroup[]) {
  const byCategory = new Map<string, UncategorizedGroup[]>();
  const none: UncategorizedGroup[] = [];
  for (const g of groups) {
    const id = g.proposal?.categoryId;
    if (id === undefined || id === null) {
      none.push(g);
      continue;
    }
    byCategory.set(id, [...(byCategory.get(id) ?? []), g]);
  }
  const blocks = [...byCategory].map(([categoryId, list]) => ({
    categoryId,
    groups: list,
    count: list.reduce((n, g) => n + g.count, 0),
    totalCents: list.reduce((n, g) => n + g.totalCents, 0),
  }));
  blocks.sort((a, b) => b.groups.length - a.groups.length || b.count - a.count);
  return { blocks, none };
}

/**
 * Qué categorías ofrece el selector a unos movimientos (020): si hay algún gasto, solo las de gasto
 * (es lo que vale para todos); si todos son ingresos, las de ingreso y, aparte, las de gasto.
 */
const signOf = (entries: readonly EntrySummary[]) =>
  entries.some((e) => e.amountCents < 0) ? -1 : 1;

/** Un comercio: lo que se lee, la nota de la IA y sus acciones de siempre. */
function MerchantRow({
  g,
  categories,
  busy,
  act,
  correct,
  accept,
  check,
}: Omit<Props, "uncategorized"> & {
  g: UncategorizedGroup;
  check?: { checked: boolean; onChange: (on: boolean) => void };
}) {
  const api = useApi();
  const sinServidor = useSinServidor();
  const propuesta = g.proposal != null && g.proposal.categoryId !== null;
  const otra = (
    <>
      <CategoryPicker
        categories={categories}
        amountCents={signOf(g.entries)}
        label={`Categoría para ${nameOf(g)}`}
        disabled={busy || sinServidor}
        onPick={(id) => correct(g, id)}
      />
      <button
        type="button"
        disabled={busy || sinServidor}
        title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
        onClick={() =>
          act(async () => {
            for (const e of g.entries)
              await api.send(
                "POST",
                `/api/review/${encodeURIComponent(e.id)}/confirm`,
                ReviewEntryResponse,
              );
            return "Dejado sin categoría.";
          })
        }
      >
        Dejar sin categoría
      </button>
    </>
  );
  return (
    <li className="group" data-testid="group">
      <div>
        {check && (
          <input
            type="checkbox"
            className="marca"
            aria-label={`Marcar ${nameOf(g)}`}
            checked={check.checked}
            onChange={(e) => check.onChange(e.target.checked)}
          />
        )}
        <strong>{g.merchant || "(sin comercio)"}</strong>
        <span className="muted">
          {" "}
          · {plural(g.count, "movimiento", "movimientos")} · <Money cents={g.totalCents} />
        </span>
      </div>
      <div className="muted small">
        {g.entries
          .slice(0, 3)
          .map((e) => `${formatDate(e.effectiveDate)} ${e.description}`)
          .join(" · ")}
      </div>
      {g.proposal && <ProposalNote proposal={g.proposal} categories={categories} />}
      {propuesta && (
        <button
          type="button"
          disabled={busy || sinServidor}
          title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
          onClick={() => g.proposal && accept(g, g.proposal)}
        >
          Aceptar
        </button>
      )}
      {propuesta ? (
        <details className="otra-cosa">
          <summary>Es otra cosa</summary>
          <div className="acc">{otra}</div>
        </details>
      ) : (
        otra
      )}
    </li>
  );
}

/** Acepta de una vez los comercios dados, cada uno con su categoría. */
function useAcceptBatch(act: Act) {
  const api = useApi();
  return (items: Array<{ group: UncategorizedGroup; categoryId: string }>, label: string) =>
    act(async () => {
      const r = await api.send("POST", "/api/review/accept-batch", AcceptBatchResponse, {
        items: items.flatMap(({ group, categoryId }) => {
          const first = group.entries[0];
          return first ? [{ entryId: first.id, categoryId }] : [];
        }),
      });
      return {
        texto: `Apuntados en ${label}: ${plural(r.merchants, "comercio", "comercios")} y ${plural(r.entries, "movimiento", "movimientos")}. ${plural(r.rulesCreated + r.rulesUpdated, "regla", "reglas")} para los siguientes.`,
        undo: r.undo,
      };
    });
}

function ProposalBlock({
  block,
  ...rest
}: Omit<Props, "uncategorized"> & { block: ReturnType<typeof blocksOf>["blocks"][number] }) {
  const { categories, busy, act } = rest;
  const acceptBatch = useAcceptBatch(act);
  const category = categories.find((c) => c.id === block.categoryId);
  const label = category ? categoryLabel(category, categories) : "la categoría propuesta";
  const aceptar = () =>
    acceptBatch(
      block.groups.map((group) => ({ group, categoryId: block.categoryId })),
      label,
    );
  return (
    <Decision
      clave={`propuesta-${block.categoryId}`}
      testid="cleanup-block"
      titulo={`¿${label}?`}
      sub={`${nombres(block.groups.map(nameOf))} · ${plural(block.count, "movimiento", "movimientos")}`}
      cents={block.totalCents}
      accion={
        <Pildora
          mini
          escribe
          disabled={busy}
          aria-label={`Aceptar ${label} para ${plural(block.groups.length, "comercio", "comercios")}`}
          onClick={aceptar}
        >
          Aceptar
        </Pildora>
      }
    >
      <div className="acc">
        <Pildora variante="prim" escribe disabled={busy} onClick={aceptar}>
          Aceptar todo el grupo
        </Pildora>
        <span className="muted small">
          Si alguno no es de {label}, cámbialo antes en «Es otra cosa».
        </span>
      </div>
      <ul className="groups">
        {block.groups.map((g) => (
          <MerchantRow key={g.entries[0]?.id ?? g.merchant} g={g} {...rest} />
        ))}
      </ul>
    </Decision>
  );
}

function NoProposalBlock({
  groups,
  ...rest
}: Omit<Props, "uncategorized"> & { groups: UncategorizedGroup[] }) {
  const { categories, busy, act } = rest;
  const acceptBatch = useAcceptBatch(act);
  const sinServidor = useSinServidor();
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const key = (g: UncategorizedGroup) => g.entries[0]?.id ?? g.merchant;
  const chosen = groups.filter((g) => marked.has(key(g)));
  const toggle = (g: UncategorizedGroup, on: boolean) =>
    setMarked((prev) => {
      const next = new Set(prev);
      if (on) next.add(key(g));
      else next.delete(key(g));
      return next;
    });
  return (
    <Decision
      clave="sin-propuesta"
      testid="cleanup-none"
      titulo={`Elegir categoría (${plural(groups.length, "comercio", "comercios")})`}
      sub={nombres(groups.map(nameOf))}
    >
      <div className="acc">
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            setMarked(chosen.length === groups.length ? new Set() : new Set(groups.map(key)))
          }
        >
          {chosen.length === groups.length ? "Desmarcar todos" : "Marcar todos"}
        </button>
        <CategoryPicker
          categories={categories}
          amountCents={signOf(chosen.flatMap((g) => g.entries))}
          label={`Categoría para los marcados (${chosen.length})`}
          disabled={busy || sinServidor || chosen.length === 0}
          onPick={(categoryId) => {
            const category = categories.find((c) => c.id === categoryId);
            const label = category ? categoryLabel(category, categories) : "la categoría";
            void acceptBatch(
              chosen.map((group) => ({ group, categoryId })),
              label,
            ).then(() => setMarked(new Set()));
          }}
        />
      </div>
      <ul className="groups">
        {groups.map((g) => (
          <MerchantRow
            key={key(g)}
            g={g}
            {...rest}
            check={{ checked: marked.has(key(g)), onChange: (on) => toggle(g, on) }}
          />
        ))}
      </ul>
    </Decision>
  );
}

const SHARE_LABEL = { HALF: "la mitad", THIRD: "un tercio", QUARTER: "un cuarto" } as const;

/** Un Bizum recibido: «Es la devolución de un gasto» y, al abrirlo, sus candidatos (como la hoja). */
function ReceivedRow({ entry, busy, act }: { entry: EntrySummary; busy: boolean; act: Act }) {
  const api = useApi();
  const sinServidor = useSinServidor();
  const [candidates, setCandidates] = useState<ReimbursementCandidatesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    setError(null);
    try {
      setCandidates(
        await api.get(
          `/api/entries/${encodeURIComponent(entry.id)}/reimbursement-candidates`,
          ReimbursementCandidatesResponse,
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <li className="group" data-testid="person-received">
      <div>
        <strong>{entry.description}</strong>
        <span className="muted">
          {" "}
          · {formatDate(entry.effectiveDate)} · <Money cents={entry.amountCents} movimiento />
        </span>
      </div>
      {candidates === null ? (
        <button type="button" disabled={busy} onClick={() => void open()}>
          {ENTRY_TEXTS.findRefund}
        </button>
      ) : candidates.candidates.length === 0 ? (
        <div className="muted small">{ENTRY_TEXTS.noCandidates}</div>
      ) : (
        <div>
          <p className="muted small">¿De qué gasto es? (los 45 días anteriores)</p>
          <ul className="candidatos">
            {candidates.candidates.map((c) => (
              <li key={c.entry.id}>
                <span>
                  {formatDate(c.entry.effectiveDate)} · {c.entry.description} ·{" "}
                  <Money cents={c.entry.amountCents} />
                  {c.share && <span className="muted"> · es {SHARE_LABEL[c.share]}</span>}
                </span>
                <button
                  type="button"
                  disabled={busy || sinServidor}
                  title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
                  onClick={() =>
                    act(async () => {
                      await api.send("POST", "/api/reimbursements", ReimbursementResponse, {
                        incomeEntryId: entry.id,
                        expenseEntryId: c.entry.id,
                      });
                      return ENTRY_TEXTS.linked(c.entry.description);
                    })
                  }
                >
                  {ENTRY_TEXTS.link}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </li>
  );
}

/** Un Bizum enviado: categoría para este movimiento, sin regla (el siguiente puede ser otra cosa). */
function SentRow({
  entry,
  categories,
  busy,
  act,
}: {
  entry: EntrySummary;
  categories: Category[];
  busy: boolean;
  act: Act;
}) {
  const api = useApi();
  const sinServidor = useSinServidor();
  return (
    <li className="group" data-testid="person-sent">
      <div>
        <strong>{entry.description}</strong>
        <span className="muted">
          {" "}
          · {formatDate(entry.effectiveDate)} · <Money cents={entry.amountCents} movimiento />
        </span>
      </div>
      <CategoryPicker
        categories={categories}
        amountCents={entry.amountCents}
        label={`Categoría para ${entry.description}`}
        disabled={busy || sinServidor}
        onPick={(categoryId) =>
          act(async () => {
            const r = await api.send(
              "POST",
              `/api/review/${encodeURIComponent(entry.id)}/correct`,
              CorrectionResponse,
              { categoryId, createRule: false },
            );
            const name = categories.find((c) => c.id === categoryId)?.name ?? "la categoría";
            return { texto: `Apuntado en ${name}, solo este (sin regla).`, undo: r.undo };
          })
        }
      />
      <button
        type="button"
        disabled={busy || sinServidor}
        title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
        onClick={() =>
          act(async () => {
            await api.send(
              "POST",
              `/api/review/${encodeURIComponent(entry.id)}/confirm`,
              ReviewEntryResponse,
            );
            return "Dejado sin categoría.";
          })
        }
      >
        Dejar sin categoría
      </button>
    </li>
  );
}

function PeopleSection({
  groups,
  categories,
  busy,
  act,
}: {
  groups: UncategorizedGroup[];
  categories: Category[];
  busy: boolean;
  act: Act;
}) {
  const entries = groups.flatMap((g) => g.entries);
  const received = entries.filter((e) => e.amountCents > 0);
  const sent = entries.filter((e) => e.amountCents < 0);
  return (
    <Decision
      clave="personas"
      titulo={`Bizum y transferencias de personas (${entries.length})`}
      sub={nombres(entries.map((e) => maskText(e.description)))}
    >
      <p className="muted small">
        Lo que te devolvieron se ata a su gasto (no cuenta como ingreso y el gasto baja). Lo que
        mandaste es un gasto: dale categoría.
      </p>
      {received.length > 0 && (
        <>
          <h4>Recibidos ({received.length})</h4>
          <ul className="groups">
            {received.map((e) => (
              <ReceivedRow key={e.id} entry={e} busy={busy} act={act} />
            ))}
          </ul>
        </>
      )}
      {sent.length > 0 && (
        <>
          <h4>Enviados ({sent.length})</h4>
          <ul className="groups">
            {sent.map((e) => (
              <SentRow key={e.id} entry={e} categories={categories} busy={busy} act={act} />
            ))}
          </ul>
        </>
      )}
    </Decision>
  );
}

/** Lo que está sin categoría, en filas de «Por decidir»: cada propuesta, lo demás y las personas. */
export function UncategorizedSection(props: Props) {
  const { uncategorized, ...rest } = props;
  const people = uncategorized.filter((g) => g.person);
  const { blocks, none } = blocksOf(uncategorized.filter((g) => !g.person));
  return (
    <>
      {blocks.map((b) => (
        <ProposalBlock key={b.categoryId} block={b} {...rest} />
      ))}
      {none.length > 0 && <NoProposalBlock groups={none} {...rest} />}
      {people.length > 0 && (
        <PeopleSection
          groups={people}
          categories={rest.categories}
          busy={rest.busy}
          act={rest.act}
        />
      )}
    </>
  );
}
