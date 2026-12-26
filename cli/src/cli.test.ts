import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PDFDocument, PDFName } from "pdf-lib";
import { merge, pages, split } from "./core.ts";
import { createPdf } from "./document-ops.ts";
import { openPdf } from "./pdf-runtime.ts";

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

async function runCli(args: string[], stdin?: string) {
  const child = Bun.spawn(["bun", "run", "src/cli.ts", ...args], {
    cwd: import.meta.dir.replace(/\/src$/, ""),
    stdin: stdin === undefined ? "ignore" : "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  if (stdin !== undefined) {
    if (!child.stdin) throw new Error("child stdin was not created");
    child.stdin.write(stdin);
    child.stdin.end();
  }
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
}

describe("CLI contract", () => {
  test("--help advertises parity commands", async () => {
    const result = await runCli(["--help"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("pdf-to-images");
    expect(result.stdout).toContain("redact");
    expect(result.stdout).toContain("word-to-pdf");
    expect(result.stdout).toContain("--max-parallel");
  });

  test("rejects an invalid worker bound without a stack trace", async () => {
    const result = await runCli(["fingerprint", "missing", "--max-parallel", "0"]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("--max-parallel must be a positive integer");
    expect(result.stderr).not.toContain("at ");
  });

  test("fingerprint JSON leaves stdout machine-readable", async () => {
    const directory = await temporaryDirectory();
    const path = join(directory, "sample.txt");
    await Bun.write(path, "abc");
    const result = await runCli(["fingerprint", path, "--json"]);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout).sha256).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
  });

  test("create accepts stdin and writes a valid PDF", async () => {
    const directory = await temporaryDirectory();
    const output = join(directory, "created.pdf");
    const result = await runCli(["create", "-", "-o", output], "# Pulp\n\nCLI parity");
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(output);
    expect((await PDFDocument.load(await Bun.file(output).arrayBuffer())).getPageCount()).toBe(1);
  });

  test("parallel compare keeps JSON on stdout", async () => {
    const directory = await temporaryDirectory();
    const left = join(directory, "left.pdf");
    const right = join(directory, "right.pdf");
    await Promise.all([
      Bun.write(left, await createPdf("Old sentence.")),
      Bun.write(right, await createPdf("New sentence.")),
    ]);
    const result = await runCli(["compare", left, right, "--json", "--quiet"]);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout).changed).toBe(1);
    expect(result.stderr).toBe("");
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

  test("repeated split ranges write separate files", async () => {
    const directory = await temporaryDirectory();
    const input = join(directory, "statement.pdf");
    await Bun.write(input, await createPdf("Statement"));
    const result = await runCli(["split", input, "--ranges", "1,1-1", "--out-dir", directory]);
    expect(result.exitCode).toBe(0);
    for (const part of ["statement-1.pdf", "statement-1-part-2.pdf"]) {
      expect((await PDFDocument.load(await Bun.file(join(directory, part)).bytes())).getPageCount()).toBe(1);
    }
  });

  test("a file that is already there stays unless --force is given", async () => {
    const directory = await temporaryDirectory();
    const input = join(directory, "in.pdf");
    const there = join(directory, "in-1.pdf");
    await Bun.write(input, await createPdf("One page."));
    await Bun.write(there, "mine");
    const refused = await runCli(["split", input, "--out-dir", directory]);
    expect(refused.exitCode).toBe(1);
    expect(await Bun.file(there).text()).toBe("mine");
    expect((await runCli(["split", input, "--out-dir", directory, "--force"])).exitCode).toBe(0);
    expect((await PDFDocument.load(await Bun.file(there).arrayBuffer())).getPageCount()).toBe(1);
  });

  test("redact does not carry the input name into the output, even for a drawn box", async () => {
    const directory = await temporaryDirectory();
    const input = join(directory, "Asha-Rao.pdf");
    await Bun.write(input, await createPdf("Asha Rao"));
    const child = Bun.spawn(["bun", "run", join(import.meta.dir, "cli.ts"), "redact", input, "--box", "1:0,0,1,1"], { cwd: directory });
    expect(await child.exited).toBe(0);
    expect(await Bun.file(join(directory, "blacked-out.pdf")).exists()).toBe(true);
    expect(await Bun.file(join(directory, "Asha-Rao-redacted.pdf")).exists()).toBe(false);
  });

  test("a mistyped option writes nothing", async () => {
    const directory = await temporaryDirectory();
    const input = join(directory, "in.pdf");
    const output = join(directory, "out.pdf");
    await Bun.write(input, await createPdf("Asha Rao"));
    for (const args of [["redact", input, "--match", "asha rao", "--ignorecase"], ["watermark", input, "--txt", "DRAFT"]]) {
      expect((await runCli([...args, "-o", output])).exitCode).toBe(1);
    }
    expect(await Bun.file(output).exists()).toBe(false);
    expect((await runCli(["watermark", input, "--text=2026", "-o", output])).exitCode).toBe(0);
  });

  test("passwords come from stdin, and one that would not protect is refused", async () => {
    const directory = await temporaryDirectory();
    const input = join(directory, "in.pdf");
    const locked = join(directory, "locked.pdf");
    await Bun.write(input, await createPdf("Statement"));
    for (const password of ["", "café2026"]) {
      expect((await runCli(["encrypt", input, "--password", password, "-o", locked])).exitCode).toBe(1);
    }
    expect(await Bun.file(locked).exists()).toBe(false);
    expect((await runCli(["encrypt", input, "--password-stdin", "-o", locked], "open this\n")).exitCode).toBe(0);
    expect((await openPdf(await Bun.file(locked).bytes(), "open this")).numPages).toBe(1);

    const merged = join(directory, "merged.pdf");
    const result = await runCli(["merge", input, locked, "-o", merged]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("locked.pdf is locked");
    expect(await Bun.file(merged).exists()).toBe(false);
  });
});

describe("pages taken out", () => {
  /** Three pages; the contents link on page 1 leads to page 3. */
  async function linked(): Promise<Uint8Array> {
    const doc = await PDFDocument.create();
    const sheets = ["ONE", "TWO", "THREE"].map((word) => {
      const page = doc.addPage([200, 200]);
      page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.stream(`% ${word}`)));
      return page;
    });
    const link = { Type: "Annot", Subtype: "Link", Rect: [0, 0, 50, 50], Dest: [sheets[2]!.ref, "Fit"] };
    sheets[0]!.node.set(PDFName.of("Annots"), doc.context.obj([link]));
    return await doc.save();
  }
  const words = (bytes: Uint8Array) => ["ONE", "TWO", "THREE"].filter((word) => Buffer.from(bytes).includes(`% ${word}`));

  test("pages left out are not in the file, also when a link led to them", async () => {
    const bytes = await linked();
    expect(words(await pages(bytes, "3", true))).toEqual(["ONE", "TWO"]);
    expect((await split(bytes, "")).map((part) => words(part.bytes))).toEqual([["ONE"], ["TWO"], ["THREE"]]);
    expect(words(await merge([bytes, bytes]))).toEqual(["ONE", "TWO", "THREE"]);
  });

  test("kept pages retain their editable fields and repeated forms have independent answers", async () => {
    const doc = await PDFDocument.create();
    const form = doc.getForm();
    const repeated = form.createTextField("customer.name");
    repeated.setText("Pat");
    repeated.addToPage(doc.addPage());
    const other = doc.addPage();
    repeated.addToPage(other);
    form.createTextField("customer.notes").addToPage(other);
    const bytes = await doc.save();
    const first = (await split(bytes, ""))[0]!.bytes;
    const kept = (await PDFDocument.load(first)).getForm();
    expect(kept.getFields().map((f) => f.getName())).toEqual(["customer.name"]);
    expect(kept.getTextField("customer.name").acroField.getWidgets()).toHaveLength(1);
    const joined = (await PDFDocument.load(await merge([first, first]))).getForm();
    joined.getTextField("customer.name").setText("Sam");
    expect(joined.getTextField("customer (2).name").getText()).toBe("Pat");
  });

  test("a page chosen twice opens at both places", async () => {
    const pdf = await openPdf(await pages(await linked(), "2,1,1"));
    expect(pdf.numPages).toBe(3);
    expect((await pdf.getPage(3)).pageNumber).toBe(3);
  });
});
