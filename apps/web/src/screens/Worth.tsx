import {
  compareNet,
  explainHave,
  explainNet,
  explainOwe,
  explainOwned,
  formatEuros,
  lastDayOfMonth,
  loanTexts,
  myDebt,
  shiftMonth,
  shortDate,
  spoken,
  subTengo,
  TEXTS,
} from "@finanzas/panel";
import type { LoanSummary, NetWorthItem, NetWorthResponse } from "@finanzas/schema";
import {
  type AccountSummary,
  AccountsResponse,
  INVESTMENT_ACCOUNT_IDS,
} from "@finanzas/schema/api";
import { useEffect } from "react";
import { useApi } from "../ApiContext";
import { getNetWorth } from "../api";
import { Banda, Cifra, Cristal, Icono, LineaDatos, Pildora } from "../cristal";
import { Explica } from "../explica";
import { Cabecera, Empty, Status } from "../ui";
import { useLoad } from "../useLoad";

const MINUS = "−";

/** «127.482 €» con su signo: «+» para lo que tengo, «−» para lo que debo (nunca solo color). */
const plus = (cents: number) => `+${formatEuros(cents)}`;
const minus = (cents: number) => (cents === 0 ? formatEuros(0) : `${MINUS}${formatEuros(cents)}`);

const madridDay = (iso: string): string =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(new Date(iso));
const madridTime = (iso: string): string =>
  new Intl.DateTimeFormat("es-ES", {
    timeZone: "Europe/Madrid",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));

/** Lo pagado liso y lo que queda rayado, con su texto: «Devuelto el 15 %» (no depende del color). */
export function BarraPagado({ pct, label }: { pct: number; label?: string }) {
  const text = label ?? loanTexts.paid(pct);
  return (
    <div className="pagado">
      <div
        className="pagado-barra"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={spoken(text)}
      >
        <i style={{ width: `${pct}%` }} />
      </div>
      <span className="pagado-txt">{text}</span>
    </div>
  );
}

const go = (href: string) => {
  window.location.hash = href;
};

/** Una tarjeta por préstamo (013: lisa, sin cristal dentro del cristal de «Debo»): lo que queda, lo pagado y cuándo acaba. Es un botón que abre su ficha. */
function TarjetaPrestamo({ loan }: { loan: LoanSummary }) {
  const debt = myDebt(loan);
  return (
    <button
      type="button"
      className="prestamo t"
      onClick={() => go(`#/prestamo/${encodeURIComponent(loan.id)}`)}
    >
      <span className="p-cab">
        <span className="p-nombre" title={loan.name}>
          {loan.name}
        </span>
        <span className="p-sub">
          {loan.lender}
          {loan.sharePct < 100 ? ` · ${loanTexts.share(loan.sharePct)}` : ""}
        </span>
      </span>
      {debt ? (
        <>
          <span className="p-cifra">{minus(debt.cents)}</span>
          {debt.of && <span className="p-fin">{debt.of}</span>}
          <BarraPagado pct={loan.paidPct} />
          <span className="p-fin">
            {loanTexts.left(loan.installmentsLeft)}
            {loan.endsOn ? ` · ${loanTexts.ends(loan.endsOn)}` : ""}
          </span>
        </>
      ) : (
        <span className="p-fin">
          Aún no me has dicho cuánto queda por pagar. Este préstamo no cuenta en Debo.
        </span>
      )}
    </button>
  );
}

/** La vivienda y su hipoteca (P9): lo que queda, lo que ya es tuyo y la barra con su palabra. */
function VidaVivienda({ item, loans }: { item: NetWorthItem; loans: readonly LoanSummary[] }) {
  const named = loans.filter((l) => item.loanIds.includes(l.id));
  if (item.ownedMissing === "LOAN" && loans.length === 0) return null;
  if (item.ownedMissing !== null) {
    return (
      <div className="vivienda-suya" data-estado={item.ownedMissing}>
        <p className="muted">{loanTexts.homeMissing[item.ownedMissing]}</p>
        {named.map((l) => (
          <Pildora key={l.id} mini href={`#/prestamo/${encodeURIComponent(l.id)}`}>
            {loanTexts.loanLink}: {l.name}
          </Pildora>
        ))}
      </div>
    );
  }
  return (
    <div className="vivienda-suya" data-estado="OK">
      <dl className="v-partes">
        <div>
          <dt>{loanTexts.homeLeft}</dt>
          <dd>{minus(item.linkedPendingCents ?? 0)}</dd>
        </div>
        <div>
          <dt className="ex-tit">
            {loanTexts.homeOwned}
            <Explica e={explainOwned(item)} />
          </dt>
          <dd>
            {item.ownedCents !== null && item.ownedCents < 0
              ? minus(-item.ownedCents)
              : plus(item.ownedCents ?? 0)}
          </dd>
        </div>
      </dl>
      <BarraPagado pct={item.ownedPct ?? 0} label={loanTexts.owned(item.ownedPct ?? 0)} />
      {named.map((l) => (
        <Pildora key={l.id} mini href={`#/prestamo/${encodeURIComponent(l.id)}`}>
          {loanTexts.loanLink}: {l.name}
        </Pildora>
      ))}
    </div>
  );
}

