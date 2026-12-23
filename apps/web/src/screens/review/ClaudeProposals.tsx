import { maskText, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import type { Category } from "@finanzas/schema";
import {
  AcceptProposalResponse,
  AcceptRuleProposalResponse,
  EntryProposalResponse,
  type McpEntryProposal,
  ProposalsResponse,
  type RuleProposal,
  RuleProposalResponse,
} from "@finanzas/schema/api";
import type { z } from "zod";
import { useApi } from "../../ApiContext";
import { categoryLabel } from "../../CategoryPicker";
import { useSinServidor } from "../../conexion";
import { formatDate } from "../../format";
import { Money } from "../../ui";
import { useLoad } from "../../useLoad";
import { Decision, nombres } from "./Decision";
import type { Act } from "./tipos";

const OPERATORS: Record<RuleProposal["match"]["operator"], string> = {
  CONTAINS: "contiene",
  EQUALS: "es",
  STARTS_WITH: "empieza por",
  REGEX: "casa con la expresión",
};
const FIELDS: Record<RuleProposal["match"]["field"], string> = {
  description: "el concepto",
  rawText: "el texto original",
};

/**
 * «Propuestas de Claude» (encargo 001, P3; regla 16): lo que Claude ha propuesto por el MCP. Nada
 * cambia hasta que el usuario pulsa «Aceptar»; «Descartar» la cierra sin tocar nada. Si no hay
 * ninguna (o la lista no llega), no sale nada.
 */
export function ClaudeProposals({
  version,
  busy,
  categories,
  act,
}: {
  version: number;
  busy: boolean;
  categories: readonly Category[];
  act: Act;
}) {
  const api = useApi();
  const sinServidor = useSinServidor();
  const proposals = useLoad(() => api.get("/api/proposals", ProposalsResponse), `mcp:${version}`);
  const data = proposals.data;
  if (!data || data.entries.length + data.rules.length === 0) return null;
  const label = (id: string | null) => {
    const category = categories.find((c) => c.id === id);
    return category ? categoryLabel(category, categories) : (id ?? "");
  };
  const send = (path: string, schema: z.ZodType, text: string) =>
    act(async () => {
      await api.send("POST", path, schema);
      return text;
    });
  const id = encodeURIComponent;
  return (
    <Decision
      clave="claude"
      titulo={`Propuestas de Claude (${data.entries.length + data.rules.length})`}
      sub={nombres([
        ...data.entries.map((p) => maskText(p.entry.description)),
        ...data.rules.map((r) => `regla «${maskText(r.match.value)}»`),
      ])}
    >
      <ul className="groups">
        {data.entries.map((p: McpEntryProposal) => (
          <li key={p.id} className="group" data-testid="claude-proposal">
            <div>
              <strong>
                {p.kind === "FLAG"
                  ? "Claude pide revisarlo"
                  : `Claude propone ${label(p.categoryId)}`}
              </strong>
              : {formatDate(p.entry.effectiveDate)} · {p.entry.description} ·{" "}
              <Money cents={p.entry.amountCents} movimiento />
              {p.entry.categoryId && (
                <span className="muted"> (ahora: {label(p.entry.categoryId)})</span>
              )}
            </div>
            <div className="muted small">{p.reason}</div>
            {p.kind === "CATEGORY" && (
              <button
                type="button"
                disabled={busy || sinServidor}
                title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
                onClick={() =>
                  send(
                    `/api/proposals/category/${id(p.id)}/accept`,
                    AcceptProposalResponse,
                    `Hecho: «${p.entry.description}» → ${label(p.categoryId)}, y la regla del comercio creada o actualizada.`,
                  )
                }
              >
                Aceptar
              </button>
            )}
            <button
              type="button"
              disabled={busy || sinServidor}
              title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
              onClick={() =>
                send(
                  `/api/proposals/category/${id(p.id)}/reject`,
                  EntryProposalResponse,
                  "Propuesta descartada: no ha cambiado nada.",
                )
              }
            >
              Descartar
            </button>
          </li>
        ))}
        {data.rules.map((r: RuleProposal) => (
          <li key={r.id} className="group" data-testid="claude-rule">
            <div>
              <strong>Claude propone una regla</strong>: si {FIELDS[r.match.field]}{" "}
              {OPERATORS[r.match.operator]} «{r.match.value}» → {label(r.categoryId)}
            </div>
            <div className="muted small">{r.reason}</div>
            <button
              type="button"
              disabled={busy || sinServidor}
              title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
              onClick={() =>
                send(
                  `/api/proposals/rule/${id(r.id)}/accept`,
                  AcceptRuleProposalResponse,
                  `Regla creada: «${r.match.value}» → ${label(r.categoryId)}. Se aplica a lo que entre desde ahora (en Categorías y reglas puedes aplicarla a lo ya importado).`,
                )
              }
            >
              Aceptar
            </button>
            <button
              type="button"
              disabled={busy || sinServidor}
              title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
              onClick={() =>
                send(
                  `/api/proposals/rule/${id(r.id)}/reject`,
                  RuleProposalResponse,
                  "Regla descartada: no se ha creado nada.",
                )
              }
            >
              Descartar
            </button>
          </li>
        ))}
      </ul>
    </Decision>
  );
}
