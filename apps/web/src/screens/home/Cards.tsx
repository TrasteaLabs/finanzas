import type {
  Explanation,
  GroupRow,
  LoanPaymentRow,
  ReadyView,
  WorthCardView,
} from "@finanzas/panel";
import { Cristal, FilaGrupo, Icono } from "../../cristal";
import { Explica } from "../../explica";

/** Gasto del mes por grupo. Tocar un grupo abre su detalle; «N grupos más», el resto. */
export function GastoCard({
  view,
  onGroup,
  onMore,
  onLoan,
}: {
  view: ReadyView;
  onGroup: (row: GroupRow) => void;
  onMore: () => void;
  onLoan: (row: LoanPaymentRow) => void;
}) {
  const { spend, loans } = view;
  const split = spend.split;
  return (
    <Cristal
      as="section"
      data-area="gasto"
      data-testid="gasto"
      titulo={
        <>
          <h3>Gasto del mes</h3>
          <small>{spend.subtitle}</small>
        </>
      }
    >
      {split && (
        <div className="partida">
          <div className="partida-barra" aria-hidden="true">
            <i className="lisa" style={{ width: `${split.currentPart * 100}%` }} />
            <i className="rayada" style={{ width: `${split.loansPart * 100}%` }} />
          </div>
          <div className="leyenda">
            <span>
              <i className="lb" />
              {split.currentTitle} {split.current}
            </span>
            <span>
              <i className="lr" />
              {split.loansTitle} {split.loans}
            </span>
          </div>
        </div>
      )}
      {spend.empty !== null ? (
        <p className="vacio-txt">{spend.empty}</p>
      ) : (
        <>
          {split && <h4 className="grupo-tit">{split.currentTitle}</h4>}
          <div className="grupos">
            {spend.rows.map((r) => (
              <FilaGrupo
                key={r.key}
                icono={r.icon}
                nombre={r.name}
                valor={r.value}
                parte={r.part}
                media={r.mark}
                onClick={() => onGroup(r)}
              />
            ))}
            {spend.more && (
              <FilaGrupo
                icono="more_horiz"
                nombre={spend.more.text}
                valor={spend.more.value}
                parte={0}
                media={null}
                onClick={onMore}
              />
            )}
          </div>
          <div className="leyenda">
            <span>
              <i className="lb" />
              {spend.legend.bar}
            </span>
            <span>
              <i className="lm" />
              {spend.legend.mark}
            </span>
          </div>
        </>
      )}
      {loans && (
        <div className="cuotas" data-testid="cuotas">
          <h4 className="grupo-tit">
            {loans.title} <span className="h-total">{loans.total}</span>
          </h4>
          <div className="grupos">
            {loans.rows.map((r) => (
              <button key={r.key} type="button" className="grupo cuota" onClick={() => onLoan(r)}>
                <span className="ico">
                  <Icono name={r.done ? "check" : "schedule"} />
                </span>
                <span className="n">{r.name}</span>
                <span className="v">{r.value}</span>
                <span className="s">
                  {r.line}
                  {r.note ? ` · ${r.note}` : ""}
                </span>
              </button>
            ))}
          </div>
          <p className="muted small">{loans.note}</p>
        </div>
      )}
      {split && (
        <p className="total-mes">
          <span>{split.totalTitle}</span> <strong>{split.total}</strong>
        </p>
      )}
    </Cristal>
  );
}

