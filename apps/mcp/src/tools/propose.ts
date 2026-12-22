/**
 * Herramientas de propuesta (encargo 001, H11 y H12; regla 16): solo crean algo pendiente en
 * `POST /api/proposals/*`. Nada cambia en el libro hasta que el usuario lo acepta en la web.
 */
import {
  EntryProposalResponse,
  FlagRequest,
  ProposeCategoryRequest,
  ProposeRuleRequest,
  RuleProposalResponse,
} from "@finanzas/schema/api";
import type { ToolSpec } from "./spec";

const PENDING_NOTE =
  "Queda pendiente en la web, en Movimientos > «Por decidir» («Propuestas de Claude»): no cambia nada hasta que el usuario la acepte.";

export const proposeTools: readonly ToolSpec[] = [
  {
    name: "propose_category",
    title: "Proponer categoría",
    description: `Propone una categoría para un movimiento, con el motivo en lenguaje llano. ${PENDING_NOTE}`,
    input: ProposeCategoryRequest,
    readOnly: false,
    run: (api, args) =>
      api.post(
        "/api/proposals/category",
        ProposeCategoryRequest.parse(args),
        EntryProposalResponse,
      ),
  },
  {
    name: "propose_rule",
    title: "Proponer regla",
    description: `Propone una regla que pone una categoría a los movimientos que casen (campo «description», operador CONTAINS, EQUALS, STARTS_WITH o REGEX). ${PENDING_NOTE}`,
    input: ProposeRuleRequest,
    readOnly: false,
    run: (api, args) =>
      api.post("/api/proposals/rule", ProposeRuleRequest.parse(args), RuleProposalResponse),
  },
  {
    name: "flag_for_review",
    title: "Marcar para revisar",
    description: `Pide al usuario que revise un movimiento, con el motivo. ${PENDING_NOTE}`,
    input: FlagRequest,
    readOnly: false,
    run: (api, args) =>
      api.post("/api/proposals/flag", FlagRequest.parse(args), EntryProposalResponse),
  },
];
