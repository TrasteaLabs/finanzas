import type { IconName } from "@finanzas/panel";
import {
  amountText,
  BILL_TEXTS,
  type BillStatusName,
  formatCents,
  shortDate,
  statusLine,
} from "@finanzas/panel";
import type { BillRow } from "@finanzas/schema";
import { Icono } from "../../cristal";
import { Logo } from "../../logos/Logo";
import "./bills.css";

/** Icono de cada estado: nunca se entiende solo por color (H11). */
const STATUS_ICON: Record<BillStatusName, IconName> = {
  PAID: "check",
  PENDING: "schedule",
  LATE: "error",
  STOPPED: "more_horiz",
  NOT_THIS_MONTH: "link_off",
};

/** El estado con icono y palabra; «Sube»/«Baja» con su flecha. */
export function ChipEstado({
  status,
  extra,
}: {
  status: BillStatusName | "UP" | "DOWN";
  extra?: string;
}) {
  const word =
    status === "UP"
      ? "Sube"
      : status === "DOWN"
        ? "Baja"
        : BILL_TEXTS.status[status as BillStatusName];
  const icon: IconName =
    status === "UP" || status === "DOWN" ? "trending_down" : STATUS_ICON[status as BillStatusName];
  return (
    <span className={`chip-estado e-${status.toLowerCase()}`}>
      <span className={status === "UP" ? "sube" : undefined}>
        <Icono name={icon} size={16} />
      </span>
      {word}
      {extra ? ` ${extra}` : ""}
    </span>
  );
}

/** Una fila de recibo: icono, nombre (se corta con «…», nunca el importe), estado e importe. */
export function FilaRecibo({ row, onOpen }: { row: BillRow; onOpen: (row: BillRow) => void }) {
  const amount =
    row.status === "PAID" && row.paidCents !== null ? formatCents(row.paidCents) : amountText(row);
  return (
    <button
      type="button"
      className={`fila-recibo t s-${row.status.toLowerCase()}`}
      onClick={() => onOpen(row)}
    >
      <Logo name={row.name} />
      <span className="ico">
        <Icono name={STATUS_ICON[row.status]} />
      </span>
      <span className="fr-txt">
        <span className="n" title={row.name}>
          {row.name}
        </span>
        <span className="s">
          {statusLine(row)}
          {row.status === "PAID" && row.dueOn && row.paidOn !== row.dueOn
            ? ` · tocaba el ${shortDate(row.dueOn)}`
            : ""}
          {row.status === "LATE" && row.daysLate > 0 ? ` · ${row.daysLate} días` : ""}
          {row.status === "PAID" && row.variable ? ` · esperaba ${amountText(row)}` : ""}
        </span>
      </span>
      <span className="fr-v">
        <span className="v">{amount}</span>
        <span className="chips">
          {row.change && <ChipEstado status={row.change.direction} />}
          {row.doubleCharged && (
            <span className="chip-estado e-doble">
              <Icono name="warning" size={16} />
              Cargo doble
            </span>
          )}
        </span>
      </span>
    </button>
  );
}
