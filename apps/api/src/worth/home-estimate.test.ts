/**
 * La vivienda que se actualiza sola (encargo 021): encender, consultar el INE (un doble), fallos,
 * valor a mano posterior, apagar y encender. Cifras e índices inventados.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Db, openDb } from "../db/db";
import { addBank, counter, NOW, TODAY } from "../loans/test-support";
import {
  FakeIpvSource,
  HomeEstimateJob,
  homeEstimate,
  IneIpvSource,
  type IpvSource,
  IpvSourceError,
  parseIneSeries,
  setHomeEstimate,
} from "./home-estimate";
import type { IndexPoint } from "./ipv";
import { netWorth } from "./net-worth";
import { putValuation, valuationHistory, valuationInfo } from "./valuations";

/** Un INE de mentira: devuelve lo que se le diga, o falla. */
class StubSource implements IpvSource {
  points: IndexPoint[] = [];
  fail: Error | null = null;
  calls: string[] = [];
  async fetchIndex(series: string): Promise<IndexPoint[]> {
    this.calls.push(series);
    if (this.fail !== null) throw this.fail;
    return this.points;
  }
}

const index = (...points: Array<[string, number]>) =>
  points.map(([quarter, valueE3]) => ({ quarter, valueE3 }));

let db: Db;
let source: StubSource;
let nowMs: number;
let job: HomeEstimateJob;
const newId = counter("v");
const ctx = () => ({ today: TODAY, now: NOW, newId });

beforeEach(() => {
  db = openDb(":memory:");
  addBank(db);
  source = new StubSource();
  nowMs = Date.parse(NOW);
  job = new HomeEstimateJob({ db, source, nowMs: () => nowMs, newId });
});
afterEach(() => db.close());

const home = () => valuationInfo(db, "home", TODAY);
const enable = (base?: { valueCents: number; asOf: string }) =>
  setHomeEstimate(
    db,
    { enabled: true, region: "madrid", ...(base === undefined ? {} : { base }) },
    ctx(),
  );

describe("encender", () => {
  it("sin comunidad o sin valor de partida no se enciende", () => {
    expect(() => setHomeEstimate(db, { enabled: true }, ctx())).toThrow(/comunidad/);
    expect(() => setHomeEstimate(db, { enabled: true, region: "madrid" }, ctx())).toThrow(
      /valor de partida/,
    );
    expect(homeEstimate(db).enabled).toBe(false);
  });

  it("el valor de partida que llega se guarda como un valor a mano", () => {
    enable({ valueCents: 20_000_000, asOf: "2024-05-15" });
    expect(homeEstimate(db)).toMatchObject({
      enabled: true,
      region: "madrid",
      base: { valueCents: 20_000_000, asOf: "2024-05-15" },
      quarter: null,
      lastCheck: null,
    });
    expect(home()).toMatchObject({ valueCents: 20_000_000, source: "MANUAL", quarter: null });
  });

  it("vale el último valor a mano que ya hubiera", () => {
    putValuation(db, { target: "home", valueCents: 18_000_000, asOf: "2023-02-01" }, ctx());
    enable();
    expect(homeEstimate(db).base).toEqual({ valueCents: 18_000_000, asOf: "2023-02-01" });
  });

  it("un valor de partida más antiguo que el último a mano se rechaza sin tocar nada", () => {
    putValuation(db, { target: "home", valueCents: 18_000_000, asOf: "2023-02-01" }, ctx());
    expect(() => enable({ valueCents: 15_000_000, asOf: "2019-03-15" })).toThrow(
      /a mano del 01\/02\/2023/,
    );
    expect(homeEstimate(db)).toMatchObject({
      enabled: false,
      base: { valueCents: 18_000_000, asOf: "2023-02-01" },
    });
    expect(valuationHistory(db, "home")).toHaveLength(1);
    // Con la misma fecha, sí: sustituye ese valor.
    enable({ valueCents: 18_500_000, asOf: "2023-02-01" });
    expect(homeEstimate(db).base).toEqual({ valueCents: 18_500_000, asOf: "2023-02-01" });
  });
});

