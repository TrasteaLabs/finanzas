import {
  type GroupRow,
  groupDetail,
  type LoanPaymentRow,
  type PanelGroupData,
} from "@finanzas/panel";
import { FilaGrupo, Hoja, Icono, Pildora } from "../../cristal";

/** Una fila de detalle: como `FilaGrupo`, pero sin acción (el detalle no se abre más). */
function FilaDetalle({ row }: { row: GroupRow }) {
  const pct = (v: number) => `${v * 100}%`;
  return (
    <div className="grupo" data-testid="detalle">
      <span className="ico">
        <Icono name={row.icon} />
      </span>
      <span className="n">{row.name}</span>
      <span className="v">{row.value}</span>
      <span className="barra" aria-hidden="true">
        <i style={{ width: pct(row.part) }} />
        {row.mark !== null && <span className="m" style={{ left: pct(row.mark) }} />}
      </span>
    </div>
  );
}

/**
 * Detalle de un grupo (H16 del 001): el total, lo normal y cuánto lleva, y cada detalle con su
 * barra y su media. Se cierra con la ✕, con Esc o tocando el velo (lo hace `Hoja`).
 */
export function GroupDetail({
  group,
  today,
  onClose,
}: {
  group: PanelGroupData;
  today: string;
  onClose: () => void;
}) {
  const d = groupDetail(group, today);
  return (
    <Hoja titulo={d.title} extra={<span className="h-total">{d.total}</span>} onClose={onClose}>
      <p className="h-resumen">{d.summary}</p>
      {d.noDetail !== null ? (
        <p className="vacio-txt">{d.noDetail}</p>
      ) : (
        <div className="grupos">
          {d.rows.map((r) => (
            <FilaDetalle key={r.key} row={r} />
          ))}
        </div>
      )}
    </Hoja>
  );
}

/** Una cuota de préstamo: lo que baja tu deuda (capital) y lo que cuesta (intereses). */
export function LoanPaymentDetail({ row, onClose }: { row: LoanPaymentRow; onClose: () => void }) {
  return (
    <Hoja titulo={row.name} extra={<span className="h-total">{row.value}</span>} onClose={onClose}>
      <p className="h-resumen">{row.line}</p>
      {row.note && <p className="h-resumen">{row.note}</p>}
      {row.capital !== null && row.interest !== null ? (
        <dl className="detalle-cuota">
          <dt>Capital (baja tu deuda)</dt>
          <dd>{row.capital}</dd>
          <dt>Intereses (lo que cuesta)</dt>
          <dd>{row.interest}</dd>
        </dl>
      ) : (
        <p className="vacio-txt">Aún no sé cómo se reparte esta cuota.</p>
      )}
      <Pildora mini href={`#/prestamo/${encodeURIComponent(row.loanId)}`}>
        Ver el préstamo
      </Pildora>
    </Hoja>
  );
}

/** «N grupos más»: los que no caben en la tarjeta; cada uno abre su detalle. */
export function MoreGroups({
  rows,
  onGroup,
  onClose,
}: {
  rows: readonly GroupRow[];
  onGroup: (row: GroupRow) => void;
  onClose: () => void;
}) {
  return (
    <Hoja titulo="Más grupos" onClose={onClose}>
      <div className="grupos">
        {rows.map((r) => (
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
      </div>
    </Hoja>
  );
}
