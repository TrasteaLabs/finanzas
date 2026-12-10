import { maskText } from "@finanzas/panel";
import type { Category } from "@finanzas/schema";
import type { CategoryProposal } from "@finanzas/schema/api";
import { categoryLabel } from "../../CategoryPicker";

/**
 * Propuesta de la IA para un grupo (encargo 001, H1 y H2): la categoría y la confianza, la
 * explicación en lenguaje llano y lo que buscó en internet. «Aceptar» (H7) la pone tal cual y crea
 * la regla; para otra categoría, el selector de siempre.
 */
export function ProposalNote({
  proposal,
  categories,
}: {
  proposal: CategoryProposal;
  categories: readonly Category[];
}) {
  const category = categories.find((c) => c.id === proposal.categoryId);
  // Lo que propone la IA de la casa lo dice la app en primera persona; lo de Claude (el asistente
  // del MCP) va a su nombre (diseno.md, «Revisión»).
  const name = category ? categoryLabel(category, categories) : proposal.categoryId;
  const what =
    proposal.source === "AI"
      ? proposal.categoryId === null
        ? "No sé qué categoría es"
        : `Creo que es ${name}`
      : proposal.categoryId === null
        ? "Claude no sabe qué categoría es"
        : `Claude propone ${name}`;
  const confidence =
    proposal.confidence === null
      ? ""
      : ` (${Math.round(proposal.confidence * 100)} % de seguridad)`;
  return (
    <div className="small" data-testid="proposal">
      <div>
        <strong>
          {what}
          {confidence}
        </strong>
        {proposal.explanation && `: ${maskText(proposal.explanation)}`}
      </div>
      {proposal.searches.length > 0 && (
        <div className="muted">Buscó en internet: {proposal.searches.join(" · ")}</div>
      )}
    </div>
  );
}
