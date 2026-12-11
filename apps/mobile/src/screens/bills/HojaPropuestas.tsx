import { BILL_TEXTS, formatCents, shortDate, spoken } from "@finanzas/panel";
import type { BillProposal } from "@finanzas/schema";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { Aviso, Esqueleto, FilaDato, Hoja, Pildora, Texto as Text } from "../../cristal";
import type { Result } from "../../http";
import type { BillsApi } from "../BillsScreen";
import { ConTinta } from "./ConTinta";
import { causa, useCarga } from "./carga";
import { styles } from "./estilos";
/** «Posibles recibos»: Añadir y «No es un recibo» (con Deshacer). */
export function HojaPropuestas({
  api,
  onChanged,
  onClose,
}: {
  api: BillsApi;
  onChanged: () => void;
  onClose: () => void;
}) {
  const pedir = useCallback(() => api.getBillProposals(), [api]);
  const { estado } = useCarga<BillProposal[]>(pedir);
  const [fuera, setFuera] = useState<string[]>([]);
  const [deshacer, setDeshacer] = useState<BillProposal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = (p: BillProposal) => `${p.key}:${p.bandCents}`;
  async function ir(p: BillProposal, accion: () => Promise<Result<unknown>>, despues?: () => void) {
    setError(null);
    const r = await accion();
    if (!r.ok) return setError(causa(r));
    setFuera((f) => [...f, id(p)]);
    despues?.();
    onChanged();
  }
  const lista = estado.status === "ok" ? estado.data.filter((p) => !fuera.includes(id(p))) : [];
  return (
    <Hoja
      titulo={BILL_TEXTS.proposalsTitle}
      onClose={onClose}
      pie={
        deshacer ? (
          <Aviso
            enHoja
            texto={`«${deshacer.name}» ya no se propone.`}
            onClose={() => setDeshacer(null)}
            accion={{
              label: "Deshacer",
              onPress: () => {
                const p = deshacer;
                setDeshacer(null);
                void api.undismissProposal(p.key, p.bandCents).then((r) => {
                  if (r.ok) {
                    setFuera((f) => f.filter((x) => x !== id(p)));
                    onChanged();
                  } else setError(causa(r));
                });
              },
            }}
          />
        ) : undefined
      }
    >
      <ConTinta>
        {(tx) => (
          <>
            {estado.status === "loading" && <Esqueleto alto={72} />}
            {estado.status === "error" && <Text style={tx.sub}>{estado.cause}</Text>}
            {estado.status === "ok" && lista.length === 0 && (
              <Text style={tx.sub}>{BILL_TEXTS.noProposals}</Text>
            )}
            {error && (
              <Text style={tx.sub} accessibilityRole="alert">
                {error}
              </Text>
            )}
            {lista.map((p) => (
              <View
                key={id(p)}
                style={styles.propuesta}
                accessibilityLabel={spoken(
                  `${p.name}, ${formatCents(p.amountCents)}, ${p.charges.length} cargos`,
                )}
              >
                <FilaDato
                  icono="schedule"
                  nombre={p.name}
                  sub={`${p.charges.length} cargos · el último, el ${shortDate(p.charges[p.charges.length - 1]?.date ?? p.anchorOn)}`}
                  importe={formatCents(p.amountCents)}
                />
                <View style={styles.botones}>
                  <Pildora
                    label="Añadir"
                    variante="prim"
                    mini
                    escribe
                    onPress={() =>
                      void ir(p, () =>
                        api.createBill({ proposal: { key: p.key, bandCents: p.bandCents } }),
                      )
                    }
                  />
                  <Pildora
                    label="No es un recibo"
                    mini
                    escribe
                    onPress={() =>
                      void ir(
                        p,
                        () => api.dismissProposal(p.key, p.bandCents),
                        () => setDeshacer(p),
                      )
                    }
                  />
                </View>
              </View>
            ))}
          </>
        )}
      </ConTinta>
    </Hoja>
  );
}
