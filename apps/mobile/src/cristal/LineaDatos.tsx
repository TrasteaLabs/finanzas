import { Texto as Text } from "./Texto";
import { texto, useTema } from "./theme";

/** Línea de datos bajo el protagonista: tramos con «·» (máximo 3), el primero en tinta principal. */
export function LineaDatos({ tramos }: { tramos: readonly string[] }) {
  const t = useTema();
  const tx = texto(t);
  const [primero, ...resto] = tramos.slice(0, 3);
  if (primero === undefined) return null;
  return (
    <Text style={tx.sub}>
      <Text style={{ color: t.c.ink }}>{primero}</Text>
      {resto.map((tramo) => ` · ${tramo}`).join("")}
    </Text>
  );
}