describe("la consulta al INE", () => {
  it("con un trimestre nuevo apunta un valor estimado con fecha de fin de trimestre", async () => {
    enable({ valueCents: 20_000_000, asOf: "2024-05-15" });
    source.points = index(["2024T2", 160_000], ["2026T2", 184_000]);
    const run = await job.run("CHANGED");
    expect(run).toEqual({ result: "ESTIMATED", quarter: "2026T2", error: null });
    expect(source.calls).toEqual(["IPV1437"]);
    expect(home()).toMatchObject({
      valueCents: 23_000_000,
      asOf: "2026-06-30",
      source: "ESTIMATED",
      quarter: "2026T2",
      stale: false,
    });
    expect(homeEstimate(db)).toMatchObject({
      quarter: "2026T2",
      lastCheck: { date: TODAY, ok: true, error: null },
    });
    // El valor a mano sigue en el historial, debajo.
    expect(valuationHistory(db, "home").map((v) => v.source)).toEqual(["ESTIMATED", "MANUAL"]);
  });

  it("en Patrimonio dice de dónde sale la cifra y no avisa de valor viejo", async () => {
    // Un valor de partida de hace más de 12 meses avisaría; estimado, no.
    enable({ valueCents: 20_000_000, asOf: "2024-05-15" });
    expect(netWorth(db, TODAY, NOW).assets.find((a) => a.kind === "HOME")).toMatchObject({
      stale: true,
      estimatedQuarter: null,
    });
    source.points = index(["2024T2", 160_000], ["2026T2", 184_000]);
    await job.run("CHANGED");
    expect(netWorth(db, TODAY, NOW).assets.find((a) => a.kind === "HOME")).toMatchObject({
      valueCents: 23_000_000,
      stale: false,
      estimatedQuarter: "2026T2",
      note: "Estimado con el índice de precios de vivienda del INE, 2.º trimestre de 2026",
    });
  });

  it("una serie del INE que se queda parada no esconde que el valor es viejo", async () => {
    // Pasó de verdad: la serie de la base anterior se quedó en 2025T4. El valor sigue siendo el de
    // partida y, pasados 12 meses, avisa como cualquier otro.
    enable({ valueCents: 20_000_000, asOf: "2025-10-15" });
    source.points = index(["2025T3", 180_000], ["2025T4", 184_000]);
    expect((await job.run("CHANGED"))?.result).toBe("UNCHANGED");
    expect(home()).toMatchObject({ valueCents: 20_000_000, source: "MANUAL", stale: true });
  });

  it("el mismo trimestre otra vez no añade filas; una revisión del INE corrige la suya", async () => {
    enable({ valueCents: 20_000_000, asOf: "2024-05-15" });
    source.points = index(["2024T2", 160_000], ["2026T2", 184_000]);
    await job.run("CHANGED");
    expect((await job.run("DAILY"))?.result).toBe("UNCHANGED");
    source.points = index(["2024T2", 160_000], ["2026T2", 185_600]);
    expect((await job.run("DAILY"))?.result).toBe("ESTIMATED");
    expect(valuationHistory(db, "home")).toHaveLength(2);
    expect(home().valueCents).toBe(23_200_000);
    // Un trimestre nuevo sí añade fila.
    source.points = index(["2024T2", 160_000], ["2026T3", 192_000]);
    await job.run("DAILY");
    expect(valuationHistory(db, "home").map((v) => v.quarter)).toEqual(["2026T3", "2026T2", null]);
    expect(home().valueCents).toBe(24_000_000);
  });

  it("si el INE no contesta, se queda el último valor, se apunta y se reintenta otro día", async () => {
    enable({ valueCents: 20_000_000, asOf: "2024-05-15" });
    source.points = index(["2024T2", 160_000], ["2026T2", 184_000]);
    await job.run("CHANGED");
    source.fail = new IpvSourceError("No se pudo hablar con el INE.");
    nowMs += 86_400_000;
    expect(job.due()).toBe(true);
    const run = await job.run("DAILY");
    expect(run).toEqual({ result: "ERROR", quarter: null, error: "No se pudo hablar con el INE." });
    expect(home()).toMatchObject({ valueCents: 23_000_000, source: "ESTIMATED" });
    expect(homeEstimate(db).lastCheck).toMatchObject({
      ok: false,
      error: "No se pudo hablar con el INE.",
    });
    expect(job.due()).toBe(false); // hoy ya se intentó
    nowMs += 86_400_000;
    expect(job.due()).toBe(true);
  });

  it("un fallo que no es nuestro se cuenta en llano, sin el texto de fuera", async () => {
    enable({ valueCents: 20_000_000, asOf: "2024-05-15" });
    source.fail = new Error("<html>cuerpo raro</html>");
    const run = await job.run("CHANGED");
    expect(run?.error).toBe("Error inesperado al leer el índice del INE.");
  });

  it("lo leído antes sirve aunque el INE deje de mandarlo", async () => {
    enable({ valueCents: 20_000_000, asOf: "2024-05-15" });
    source.points = index(["2024T2", 160_000], ["2026T2", 184_000]);
    await job.run("CHANGED");
    source.points = index(["2026T3", 192_000]);
    await job.run("DAILY");
    expect(home()).toMatchObject({ valueCents: 24_000_000, quarter: "2026T3" });
  });

  it("el trimestre de partida aún sin publicar: vale lo de partida y se corrige cuando sale", async () => {
    enable({ valueCents: 20_000_000, asOf: "2026-11-01" });
    source.points = index(["2026T2", 184_000], ["2026T3", 190_000]);
    expect((await job.run("CHANGED"))?.result).toBe("WAITING");
    expect(homeEstimate(db).waitingBaseQuarter).toBe(true);
    expect(home()).toMatchObject({ valueCents: 20_000_000, source: "MANUAL" });
    expect(valuationHistory(db, "home")).toHaveLength(1);
    // Sale el 4.º trimestre (el de partida) y, más tarde, el 1.º del año siguiente.
    source.points = index(["2026T4", 200_000]);
    expect((await job.run("DAILY"))?.result).toBe("UNCHANGED");
    expect(homeEstimate(db).waitingBaseQuarter).toBe(false);
    source.points = index(["2027T1", 205_000]);
    expect((await job.run("DAILY"))?.result).toBe("ESTIMATED");
    expect(home()).toMatchObject({ valueCents: 20_500_000, quarter: "2027T1" });
  });

  it("con trimestres nuevos pero sin el de partida, no escribe nada (ni cero ni a medias)", async () => {
    enable({ valueCents: 20_000_000, asOf: "2005-05-15" });
    source.points = index(["2007T1", 100_000], ["2026T2", 184_000]);
    const run = await job.run("CHANGED");
    expect(run?.result).toBe("ERROR");
    expect(valuationHistory(db, "home")).toHaveLength(1);
    expect(home().valueCents).toBe(20_000_000);
  });
});

