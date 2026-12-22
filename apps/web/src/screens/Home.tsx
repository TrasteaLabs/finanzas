import {
  alertText,
  explainBalance,
  explainCard,
  explainNet,
  explainNormal,
  explainSpent,
  type HomeInput,
  homeView,
  type ReadyView,
  spendingView,
  TEXTS,
} from "@finanzas/panel";
import { PanelResponse } from "@finanzas/schema/api";
import type { ReactNode } from "react";
import { useApi } from "../ApiContext";
import { Cristal, Esqueleto, EstadoCentro, Pildora } from "../cristal";
import { BotonOjo } from "../privacy";
import { useLoad } from "../useLoad";
import { BurbujaAvisos } from "./home/Alerts";
import { Cuentas, MesCard, PatrimonioCard } from "./home/Cards";
import { GastoAno, GastoMes, slotClass } from "./home/Gasto";
import { RecibosTabla } from "./home/RecibosTabla";
import { Saldo } from "./home/Saldo";

/** Mes y día a la izquierda; a la derecha, la burbuja de avisos (si la hay) y el ojo. */
export function Cabeza({
  monthTitle,
  day,
  extra,
}: {
  monthTitle: string;
  day: string;
  extra?: ReactNode;
}) {
  return (
    <header className="cab">
      <div>
        <h1 className="mes">{monthTitle}</h1>
        <div className="hoy">{day}</div>
      </div>
      <div className="cab-acc">
        {extra}
        <BotonOjo />
      </div>
    </header>
  );
}

const go = (href: string) => {
  window.location.hash = href;
};

/** El primer aviso importante abierto, en una frase; `null` si no hay. */
function avisoImportante(panel: PanelResponse): string | null {
  const a = panel.alerts?.top.find((x) => x.level === "IMPORTANT" && x.state === "OPEN");
  return a ? alertText(a).title : null;
}

/**
 * Inicio listo (014): un panel. En el PC ancho, dos columnas: a la izquierda el gasto del mes con
 * sus fichas, la gráfica del año y los recibos; a la derecha el saldo, las cuentas y el
 * patrimonio. En estrecho, una columna: saldo, cuentas, gasto del mes y lo demás debajo. Con un
 * servidor anterior (sin `spending`), «cómo va el mes» del 013 ocupa el sitio del gasto.
 */
function Ready({ view, panel }: { view: ReadyView; panel: PanelResponse }) {
  const gasto = panel.spending;
  const spending = gasto ? spendingView(gasto, panel.period) : null;
  const tonos = new Map<string, string>();
  for (const l of spending?.year.legend ?? []) {
    if (l.categoryId !== null) tonos.set(l.categoryId, slotClass(l.slot));
  }
  return (
    <>
      <Cabeza
        monthTitle={view.monthTitle}
        day={view.day}
        extra={
          <BurbujaAvisos alerts={panel.alerts ?? null} reviewPending={panel.reviewPendingCount} />
        }
      />
      <div className="inicio-rejilla">
        <div className="inicio-izq">
          <div className="o-gasto">
            {spending && gasto ? (
              <GastoMes
                view={spending}
                aviso={avisoImportante(panel)}
                explica={{
                  total: explainSpent(gasto, panel.period),
                  normal: explainNormal(gasto),
                  ficha: (target) => explainCard(gasto, target, panel.period),
                }}
              />
            ) : (
              <MesCard view={view} />
            )}
          </div>
          {spending && (
            <div className="o-anual">
              <GastoAno chart={spending.year} />
            </div>
          )}
          <div className="o-recibos">
            <RecibosTabla tonos={tonos} />
          </div>
        </div>
        <div className="inicio-der">
          <div className="o-saldo">
            <Saldo view={view} explica={explainBalance(panel)} />
          </div>
          <div className="o-cuentas">
            <Cuentas view={view} />
          </div>
          {view.worth && panel.netWorth && (
            <div className="o-patrimonio">
              <PatrimonioCard
                worth={view.worth}
                explica={explainNet(panel.netWorth, panel.today)}
              />
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function Cargando() {
  return (
    <div className="inicio-rejilla" role="status" aria-label="Cargando el panel">
      <div className="inicio-izq">
        <Cristal as="section" halo aria-hidden="true">
          <Esqueleto filas={1} />
          <div className="esq esq-cifra" />
          <div className="esq esq-graf" />
        </Cristal>
        <div className="fichas" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <Cristal key={i} className="ficha">
              <Esqueleto filas={2} />
            </Cristal>
          ))}
        </div>
      </div>
      <div className="inicio-der">
        <Cristal as="section" aria-hidden="true">
          <Esqueleto filas={5} />
        </Cristal>
      </div>
    </div>
  );
}

/**
 * Inicio (013, panel de escritorio en 014): de un vistazo, el gasto del mes y del año, los recibos,
 * el saldo, las cuentas y el patrimonio; los avisos, en la burbuja. Los textos y el estado los decide `homeView` de `@finanzas/panel`.
 */
export function Home({ now = () => new Date() }: { now?: () => Date } = {}) {
  const api = useApi();
  const s = useLoad(() => api.get("/api/panel", PanelResponse), "panel");
  // Al recargar se siguen viendo los datos de antes: la hoja abierta no se cierra.
  const input: HomeInput = s.data
    ? { status: "ok", panel: s.data }
    : s.loading
      ? { status: "loading" }
      : { status: "error", cause: s.error ?? "Error desconocido." };
  const view = homeView(input, now());
  // Sin cuentas, `homeView` manda «Abrir la web», que desde la web no lleva a ningún sitio: aquí se
  // vuelve a intentar el asistente de inicio recargando la página.
  const sinCuentas = view.kind === "empty" && view.title === TEXTS.noAccountsTitle;
  return (
    <section className="pantalla inicio ancha">
      {view.kind === "loading" && <Cargando />}
      {view.kind === "empty" && (
        <>
          <Cabeza monthTitle={view.monthTitle} day={view.day} />
          <Cristal>
            <EstadoCentro
              icono="upload_file"
              titulo={view.title}
              acciones={
                sinCuentas
                  ? [
                      <Pildora
                        key="recargar"
                        variante="prim"
                        icono="refresh"
                        onClick={() => window.location.reload()}
                      >
                        {TEXTS.noAccountsWebAction}
                      </Pildora>,
                    ]
                  : view.actions.map((a, i) => (
                      <Pildora
                        key={a.href}
                        variante={i === 0 ? "prim" : "sec"}
                        {...(i === 0 ? { icono: "upload_file" as const } : {})}
                        onClick={() => go(a.href)}
                      >
                        {a.label}
                      </Pildora>
                    ))
              }
            >
              {sinCuentas ? TEXTS.noAccountsWebText : view.text}
            </EstadoCentro>
          </Cristal>
        </>
      )}
      {view.kind === "error" && (
        <>
          <Cabeza monthTitle={view.monthTitle} day={view.day} />
          <Cristal>
            <EstadoCentro
              icono="cloud_off"
              titulo={view.title}
              alerta
              acciones={
                <Pildora variante="prim" icono="refresh" onClick={s.reload}>
                  {view.retry}
                </Pildora>
              }
            >
              {view.text} <span className="causa">({view.cause})</span>
            </EstadoCentro>
          </Cristal>
        </>
      )}
      {view.kind === "ready" && s.data && <Ready view={view} panel={s.data} />}
    </section>
  );
}
