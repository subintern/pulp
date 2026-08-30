import { describe, expect, test } from "bun:test";
import { mapPool, parseMaxParallel } from "./concurrency.ts";

describe("bounded map pool", () => {
  test("limits active workers and preserves input order", async () => {
    let active = 0;
    let peak = 0;
    const results = await mapPool([30, 5, 20, 1], 2, async (delay, index) => {
      active++;
      peak = Math.max(peak, active);
      await Bun.sleep(delay);
      active--;
      return `item-${index}`;
    });

    expect(peak).toBe(2);
    expect(results).toEqual(["item-0", "item-1", "item-2", "item-3"]);
  });

  test("uses the local default and rejects invalid bounds", () => {
    expect(parseMaxParallel(undefined)).toBe(2);
    expect(() => parseMaxParallel("0")).toThrow(/positive integer/);
    expect(() => parseMaxParallel("1.5")).toThrow(/positive integer/);
  });
});
