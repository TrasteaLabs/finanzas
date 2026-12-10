import type { HTMLAttributes, ReactNode } from "react";

/**
 * Tarjeta de cristal (013): desenfoque 22 y saturación 170 % de la escena, filo de luz arriba y sin
 * sombra. Con `halo`, la luz de color en la esquina de la protagonista (jade; `"hoy"`, canela). Con
 * `oscuro`, el cristal oscuro y opaco de hojas y avisos flotantes, igual en claro y en oscuro.
 */
export function Cristal({
  as: Tag = "div",
  oscuro = false,
  halo,
  titulo,
  pie,
  className,
  children,
  ...rest
}: {
  as?: "div" | "section" | "article" | "li";
  oscuro?: boolean;
  halo?: boolean | "hoy";
  /** Cabecera de la tarjeta («Cuentas»), con su nivel de título. */
  titulo?: ReactNode;
  pie?: ReactNode;
  className?: string;
  children?: ReactNode;
} & HTMLAttributes<HTMLElement>) {
  const cls = [
    oscuro ? "cristal-osc osc" : "cristal",
    !oscuro && halo && "halo",
    !oscuro && halo === "hoy" && "hoy",
    "tarjeta",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <Tag className={cls} {...rest}>
      {titulo !== undefined && <div className="t-cab">{titulo}</div>}
      {children}
      {pie !== undefined && <div className="pie">{pie}</div>}
    </Tag>
  );
}
