import { registerRootComponent } from "expo";
import * as Notifications from "expo-notifications";

import App from "./App";
import "./src/background";
import { showNotificationsWhileOpen } from "./src/notifications";

// Sin esto, los avisos que salen con la app abierta (caducidad del banco al abrirla) no se ven.
showNotificationsWhileOpen(Notifications);

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
