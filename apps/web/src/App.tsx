import { DECIDE_HREF, decideCount, entriesLabel, homeLabel } from "@finanzas/panel";
import { AlertsResponse } from "@finanzas/schema";
import { AccountsResponse, ReviewResponse, SetupResponse } from "@finanzas/schema/api";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { ApiProvider } from "./ApiContext";
import { ALERTS_CHANGED, type Api, createApi, ENTRIES_CHANGED, tokenStore } from "./api";
import { conexion, vaciarCajaWeb } from "./conexion";
import { BandaSinConexion, Escena, Rail, type RailItem } from "./cristal";
import { usePrivacy } from "./privacy";
import { Bank, BankBanner } from "./screens/Bank";
import { Bills } from "./screens/Bills";
import { Categories } from "./screens/Categories";
import { Entries } from "./screens/Entries";
import { Home } from "./screens/Home";
import { Import } from "./screens/Import";
import { Investment } from "./screens/Investment";
import { Loan } from "./screens/Loan";
import { LoanNew } from "./screens/LoanNew";
import { Login } from "./screens/Login";
import { Pias, Vivienda } from "./screens/ManualAsset";
import { Mes } from "./screens/Mes";
import {
  AjustesAsistente,
  AjustesAvisos,
  AjustesCuentas,
  AjustesPlan,
  Settings,
} from "./screens/Settings";
import { Setup } from "./screens/Setup";
import { Worth } from "./screens/Worth";

// El raíl (013, 023): cinco secciones, las mismas y en el mismo orden que en el móvil. Lo demás son
// páginas a las que se llega desde ellas: el detalle del mes desde Inicio; Inversión, la vivienda y
// los PIAS desde Patrimonio; desde la portada de Ajustes (021), cada una de sus entradas (Cuentas,
// Bancos, Importar, Categorías, el mes y el techo, Avisos y Asistente). Cada una
// enciende en el raíl la sección de la que cuelga (`parent`).
const ROUTES = [
  { path: "inicio", label: "Inicio", icono: "dashboard", view: Home },
  { path: "movimientos", label: "Movimientos", icono: "receipt_long", view: Entries },
  { path: "recibos", label: "Recibos", icono: "schedule", view: Bills },
  { path: "patrimonio", label: "Patrimonio", icono: "account_balance", view: Worth },
  { path: "ajustes", label: "Ajustes", icono: "settings", view: Settings },
] as const satisfies readonly (RailItem & { view: unknown })[];
type RailPath = (typeof ROUTES)[number]["path"];
const HIDDEN: readonly { path: string; parent: RailPath; view: () => ReactNode }[] = [
  { path: "mes", parent: "inicio", view: Mes },
  { path: "patrimonio/inversion", parent: "patrimonio", view: Investment },
  { path: "prestamo-nuevo", parent: "patrimonio", view: LoanNew },
  { path: "pias", parent: "patrimonio", view: Pias },
  { path: "vivienda", parent: "patrimonio", view: Vivienda },

  { path: "importar", parent: "ajustes", view: Import },
  { path: "banco", parent: "ajustes", view: Bank },
  { path: "categorias", parent: "ajustes", view: Categories },
  { path: "ajustes/cuentas", parent: "ajustes", view: AjustesCuentas },
  { path: "ajustes/plan", parent: "ajustes", view: AjustesPlan },
  { path: "ajustes/avisos", parent: "ajustes", view: AjustesAvisos },
  { path: "ajustes/asistente", parent: "ajustes", view: AjustesAsistente },
];
/**
 * Rutas que ya no existen y adónde llevan, por si hay enlaces guardados (013). `#/dashboard` era la
 * pantalla vieja de resumen: su contenido vive en Inicio.
 */
export const REDIRECTS: Readonly<Record<string, string>> = {
  dashboard: "inicio",
  // Cuentas e Inversión viven dentro de Patrimonio.
  cuentas: "patrimonio",
  inversion: "patrimonio/inversion",
  // Revisión es «Por decidir», arriba de Movimientos (023).
  cola: DECIDE_HREF.replace("#/", ""),
  // El modo privado es una fila de la portada, sin página (024).
  "ajustes/privacidad": "ajustes",
};

/** Suma uno cada vez que llega `event` a la ventana: con él, un contador se vuelve a pedir. */
function useTick(event: string): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    window.addEventListener(event, on);
    return () => window.removeEventListener(event, on);
  }, [event]);
  return tick;
}

