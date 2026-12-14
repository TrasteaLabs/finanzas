import { SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import { AccountsResponse, ImportResponse } from "@finanzas/schema/api";
import { useState } from "react";
import { useApi } from "../ApiContext";
import { useSinServidor } from "../conexion";
import { Cristal, Pildora } from "../cristal";
import { formatLongDate } from "../format";
import { Cabecera } from "../ui";
import { useLoad } from "../useLoad";

export function Import() {
  const api = useApi();
  const sinServidor = useSinServidor();
  const accounts = useLoad(() => api.get("/api/accounts", AccountsResponse), "accounts");
  const [accountId, setAccountId] = useState("");
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ImportResponse | null>(null);

  async function upload(file: File) {
    if (sinServidor) return;
    setBusy(true);
    setError(null);
    setReport(null);
    const form = new FormData();
    form.set("file", file);
    if (accountId) form.set("accountId", accountId);
    try {
      setReport(await api.upload("/api/imports", ImportResponse, form));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const accName = (id: string) => accounts.data?.accounts.find((a) => a.id === id)?.name ?? id;

  return (
    <section className="pantalla">
      <Cabecera titulo="Importar">
        <Pildora mini href="#/ajustes">
          Volver a Ajustes
        </Pildora>
      </Cabecera>
      <Cristal>
        <label>
          Cuenta
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">Detectar por el fichero</option>
            {accounts.data?.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: zona de arrastre; el selector de fichero está dentro */}
        <div
          className={drag ? "drop over" : "drop"}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            const f = e.dataTransfer.files[0];
            if (f) upload(f);
          }}
        >
          <p>Arrastra aquí el extracto (CSV, xlsx o Norma 43) o elígelo:</p>
          <input
            type="file"
            aria-label="Fichero del extracto"
            disabled={busy || sinServidor}
            title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload(f);
              e.target.value = "";
            }}
          />
        </div>
      </Cristal>
      {busy && <p className="muted">Importando…</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {report && <ImportReport report={report} accName={accName} />}
    </section>
  );
}

/**
 * «BBVA: 12 movimientos de antes del 1 de noviembre de 2026 no se han traído…» (encargo 018). No es
 * un error: con «de cero», lo anterior ya está dentro del saldo de inicio.
 */
export function beforeOpeningText(name: string, count: number, openingDate: string): string {
  const one = count === 1;
  return `${name}: ${one ? "1 movimiento" : `${count} movimientos`} de antes del ${formatLongDate(openingDate)} no se ${one ? "ha" : "han"} traído porque ya ${one ? "está" : "están"} dentro del saldo de inicio.`;
}

/** El informe de una importación: lo que entró por cuenta, lo de antes del inicio y los avisos. */
export function ImportReport({
  report,
  accName,
  dentro = false,
}: {
  report: ImportResponse;
  accName: (id: string) => string;
  /** Dentro de otra tarjeta (el asistente de primera vez): sin cristal propio. */
  dentro?: boolean;
}) {
  const before = report.accounts.filter((a) => a.ignoredCount > 0 && a.openingDate !== undefined);
  const Caja = dentro ? "div" : Cristal;
  return (
    <Caja className="report" data-testid="report">
      <h3>{report.fileName}</h3>
      {!report.firstTime && <p className="muted">Este fichero ya se había importado.</p>}
      <div className="tabla">
        <table>
          <thead>
            <tr>
              <th>Cuenta</th>
              <th className="num">Nuevos</th>
              <th className="num">Duplicados</th>
              <th className="num">Ignorados</th>
            </tr>
          </thead>
          <tbody>
            {report.accounts.map((a) => (
              <tr key={a.accountId}>
                <td>{accName(a.accountId)}</td>
                <td className="num">{a.newCount} nuevos</td>
                <td className="num">{a.duplicateCount} duplicados</td>
                <td className="num">{a.ignoredCount} ignorados</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        {report.categorizedCount} categorizados por reglas · {report.transfersProposed}{" "}
        transferencias propuestas
      </p>
      {before.map((a) => (
        <p key={a.accountId} className="muted" data-testid="antes-del-inicio">
          {beforeOpeningText(accName(a.accountId), a.ignoredCount, a.openingDate as string)}
        </p>
      ))}
      {report.warnings.length > 0 && (
        <ul className="warnings">
          {report.warnings.map((w) => (
            <li key={w}>⚠ {w}</li>
          ))}
        </ul>
      )}
    </Caja>
  );
}
