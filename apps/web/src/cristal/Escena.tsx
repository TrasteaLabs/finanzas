/**
 * La luz del mes (diseno.md): base verde bosque, luz jade arriba que respira y luz canela que se
 * mueve con el mes (`--mes` de 0, el día 1, a 1, el último día). Detrás de todas las pantallas.
 */
export function Escena({ now = new Date() }: { now?: Date }) {
  const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const mes = days > 1 ? (now.getDate() - 1) / (days - 1) : 0;
  return (
    <div
      className="escena"
      aria-hidden="true"
      style={{ "--mes": mes.toFixed(3) } as React.CSSProperties}
    >
      <i className="l1" />
      <i className="l2" />
      <i className="l3" />
    </div>
  );
}