/** Una fila de «Inversiones»: fondo, PIAS o vivienda, con la fecha de su dato. */
function FilaTengo({ item, loans }: { item: NetWorthItem; loans: readonly LoanSummary[] }) {
  const link =
    item.kind === "PIAS"
      ? "#/pias"
      : item.kind === "HOME"
        ? "#/vivienda"
        : item.kind === "FUND"
          ? "#/patrimonio/inversion"
          : null;
  const sub = subTengo(item);
  return (
    <div className="fila-d fila-tengo">
      <span className="ico">
        <Icono name={item.kind === "FUND" ? "monitoring" : "account_balance"} />
      </span>
      <div>
        <div className="n">{item.name}</div>
        <div className="s">{sub}</div>
      </div>
      <div className="v">
        {item.valueCents === null
          ? link && (
              <Pildora mini variante="prim" href={link}>
                Poner el valor
              </Pildora>
            )
          : plus(item.valueCents)}
        {item.valueCents !== null && link && (
          <Pildora mini href={link} aria-label={`Ver ${item.name}`}>
            Ver
          </Pildora>
        )}
      </div>
      {item.kind === "HOME" && <VidaVivienda item={item} loans={loans} />}
    </div>
  );
}

/** «−95 €» o «+14.724 €»: el signo va escrito, nunca solo el color (como en Inversiones y Debo). */
const signed = (cents: number) => (cents < 0 ? minus(-cents) : plus(cents));

/**
 * «Cuentas» (013): una fila por cuenta (sin el fondo, que va en Inversiones) que lleva a sus
 * movimientos. Si la lista de cuentas no carga, queda la suma de «Tengo» como una sola fila.
 */
function ZonaCuentas({
  item,
  accounts,
  loans,
}: {
  item: NetWorthItem | undefined;
  accounts: readonly AccountSummary[] | null;
  loans: readonly LoanSummary[];
}) {
  // Por id, como /api/net-worth: los PIAS sin valor o el fondo sin precio no traen `marketValueCents`.
  const rows = accounts?.filter((a) => !INVESTMENT_ACCOUNT_IDS.includes(a.id)) ?? null;
  return (
    <Cristal as="section" aria-labelledby="pat-cuentas">
      <div className="t-cab">
        <h3 id="pat-cuentas">Cuentas</h3>
        {rows !== null && item?.valueCents != null && (
          <span className="h-total">{plus(item.valueCents)}</span>
        )}
      </div>
      {rows === null ? (
        item ? (
          <div className="filas">
            <FilaTengo item={item} loans={loans} />
          </div>
        ) : null
      ) : rows.length === 0 ? (
        <Empty>
          Aún no tienes cuentas. Se dan de alta en{" "}
          <a href="#/ajustes/cuentas">Ajustes &gt; Cuentas</a>.
        </Empty>
      ) : (
        <div className="filas">
          {rows.map((a) => (
            <a
              key={a.id}
              className="fila-d fila-cuenta t"
              href={`#/movimientos?cuenta=${encodeURIComponent(a.id)}`}
              data-testid="cuenta-patrimonio"
            >
              <span className="ico">
                <Icono name="account_balance" />
              </span>
              <span>
                <span className="n">{a.name}</span>
                <span className="s">
                  {[
                    a.institution,
                    a.setup?.pending ? TEXTS.pendingAccount : null,
                    a.lastMovementDate
                      ? `último movimiento ${shortDate(a.lastMovementDate)}`
                      : a.imported
                        ? null
                        : "sin importar",
                    a.projection
                      ? `hoy ${signed(a.balanceCents)}; esto tras ${
                          a.projection.plannedCount === 1
                            ? "1 aportación prevista"
                            : `${a.projection.plannedCount} aportaciones previstas`
                        }`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              {/* Lo mismo que cuenta el patrimonio: con lo previsto, si lo hay (así la suma cuadra). */}
              <span className="v">
                {a.setup?.pending ? "" : signed(a.projection?.cents ?? a.balanceCents)}
              </span>
            </a>
          ))}
        </div>
      )}
    </Cristal>
  );
}

function ZonaDebo({ w }: { w: NetWorthResponse }) {
  const noDebts = w.loans.length === 0 && w.paidOff.length === 0;
  // La ficha «Préstamos» de Inicio (014) aterriza aquí: `#/patrimonio?zona=debo`.
  useEffect(() => {
    if (new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("zona") === "debo") {
      document.getElementById("pat-debo")?.closest("section")?.scrollIntoView?.({ block: "start" });
    }
  }, []);
  return (
    <Cristal as="section" aria-labelledby="pat-debo">
      <div className="t-cab">
        <h3 id="pat-debo">{TEXTS.owe}</h3>
        <span className="h-total">{minus(w.debtsCents)}</span>
      </div>
      {w.missingPending.length > 0 && (
        <Banda icono="info">
          {w.missingPending.length === 1
            ? `${w.missingPending[0]} no cuenta en Debo: aún no me has dicho cuánto queda por pagar.`
            : `${w.missingPending.join(", ")} no cuentan en Debo: aún no me has dicho cuánto queda por pagar.`}
        </Banda>
      )}
      {noDebts ? (
        <Empty
          acciones={
            <Pildora variante="prim" icono="add" href="#/prestamo-nuevo">
              Dar de alta un préstamo
            </Pildora>
          }
        >
          {TEXTS.noDebts}
        </Empty>
      ) : (
        <div className="prestamos">
          {w.loans.map((l) => (
            <TarjetaPrestamo key={l.id} loan={l} />
          ))}
          {w.paidOff.length > 0 && (
            <details className="pagados">
              <summary>
                {w.paidOff.length === 1
                  ? "1 préstamo pagado"
                  : `${w.paidOff.length} préstamos pagados`}
              </summary>
              {w.paidOff.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className="pagado-fila"
                  onClick={() => go(`#/prestamo/${encodeURIComponent(l.id)}`)}
                >
                  <Icono name="check" size={18} />
                  {l.name} · pagado
                </button>
              ))}
            </details>
          )}
        </div>
      )}
      {!noDebts && (
        <div className="p-alta">
          <Pildora mini icono="add" href="#/prestamo-nuevo">
            Dar de alta un préstamo
          </Pildora>
        </div>
      )}
    </Cristal>
  );
}

