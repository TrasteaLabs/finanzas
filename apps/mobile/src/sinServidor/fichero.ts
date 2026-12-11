/**
 * El almacén de la caja en el móvil: un fichero en la carpeta de documentos de la app, que es
 * privada y no entra en las copias de Android (`allowBackup: false`). Necesita el móvil: no se
 * prueba con Vitest (la caja se prueba con un almacén en memoria).
 */
import { File, Paths } from "expo-file-system";
import type { Almacen } from "./caja";

const fichero = () => new File(Paths.document, "ultimas-respuestas.json");

export const almacenFichero: Almacen = {
  async leer() {
    const f = fichero();
    return f.exists ? await f.text() : null;
  },
  async escribir(texto) {
    const f = fichero();
    if (texto === null) {
      if (f.exists) f.delete();
      return;
    }
    await f.write(texto);
  },
};
