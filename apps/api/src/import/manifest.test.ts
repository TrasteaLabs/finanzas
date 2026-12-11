import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseStatement } from "@finanzas/parsers";
import { describe, expect, it } from "vitest";
import {
  accountForFile,
  accountForNotification,
  loadManifest,
  loadManifestOption,
  Manifest,
  parseManifest,
} from "./manifest";

const FIXTURES = fileURLToPath(new URL("../../../../fixtures/inventados/", import.meta.url));

const account = (over: Record<string, unknown> = {}) => ({
  id: "a",
  name: "A",
  openingDate: "2026-01-01",
  openingBalanceCents: 0,
  openingSource: { kind: "independent", note: "prueba" },
  files: ["a.csv"],
  ...over,
});

describe("Manifest", () => {
  it("valida la estructura y busca la cuenta de un fichero", () => {
    const m = parseManifest(JSON.stringify({ version: 1, accounts: [account()] }));
    expect(m.accounts[0]?.type).toBe("ASSET");
    expect(accountForFile(m, "a.csv")?.id).toBe("a");
    expect(accountForFile(m, "otro.csv")).toBeUndefined();
  });

  it("una cuenta sin extracto (efectivo) no lleva ficheros", () => {
    const { files: _, ...cash } = account({ id: "efectivo" });
    const m = parseManifest(JSON.stringify({ version: 1, accounts: [account(), cash] }));
    expect(m.accounts[1]?.files).toEqual([]);
    const real = loadManifest(`${FIXTURES}manifest.json`).accounts.find((a) => a.id === "efectivo");
    expect(real).toMatchObject({ openingBalanceCents: 0, openingDate: "2026-11-04", files: [] });
    expect(real?.excludeFromVerify).toBeDefined();
  });

  it("rechaza repetidos, claves desconocidas, versión distinta y aperturas con decimales", () => {
    const parse = (accounts: unknown[], version = 1) =>
      Manifest.safeParse({ version, accounts }).success;
    expect(parse([account()])).toBe(true);
    expect(parse([account(), account({ files: ["b.csv"] })])).toBe(false); // id repetido
    expect(parse([account(), account({ id: "b" })])).toBe(false); // fichero repetido
    expect(
      parse([account({ accountRef: "x" }), account({ id: "b", files: ["b"], accountRef: "x" })]),
    ).toBe(false);
    expect(parse([account({ extra: 1 })])).toBe(false);
    expect(parse([account()], 2)).toBe(false);
    expect(parse([account({ openingBalanceCents: 1.5 })])).toBe(false);
    expect(parse([account({ openingSource: { kind: "inventado", note: "x" } })])).toBe(false);
    expect(parse([])).toBe(false);
    // Una apertura desconocida sin excluir de --verify haría que el saldo parezca verificado.
    const unknown = { openingSource: { kind: "unknown", note: "no se sabe" } };
    expect(parse([account(unknown)])).toBe(false);
    expect(parse([account({ ...unknown, excludeFromVerify: { reason: "falta el saldo" } })])).toBe(
      true,
    );
  });
});

describe("manifiesto de fixtures/inventados", () => {
  const manifest = loadManifest(`${FIXTURES}manifest.json`);

  it("todo fichero de extracto de la carpeta está en el manifiesto, y viceversa", () => {
    const inManifest = manifest.accounts.flatMap((a) => a.files).sort();
    const onDisk = readdirSync(FIXTURES)
      .filter((f) => /\.(xlsx|csv|n43)$/i.test(f))
      .sort();
    expect(inManifest).toEqual(onDisk);
  });

  it("la apertura de las cuentas con saldo en el extracto sale del propio extracto, no de saldos.json", () => {
    const derived = manifest.accounts.filter(
      (a) => a.openingSource.kind === "extract-first-balance",
    );
    expect(derived.length).toBeGreaterThan(0);
    for (const a of derived) {
      const movements = a.files.flatMap((f) =>
        parseStatement(new Uint8Array(readFileSync(FIXTURES + f))),
      );
      const first = movements[0];
      const last = movements.at(-1);
      if (!first || !last) throw new Error(`${a.id}: extracto vacío`);
      // Saldo antes del primer movimiento = su saldo posterior menos su importe.
      expect(a.openingBalanceCents, a.id).toBe(
        (first.balanceAfterCents as number) - first.amountCents,
      );
      // Primer día que aparece en el extracto (la fecha de operación no sigue el orden del saldo).
      expect(a.openingDate, a.id).toBe(movements.map((m) => m.date).sort()[0]);
      // El extracto es coherente consigo mismo: apertura + movimientos = saldo posterior del último.
      const sum = movements.reduce((acc, m) => acc + m.amountCents, 0);
      expect(a.openingBalanceCents + sum, a.id).toBe(last.balanceAfterCents);
    }
  });

  it("toda apertura explica de dónde sale, y las desconocidas están excluidas de --verify", () => {
    for (const a of manifest.accounts) {
      expect(a.openingSource.note.length, a.id).toBeGreaterThan(20);
      if (a.openingSource.kind === "unknown") {
        expect(a.openingBalanceCents, a.id).toBe(0);
        expect(a.excludeFromVerify?.reason.length, a.id).toBeGreaterThan(20);
      }
    }
  });
});

