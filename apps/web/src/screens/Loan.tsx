import { formatCents, formatEuros, loanTexts, myDebt } from "@finanzas/panel";
import type { LoanDetail } from "@finanzas/schema";
import { useState } from "react";
import { useApi } from "../ApiContext";
import { getLoan } from "../api";
import { Aviso, Banda, Cristal, FilaDato, Hoja, Pildora } from "../cristal";
import { formatDate } from "../format";
import { Cabecera, Empty, Status } from "../ui";
import { useLoad } from "../useLoad";
import { CabezaFicha } from "./ficha/Ficha";
import { AjustarSaldo } from "./loan/AjustarSaldo";
import { CambiarTipo } from "./loan/CambiarTipo";
import { Cuadro } from "./loan/Cuadro";
import { Editar } from "./loan/Editar";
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
    "balance" | "config" | "rate" | "simulate" | "installments" | null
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
              <>
                <Pildora variante="prim" icono="check" onClick={() => setOpen("balance")}>
                  Poner el saldo pendiente
                </Pildora>
                <Pildora icono="settings" onClick={() => setOpen("config")}>
                  Configurar
                </Pildora>
              </>
            }
          >
            Aún no me has dicho cuánto queda por pagar. Este préstamo no cuenta en Debo hasta que lo
            pongas.
          </Empty>
        </Cristal>
      ) : (
        <CabezaFicha
          id="prestamo-debes"
          titulo={paidOff ? "Lo que debías" : "Lo que debes"}
          cents={debt.cents}
          datos={
            paidOff
              ? [`Pagado el ${formatDate(detail.closedOn ?? lastPaid ?? today)}`]
              : [
                  debt.of,
                  loanTexts.left(detail.installmentsLeft),
                  detail.endsOn ? loanTexts.ends(detail.endsOn) : null,
                ]
          }
          onActualizar={() => setOpen("balance")}
          onConfigurar={() => setOpen("config")}
        >
          <BarraPagado pct={paidOff ? 100 : detail.paidPct} />
        </CabezaFicha>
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
          <FilaDato icono="receipt_long" nombre="Cuota" valor={formatCents(detail.paymentCents)} />
          <FilaDato
            icono="info"
            nombre="Tipo"
            {...(hasInterest ? {} : { sub: `Tipo ${formatRate(detail.rateE6)} sin intereses` })}
            valor={formatRate(detail.rateE6)}
          />
          {hasInterest && (
            <>
              <FilaDato
                icono="check"
                nombre="Intereses pagados"
                valor={formatEuros(detail.interestPaidCents)}
              />
              <FilaDato
                icono="schedule"
                nombre="Intereses por pagar"
                valor={formatEuros(detail.interestLeftCents)}
              />
            </>
          )}
        </div>
        <div className="ficha-acciones">
          {known && !paidOff && (
            <Pildora mini icono="trending_down" onClick={() => setOpen("simulate")}>
              ¿Y si amortizo?
            </Pildora>
          )}
          <Pildora mini icono="receipt_long" onClick={() => setOpen("installments")}>
            Todas las cuotas
          </Pildora>
          {detail.securesHome && (
            <Pildora mini href="#/vivienda">
              {loanTexts.homeLink}
            </Pildora>
          )}
        </div>
      </Cristal>

      {hasInterest && known && !paidOff && (
        <Cristal as="section" aria-labelledby="graf-t">
          <div className="t-cab">
            <h3 id="graf-t">Capital frente a intereses</h3>
          </div>
          <GraficaCapitalIntereses detail={detail} />
        </Cristal>
      )}

      {open === "config" && (
        <Hoja titulo="Configurar" onClose={close}>
          <Editar detail={detail} onDone={done} />
          <section className="hoja-zona" aria-labelledby="tipo-t">
            <h3 id="tipo-t">Tipo de interés</h3>
            <p className="muted small">
              Si tu tipo cambia (una bonificación, por ejemplo), calculo la cuota nueva con el mismo
              plazo.
            </p>
            <Pildora mini onClick={() => setOpen("rate")}>
              Cambiar el tipo
            </Pildora>
          </section>
          <Vivienda detail={detail} onDone={done} />
        </Hoja>
      )}
      {open === "simulate" && (
        <Hoja titulo="¿Y si amortizo?" onClose={close}>
          <Simulador detail={detail} today={today} />
        </Hoja>
      )}
      {open === "installments" && (
        <Hoja titulo="Todas las cuotas" onClose={close}>
          <Cuadro detail={detail} />
        </Hoja>
      )}
      {open === "rate" && <CambiarTipo detail={detail} onClose={close} onDone={done} />}
      {open === "balance" && (
        <AjustarSaldo detail={detail} today={today} onClose={close} onDone={done} />
      )}
    </>
  );
}

/**
 * La ficha de un préstamo (encargo 006, P5; H9 y H10; 024): lo que debes y lo pagado, la cuota y el
 * tipo, y la gráfica de capital frente a intereses. En hojas: poner al día el saldo, configurarlo
 * (nombre, concepto, día de cobro, tipo y vivienda), «¿Y si amortizo?» y todas las cuotas.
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
