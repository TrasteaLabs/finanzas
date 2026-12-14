import type { BankConnection, BankStatusResponse } from "@finanzas/schema/api";

export const NOW = Date.parse("2026-11-10T08:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
export const isoIn = (days: number, from = NOW) => new Date(from + days * DAY).toISOString();

export function connection(patch: Partial<BankConnection> = {}): BankConnection {
  return {
    aspsp: "bbva",
    name: "BBVA",
    country: "ES",
    label: null,
    status: "ACTIVE",
    validUntil: isoIn(100),
    daysLeft: 100,
    lastSyncAt: isoIn(0, NOW - 3_600_000),
    lastSyncOk: true,
    lastError: null,
    authorizingSince: null,
    accounts: [
      { ref: "r-personal", accountId: "acc-personal", name: "BBVA personal", ibanLast4: "1234" },
    ],
    unlinkedAccounts: [],
    ...patch,
  };
}

export function status(
  connections: BankConnection[] = [connection()],
  patch: Partial<BankStatusResponse> = {},
): BankStatusResponse {
  return {
    configured: true,
    connections,
    authorizing: [],
    mismatches: [],
    recentRuns: [],
    ...patch,
  };
}
