import { maskText, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import type { ReviewFundItem } from "@finanzas/schema/api";
import { useApi } from "../../ApiContext";
import { acceptFundItem, rejectFundItem } from "../../api";
import { useSinServidor } from "../../conexion";
import { formatDate } from "../../format";
import { Money } from "../../ui";
import { Decision, nombres } from "./Decision";
import type { Act } from "./tipos";

/** «Compras del fondo»: avisos de aportaciones al fondo con sus respuestas. */
export function FundSection({
  fund,
  busy,
  act,
}: {
  fund: ReviewFundItem[];
  busy: boolean;
  act: Act;
}) {
  const api = useApi();
  const sinServidor = useSinServidor();
  return (
    <Decision
      clave="fondo"
      titulo={`Compras del fondo (${fund.length})`}
      sub={nombres(
        fund.map((f) => (f.entry ? maskText(f.entry.description) : "Aportación prevista")),
      )}
    >
      <ul className="groups">
        {fund.map((f: ReviewFundItem) => (
          <li key={f.id} className="group" data-testid="fund-item">
            <div>
              {f.entry ? (
                <>
                  {formatDate(f.entry.effectiveDate)} · {f.entry.description} ·{" "}
                  <Money cents={f.entry.amountCents} movimiento />
                </>
              ) : (
                <>
                  Aportación prevista · {formatDate(f.dueDate ?? "")} ·{" "}
                  <Money cents={f.amountCents} />
                </>
              )}
            </div>
            <div className="muted small">{maskText(f.explanation)}</div>
            {f.kind === "MISSED_BUY" && (
              <button
                type="button"
                disabled={busy || sinServidor}
                title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
                onClick={() =>
                  act(async () => {
                    await acceptFundItem(api, f.id);
                    return "De acuerdo: aportación archivada.";
                  })
                }
              >
                De acuerdo, no la hubo
              </button>
            )}
            {f.kind === "RECLASSIFY" && (
              <>
                <button
                  type="button"
                  disabled={busy || sinServidor}
                  title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
                  onClick={() =>
                    act(async () => {
                      await acceptFundItem(api, f.id);
                      return "Pasada a aportación al fondo.";
                    })
                  }
                >
                  Pasar a aportación
                </button>
                <button
                  type="button"
                  disabled={busy || sinServidor}
                  title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
                  onClick={() =>
                    act(async () => {
                      await rejectFundItem(api, f.id);
                      return "Se queda como está.";
                    })
                  }
                >
                  Dejar como está
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </Decision>
  );
}
