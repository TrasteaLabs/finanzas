import { BILL_TEXTS, formatCents, shortDate, spoken } from "@finanzas/panel";
import type { BillProposal, BillRow } from "@finanzas/schema";
import { useState } from "react";
import { useApi } from "../../ApiContext";
import {
  createBill,
  dismissProposal,
  getBillProposals,
  mergeBills,
  undismissProposal,
} from "../../api";
import { Aviso, Hoja, Pildora } from "../../cristal";
import { Status } from "../../ui";
import { useLoad } from "../../useLoad";

const PERIOD: Record<BillProposal["period"], string> = {
  MONTHLY: "cada mes",
  BIMONTHLY: "cada 2 meses",
  QUARTERLY: "cada 3 meses",
  SEMIANNUAL: "cada 6 meses",
  ANNUAL: "cada año",
};

const same = (a: BillProposal, b: BillProposal) => a.key === b.key && a.bandCents === b.bandCents;

function Tarjeta({
  p,
  others,
  busy,
  onAdd,
  onDismiss,
  onJoin,
}: {
  p: BillProposal;
  others: readonly BillRow[];
  busy: boolean;
  onAdd: () => void;
  onDismiss: () => void;
  onJoin: (otherId: string) => void;
}) {
  const [joining, setJoining] = useState(false);
  const [target, setTarget] = useState("");
  const candidates = others.filter((o) => o.kind === p.kind);
  const amount = p.variable
    ? `entre ${formatCents(p.minCents)} y ${formatCents(p.maxCents)}`
    : formatCents(p.amountCents);
  return (
    <article className="propuesta" aria-label={spoken(`${p.name}, ${PERIOD[p.period]}, ${amount}`)}>
      <h4 title={p.name}>{p.name}</h4>
      <p>
        {PERIOD[p.period][0]?.toUpperCase()}
        {PERIOD[p.period].slice(1)} · {amount} · {p.charges.length} cargos
      </p>
      <p>Basado en: {p.charges.map((c) => shortDate(c.date)).join(" · ")}</p>
      <div className="acciones-h">
        <Pildora variante="prim" mini escribe disabled={busy} onClick={onAdd}>
          Añadir
        </Pildora>
        <Pildora mini escribe disabled={busy} onClick={onDismiss}>
          No es un recibo
        </Pildora>
        {candidates.length > 0 && !joining && (
          <Pildora mini onClick={() => setJoining(true)}>
            Es el mismo que…
          </Pildora>
        )}
      </div>
      {joining && (
        <div className="acciones-h">
          <label>
            <span className="sr-only">Es el mismo que</span>
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Elige el recibo…</option>
              {candidates.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <Pildora
            mini
            variante="prim"
            escribe
            disabled={target === "" || busy}
            onClick={() => onJoin(target)}
          >
            Unir
          </Pildora>
        </div>
      )}
    </article>
  );
}

/**
 * «Posibles recibos» (H1-H3): una tarjeta por propuesta con Añadir, «No es un recibo» (con
 * «Deshacer») y «Es el mismo que…». No pasan por la cola de Revisión.
 */
export function Proposals({
  others,
  onChanged,
  onClose,
}: {
  others: readonly BillRow[];
  onChanged: () => void;
  onClose: () => void;
}) {
  const api = useApi();
  const s = useLoad(() => getBillProposals(api), "propuestas");
  const [gone, setGone] = useState<BillProposal[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<BillProposal | null>(null);

  async function run(p: BillProposal, fn: () => Promise<unknown>, after?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setGone((g) => [...g, p]);
      after?.();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function deshacer(p: BillProposal) {
    setUndo(null);
    try {
      await undismissProposal(api, p.key, p.bandCents);
      setGone((g) => g.filter((x) => !same(x, p)));
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <Hoja titulo={BILL_TEXTS.proposalsTitle} onClose={onClose}>
      <Status s={s} filas={3}>
        {(all) => {
          const list = all.filter((p) => !gone.some((g) => same(g, p)));
          return (
            <>
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
              {list.length === 0 ? (
                <p className="vacio-txt">{BILL_TEXTS.noProposals}</p>
              ) : (
                list.map((p) => (
                  <Tarjeta
                    key={`${p.key}:${p.bandCents}`}
                    p={p}
                    others={others}
                    busy={busy}
                    onAdd={() =>
                      run(p, () =>
                        createBill(api, { proposal: { key: p.key, bandCents: p.bandCents } }),
                      )
                    }
                    onDismiss={() =>
                      run(
                        p,
                        () => dismissProposal(api, p.key, p.bandCents),
                        () => setUndo(p),
                      )
                    }
                    onJoin={(otherId) =>
                      run(p, async () => {
                        const created = await createBill(api, {
                          proposal: { key: p.key, bandCents: p.bandCents },
                        });
                        try {
                          await mergeBills(api, otherId, created.id);
                        } catch (e) {
                          // El recibo ya existe: se recarga para que no se cree otro al reintentar.
                          setGone((g) => [...g, p]);
                          onChanged();
                          throw e;
                        }
                      })
                    }
                  />
                ))
              )}
            </>
          );
        }}
      </Status>
      {undo && (
        <Aviso
          texto={`«${undo.name}» ya no se propone.`}
          onClose={() => setUndo(null)}
          accion={{ label: "Deshacer", onClick: () => deshacer(undo) }}
        />
      )}
    </Hoja>
  );
}
