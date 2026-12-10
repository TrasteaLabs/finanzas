/** Un evento de la traza de Chrome (formato Trace Event), solo los campos que se leen. */
export interface EventoTraza {
  name: string;
  ph: string;
  ts: number;
  dur?: number;
  args?: Record<string, unknown>;
}

/** Fotogramas de una tanda: todos, los que se pasaron de plazo y el porcentaje de estos. */
export interface Tanda {
  total: number;
  lentos: number;
  porcentaje: number;
}

const A_TIEMPO = "STATE_PRESENTED_ALL";
// Chrome lo anota cuando no había nada que pintar: no es un fotograma, no se cuenta.
const SIN_CAMBIO = "STATE_NO_UPDATE_DESIRED";

interface Reporte {
  state?: unknown;
  layer_tree_host_id?: unknown;
}

function reporteDe(e: EventoTraza): Reporte | null {
  // Chrome 156 lo llama `frame_reporter`; versiones anteriores, `chrome_frame_reporter`.
  const reporter = e.args?.frame_reporter ?? e.args?.chrome_frame_reporter;
  return typeof reporter === "object" && reporter !== null ? (reporter as Reporte) : null;
}

/**
 * Cuenta los fotogramas de una traza de Chrome. Cada `PipelineReporter` que empieza (`ph: "b"`)
 * con un `frame_reporter.state` (o `chrome_frame_reporter.state`) es un fotograma:
 * `STATE_PRESENTED_ALL` llegó a tiempo y cualquier otro (perdido, parcial) cuenta como lento.
 * Los sin cambio no cuentan. La traza trae también los fotogramas de la interfaz del navegador
 * (otros `layer_tree_host_id`): se cuenta solo el árbol con más fotogramas, que es la página.
 * Una traza sin fotogramas da 0 de 0 y 0 %.
 */
export function contarFotogramas(eventos: EventoTraza[]): Tanda {
  const porArbol = new Map<unknown, Tanda>();
  for (const e of eventos) {
    if (e.name !== "PipelineReporter" || e.ph !== "b") continue;
    const r = reporteDe(e);
    if (r === null || typeof r.state !== "string" || r.state === SIN_CAMBIO) continue;
    const t = porArbol.get(r.layer_tree_host_id) ?? { total: 0, lentos: 0, porcentaje: 0 };
    t.total += 1;
    if (r.state !== A_TIEMPO) t.lentos += 1;
    porArbol.set(r.layer_tree_host_id, t);
  }
  let mejor: Tanda = { total: 0, lentos: 0, porcentaje: 0 };
  for (const t of porArbol.values()) if (t.total > mejor.total) mejor = t;
  return { ...mejor, porcentaje: mejor.total === 0 ? 0 : (mejor.lentos / mejor.total) * 100 };
}
