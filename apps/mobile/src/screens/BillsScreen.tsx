import { BILL_TEXTS, type BillTab, billsOfflineText, shiftMonth } from "@finanzas/panel";
import type { BillsMonth } from "@finanzas/schema";
import { type ComponentRef, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  Aviso,
  Banda,
  BarraSuperior,
  Cristal,
  Esqueleto,
  EstadoCentro,
  Pildora,
  Texto as Text,
  texto,
  useTema,
  useTituloFuera,
} from "../cristal";
import type { PanelApi } from "../home/client";
import { useAlTocarSuPestana, useRefresco } from "../refresco";
import { useCarga } from "./bills/carga";
import { styles } from "./bills/estilos";
import { ColorCategoria } from "./bills/Filas";
import { Listo } from "./bills/Listo";

/** Lo que Recibos pide al servidor (en la app, el cliente del panel). */
export type BillsApi = Pick<
  PanelApi,
  | "getBills"
  | "getBill"
  | "getBillProposals"
  | "createBill"
  | "patchBill"
  | "deleteBill"
  | "undo"
  | "dismissProposal"
  | "undismissProposal"
> &
  /** Las categorías, para las pestañas Casa y Préstamos (015); sin ellas, cada una es su madre. */
  Partial<Pick<PanelApi, "getCategories">>;

export interface BillsScreenProps {
  api: BillsApi;
  /** Abre la ficha de un préstamo (las cuotas se gestionan en Patrimonio). */
  onFicha: (id: string) => void;
  /** La pestaña con la que se abre (la ficha Suscripciones de Inicio, 015); sin ella, «Todo». */
  ver?: BillTab;
}

function Cargando() {
  return (
    <View style={styles.cargando} accessibilityLabel="Cargando Recibos">
      <Esqueleto alto={28} ancho="50%" />
      <Esqueleto alto={56} ancho="80%" />
      <Cristal>
        {[0, 1, 2].map((i) => (
          <Esqueleto key={i} />
        ))}
      </Cristal>
    </View>
  );
}

/**
 * Recibos en el móvil (encargo 007, P5; 024): lo que queda por pagar del mes con su barra «Pagado» y
 * una línea de «Libre hasta la nómina», y debajo la lista por estados, con las cuotas de préstamo
 * (abren la ficha del 006) y «A tus cuentas». La agenda, el desglose de «Libre», cada recibo y los
 * posibles recibos, en hojas; los parados, plegados. Todo se calcula en el servidor al leer.
 */
export function BillsScreen({ api, onFicha, ver = "ALL" }: BillsScreenProps): ReactNode {
  const tx = texto(useTema());
  const [mes, setMes] = useState<string | undefined>();
  const pedir = useCallback(() => api.getBills(mes), [api, mes]);
  const { estado, recargar } = useCarga<BillsMonth>(pedir);
  const refresco = useRefresco(recargar);
  const lista = useRef<ComponentRef<typeof ScrollView>>(null);
  /** Cuenta las vueltas a la portada: la lista empieza otra vez en el mes de hoy y en «Todo». */
  const [vuelta, setVuelta] = useState(0);
  useAlTocarSuPestana(() => {
    setMes(undefined);
    setVuelta((v) => v + 1);
    lista.current?.scrollTo({ y: 0 });
  });
  const { fuera, alDesplazar } = useTituloFuera();
  /** Lo que se acaba de quitar con «No es un recibo» y con qué vuelve; o por qué no ha vuelto. */
  const [quitado, setQuitado] = useState<{ nombre: string; undo: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cerrarQuitado = useCallback(() => setQuitado(null), []);
  const deshacer = async (undo: string) => {
    setQuitado(null);
    const r = await api.undo(undo);
    if (r.ok) void recargar();
    else setError(r.error.message);
  };
  const [madres, setMadres] = useState<ReadonlyMap<string, string>>(new Map());
  const [colores, setColores] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    let vivo = true;
    void api
      .getCategories?.()
      .then((r) => {
        if (!vivo || !r.ok) return;
        const cats = r.data.categories;
        setMadres(new Map(cats.map((c) => [c.id, c.parentId ?? c.id])));
        setColores(new Map(cats.map((c) => [c.id, c.color])));
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [api]);
  const topOf = useCallback((id: string) => madres.get(id) ?? id, [madres]);
  // El logo sin marca lleva el color de la categoría de primer nivel del recibo (015).
  const colorDe = useCallback(
    (id: string | null) => (id === null ? undefined : colores.get(topOf(id))),
    [colores, topOf],
  );
  return (
    <View style={styles.flex}>
      <ScrollView
        ref={lista}
        refreshControl={refresco}
        contentContainerStyle={styles.lista}
        testID="recibos"
        onScroll={alDesplazar}
        scrollEventThrottle={16}
      >
        <Text style={tx.pantalla} accessibilityRole="header">
          {BILL_TEXTS.title}
        </Text>
        {error && <Banda tipo="aviso" icono="error" texto={error} />}
        {estado.status === "loading" && <Cargando />}
        {estado.status === "error" && estado.offline && (
          <Cristal>
            <EstadoCentro icono="cloud_off" frase={billsOfflineText(null)} alerta>
              <Pildora label="Reintentar" variante="prim" onPress={recargar} />
            </EstadoCentro>
          </Cristal>
        )}
        {estado.status === "error" && !estado.offline && (
          <Cristal>
            <EstadoCentro icono="cloud_off" titulo="No he podido calcular los recibos" alerta>
              <Text style={[tx.sub, styles.centrado]}>No he cambiado nada. ({estado.cause})</Text>
              <Pildora label="Reintentar" variante="prim" onPress={recargar} />
            </EstadoCentro>
          </Cristal>
        )}
        {estado.status === "ok" && estado.offlineAt !== undefined && (
          <Banda tipo="aviso" icono="cloud_off" texto={billsOfflineText(estado.offlineAt)}>
            <Pildora label="Reintentar" mini variante="prim" onPress={recargar} />
          </Banda>
        )}
        {estado.status === "ok" && (
          <ColorCategoria.Provider value={colorDe}>
            <Listo
              key={vuelta}
              m={estado.data}
              api={api}
              onMes={(delta) => setMes((previo) => shiftMonth(previo ?? estado.data.month, delta))}
              recargar={recargar}
              onQuitado={(nombre, undo) => {
                setError(null);
                setQuitado(undo === undefined ? null : { nombre, undo });
                void recargar();
              }}
              onFicha={onFicha}
              ver={vuelta === 0 ? ver : "ALL"}
              topOf={topOf}
            />
          </ColorCategoria.Provider>
        )}
      </ScrollView>
      <BarraSuperior titulo={BILL_TEXTS.title} visible={fuera} />
      {quitado && (
        <Aviso
          texto={BILL_TEXTS.removed(quitado.nombre)}
          onClose={cerrarQuitado}
          accion={{ label: BILL_TEXTS.undo, onPress: () => void deshacer(quitado.undo) }}
        />
      )}
    </View>
  );
}
