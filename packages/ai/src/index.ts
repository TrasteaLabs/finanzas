/**
 * @finanzas/ai — proveedores de IA para clasificar movimientos (encargo 001). El clasificador usa la
 * interfaz `AiProvider`; el proveedor falso para tests está en `@finanzas/ai/fake`.
 */
export { AI_PROVIDER_IDS, type AiProviderId, createProvider } from "./create";
export { estimateCostMicroEur, FALLBACK_PRICE, PRICES, USD_PER_EUR } from "./pricing";
export * from "./provider";
export { CLAUDE_TIMEOUT_MS, DEFAULT_CLAUDE_MODEL } from "./providers/claude";
