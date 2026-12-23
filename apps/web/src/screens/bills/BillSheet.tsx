import {
  BILL_PERIOD_OPTIONS,
  BILL_TEXTS,
  billAmount,
  changeText,
  chargesSummary,
  formatCents,
  shortDate,
  spoken,
  statusLine,
} from "@finanzas/panel";
import type { BillDetail, BillRow, Category } from "@finanzas/schema";
import { useState } from "react";
import { useApi } from "../../ApiContext";
import { deleteBill, getBill, mergeBills, patchBill } from "../../api";
import { CategoryPicker, categoryLabel } from "../../CategoryPicker";
import { Hoja, Icono, Pildora } from "../../cristal";
import { Status } from "../../ui";
import { useLoad } from "../../useLoad";
import { ChipEstado } from "./FilaRecibo";

const PERIOD: Record<BillRow["period"], string> = {
  MONTHLY: "cada mes",
  BIMONTHLY: "cada 2 meses",
  QUARTERLY: "cada 3 meses",
  SEMIANNUAL: "cada 6 meses",
  ANNUAL: "cada año",
};

/** Cuántas barras enseña la gráfica: los últimos 12 cargos. */
const BARS = 12;

/** Los últimos cargos (el de este mes, esperado, rayado) con su resumen en texto. */
export function GraficaCargos({ detail }: { detail: BillDetail }) {
  const past = detail.charges
    .filter((c) => c.linked)
    .map((c) => c.amountCents)
    .reverse()
    .slice(-BARS);
  const expected =
    detail.status === "PAID" || detail.status === "STOPPED" ? null : detail.expectedCents;
  const shown = expected === null ? past : [...past.slice(-(BARS - 1)), expected];
  const max = Math.max(1, ...shown);
  return (
    <div
      className="grafica-cargos"
      role="img"
      aria-label={spoken(chargesSummary(detail.name, past))}
    >
      {shown.map((c, i) => (
        <i
          // biome-ignore lint/suspicious/noArrayIndexKey: barras en orden, sin identidad propia
          key={i}
          className={expected !== null && i === shown.length - 1 ? "prev" : undefined}
          style={{ height: `${Math.max(6, (c / max) * 100)}%` }}
        />
      ))}
    </div>
  );
}

/**
 * La categoría del recibo (014): la de sus últimos cargos o la puesta a mano, que decide en qué
 * pestaña sale y si cuenta como suscripción. Cambiarla no toca los movimientos.
 */
function CategoriaRecibo({
  d,
  categories,
  run,
}: {
  d: BillDetail;
  categories: Category[];
  run: (fn: () => Promise<unknown>, closes?: boolean) => Promise<void>;
}) {
  const api = useApi();
  const current = categories.find((c) => c.id === d.categoryId);
  return (
    <section aria-labelledby="rec-cat-t">
      <h3 className="tm" id="rec-cat-t">
        Categoría
      </h3>
      <p className="muted" data-testid="recibo-categoria">
        {current ? categoryLabel(current, categories) : "Sin categoría"}
        {" · "}
        {d.categoryManual ? "puesta a mano" : "la de sus últimos cargos"}
      </p>
      <CategoryPicker
        label="Cambiar la categoría del recibo"
        categories={categories.filter((c) => c.kind === "EXPENSE")}
        onPick={(id) => run(() => patchBill(api, d.id, { categoryId: id }), false)}
      />
      {d.categoryManual && (
        <Pildora
          mini
          escribe
          onClick={() => run(() => patchBill(api, d.id, { categoryId: null }), false)}
        >
          Volver a la de sus cargos
        </Pildora>
      )}
    </section>
  );
}

