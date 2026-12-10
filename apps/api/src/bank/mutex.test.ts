import { describe, expect, it } from "vitest";
import { KeyedMutex } from "./mutex";

const deferred = () => {
  let resolve = () => {};
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

describe("KeyedMutex", () => {
  it("misma clave en orden; otra clave a la vez; un fallo no bloquea la siguiente", async () => {
    const mutex = new KeyedMutex();
    const order: string[] = [];
    const gate = deferred();
    const first = mutex.run("bbva", async () => {
      order.push("1 empieza");
      await gate.promise;
      order.push("1 acaba");
      throw new Error("falla");
    });
    const second = mutex.run("bbva", async () => {
      order.push("2");
      return 2;
    });
    const other = mutex.run("otro", async () => {
      order.push("otro");
      return "otro";
    });
    expect(await other).toBe("otro");
    expect(mutex.isLocked("bbva")).toBe(true);
    gate.resolve();
    await expect(first).rejects.toThrow("falla");
    expect(await second).toBe(2);
    expect(order).toEqual(["1 empieza", "otro", "1 acaba", "2"]);
    expect(mutex.isLocked("bbva")).toBe(false);
  });
});
