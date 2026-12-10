import { afterEach } from "vitest";
import { setAmountsHidden } from "./packages/panel/src/privacy";

// El modo privado es estado de módulo: ningún test lo hereda del anterior.
afterEach(() => setAmountsHidden(false));