/** «Cambiar» (024): el nombre y cada cuánto se cobra. Manda solo lo que cambia. */
function Cambiar({
  d,
  onSave,
  onCancel,
}: {
  d: BillDetail;
  onSave: (change: { name?: string; period?: BillRow["period"] }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(d.name);
  const [period, setPeriod] = useState(d.period);
  const change = {
    ...(name.trim() === d.name ? {} : { name: name.trim() }),
    ...(period === d.period ? {} : { period }),
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(change);
      }}
    >
      <div className="filters">
        <label>
          Nombre
          <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Cada cuánto
          <select value={period} onChange={(e) => setPeriod(e.target.value as typeof period)}>
            {BILL_PERIOD_OPTIONS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <Pildora
          type="submit"
          variante="prim"
          escribe
          disabled={name.trim() === "" || Object.keys(change).length === 0}
        >
          Guardar
        </Pildora>
        <Pildora onClick={onCancel}>Cancelar</Pildora>
      </div>
    </form>
  );
}

function Contenido({
  d,
  others,
  categories,
  onChanged,
  onRemoved,
  onClose,
}: {
  d: BillDetail;
  others: readonly BillRow[];
  categories: Category[];
  onChanged: () => void;
  onRemoved: ((name: string, undo: string | undefined) => void) | undefined;
  onClose: () => void;
}) {
  const api = useApi();
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [editing, setEditing] = useState(false);
  const [target, setTarget] = useState("");
  const candidates = others.filter((o) => o.id !== d.id && o.kind === d.kind);

  async function run(fn: () => Promise<unknown>, closes = true) {
    setError(null);
    try {
      await fn();
      onChanged();
      if (closes) onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  const stopped = d.status === "STOPPED";
  const change = d.change;
  const { amount, expected } = billAmount(d);
  return (
    <>
      <p className="h-resumen">
        {[statusLine(d), amount, expected].filter(Boolean).join(" · ")}
        {d.variable && d.minCents && d.maxCents
          ? ` · entre ${formatCents(d.minCents)} y ${formatCents(d.maxCents)}`
          : ""}
      </p>
      <p className="muted">
        {PERIOD[d.period][0]?.toUpperCase()}
        {PERIOD[d.period].slice(1)}
        {d.averageCents ? ` · media ${formatCents(d.averageCents)}` : ""}
        {d.origin === "MANUAL" ? " · añadido a mano" : ""}
      </p>
      {d.kind === "OWN_TRANSFER" && <p className="muted">{BILL_TEXTS.ownNote}</p>}
      {change && (
        <div className="banda-sube" role="status">
          <ChipEstado status={change.direction} />
          <span>{changeText(change)}</span>
        </div>
      )}
      <section>
        <h3 className="tm">Cargos de los últimos meses</h3>
        <GraficaCargos detail={d} />
      </section>
      {d.kind === "BILL" && <CategoriaRecibo d={d} categories={categories} run={run} />}
      {d.charges.length > 0 && (
        <section>
          <h3 className="tm">Últimos cargos</h3>
          <div className="cargos-l">
            {d.charges.slice(0, 6).map((c) => (
              <div key={c.entryId} className="r">
                <span>
                  <Icono name={c.linked ? "check" : "link_off"} size={16} /> {shortDate(c.date)}
                  {c.linked ? "" : " · de otro recibo del mismo origen"}
                </span>
                <span>{formatCents(c.amountCents)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {editing && (
        <Cambiar
          d={d}
          onSave={(change) =>
            run(async () => {
              await patchBill(api, d.id, change);
              setEditing(false);
            }, false)
          }
          onCancel={() => setEditing(false)}
        />
      )}
      <div className="acciones-h">
        {!editing && <Pildora onClick={() => setEditing(true)}>Cambiar</Pildora>}
        <Pildora
          icono={stopped ? "refresh" : "schedule"}
          escribe
          onClick={() =>
            run(async () => {
              const now = await patchBill(api, d.id, { paused: !stopped });
              if (stopped && now.status === "STOPPED") throw new Error(BILL_TEXTS.stillStopped);
            })
          }
        >
          {stopped ? "Reactivar" : "Parar recibo"}
        </Pildora>
        <Pildora
          escribe
          onClick={() =>
            run(async () => {
              const { undo } = await deleteBill(api, d.id, true);
              onRemoved?.(d.name, undo);
            })
          }
        >
          No es un recibo
        </Pildora>
        {candidates.length > 0 && !joining && (
          <Pildora onClick={() => setJoining(true)}>Es el mismo que otro</Pildora>
        )}
      </div>
      {joining && (
        <div className="acciones-h">
          <label>
            <span className="sr-only">Es el mismo que</span>
            <select
              aria-label="El otro recibo"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">Elige el otro recibo…</option>
              {candidates.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <Pildora
            variante="prim"
            escribe
            disabled={target === ""}
            onClick={() => run(() => mergeBills(api, target, d.id))}
          >
            Unir
          </Pildora>
        </div>
      )}
    </>
  );
}

/**
 * La hoja de un recibo, de una cuota de préstamo (solo lectura: «se gestiona en Patrimonio») o de
 * un traspaso «A tus cuentas».
 */
export function BillSheet({
  row,
  others,
  categories = [],
  onChanged,
  onRemoved,
  onClose,
}: {
  row: BillRow;
  others: readonly BillRow[];
  categories?: Category[];
  onChanged: () => void;
  /** Se ha dicho «No es un recibo»: con qué se deshace, para ofrecerlo al cerrar la hoja (023). */
  onRemoved?: (name: string, undo: string | undefined) => void;
  onClose: () => void;
}) {
  const api = useApi();
  const isLoan = row.kind === "LOAN";
  const [version, setVersion] = useState(0);
  const s = useLoad(
    () => (isLoan ? Promise.resolve(null) : getBill(api, row.id)),
    `${row.id}-${version}`,
  );
  const changed = () => {
    setVersion((n) => n + 1);
    onChanged();
  };
  return (
    <Hoja titulo={s.data?.name ?? row.name} onClose={onClose}>
      {isLoan ? (
        <>
          <p className="h-resumen">
            {statusLine(row)} · {formatCents(row.expectedCents)}
            {row.sharePct ? ` · tu parte, el ${row.sharePct} %` : ""}
          </p>
          <p className="muted">Esta cuota se gestiona en Patrimonio.</p>
          {row.loanId && (
            <Pildora variante="prim" href={`#/prestamo/${encodeURIComponent(row.loanId)}`}>
              Abrir préstamo
            </Pildora>
          )}
        </>
      ) : (
        <Status s={s} filas={4}>
          {(d) =>
            d && (
              <Contenido
                d={d}
                others={others}
                categories={categories}
                onChanged={changed}
                onRemoved={onRemoved}
                onClose={onClose}
              />
            )
          }
        </Status>
      )}
    </Hoja>
  );
}
