import { ICON_VIEWBOX, ICONS, type IconName } from "@finanzas/panel";

/** Un icono de Material Symbols Rounded, en vector y del color del texto. Decorativo. */
export function Icono({
  name,
  filled = false,
  size = 20,
}: {
  name: IconName;
  filled?: boolean;
  size?: number;
}) {
  const paths = ICONS[name];
  return (
    <svg
      className="icono"
      viewBox={ICON_VIEWBOX}
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <path d={filled ? paths.filled : paths.outline} fill="currentColor" />
    </svg>
  );
}

/** El glifo de Finanzas (iconos.md): tres barras que suben y la línea del mes encima. */
export function Marca() {
  return (
    <svg className="marca-glifo" viewBox="0 0 108 108" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="marca-f" x1=".3" y1="0" x2=".7" y2="1">
          <stop offset=".18" stopColor="#3F7058" />
          <stop offset=".82" stopColor="#1C3A2D" />
        </linearGradient>
        <radialGradient id="marca-l" cx=".5" cy=".85" r=".6">
          <stop offset="0" stopColor="#8FD3B6" stopOpacity=".5" />
          <stop offset="1" stopColor="#8FD3B6" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="marca-c" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFCF5" />
          <stop offset="1" stopColor="#EAE2D2" />
        </linearGradient>
      </defs>
      <rect width="108" height="108" fill="url(#marca-f)" />
      <rect width="108" height="108" fill="url(#marca-l)" />
      <g fill="url(#marca-c)">
        <rect x="30" y="62" width="11" height="18" rx="3" />
        <rect x="48.5" y="52" width="11" height="28" rx="3" />
        <rect x="67" y="42" width="11" height="38" rx="3" />
      </g>
      <path
        d="M28 50 L47 38 L60 43 L80 27"
        fill="none"
        stroke="url(#marca-c)"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
