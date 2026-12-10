/**
 * Candado en memoria por clave (por banco), ADR-0002: un solo proceso. Las tareas con la misma
 * clave se ejecutan una detrás de otra, en el orden en que llegan; con claves distintas, a la vez.
 */
export class KeyedMutex {
  private readonly tails = new Map<string, Promise<void>>();

  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    let release = () => {};
    const done = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => done);
    this.tails.set(key, tail);
    try {
      await previous;
      return await task();
    } finally {
      release();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }

  /** ¿Hay alguna tarea en marcha o esperando con esta clave? */
  isLocked(key: string): boolean {
    return this.tails.has(key);
  }
}
