export const DEFAULT_MAX_PARALLEL = 2;

export function parseMaxParallel(value: string | number | undefined): number {
  if (value === undefined) return DEFAULT_MAX_PARALLEL;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error("--max-parallel must be a positive integer");
  }
  return parsed;
}

/**
 * Apply an async mapper with a fixed worker bound. Results always use input
 * index order, independent of completion order.
 */
export async function mapPool<T, R>(
  items: readonly T[],
  maxParallel: number,
  mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const limit = parseMaxParallel(maxParallel);
  if (items.length === 0) return [];

  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index]!, index);
    }
  });
  await Promise.all(workers);
  return results;
}
