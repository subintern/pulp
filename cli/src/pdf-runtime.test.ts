import { describe, expect, test } from "bun:test";

describe("native PDF runtime", () => {
  test("shares concurrent first-use native initialization", async () => {
    const child = Bun.spawn(
      [
        "bun",
        "-e",
        `
          const runtime = await import("./src/pdf-runtime.ts");
          const instances = await Promise.all(
            Array.from({ length: 8 }, () => runtime.warmNativeRuntime())
          );
          const first = instances[0];
          if (!instances.every((instance) => instance === first)) process.exit(2);
          if (globalThis.DOMMatrix !== first.DOMMatrix) process.exit(3);
          if (globalThis.ImageData !== first.ImageData) process.exit(4);
          if (globalThis.Path2D !== first.Path2D) process.exit(5);
        `,
      ],
      {
        cwd: import.meta.dir.replace(/\/src$/, ""),
        stdout: "pipe",
        stderr: "pipe",
      }
    );
    const [exitCode, stderr] = await Promise.all([
      child.exited,
      new Response(child.stderr).text(),
    ]);

    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });
});