describe("tarjetas y apps de notificaciones (3b)", () => {
  const b = (over: Record<string, unknown>) => account({ id: "b", files: ["b.csv"], ...over });
  const parse = (accounts: unknown[]) => Manifest.safeParse({ version: 1, accounts });

  it("una notificación va a la cuenta de su tarjeta o, sin tarjeta, a la de su app", () => {
    const m = parseManifest(
      JSON.stringify({
        version: 1,
        accounts: [
          account({
            cards: [{ last4: "1234", alias: "Visa" }],
            notificationPackages: ["app.banco"],
          }),
          b({ cards: [{ last4: "9999" }] }),
        ],
      }),
    );
    expect(accountForNotification(m, "app.wallet", "1234")?.id).toBe("a");
    expect(accountForNotification(m, "app.banco", "9999")?.id).toBe("b");
    expect(accountForNotification(m, "app.banco", undefined)?.id).toBe("a");
    expect(accountForNotification(m, "app.wallet", undefined)).toBeUndefined();
    expect(accountForNotification(m, "app.banco", "0000")).toBeUndefined();
  });

  it("es un error que dos cuentas tengan los mismos 4 dígitos o la misma app", () => {
    expect(
      parse([account({ cards: [{ last4: "1234" }] }), b({ cards: [{ last4: "1234" }] })]).success,
    ).toBe(false);
    expect(
      parse([account({ notificationPackages: ["x"] }), b({ notificationPackages: ["x"] })]).success,
    ).toBe(false);
    expect(parse([account({ cards: [{ last4: "123" }] })]).success).toBe(false);
    expect(parse([account({ cards: [{ last4: "1234", otro: 1 }] })]).success).toBe(false);
    expect(
      parse([account({ cards: [{ last4: "1234" }] }), b({ cards: [{ last4: "5678" }] })]).success,
    ).toBe(true);
  });

  it("el manifiesto inventado lleva la tarjeta de las muestras y la app de BBVA en la personal", () => {
    const m = loadManifest(`${FIXTURES}manifest.json`);
    expect(accountForNotification(m, "com.google.android.apps.walletnfcrel", "4821")?.id).toBe(
      "bbva-personal",
    );
    expect(accountForNotification(m, "com.bbva.bbvacontigo", undefined)?.id).toBe("bbva-personal");
  });
});

describe("loadManifestOption (encargos 018 y 019)", () => {
  const dev = `${FIXTURES}manifest.json`;
  it("none: ninguno, aunque exista el de desarrollo", () => {
    expect(loadManifestOption("none", undefined, dev)).toBeUndefined();
    expect(loadManifestOption(undefined, "none", dev)).toBeUndefined();
  });
  it("sin pedir ninguno: el de desarrollo si existe; si no, ninguno", () => {
    expect(loadManifestOption(undefined, undefined, dev)?.accounts.length).toBeGreaterThan(0);
    expect(loadManifestOption("", "", dev, { fileExists: () => false })).toBeUndefined();
  });
  it("uno pedido con --manifest que no existe falla, no se ignora", () => {
    expect(() => loadManifestOption("no-existe.json", undefined, dev)).toThrow();
  });
  it("el de FINANZAS_MANIFEST que no existe se salta con aviso, como al arrancar en Docker", () => {
    const warnings: string[] = [];
    const m = loadManifestOption(undefined, "/config/manifest.json", dev, {
      warn: (l) => warnings.push(l),
    });
    expect(m).toBeUndefined();
    expect(warnings).toEqual([
      "Aviso: no existe /config/manifest.json; se sigue sin manifiesto, con las cuentas dadas de alta en la web.",
    ]);
    expect(loadManifestOption(undefined, dev, "otro.json")?.accounts.length).toBeGreaterThan(0);
  });
});
