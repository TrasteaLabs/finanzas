import { useApi } from "../../ApiContext";
import { getPlan } from "../../api";
import { useLoad } from "../../useLoad";
import { CuentaComunCard } from "./CuentaComun";

/**
 * La cuenta común y sus objetivos en Ajustes (013; antes en Inicio, encargo 010, P3). Se pide aparte
 * (`/api/plan`): si falla, Ajustes sigue igual sin esta tarjeta.
 */
export function CuentaComunAjustes() {
  const api = useApi();
  const plan = useLoad(() => getPlan(api), "ajustes-plan");
  if (!plan.data) return null;
  return <CuentaComunCard plan={plan.data} onChanged={plan.reload} />;
}
