import {
  FLOW_TEXTS,
  type FlowNodeData,
  flowSummary,
  formatCents,
  LOANS_CATEGORY,
  monthName,
  shiftMonth,
  spoken,
} from "@finanzas/panel";
import type { FlowResponse } from "@finanzas/schema/api";
import { useState } from "react";
import { useApi } from "../../ApiContext";
import { getFlow } from "../../api";
import { Cristal, Esqueleto, Pildora } from "../../cristal";
import { useLoad } from "../../useLoad";

type Node = FlowNodeData & { id?: string | undefined };
type Tonos = ReadonlyMap<string, string>;

/** Desde qué parte de la barra cabe el rótulo de un bloque encima (en %). */
const ROTULO_PCT = 12;

/**
 * El color de un bloque: el que esa categoría ya tiene en la gráfica de 12 meses, para que se
 * reconozca; lo demás, por lo que es (lo que entra en jade, «Te quedan» con rayas).
 */
function tono(n: Node, tonos: Tonos): string {
  const kind = `k-${n.kind.toLowerCase()}`;
  if (n.kind === "LOANS") return `${kind} ${tonos.get(LOANS_CATEGORY) ?? "so"}`;
  if (n.kind === "GROUP") return `${kind} ${tonos.get(n.id?.replace("group:", "") ?? "") ?? "so"}`;
  return n.kind === "OTHER" || n.kind === "OWN" ? `${kind} so` : kind;
}

/** Una barra con sus bloques, cada uno con su nombre encima si cabe. */
function Barra({ nodes, tonos }: { nodes: readonly Node[]; tonos: Tonos }) {
  return (
    <div className="flujo-barra">
      {nodes
        .filter((n) => n.cents > 0)
        .map((n) => (
          <div key={`${n.kind}-${n.label}`} style={{ flexGrow: n.cents }}>
            <span>{n.pct >= ROTULO_PCT ? n.label : ""}</span>
            <i className={`flujo-seg ${tono(n, tonos)}`} />
          </div>
        ))}
    </div>
  );
}

function Lado({ title, nodes, tonos }: { title: string; nodes: readonly Node[]; tonos: Tonos }) {
  return (
    <div className="flujo-lado">
      <h4>{title}</h4>
      <ul>
        {nodes.map((n) => (
          <li key={`${n.kind}-${n.label}`}>
            <i className={`flujo-sw ${tono(n, tonos)}`} aria-hidden="true" />
            <span className="nom">{n.label}</span>
            <span className="imp">{formatCents(n.cents)}</span>
            <span className="pct">{n.pct} %</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Contenido({ flow, tonos }: { flow: FlowResponse; tonos: Tonos }) {
  const summary = flowSummary(flow);
  return (
    <>
      <p className="flujo-resumen">{summary}</p>
      {/* Sin ingresos no hay reparto que dibujar: la frase lo cuenta entero (024). */}
      {flow.incomeCents > 0 && (
        <>
          <div className="flujo-dibujo" role="img" aria-label={spoken(summary)}>
            <Barra nodes={flow.sources} tonos={tonos} />
            <Barra nodes={flow.uses} tonos={tonos} />
          </div>
          <div className="flujo-lados">
            <Lado title={FLOW_TEXTS.sources} nodes={flow.sources} tonos={tonos} />
            <Lado title={FLOW_TEXTS.uses} nodes={flow.uses} tonos={tonos} />
          </div>
        </>
      )}
    </>
  );
}

/** Lo de dentro: se pide al desplegarlo (`/api/reports/flow`). */
function Abierto({ version, month, tonos }: { version: string; month: string; tonos: Tonos }) {
  const api = useApi();
  const [viewing, setViewing] = useState<string | null>(null);
  const shown = viewing ?? month;
  const s = useLoad(() => getFlow(api, shown), `flow-${version}-${shown}`);
  if (s.error !== null) {
    return (
      <p className="vacio-txt">
        No he podido traerlo ({s.error}).{" "}
        <Pildora mini icono="refresh" onClick={s.reload}>
          Reintentar
        </Pildora>
      </p>
    );
  }
  if (!s.data) return <Esqueleto filas={3} />;
  if (!s.data.empty) return <Contenido flow={s.data} tonos={tonos} />;
  const other = viewing === null ? shiftMonth(shown, -1) : null;
  return (
    <>
      <p>{FLOW_TEXTS.empty}</p>
      <Pildora mini variante="sec" onClick={() => setViewing(other)}>
        {`Ver ${monthName(other ?? month)}`}
      </Pildora>
    </>
  );
}

/**
 * «Adónde fue el dinero» del detalle del mes (encargo 010, P4; H17-H18), plegado (024): lo que entró
 * y a dónde fue en dos barras, con la frase de resumen y cada bloque con su nombre, importe y parte.
 * `tonos` da a cada categoría el color de la gráfica de 12 meses.
 */
export function Flujo({
  version,
  month,
  tonos = new Map(),
}: {
  version: string;
  month: string;
  tonos?: Tonos;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Cristal as="section" data-area="flujo" data-testid="flujo" className="flujo">
      <h3>
        <button
          type="button"
          className="plegar t"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {FLOW_TEXTS.title}
          <span className={open ? "mc-flecha abierta" : "mc-flecha"} aria-hidden="true" />
        </button>
      </h3>
      {open && <Abierto version={version} month={month} tonos={tonos} />}
    </Cristal>
  );
}
