/**
 * Proveedor falso y guionizado para los tests: nunca sale a la red. Apunta cada petición que recibe
 * (para comprobar qué saldría de casa y cuántas llamadas se hacen).
 */
import {
  type AiProvider,
  AiUnavailableError,
  type AiUsage,
  type ClassifyRequest,
  type ClassifyResult,
} from "../provider";

export interface FakeStep {
  answer?: unknown;
  searches?: string[];
  usage?: Partial<AiUsage>;
  /** Si está, la llamada falla con este error. */
  error?: Error;
}

export type FakeScript = (req: ClassifyRequest, call: number) => FakeStep;

export class FakeProvider implements AiProvider {
  readonly id = "fake";
  readonly canSearch: boolean;
  readonly calls: ClassifyRequest[] = [];
  private readonly script: FakeScript;

  constructor(script: FakeScript, options: { canSearch?: boolean } = {}) {
    this.script = script;
    this.canSearch = options.canSearch ?? true;
  }

  async classify(req: ClassifyRequest, signal: AbortSignal): Promise<ClassifyResult> {
    if (signal.aborted) throw new AiUnavailableError("TIMEOUT");
    this.calls.push(structuredClone(req));
    const step = this.script(req, this.calls.length);
    if (step.error) throw step.error;
    const searches = req.allowSearch && this.canSearch ? (step.searches ?? []) : [];
    return {
      answer: step.answer,
      searches,
      usage: {
        inputTokens: step.usage?.inputTokens ?? 0,
        outputTokens: step.usage?.outputTokens ?? 0,
        searchRequests: step.usage?.searchRequests ?? searches.length,
      },
      model: "fake",
    };
  }
}
