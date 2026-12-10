// Refresco en segundo plano (widgets y estado del banco, con sus avisos de caducidad). Se importa desde
// `index.ts`: la tarea tiene que estar definida al arrancar el JavaScript, también cuando Android lo
// despierta sin abrir la app.
import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";
import { refreshNow } from "./device";

// El nombre viene de cuando la tarea enviaba la cola de pagos: no cambia, así el registro que ya tiene
// el móvil sigue valiendo.
export const SYNC_TASK = "finanzas-sync";

if (Platform.OS === "android") {
  TaskManager.defineTask(SYNC_TASK, async () => {
    try {
      await refreshNow();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

/** Android decide cuándo (como pronto cada 15 min). Registrarla de nuevo es inofensivo. */
export async function registerBackgroundSync() {
  if (Platform.OS !== "android") return;
  if (await TaskManager.isTaskRegisteredAsync(SYNC_TASK)) return;
  await BackgroundTask.registerTaskAsync(SYNC_TASK, { minimumInterval: 15 });
}