/** Lo que hay por decidir (el número de «Movimientos»); `undefined` si no se sabe. */
function useReviewCount(api: Api | null, refreshKey: string): number | undefined {
  const [count, setCount] = useState<number>();
  const tick = useTick(ENTRIES_CHANGED);
  // biome-ignore lint/correctness/useExhaustiveDependencies: se vuelve a contar al cambiar de sección y cuando cambia algo.
  useEffect(() => {
    if (!api) return;
    let live = true;
    api.get("/api/review", ReviewResponse).then(
      (r) => live && setCount(decideCount(r)),
      () => live && setCount(undefined),
    );
    return () => {
      live = false;
    };
  }, [api, refreshKey, tick]);
  return count;
}

/** Los avisos importantes abiertos (la insignia de «Inicio»); `undefined` si no se sabe. */
function useImportantAlerts(api: Api | null, refreshKey: string): number | undefined {
  const [count, setCount] = useState<number>();
  const tick = useTick(ALERTS_CHANGED);
  // biome-ignore lint/correctness/useExhaustiveDependencies: se vuelve a contar al cambiar de sección y con el aviso de cambio.
  useEffect(() => {
    if (!api) return;
    let live = true;
    api.get("/api/alerts", AlertsResponse).then(
      (r) => live && setCount(typeof r.importantCount === "number" ? r.importantCount : undefined),
      () => live && setCount(undefined),
    );
    return () => {
      live = false;
    };
  }, [api, refreshKey, tick]);
  return count;
}

/**
 * ¿Hay que enseñar el asistente de primera vez (018)? `undefined` mientras se sabe. Si el servidor no
 * lo sabe decir (uno de antes, o falla), no: se entra a la app como siempre.
 */
