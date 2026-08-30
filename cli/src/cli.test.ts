import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PDFDocument } from "pdf-lib";

const temporaryDirectories: string[] = [];

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "pulp-cli-test-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  );
});

async function runCli(args: string[]) {
  const child = Bun.spawn(["bun", "run", "src/cli.ts", ...args], {
    cwd: import.meta.dir.replace(/\/src$/, ""),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
}

describe("CLI concurrency contract", () => {
  test("--help advertises the worker bound", async () => {
    const result = await runCli(["--help"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("--max-parallel");
  });

  test("rejects an invalid worker bound without a stack trace", async () => {
    const result = await runCli(["inspect", "missing", "--max-parallel", "0"]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("--max-parallel must be a positive integer");
    expect(result.stderr).not.toContain("at ");
  });

  test("parallel split writes and reports files in page order", async () => {
    const directory = await temporaryDirectory();
    const input = join(directory, "three.pdf");
    const output = join(directory, "parts");
    const pdf = await PDFDocument.create();
    pdf.addPage();
    pdf.addPage();
    pdf.addPage();
    await Bun.write(input, await pdf.save());

    const result = await runCli([
      "split",
      input,
      "--out-dir",
      output,
      "--max-parallel",
      "2",
      "--quiet",
    ]);

    expect(result.exitCode).toBe(0);
    const plain = result.stdout.replace(/\x1b\[[0-9;]*m/g, "");
    const paths = plain.trim().split("\n").map((line) => line.match(/wrote\s+([^\s]+)/)?.[1]);
    expect(paths).toEqual([
      join(output, "three-1.pdf"),
      join(output, "three-2.pdf"),
      join(output, "three-3.pdf"),
    ]);
    expect(await Promise.all(paths.map((path) => Bun.file(path!).exists()))).toEqual([true, true, true]);
  });
});
