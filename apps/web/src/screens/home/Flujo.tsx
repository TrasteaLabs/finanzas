import {
  FLOW_TEXTS,
  type FlowData,
  type FlowNodeData,
  flowNodeLabel,
  flowSummary,
  formatCents,
  monthName,
  shiftMonth,
  spoken,
} from "@finanzas/panel";
import { useId, useState } from "react";
import { useApi } from "../../ApiContext";
import { getFlow } from "../../api";
import { Cristal, Esqueleto, Pildora } from "../../cristal";
import { useLoad } from "../../useLoad";

const WIDTH = 600;
const BAR_HEIGHT = 28;
const GAP = 3;

/** Una fila de rectángulos con el ancho proporcional a sus céntimos (los enteros, sin decimales). */
function Bar({
  nodes,
  y,
  patternId,
}: {
  nodes: readonly FlowNodeData[];
  y: number;
  patternId: string;
}) {
  const total = nodes.reduce((n, x) => n + x.cents, 0);
  const usable = WIDTH - GAP * Math.max(0, nodes.length - 1);
  let x = 0;
  return (
    <>
      {nodes.map((node, i) => {
        const w = total > 0 ? (node.cents / total) * usable : 0;
        const at = x;
        x += w + GAP;
        return (
          <rect
            key={`${node.kind}-${node.label}`}
            className={`flujo-seg k-${node.kind.toLowerCase()} g${i % 8}`}
            x={at}
            y={y}
            width={w}
            height={BAR_HEIGHT}
            rx={4}
            fill={node.kind === "LEFT" ? `url(#${patternId})` : undefined}
          />
        );
      })}
    </>
  );
}

function Legend({ title, nodes }: { title: string; nodes: readonly FlowNodeData[] }) {
  return (
    <div className="flujo-lado">
      <h4>{title}</h4>
      <ul>
        {nodes.map((n, i) => (
          <li key={`${n.kind}-${n.label}`}>
            <i className={`flujo-sw k-${n.kind.toLowerCase()} g${i % 8}`} aria-hidden="true" />
            <span className="nom">{n.label}</span>
            <span className="imp">{formatCents(n.cents)}</span>
            <span className="pct">{n.pct} %</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Lista({ flow }: { flow: FlowData }) {
  const section = (title: string, nodes: readonly FlowNodeData[]) => (
    <tbody>
      <tr>
        <th scope="rowgroup" colSpan={3}>
          {title}
        </th>
      </tr>
      {nodes.map((n) => (
        <tr key={`${n.kind}-${n.label}`}>
          <th scope="row" aria-label={spoken(flowNodeLabel(n))}>
            {n.label}
          </th>
          <td className="num">{formatCents(n.cents)}</td>
          <td className="num">{n.pct} %</td>
        </tr>
      ))}
    </tbody>
  );
  return (
    <table className="flujo-tabla">
      <caption>{FLOW_TEXTS.listCaption}</caption>
      <thead>
        <tr>
          <th scope="col">{FLOW_TEXTS.columnName}</th>
          <th scope="col">{FLOW_TEXTS.columnAmount}</th>
          <th scope="col">{FLOW_TEXTS.columnShare}</th>
        </tr>
      </thead>
      {section(FLOW_TEXTS.sources, flow.sources)}
      {section(FLOW_TEXTS.uses, flow.uses)}
    </table>
  );
}

/**
 * «Adónde fue el dinero» de Inicio en la web (encargo 010, P4; H17-H18): dos barras apiladas, lo que
 * entró y a dónde fue, con la frase de resumen a la vista y en `aria-label`, y la lista de cifras
 * como tabla. «Te quedan» lleva rayas: nada se entiende solo por el color. Se pide aparte
 * (`/api/reports/flow`): si falla, Inicio sigue igual sin esta tarjeta.
 */
export function Flujo({ version, month }: { version: string; month: string }) {
  const api = useApi();
  const patternId = `rayas${useId().replaceAll(":", "")}`;
  const [viewing, setViewing] = useState<string | null>(null);
  const [list, setList] = useState(false);
  const shown = viewing ?? month;
  const s = useLoad(() => getFlow(api, viewing ?? undefined), `flow-${version}-${viewing ?? ""}`);
  if (s.loading && !s.data) {
    return (
      <Cristal as="section" data-area="flujo" aria-hidden="true">
        <Esqueleto filas={3} />
      </Cristal>
    );
  }
  if (!s.data) return null;
  const flow = s.data;
  const previous = shiftMonth(shown, -1);
  const summary = flowSummary(flow);
  return (
    <Cristal
      as="section"
      data-area="flujo"
      data-testid="flujo"
      className="flujo"
      titulo={<h3>{FLOW_TEXTS.title}</h3>}
    >
      {flow.empty ? (
        <>
          <p>{FLOW_TEXTS.empty}</p>
          {viewing === null ? (
            <Pildora mini variante="sec" onClick={() => setViewing(previous)}>
              {`Ver ${monthName(previous)}`}
            </Pildora>
          ) : (
            <Pildora mini variante="sec" onClick={() => setViewing(null)}>
              {`Ver ${monthName(month)}`}
            </Pildora>
          )}
        </>
      ) : (
        <>
          <p className="flujo-resumen">{summary}</p>
          <svg
            className="flujo-svg"
            viewBox={`0 0 ${WIDTH} ${BAR_HEIGHT * 2 + 36}`}
            role="img"
            aria-label={spoken(summary)}
          >
            <defs>
              <pattern
                id={patternId}
                width="8"
                height="8"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="8" height="8" className="flujo-rayas-fondo" />
                <rect width="3" height="8" className="flujo-rayas" />
              </pattern>
            </defs>
            <Bar nodes={flow.sources} y={0} patternId={patternId} />
            <Bar nodes={flow.uses} y={BAR_HEIGHT + 36} patternId={patternId} />
          </svg>
          <div className="flujo-lados">
            <Legend title={FLOW_TEXTS.sources} nodes={flow.sources} />
            <Legend title={FLOW_TEXTS.uses} nodes={flow.uses} />
          </div>
          <Pildora mini variante="sec" aria-expanded={list} onClick={() => setList((v) => !v)}>
            {list ? FLOW_TEXTS.hideList : FLOW_TEXTS.seeList}
          </Pildora>
          {list && <Lista flow={flow} />}
        </>
      )}
    </Cristal>
  );
}