function useNeedsSetup(api: Api | null): [boolean | undefined, () => void] {
  const [needs, setNeeds] = useState<boolean>();
  const [tick, setTick] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tick` vuelve a preguntar al terminar.
  useEffect(() => {
    if (!api) return;
    let live = true;
    api
      .get("/api/setup", SetupResponse)
      .then((r) => r.state === "NEEDED" || r.state === "IN_PROGRESS")
      .catch(() => false)
      .then((needs) => live && setNeeds(needs));
    return () => {
      live = false;
    };
  }, [api, tick]);
  return [needs, () => setTick((t) => t + 1)];
}

/** Dónde está la vista: su ruta, si es sección del raíl (0) o pantalla que cuelga de una (1), y la sección. */
export type Sitio = { ruta: string; nivel: 0 | 1; seccion: string };

/**
 * Cómo entra la vista nueva (016, Cristal §3, clases de superficie): una pantalla que cuelga de su
 * sección entra por el eje X de M3 (`ida`, desde la derecha); volver de ella a su sección recorre el
 * camino al revés (`vuelta`, desde la izquierda). Entre secciones del raíl, el *fade through*
 * (`pestana`). Lo mismo si no cambia la ruta (el modo privado repinta la vista).
 */
export function transicion(antes: Sitio | null, ahora: Sitio): "pestana" | "ida" | "vuelta" {
  if (!antes || antes.ruta === ahora.ruta) return "pestana";
  if (ahora.nivel === 1 && antes.nivel === 0 && antes.seccion === ahora.seccion) return "ida";
  if (ahora.nivel === 0 && antes.nivel === 1 && antes.seccion === ahora.seccion) return "vuelta";
  if (ahora.nivel === 1 && antes.nivel === 1 && antes.seccion === ahora.seccion) return "ida";
  return "pestana";
}

/** La ruta del hash, sin su consulta: `#/movimientos?desde=…` es `movimientos` (encargo 010). */
const routeFromHash = () => window.location.hash.replace(/^#\/?/, "").split("?")[0] ?? "";
/** La consulta del hash (con el `?`), o nada. */
const queryFromHash = () => {
  const i = window.location.hash.indexOf("?");
  return i < 0 ? "" : window.location.hash.slice(i);
};

/** Acceso por token (se guarda en localStorage) y navegación por `#/ruta`. */
export function App({ apiFactory = createApi }: { apiFactory?: typeof createApi } = {}) {
  const [token, setToken] = useState<string | null>(() => tokenStore.get());
  const [loginError, setLoginError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [route, setRoute] = useState(routeFromHash);
  const [query, setQuery] = useState(queryFromHash);

  // Una ruta vieja se cambia por la nueva sin dejar rastro en el historial.
  useEffect(() => {
    const to = REDIRECTS[route];
    if (to !== undefined) {
      window.location.replace(`#/${to}${to.includes("?") ? query.replace("?", "&") : query}`);
    }
  }, [route, query]);

  useEffect(() => {
    const on = () => {
      setRoute(routeFromHash());
      setQuery(queryFromHash());
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  const api: Api = useMemo(
    () =>
      apiFactory(
        () => tokenStore.get(),
        () => {
          tokenStore.clear();
          setToken(null);
          setLoginError("El token no es válido. Prueba otra vez.");
        },
      ),
    [apiFactory],
  );

  async function login(t: string) {
    setChecking(true);
    setLoginError(null);
    tokenStore.set(t);
    try {
      await api.get("/api/accounts", AccountsResponse);
      setToken(t);
    } catch (e) {
      tokenStore.clear();
      setToken(null);
      setLoginError(e instanceof Error ? e.message : String(e));
    } finally {
      setChecking(false);
    }
  }

  /** La vista de antes y cómo entró la de ahora: se decide una vez por cambio de vista. */
  const previo = useRef<{
    clave: string;
    sitio: Sitio;
    modo: ReturnType<typeof transicion>;
  } | null>(null);
  const { hidden } = usePrivacy();
  const [needsSetup, recheckSetup] = useNeedsSetup(token ? api : null);
  const reviewCount = useReviewCount(token ? api : null, route);
  const importantAlerts = useImportantAlerts(token ? api : null, route);

  if (!token)
    return (
      <>
        <Escena />
        <Login onSubmit={login} checking={checking} error={checking ? null : loginError} />
      </>
    );

  if (needsSetup === undefined) return <Escena />;
  if (needsSetup)
    return (
      <ApiProvider value={api}>
        <Escena />
        <Setup
          onDone={() => {
            window.location.hash = "#/inicio";
            recheckSetup();
          }}
        />
      </ApiProvider>
    );

  // La ficha de un préstamo es `#/prestamo/<id>`: cuelga de Patrimonio en el raíl.
  const loanId = route.startsWith("prestamo/")
    ? decodeURIComponent(route.slice("prestamo/".length))
    : null;
  const page = loanId
    ? null
    : (ROUTES.find((r) => r.path === route) ?? HIDDEN.find((r) => r.path === route) ?? ROUTES[0]);
  const View = page?.view ?? Home;
  const railPath: RailPath = loanId
    ? "patrimonio"
    : page && "parent" in page
      ? page.parent
      : (page?.path as RailPath);
  const items: RailItem[] = ROUTES.map((r) => {
    if (r.path === "movimientos" && reviewCount)
      return { ...r, insignia: reviewCount, etiqueta: entriesLabel(r.label, reviewCount) };
    // En Inicio los avisos ya están en su burbuja: el número del raíl, solo fuera de Inicio.
    if (r.path === "inicio" && importantAlerts && railPath !== "inicio")
      return {
        ...r,
        insignia: importantAlerts,
        etiqueta: homeLabel(r.label, importantAlerts),
      };
    return r;
  });
  const rutaVista = loanId ? route : (page?.path ?? "");
  const clave = `${rutaVista}${query}-${hidden ? "oculto" : "visible"}`;
  if (previo.current?.clave !== clave) {
    const sitio: Sitio = {
      ruta: rutaVista,
      nivel: rutaVista === railPath ? 0 : 1,
      seccion: railPath,
    };
    previo.current = { clave, sitio, modo: transicion(previo.current?.sitio ?? null, sitio) };
  }
  const modo = previo.current.modo;
  return (
    <ApiProvider value={api}>
      <Escena />
      <div className="app">
        <Rail
          items={items}
          current={railPath}
          onSalir={() => {
            tokenStore.clear();
            setToken(null);
            // Lo guardado para verlo sin servidor se va con la sesión (019).
            void vaciarCajaWeb();
            conexion.enLinea();
          }}
        />
        <main className={modo === "pestana" ? "vista" : `vista eje-x ${modo}`} key={clave}>
          <BandaSinConexion />
          <BankBanner refreshKey={page?.path ?? route} />
          {loanId ? <Loan id={loanId} /> : <View />}
        </main>
      </div>
    </ApiProvider>
  );
}
