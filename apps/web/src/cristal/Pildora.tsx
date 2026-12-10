import type { IconName } from "@finanzas/panel";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icono } from "./Icono";

type Variante = "prim" | "sec";

const classes = (variante: Variante, mini: boolean, extra?: string) =>
  ["pildora", "t", variante === "prim" ? "prim" : "sec2", mini ? "mini" : "", extra ?? ""]
    .filter(Boolean)
    .join(" ");

/**
 * Botón con verbo: principal (blanco sobre oscuro, tinta sobre claro) o secundario. Con `href` es
 * un enlace con la misma piel.
 */
export function Pildora({
  variante = "sec",
  mini = false,
  icono,
  href,
  className,
  children,
  type = "button",
  ...rest
}: {
  variante?: Variante;
  mini?: boolean;
  icono?: IconName;
  href?: string;
  children: ReactNode;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const inner = (
    <>
      {icono && <Icono name={icono} size={18} />}
      {children}
    </>
  );
  if (href !== undefined)
    return (
      <a className={classes(variante, mini, className)} href={href} aria-label={rest["aria-label"]}>
        {inner}
      </a>
    );
  return (
    <button type={type} className={classes(variante, mini, className)} {...rest}>
      {inner}
    </button>
  );
}
