// Copy the pdf.js worker that matches the installed pdfjs-dist into public/
// so tools can set GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs"
// without any CDN dependency.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const pkg = require.resolve("pdfjs-dist/package.json");
const src = join(dirname(pkg), "build", "pdf.worker.min.mjs");
const dest = new URL("../public/pdf.worker.min.mjs", import.meta.url).pathname;
if (!existsSync(src)) {
  console.error("pdf.worker.min.mjs not found at", src);
  process.exit(1);
}
// iPhones before iOS 17.4 and Chrome before 119 lack this; app/layout.tsx has the same line for the page
const withResolvers = "Promise.withResolvers??=function(){let a,b;const promise=new this((y,n)=>{a=y;b=n});return{promise,resolve:a,reject:b}};";
writeFileSync(dest, `${withResolvers}\n${readFileSync(src, "utf8")}`);
console.log("copied pdf.js worker →", dest);
