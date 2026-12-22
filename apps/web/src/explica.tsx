import { EXPLAIN_TEXTS, type Explanation, explainHref } from "@finanzas/panel";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Hoja } from "./cristal";

/** Lo de dentro de la hoja «de dónde sale» (022): fechas, qué cuenta, qué no y la suma. */
export function CuerpoExplica({ e, onIr }: { e: Explanation; onIr?: () => void }) {
  return (
    <div className="ex-cuerpo" data-testid="explica">
      <p className="ex-total">{e.value}</p>
      {e.note && <p className="ex-nota">{e.note}</p>}
      <dl className="ex-datos">
        <div>
          <dt>{EXPLAIN_TEXTS.dates}</dt>
          <dd>{e.dates}</dd>
        </div>
        <div>
          <dt>{EXPLAIN_TEXTS.includes}</dt>
          <dd>{e.includes}</dd>
        </div>
        <div>
          <dt>{EXPLAIN_TEXTS.excludes}</dt>
          <dd>{e.excludes}</dd>
        </div>
      </dl>
      {e.parts.length > 0 && (
        <section aria-label={EXPLAIN_TEXTS.parts}>
          <h3 className="ex-t">{EXPLAIN_TEXTS.parts}</h3>
          <ul className="ex-partes">
            {e.parts.map((p) => (
              <li key={p.key}>
                {p.target ? (
                  <a
                    className="ex-parte t"
                    href={explainHref(p.target)}
                    {...(onIr ? { onClick: onIr } : {})}
                  >
                    <span>{p.label}</span>
                    <span className="v">{p.value}</span>
                  </a>
                ) : (
                  <span className="ex-parte">
                    <span>{p.label}</span>
                    <span className="v">{p.value}</span>
                  </span>
                )}
              </li>
            ))}
            {e.middle && <li className="ex-medio">{e.middle}</li>}
            <li className="ex-parte ex-suma">
              <span>{e.title}</span>
              <span className="v">{e.value}</span>
            </li>
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * El «?» de una cifra: abre la hoja que dice de dónde sale. Con `cubre`, tocar la propia cifra
 * también la abre (el botón se estira sobre su `.ex-zona`). La hoja va a `body`: el desenfoque del
 * cristal la encerraría en la tarjeta. Dentro de un enlace no se puede poner: va a su lado.
 */
export function Explica({ e, cubre = false }: { e: Explanation | null; cubre?: boolean }) {
  const [open, setOpen] = useState(false);
  if (e === null) return null;
  const cerrar = () => setOpen(false);
  return (
    <>
      <button
        type="button"
        className={cubre ? "ex-b cubre" : "ex-b"}
        aria-haspopup="dialog"
        aria-label={EXPLAIN_TEXTS.button(e.title)}
        onClick={() => setOpen(true)}
      >
        <span aria-hidden="true">?</span>
      </button>
      {open &&
        createPortal(
          <Hoja titulo={e.title} onClose={cerrar}>
            <CuerpoExplica e={e} onIr={cerrar} />
          </Hoja>,
          document.body,
        )}
    </>
  );
}
