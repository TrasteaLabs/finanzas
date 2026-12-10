/**
 * `get_goals` (encargo 010, P3, H16): la cuenta común (saldo, apartado y libre), los objetivos con
 * su ritmo y el techo de gasto con lo que se lleva gastado, en una lectura de `GET /api/plan`. Solo
 * lee: crear, apartar o borrar objetivos es cosa del usuario, desde la web o el móvil. Las frases
 * son las mismas que enseñan la web y el móvil (`@finanzas/panel`).
 */
import { capText, goalText, sharedText } from "@finanzas/panel";
import { PlanResponse } from "@finanzas/schema";
import { z } from "zod";
import type { ToolSpec } from "./spec";

export const NOTHING_SET = "No hay cuenta común, objetivos ni techo de gasto configurados.";

export const goalsTools: readonly ToolSpec[] = [
  {
    name: "get_goals",
    title: "Objetivos y techo",
    description:
      "La cuenta común (saldo, apartado y libre), los objetivos de ahorro con su ritmo y el techo de gasto del mes con lo gastado. Solo lee: no aparta ni crea nada.",
    input: z.strictObject({}),
    readOnly: true,
    run: async (api) => {
      const plan = await api.get("/api/plan", PlanResponse);
      if (plan.shared === null && plan.goals.length === 0 && !plan.cap.on) return NOTHING_SET;
      const shared = plan.shared === null ? null : sharedText(plan.shared);
      return {
        sharedAccount:
          plan.shared === null
            ? {
                note: "Aún no se ha elegido la cuenta común.",
                candidates: plan.candidates.map((c) => c.name),
              }
            : {
                name: plan.shared.name,
                balanceCents: plan.shared.balanceCents,
                savedCents: plan.shared.savedCents,
                freeCents: plan.shared.freeCents,
                summary: shared?.line,
                usedNote: shared?.used,
              },
        goals: plan.goals.map((g) => ({
          name: g.name,
          targetCents: g.targetCents,
          savedCents: g.savedCents,
          leftCents: g.leftCents,
          dueOn: g.dueOn,
          pct: g.pct,
          done: g.done,
          rate: goalText(g).rate,
        })),
        cap: plan.cap.on
          ? {
              capCents: plan.cap.cents,
              spentCents: plan.cap.spentCents,
              leftCents: plan.cap.leftCents,
              pct: plan.cap.pct,
              state: capText(plan.cap).state,
              daysLeft: plan.cap.daysLeft,
              period: { from: plan.cap.period.from, to: plan.cap.period.to },
              summary: capText(plan.cap).line,
            }
          : { on: false, suggestedCents: plan.cap.suggestedCents },
      };
    },
  },
];