/** Ingresos y gastos del mes: dos barras (ingresos en jade) y el resultado en palabras. */
export function IngresosCard({ view }: { view: ReadyView }) {
  const io = view.incomeExpense;
  return (
    <Cristal
      as="section"
      data-area="ingr"
      titulo={
        <>
          <h3>Ingresos y gastos</h3>
          <small>{io.range}</small>
        </>
      }
    >
      <div className="io">
        <div className="fila-io">
          <span className="et">Ingresos</span>
          <span className="b e" aria-hidden="true">
            <i style={{ width: `${io.income.part * 100}%` }} />
          </span>
          <span className="v">{io.income.value}</span>
        </div>
        <div className="fila-io">
          <span className="et">Gastos</span>
          <span className="b s" aria-hidden="true">
            <i style={{ width: `${io.expense.part * 100}%` }} />
          </span>
          <span className="v">{io.expense.value}</span>
        </div>
        <div className="resultado">{io.result}</div>
        {io.reference && <div className="pie">{io.reference}</div>}
      </div>
    </Cristal>
  );
}

/**
 * Las cuentas de Inicio (014): una fila por cuenta con su nombre, de dónde llega y su saldo, sin
 * huecos. Cada fila lleva a los movimientos de esa cuenta.
 */
export function Cuentas({ view }: { view: ReadyView }) {
  return (
    <Cristal as="section" className="cuentas-inicio" aria-labelledby="cuentas-t">
      <h2 className="zona-t" id="cuentas-t">
        Cuentas
      </h2>
      {view.accounts.length === 0 ? (
        <p className="vacio-txt">
          Aún no tienes cuentas. Se dan de alta en{" "}
          <a href="#/ajustes/cuentas">Ajustes &gt; Cuentas</a>.
        </p>
      ) : (
        <ul className="lista-cuentas">
          {view.accounts.map((a) => (
            <li key={a.accountId}>
              <a
                className="fila-cuenta t"
                href={`#/movimientos?cuenta=${encodeURIComponent(a.accountId)}`}
                data-testid="ficha-cuenta"
              >
                <span className="ficha-n">{a.name}</span>
                <span className="ficha-s">{a.sub}</span>
                <span className="ficha-v">{a.value}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Cristal>
  );
}

/** «Patrimonio neto» (014): neto, tengo y debo en tres líneas; lleva a Patrimonio. */
export function PatrimonioCard({ worth, explica }: { worth: WorthCardView; explica: Explanation }) {
  return (
    <div className="ex-caja">
      <a className="cristal tarjeta patrimonio-inicio t" href="#/patrimonio">
        <h2 className="zona-t">{worth.title}</h2>
        <span className="pat-neto">{worth.net}</span>
        {worth.reference && <span className="pat-ref">{worth.reference}</span>}
        <span className="pat-fila">
          <span>Tengo</span>
          <span className="v">{worth.tengo}</span>
        </span>
        <span className="pat-fila">
          <span>Debo</span>
          <span className="v">{worth.debo}</span>
        </span>
      </a>
      <Explica e={explica} />
    </div>
  );
}

/**
 * «Cómo va el mes» (013): un solo bloque con lo gastado frente a lo normal (barra con su marca), lo
 * que entra y sale, y los recibos que quedan. Tocarlo abre el detalle del mes (`#/mes`).
 */
export function MesCard({ view }: { view: ReadyView }) {
  const m = view.month;
  return (
    <a className="cristal tarjeta mes-card t" href="#/mes" data-testid="como-va">
      <div className="t-cab">
        <h2 className="zona-t">{m.title}</h2>
        <small>{m.range}</small>
      </div>
      <span className="mes-gasto">
        <span className="mes-et">{m.spent.title}</span>
        <span className="mes-v">{m.spent.value}</span>
      </span>
      <span className="mes-barra" aria-hidden="true">
        <i style={{ width: `${m.spent.part * 100}%` }} />
        {m.spent.mark !== null && <b style={{ left: `${m.spent.mark * 100}%` }} />}
      </span>
      {m.spent.normal && <span className="mes-normal">{m.spent.normal}</span>}
      <span className="mes-fila">{m.io}</span>
      {m.bills && <span className="mes-fila">{m.bills}</span>}
      <span className="mes-ir">
        Ver el detalle del mes <Icono name="more_horiz" />
      </span>
    </a>
  );
}
