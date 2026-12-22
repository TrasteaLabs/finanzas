import { BILL_TEXTS, explainFree } from "@finanzas/panel";
import type { BillsMonth } from "@finanzas/schema";
import { Hoja, Texto as Text } from "../../cristal";
import { CuerpoExplica } from "../../explica";
import { ConTinta } from "./ConTinta";

/** El desglose de «Libre hasta la nómina». */
export function HojaLibre({ m, onClose }: { m: BillsMonth; onClose: () => void }) {
  return (
    <Hoja titulo={BILL_TEXTS.free} onClose={onClose}>
      <ConTinta>
        {(tx) => (
          <>
            {m.free && m.payday ? (
              <>
                <CuerpoExplica e={explainFree(m.free, m.payday)} />
              </>
            ) : (
              <Text style={tx.sub}>{m.payday ? BILL_TEXTS.noBalance : BILL_TEXTS.noPayday}</Text>
            )}
            <Text style={tx.pie}>Elegir otra nómina se hace desde la web.</Text>
          </>
        )}
      </ConTinta>
    </Hoja>
  );
}
