import { Fragment, type ReactNode } from "react";

/** Tramos separados por «·», el primero en tinta principal; como mucho 3 (diseno.md). */
export function LineaDatos({ tramos }: { tramos: readonly ReactNode[] }) {
  const shown = tramos.filter((t) => t !== null && t !== undefined && t !== false).slice(0, 3);
  return (
    <p className="linea">
      {shown.map((t, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: tramos fijos, en orden
        <Fragment key={i}>
          {i > 0 && (
            <span className="sep" aria-hidden="true">
              ·
            </span>
          )}
          {i === 0 ? <b>{t}</b> : <span>{t}</span>}
        </Fragment>
      ))}
    </p>
  );
}