function Ready({
  w,
  accounts,
}: {
  w: NetWorthResponse;
  accounts: readonly AccountSummary[] | null;
}) {
  const today = madridDay(w.dataAt);
  const previous = lastDayOfMonth(shiftMonth(today.slice(0, 7), -1));
  const loans = [...w.loans, ...w.paidOff];
  const cuentas = w.assets.find((a) => a.kind === "ACCOUNTS");
  const inversiones = w.assets.filter((a) => a.kind !== "ACCOUNTS");
  const conVivienda = inversiones.some((a) => a.kind === "HOME");
  const totalInv = inversiones.reduce((n, a) => n + (a.valueCents ?? 0), 0);
  return (
    <>
      <Cristal as="section" halo className="hero tarjeta" aria-labelledby="pat-neto">
        <div className="izq">
          <div className="ex-zona">
            <div className="ex-tit">
              <h2 className="que" id="pat-neto">
                {TEXTS.worthTitle}
              </h2>
              <Explica e={explainNet(w, today)} cubre />
            </div>
            <Cifra cents={w.netCents} />
          </div>
          <LineaDatos tramos={[compareNet(w, previous), `datos de las ${madridTime(w.dataAt)}`]} />
          {/* La palabra ya dice si suma o resta: sin otro signo (022). */}
          <div className="pat-lados">
            <span className="pat-lado">
              {TEXTS.have} <b>{formatEuros(w.assetsCents)}</b>
              <Explica e={explainHave(w)} cubre />
            </span>
            <span className="pat-lado">
              {TEXTS.owe} <b>{formatEuros(w.debtsCents)}</b>
              <Explica e={explainOwe(w)} cubre />
            </span>
          </div>
        </div>
      </Cristal>

      <ZonaCuentas item={cuentas} accounts={accounts} loans={loans} />

      {inversiones.length > 0 && (
        <Cristal as="section" aria-labelledby="pat-inversiones">
          <div className="t-cab">
            <h3 id="pat-inversiones">{conVivienda ? "Inversiones y vivienda" : "Inversiones"}</h3>
            <span className="h-total">{plus(totalInv)}</span>
          </div>
          <div className="filas">
            {inversiones.map((a) => (
              <FilaTengo key={a.id} item={a} loans={loans} />
            ))}
          </div>
        </Cristal>
      )}

      <ZonaDebo w={w} />
    </>
  );
}

/**
 * Patrimonio (encargo 006; 013): el neto arriba, en cristal con su halo, y tres zonas: «Cuentas»
 * (cada una lleva a sus movimientos), «Inversiones» (el fondo abre su página) y «Debo» (una tarjeta
 * por préstamo). Lo que no tiene dato dice que falta, nunca pone 0 €.
 */
export function Worth() {
  const api = useApi();
  const s = useLoad(() => getNetWorth(api), "patrimonio");
  const acc = useLoad(() => api.get("/api/accounts", AccountsResponse), "patrimonio-cuentas");
  return (
    <section className="pantalla patrimonio ancha">
      <Cabecera titulo="Patrimonio" />
      <Status s={s} filas={4}>
        {(w) => <Ready w={w} accounts={acc.data?.accounts ?? null} />}
      </Status>
      {/* Si el patrimonio no sale, las cuentas siguen a mano (eran una pantalla propia). */}
      {s.error !== null && acc.data && (
        <ZonaCuentas item={undefined} accounts={acc.data.accounts} loans={[]} />
      )}
    </section>
  );
}