describe("valor a mano posterior, apagar y encender", () => {
  it("un valor a mano posterior es el nuevo punto de partida", async () => {
    enable({ valueCents: 20_000_000, asOf: "2024-05-15" });
    source.points = index(["2024T2", 160_000], ["2025T1", 170_000], ["2026T2", 184_000]);
    await job.run("CHANGED");
    expect(home().valueCents).toBe(23_000_000);
    // Una tasación de febrero de 2025: la estimación de 2026T2 salió de otro punto y se descarta.
    putValuation(db, { target: "home", valueCents: 21_000_000, asOf: "2025-02-10" }, ctx());
    expect(home()).toMatchObject({ valueCents: 21_000_000, source: "MANUAL" });
    expect(homeEstimate(db).base).toEqual({ valueCents: 21_000_000, asOf: "2025-02-10" });
    await job.run("CHANGED");
    // 21 000 000 × 184 000 / 170 000 = 22 729 411,76… → 22 729 412
    expect(home()).toMatchObject({ valueCents: 22_729_412, quarter: "2026T2" });
  });

  it("un valor a mano con fecha anterior al punto de partida no lo cambia", async () => {
    enable({ valueCents: 20_000_000, asOf: "2024-05-15" });
    source.points = index(["2024T2", 160_000], ["2026T2", 184_000]);
    await job.run("CHANGED");
    putValuation(db, { target: "home", valueCents: 15_000_000, asOf: "2019-01-01" }, ctx());
    expect(homeEstimate(db).base?.asOf).toBe("2024-05-15");
    expect(home()).toMatchObject({ valueCents: 23_000_000, source: "ESTIMATED" });
  });

  it("apagada no consulta y deja el último valor; al encender, vuelve a estimar", async () => {
    enable({ valueCents: 20_000_000, asOf: "2024-05-15" });
    source.points = index(["2024T2", 160_000], ["2026T2", 184_000]);
    await job.run("CHANGED");
    expect(setHomeEstimate(db, { enabled: false }, ctx())).toBe(false);
    expect(job.due()).toBe(false);
    source.points = index(["2026T3", 192_000]);
    expect(await job.run("DAILY")).toBeNull();
    expect(source.calls).toHaveLength(1);
    expect(home()).toMatchObject({ valueCents: 23_000_000, quarter: "2026T2" });
    expect(homeEstimate(db)).toMatchObject({ enabled: false, region: "madrid" });
    // Encender sin datos nuevos usa la comunidad y el punto de partida que ya había.
    expect(setHomeEstimate(db, { enabled: true }, ctx())).toBe(true);
    await job.run("CHANGED");
    expect(home()).toMatchObject({ valueCents: 24_000_000, quarter: "2026T3" });
  });

  it("si lo apagan mientras se espera al INE, la respuesta no se apunta", async () => {
    enable({ valueCents: 20_000_000, asOf: "2024-05-15" });
    let release: (points: IndexPoint[]) => void = () => {};
    const slow: IpvSource = {
      fetchIndex: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    };
    const slowJob = new HomeEstimateJob({ db, source: slow, nowMs: () => nowMs, newId });
    const pending = slowJob.run("CHANGED");
    setHomeEstimate(db, { enabled: false }, ctx());
    release(index(["2024T2", 160_000], ["2026T2", 184_000]));
    expect(await pending).toBeNull();
    expect(valuationHistory(db, "home")).toHaveLength(1);
  });

  it("si cambian la comunidad mientras se espera al INE, se consulta otra vez con la nueva", async () => {
    enable({ valueCents: 20_000_000, asOf: "2024-05-15" });
    source.points = index(["2024T2", 160_000], ["2026T2", 184_000]);
    await job.run("CHANGED");
    expect(home()).toMatchObject({ valueCents: 23_000_000, source: "ESTIMATED" });
    const releases: Array<(points: IndexPoint[]) => void> = [];
    const calls: string[] = [];
    const slow: IpvSource = {
      fetchIndex: (series) => {
        calls.push(series);
        return new Promise((resolve) => releases.push(resolve));
      },
    };
    const slowJob = new HomeEstimateJob({ db, source: slow, nowMs: () => nowMs, newId });
    const first = slowJob.run("DAILY");
    // Otra comunidad: lo estimado con la de antes se descarta y se pide la nueva.
    setHomeEstimate(db, { enabled: true, region: "andalucia" }, ctx());
    expect(valuationHistory(db, "home").map((v) => v.source)).toEqual(["MANUAL"]);
    const again = slowJob.run("CHANGED");
    releases[0]?.(index(["2024T2", 160_000], ["2026T2", 184_000]));
    expect(await first).toBeNull();
    await vi.waitFor(() => expect(releases).toHaveLength(2));
    releases[1]?.(index(["2024T2", 100_000], ["2026T2", 110_000]));
    expect(await again).toMatchObject({ result: "ESTIMATED", quarter: "2026T2" });
    expect(calls).toEqual(["IPV1437", "IPV1623"]);
    expect(home()).toMatchObject({ valueCents: 22_000_000, source: "ESTIMATED" });
  });
});

