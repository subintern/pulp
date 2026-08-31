import { describe, expect, test } from "bun:test";
import { PDFDocument } from "pdf-lib";
import { mapPool, parseMaxParallel } from "./concurrency.ts";
import { merge } from "./core.ts";

async function onePagePdf(label: string): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.addPage().drawText(label);
  return await document.save();
}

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

  test("keeps mutation of a shared output PDFDocument serial", async () => {
    const originalCopyPages = PDFDocument.prototype.copyPages;
    const active = new WeakMap<PDFDocument, number>();
    const peak = new WeakMap<PDFDocument, number>();
    const mutatedDocuments = new Set<PDFDocument>();
    PDFDocument.prototype.copyPages = async function (...args) {
      mutatedDocuments.add(this);
      const current = (active.get(this) ?? 0) + 1;
      active.set(this, current);
      peak.set(this, Math.max(peak.get(this) ?? 0, current));
      await Bun.sleep(2);
      try {
        return await originalCopyPages.apply(this, args);
      } finally {
        active.set(this, current - 1);
      }
    };

    try {
      const output = await merge(
        await Promise.all([onePagePdf("first"), onePagePdf("second"), onePagePdf("third")]),
        3
      );
      const merged = await PDFDocument.load(output);
      expect(merged.getPageCount()).toBe(3);
      expect(mutatedDocuments.size).toBe(1);
      expect(
        Math.max(...Array.from(mutatedDocuments, (document) => peak.get(document) ?? 0))
      ).toBe(1);
    } finally {
      PDFDocument.prototype.copyPages = originalCopyPages;
    }
  });
});
