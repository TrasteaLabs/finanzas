import { type NativeModule, requireOptionalNativeModule } from "expo";

declare class FinanceWidgetsModule extends NativeModule {
  /**
   * Pasa la conexión al widget (dirección y token). El token queda cifrado en el nativo.
   * Con la dirección o el token vacíos, borra la conexión y los datos guardados. Devuelve si quedó configurada.
   */
  setConnection(serverUrl: string, token: string): boolean;
  /** Pide un refresco de los widgets (en segundo plano; no espera a la red). */
  refresh(): void;
  /** Modo privado (encargo 010): los widgets pintan «•••• €» en lugar de los importes y se refrescan. */
  setPrivate(on: boolean): void;
}

/** `null` fuera de Android: los widgets de iOS quedan para cuando toque. */
export default requireOptionalNativeModule<FinanceWidgetsModule>("FinanceWidgets");
