import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const metadata: Metadata = {
  title: "Licences · pulp",
  description: "The open-source software inside pulp and its licences.",
};

interface Part {
  name: string;
  url: string;
  licence: string;
  does: string;
  texts?: [label: string, href: string][];
}

const PARTS: Part[] = [
  { name: "Ghostscript", url: "https://www.ghostscript.com", licence: "AGPL-3.0", does: "makes PDFs smaller", texts: [["Source code", "https://github.com/ArtifexSoftware/ghostpdl"]] },
  {
    name: "Darkline (reader-ops), © 2026 Anomaly",
    url: "https://github.com/anomalyco/darkline",
    licence: "MIT or Apache-2.0",
    does: "changes and removes text",
    texts: [["MIT", "/licences/reader-ops-MIT.txt"], ["Apache-2.0", "/licences/reader-ops-APACHE.txt"], ["Texts of the crates below", "/licences/text-engine-crates.txt"]],
  },
  { name: "Liberation, Carlito and Caladea fonts", url: "https://github.com/liberationfonts", licence: "OFL-1.1", does: "fill in letters a PDF’s font lacks", texts: [["Liberation", "/licences/font-Liberation.txt"], ["Carlito", "/licences/font-Carlito.txt"], ["Caladea", "/licences/font-Caladea.txt"]] },
  { name: "PDF.js", url: "https://github.com/mozilla/pdf.js", licence: "Apache-2.0", does: "shows PDFs and reads their text" },
  { name: "pdf-lib", url: "https://github.com/Hopding/pdf-lib", licence: "MIT", does: "puts PDFs together" },
  { name: "Tesseract.js", url: "https://github.com/naptha/tesseract.js", licence: "Apache-2.0", does: "reads scans" },
  {
    name: "heic-to 1.3.0 and libheif 1.20.2",
    url: "https://github.com/hoppergee/heic-to/tree/v1.3.0",
    licence: "LGPL-3.0",
    does: "open iPhone photos",
    texts: [["LGPL and GPL", "/licences/LGPL-3.0.txt"], ["heic-to source and build instructions", "https://github.com/hoppergee/heic-to/tree/v1.3.0#how-to-build-libheifjs-from-libheif-on-mac"], ["libheif source", "https://github.com/strukturag/libheif/tree/v1.20.2"]],
  },
  { name: "docx, docx-preview, JSZip", url: "https://github.com/dolanmiu/docx", licence: "MIT, Apache-2.0", does: "write and read Word files" },
  { name: "SheetJS", url: "https://sheetjs.com", licence: "Apache-2.0", does: "writes and reads Excel files" },
  { name: "html2canvas, jsPDF", url: "https://github.com/parallax/jsPDF", licence: "MIT", does: "print Word files to PDF" },
  { name: "fflate", url: "https://github.com/101arrowz/fflate", licence: "MIT", does: "packs ZIP files" },
  { name: "React, Next.js, next-themes", url: "https://github.com/vercel/next.js", licence: "MIT", does: "run the site" },
  { name: "Lucide icons", url: "https://lucide.dev", licence: "ISC", does: "draw the icons" },
  { name: "Space Grotesk", url: "https://github.com/floriankarsten/space-grotesk", licence: "OFL-1.1", does: "is the heading font", texts: [["Font licence", "/licences/font-SpaceGrotesk.txt"]] },
];

export default function Page() {
  const crates = readFileSync(join(process.cwd(), "engine/crates.txt"), "utf8").trim().split("\n").map((l) => l.split("|"));
  return (
    <main className="mx-auto w-full max-w-[860px] px-4 pb-8 pt-4 sm:px-6">
      <h1 className="font-display text-[clamp(32px,5vw,46px)] font-bold leading-tight tracking-[-0.02em]">Licences</h1>
      <ul className="mt-7 grid gap-3">
        {PARTS.map((p) => (
          <li key={p.name} className="card px-5 py-4 text-[15.5px] leading-relaxed">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <a className="font-semibold underline decoration-border underline-offset-4 hover:decoration-foreground" href={p.url}>
                {p.name}
              </a>
              <span className="text-[14px] text-muted-foreground">{p.licence}</span>
            </div>
            <p className="text-muted-foreground">{p.does}</p>
            {p.texts && (
              <p className="mt-1 flex flex-wrap gap-x-5 text-[14.5px]">
                {p.texts.map(([label, href]) => (
                  <a key={href} className="inline-flex min-h-9 items-center underline decoration-border underline-offset-4 hover:decoration-foreground" href={href}>
                    {label}
                  </a>
                ))}
              </p>
            )}
          </li>
        ))}
      </ul>
      <h2 className="mt-10 font-display text-[22px] font-bold">Crates in the text engine</h2>
      <ul className="mt-3 columns-1 gap-8 text-[14px] leading-7 sm:columns-2">
        {crates.map(([name, licence]) => (
          <li key={name} className="flex justify-between gap-3 break-inside-avoid border-b border-border">
            <span className="min-w-0 truncate">{name}</span>
            <span className="max-w-[55%] text-right text-muted-foreground">{licence}</span>
          </li>
        ))}
      </ul>
    </main>
  );
}