describe("leer la respuesta del INE", () => {
  const body = (data: unknown[], cod = "IPV1437") => ({ COD: cod, Nombre: "x", Data: data });

  it("lee año y trimestre, y deja fuera lo que no se entiende", () => {
    const points = parseIneSeries(
      body([
        { Anyo: 2025, T3_Periodo: "T3", Valor: 183.389 },
        { Anyo: 2025, T3_Periodo: "T4", Valor: 186.75 },
        { Anyo: 2025, T3_Periodo: "T5", Valor: 1 },
        { Anyo: "2025", T3_Periodo: "T1", Valor: 1 },
        { Anyo: 2024, T3_Periodo: "T1", Valor: null },
        { Anyo: 2024, T3_Periodo: "T2", Valor: 150, Secreto: true },
      ]),
      "IPV1437",
    );
    expect(points).toEqual([
      { quarter: "2025T3", valueE3: 183_389 },
      { quarter: "2025T4", valueE3: 186_750 },
    ]);
  });

  it("otra serie, sin datos o algo raro: falla con una frase nuestra", () => {
    expect(() => parseIneSeries(body([], "IPV1437"), "IPV1437")).toThrow(IpvSourceError);
    expect(() =>
      parseIneSeries(body([{ Anyo: 2025, T3_Periodo: "T1", Valor: 1 }], "IPV1623"), "IPV1437"),
    ).toThrow(/no es la serie/);
    expect(() => parseIneSeries(null, "IPV1437")).toThrow(IpvSourceError);
    expect(() => parseIneSeries("<html>", "IPV1437")).toThrow(IpvSourceError);
  });

  it("el cliente pide la serie al INE y cuenta los fallos en llano", async () => {
    const urls: string[] = [];
    const ok = new IneIpvSource((async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(body([{ Anyo: 2025, T3_Periodo: "T4", Valor: 207.668 }])));
    }) as typeof fetch);
    expect(await ok.fetchIndex("IPV1437")).toEqual([{ quarter: "2025T4", valueE3: 207_668 }]);
    expect(urls[0]).toMatch(
      /^https:\/\/servicios\.ine\.es\/wstempus\/js\/ES\/DATOS_SERIE\/IPV1437\?/,
    );
    const down = new IneIpvSource((async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch);
    await expect(down.fetchIndex("IPV1437")).rejects.toThrow("No se pudo hablar con el INE.");
    const error = new IneIpvSource(
      (async () => new Response("x", { status: 503 })) as typeof fetch,
    );
    await expect(error.fetchIndex("IPV1437")).rejects.toThrow("(503)");
    const garbage = new IneIpvSource((async () => new Response("<html>")) as typeof fetch);
    await expect(garbage.fetchIndex("IPV1437")).rejects.toThrow("No se pudo hablar con el INE.");
  });

  it("el índice inventado llega hasta el trimestre anterior a hoy", async () => {
    const points = await new FakeIpvSource(() => "2026-11-02").fetchIndex();
    expect(points[0]).toEqual({ quarter: "2015T1", valueE3: 100_000 });
    expect(points.at(-1)?.quarter).toBe("2026T3");
  });
});
