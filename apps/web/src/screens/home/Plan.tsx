import { GOAL_TEXTS } from "@finanzas/panel";
import { useApi } from "../../ApiContext";
import { getPlan } from "../../api";
import { Cristal } from "../../cristal";
import { Status } from "../../ui";
import { useLoad } from "../../useLoad";
import { CuentaComunCard } from "./CuentaComun";

/**
 * La cuenta común y sus objetivos en Ajustes (013; antes en Inicio, encargo 010, P3). Se pide aparte
 * (`/api/plan`): si falla, se dice la causa y se puede reintentar (024).
 */
export function CuentaComunAjustes() {
  const api = useApi();
  const plan = useLoad(() => getPlan(api), "ajustes-plan");
  if (plan.data) return <CuentaComunCard plan={plan.data} onChanged={plan.reload} />;
  if (plan.error === null) return null;
  return (
    <Cristal as="section" aria-label={GOAL_TEXTS.sharedTitle}>
      <div className="t-cab">
        <h3>{GOAL_TEXTS.sharedTitle}</h3>
      </div>
      <Status s={plan}>{() => null}</Status>
    </Cristal>
  );
}
