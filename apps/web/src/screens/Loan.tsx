import { formatCents, formatEuros, loanTexts, myDebt } from "@finanzas/panel";
import type { LoanDetail, LoanRowState } from "@finanzas/schema";
import { useState } from "react";
import { useApi } from "../ApiContext";
import { getLoan } from "../api";
import { Aviso, Banda, Cifra, Cristal, Icono, LineaDatos, Pildora } from "../cristal";
import { formatDate } from "../format";
import { Cabecera, Empty, Status } from "../ui";
import { useLoad } from "../useLoad";
import { AjustarSaldo } from "./loan/AjustarSaldo";
import { CambiarTipo } from "./loan/CambiarTipo";
import { Cuadro, CuotaDetalle } from "./loan/Cuadro";
import { formatRate } from "./loan/formato";
import { GraficaCapitalIntereses } from "./loan/Grafica";
import { Simulador } from "./loan/Simulador";
import { Vivienda } from "./loan/Vivienda";
import { BarraPagado } from "./Worth";

export { chartSummary, formatRate, yearlyBars } from "./loan/formato";
export { EJE_PX, useEscalaSvg } from "./loan/Grafica";

const madridDate = (d: Date): string =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(d);

function Ficha({
  detail,
  today,
  reload,
}: {
  detail: LoanDetail;
  today: string;
  reload: () => void;
}) {
  const [open, setOpen] = useState<
    { kind: "row"; row: LoanRowState } | { kind: "rate" } | { kind: "balance" } | null
  >(null);
  const [message, setMessage] = useState<string | null>(null);
  const known = detail.pendingCents !== null;
  const debt = myDebt(detail);
  const paidOff = known && (detail.pendingCents === 0 || detail.closedOn !== null);
  const lastPaid = detail.rows.filter((r) => r.paid).at(-1)?.dueOn ?? null;
  const hasInterest = detail.interestPaidCents + detail.interestLeftCents > 0;
  const close = () => setOpen(null);
  const done = (text: string) => {
    setOpen(null);
    setMessage(text);
    reload();
  };
  return (
    <>
      {message && <Aviso className="ok" texto={message} onClose={() => setMessage(null)} />}
      <p className="muted">
        {detail.lender}
        {detail.sharePct < 100 ? ` · ${loanTexts.share(detail.sharePct)}` : ""}
      </p>

      {debt === null ? (
        <Cristal as="section">
          <Empty
            acciones={
              <Pildora variante="prim" icono="check" onClick={() => setOpen({ kind: "balance" })}>
                Poner el saldo pendiente
              </Pildora>
            }
          >
            Aún no me has dicho cuánto queda por pagar. Este préstamo no cuenta en Debo hasta que lo
            pongas.
          </Empty>
        </Cristal>
      ) : (
        <Cristal as="section" halo className="hero tarjeta" aria-label="Lo que debes">
          <div className="izq">
            <p className="muted">{paidOff ? "Lo que debías" : "Lo que debes"}</p>
            <Cifra cents={debt.cents} />
            {paidOff ? (
              <LineaDatos
                tramos={[`Pagado el ${formatDate(detail.closedOn ?? lastPaid ?? today)}`]}
              />
            ) : (
              <LineaDatos
                tramos={[
                  debt.of,
                  loanTexts.left(detail.installmentsLeft),
                  detail.endsOn ? loanTexts.ends(detail.endsOn) : null,
                ]}
              />
            )}
            <BarraPagado pct={paidOff ? 100 : detail.paidPct} />
          </div>
        </Cristal>
      )}

      {paidOff && <Banda icono="check">Este préstamo está pagado: ya no aparece en Debo.</Banda>}
      {detail.compensation?.monthPending && (
        <Banda icono="schedule">
          {loanTexts.otherPending(detail.compensation.name, detail.compensation.monthPending)}
        </Banda>
      )}

      <Cristal as="section" aria-labelledby="datos-t">
        <div className="t-cab">
          <h3 id="datos-t">Cuota y tipo</h3>
        </div>
        <div className="filas">
          <div className="fila-d">
            <span className="ico">
              <Icono name="receipt_long" />
            </span>
            <div className="n">Cuota</div>
            <div className="v">{formatCents(detail.paymentCents)}</div>
          </div>
          <div className="fila-d">
            <span className="ico">
              <Icono name="info" />
            </span>
            <div>
              <div className="n">Tipo</div>
              {!hasInterest && (
                <div className="s">Tipo {formatRate(detail.rateE6)} sin intereses</div>
              )}
            </div>
            <div className="v">{formatRate(detail.rateE6)}</div>
          </div>
          {hasInterest && (
            <>
              <div className="fila-d">
                <span className="ico">
                  <Icono name="check" />
                </span>
                <div className="n">Intereses pagados</div>
                <div className="v">{formatEuros(detail.interestPaidCents)}</div>
              </div>
              <div className="fila-d">
                <span className="ico">
                  <Icono name="schedule" />
                </span>
                <div className="n">Intereses por pagar</div>
                <div className="v">{formatEuros(detail.interestLeftCents)}</div>
              </div>
            </>
          )}
        </div>
        <div className="filters">
          <Pildora mini onClick={() => setOpen({ kind: "rate" })}>
            Cambiar el tipo
          </Pildora>
          <Pildora mini onClick={() => setOpen({ kind: "balance" })}>
            Ajustar el saldo
          </Pildora>
        </div>
      </Cristal>

      <Vivienda detail={detail} onDone={done} />

      {hasInterest && known && !paidOff && (
        <Cristal as="section" aria-labelledby="graf-t">
          <div className="t-cab">
            <h3 id="graf-t">Capital frente a intereses</h3>
          </div>
          <GraficaCapitalIntereses detail={detail} />
        </Cristal>
      )}

      {known && !paidOff && <Simulador detail={detail} today={today} />}
      <Cuadro detail={detail} onRow={(row) => setOpen({ kind: "row", row })} />

      {open?.kind === "row" && (
        <CuotaDetalle row={open.row} principal={detail.terms.principalCents} onClose={close} />
      )}
      {open?.kind === "rate" && <CambiarTipo detail={detail} onClose={close} onDone={done} />}
      {open?.kind === "balance" && (
        <AjustarSaldo detail={detail} today={today} onClose={close} onDone={done} />
      )}
    </>
  );
}

/**
 * La ficha de un préstamo (encargo 006, P5; H9 y H10): lo que debes, lo pagado, cuota y tipo,
 * intereses, gráfica de capital frente a intereses, simulador, cuadro y los paneles «Cambiar el
 * tipo» y «Ajustar el saldo».
 */
export function Loan({ id, today = new Date() }: { id: string; today?: Date }) {
  const api = useApi();
  const s = useLoad(() => getLoan(api, id), `prestamo-${id}`);
  const day = madridDate(today);
  return (
    <section className="pantalla prestamo-ficha">
      <Cabecera titulo={s.data?.name ?? "Préstamo"}>
        <Pildora mini href="#/patrimonio">
          Volver a Patrimonio
        </Pildora>
      </Cabecera>
      <Status s={s} filas={5}>
        {(d) => <Ficha detail={d} today={day} reload={s.reload} />}
      </Status>
    </section>
  );
}
