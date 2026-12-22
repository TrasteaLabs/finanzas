import { BILL_TABLE_TEXTS, nextBills } from "@finanzas/panel";
import { useApi } from "../../ApiContext";
import { getBills } from "../../api";
import { Cristal, Esqueleto, Pildora } from "../../cristal";
import { Logo } from "../../logos/Logo";
import { useLoad } from "../../useLoad";

/**
 * «Próximos recibos» (014, 024): solo lo que queda por pasar, con su logo, cada cuánto, la fecha, el
 * importe y el estado en palabra. «Ver todos» lleva a Recibos. `tonos` da el
 * color de la gráfica a la categoría de cada recibo, para que se reconozca.
 */
export function RecibosTabla({ tonos }: { tonos: ReadonlyMap<string, string> }) {
  const api = useApi();
  const s = useLoad(() => getBills(api), "recibos-inicio");
  const view = s.data ? nextBills(s.data) : null;
  return (
    <Cristal
      as="section"
      className="recibos-inicio"
      aria-labelledby="recibos-inicio-t"
      data-testid="recibos-inicio"
      titulo={
        <>
          <h2 className="zona-t" id="recibos-inicio-t">
            {BILL_TABLE_TEXTS.title}
          </h2>
          <a className="ver-todos t" href="#/recibos">
            {BILL_TABLE_TEXTS.seeAll}
            {view && view.hidden > 0 ? ` (${view.rows.length + view.hidden})` : ""}
          </a>
        </>
      }
    >
      {s.loading && !s.data ? (
        <Esqueleto filas={4} />
      ) : s.error !== null ? (
        <p className="vacio-txt">
          No he podido traer los recibos.{" "}
          <Pildora variante="sec" icono="refresh" onClick={s.reload}>
            Reintentar
          </Pildora>
        </p>
      ) : view === null || view.empty !== null ? (
        <p className="vacio-txt">{view?.empty}</p>
      ) : (
        <div className="tabla-scroll">
          <table className="tabla-recibos">
            <thead>
              <tr>
                <th scope="col">Recibo</th>
                <th scope="col" className="c-periodo">
                  Cada cuánto
                </th>
                <th scope="col" className="c-fecha">
                  Cargo
                </th>
                <th scope="col" className="num">
                  Importe
                </th>
                <th scope="col">Estado</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((r) => (
                <tr key={r.id} aria-label={r.label}>
                  <th scope="row">
                    <span className="rec-n">
                      <Logo
                        name={r.name}
                        tono={r.categoryId ? tonos.get(r.categoryId) : undefined}
                      />
                      <span>
                        <a
                          className="rec-nombre"
                          href={`#/recibos?recibo=${encodeURIComponent(r.id)}`}
                        >
                          {r.name}
                        </a>
                        {r.subscription && <span className="rec-sub">Suscripción</span>}
                      </span>
                    </span>
                  </th>
                  <td className="c-periodo">{r.period}</td>
                  <td className="c-fecha">{r.date}</td>
                  <td className="num">{r.amount}</td>
                  <td>
                    <span className={`estado-rec ${r.tone}`}>{r.status}</span>
                    {r.up && <span className="estado-rec sube">Ha subido</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Cristal>
  );
}
