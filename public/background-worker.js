// pulp compress worker — drives the Ghostscript WASM build (gs-worker.js/.wasm).
// Protocol: postMessage({ target: "wasm", data: { psDataURL, config } }) →
// { type:"progress", page, total } events, then a final
// { pdfDataURL, wasFallback, originalSize, compressedSize } (or { error }).

var Module;

function buildGhostscriptArgs(config) {
  const {
    quality = "/ebook",
    contentType = "auto",
    colorImageResolution = 150,
    grayImageResolution = 150,
    monoImageResolution = 300,
    embedFonts = true,
    jpegQuality = 60,
    optimizeFonts = true,
  } = config;

  if (contentType === "images") {
    const colorRes = Math.min(colorImageResolution, 120);
    const grayRes = Math.min(grayImageResolution, 120);
    const jpegQ = Math.max(30, Math.min(jpegQuality, 95));
    return [
      "-sDEVICE=pdfwrite",
      "-dCompatibilityLevel=1.5",
      "-dSAFER",
      `-dPDFSETTINGS=${quality}`,
      "-dNOPAUSE",
      "-dBATCH",
      "-dAutoRotatePages=/None",
      "-dPrinted=false",
      `-dColorImageResolution=${colorRes}`,
      `-dGrayImageResolution=${grayRes}`,
      `-dMonoImageResolution=${monoImageResolution}`,
      "-dDownsampleColorImages=true",
      "-dDownsampleGrayImages=true",
      "-dDownsampleMonoImages=true",
      "-dColorImageDownsampleType=/Bicubic",
      "-dGrayImageDownsampleType=/Bicubic",
      "-dMonoImageDownsampleType=/Bicubic",
      "-dColorImageDownsampleThreshold=1.0",
      "-dGrayImageDownsampleThreshold=1.0",
      "-dMonoImageDownsampleThreshold=1.0",
      "-dColorImageFilter=/DCTEncode",
      "-dGrayImageFilter=/DCTEncode",
      "-dMonoImageFilter=/CCITTFaxEncode",
      "-dAutoFilterColorImages=false",
      "-dAutoFilterGrayImages=false",
      "-dEncodeColorImages=true",
      "-dEncodeGrayImages=true",
      "-dEncodeMonoImages=true",
      `-dJPEGQ=${jpegQ}`,
      "-dPreserveHalftoneInfo=false",
      "-dPreserveOPIComments=false",
      "-dPreserveOverprintSettings=false",
      "-dPreserveCopyPage=false",
      "-dPreserveSeparation=false",
      "-dPreserveDeviceN=false",
      "-dDetectDuplicateImages=true",
      "-dCompressFonts=true",
      "-dOptimize=true",
      "-dDoThumbnails=false",
      "-sOutputFile=output.pdf",
      "input.pdf",
    ];
  }

  const args = [
    "-sDEVICE=pdfwrite",
    "-dCompatibilityLevel=1.5",
    "-dSAFER",
    `-dPDFSETTINGS=${quality}`,
    "-dNOPAUSE",
    "-dBATCH",
    "-dAutoRotatePages=/None",
    // what the screen shows; without this only what is marked for printing is kept
    "-dPrinted=false",
    `-dColorImageResolution=${colorImageResolution}`,
    `-dGrayImageResolution=${grayImageResolution}`,
    `-dMonoImageResolution=${monoImageResolution}`,
    "-dDownsampleColorImages=true",
    "-dDownsampleGrayImages=true",
    "-dDownsampleMonoImages=true",
    "-dColorImageDownsampleType=/Bicubic",
    "-dGrayImageDownsampleType=/Bicubic",
    "-dMonoImageDownsampleType=/Bicubic",
    "-dDetectDuplicateImages=true",
    "-dCompressFonts=true",
    "-dOptimize=true",
    "-dDoThumbnails=false",
  ];

  switch (contentType) {
    case "text":
      args.push(
        "-dSubsetFonts=true",
        "-dEmbedAllFonts=true",
        "-dCompressPages=true",
        "-dASCIIHexEncodePages=false",
        "-dPreserveHalftoneInfo=false",
        `-dMonoImageResolution=${Math.max(monoImageResolution, 600)}`,
        "-dColorImageFilter=/DCTEncode",
        "-dGrayImageFilter=/DCTEncode",
        "-dMonoImageFilter=/CCITTFaxEncode"
      );
      break;
    case "scanned":
      args.push(
        "-dColorImageFilter=/FlateEncode",
        "-dGrayImageFilter=/FlateEncode",
        "-dMonoImageFilter=/CCITTFaxEncode",
        "-dEncodeColorImages=true",
        "-dEncodeGrayImages=true",
        "-dEncodeMonoImages=true",
        "-dCompressPages=true",
        "-dASCIIHexEncodePages=false"
      );
      break;
    case "mixed":
      args.push(
        "-dColorImageFilter=/DCTEncode",
        "-dGrayImageFilter=/DCTEncode",
        "-dMonoImageFilter=/CCITTFaxEncode",
        "-dEncodeColorImages=true",
        "-dEncodeGrayImages=true",
        `-dJPEGQ=${jpegQuality}`,
        "-dSubsetFonts=true",
        "-dEmbedAllFonts=true"
      );
      break;
    default:
      // AutoFilter=false forces DCTEncode (JPEG); =true lets GS pick Flate
      args.push(
        "-dColorImageFilter=/DCTEncode",
        "-dGrayImageFilter=/DCTEncode",
        "-dMonoImageFilter=/CCITTFaxEncode",
        "-dAutoFilterColorImages=false",
        "-dAutoFilterGrayImages=false",
        "-dEncodeColorImages=true",
        "-dEncodeGrayImages=true",
        "-dEncodeMonoImages=true",
        `-dJPEGQ=${jpegQuality}`,
        "-dSubsetFonts=true",
        "-dCompressPages=true"
      );
  }

  if (optimizeFonts && contentType !== "images") {
    args.push("-dSubsetFonts=true", "-dCompressFonts=true");
  }
  if (contentType !== "images") {
    args.push(embedFonts ? "-dEmbedAllFonts=true" : "-dEmbedAllFonts=false");
  }

  // Ghostscript copies existing JPEGs through (or stores them raw) unless told
  // to re-encode, and pdfwrite ignores -dJPEGQ. Without these three switches and
  // the QFactor a photo scan came out larger than it went in.
  const s = jpegQuality < 50 ? 5000 / jpegQuality : 200 - 2 * jpegQuality;
  const dict = `<< /QFactor ${(s / 100).toFixed(2)} /Blend 1 /HSamples [2 1 1 2] /VSamples [2 1 1 2] >>`;
  args.push(
    "-dPassThroughJPEGImages=false",
    "-dColorImageDownsampleThreshold=1.0",
    "-dGrayImageDownsampleThreshold=1.0",
    "-sOutputFile=output.pdf",
    "-c",
    `<< /ColorImageDict ${dict} /GrayImageDict ${dict} >> setdistillerparams`,
    "-f",
    "input.pdf"
  );
  return args;
}

let answered = false;
function answer(message) {
  if (answered) return;
  answered = true;
  self.postMessage(message);
}

// Ghostscript starts inside a promise: running out of memory there is no error event for the page
self.addEventListener("unhandledrejection", (e) => answer({ error: String((e.reason && e.reason.message) || e.reason) }));

function _GSPS2PDF(dataStruct, responseCallback) {
  var xhr = new XMLHttpRequest();
  xhr.open("GET", dataStruct.psDataURL);
  xhr.responseType = "arraybuffer";

  xhr.onload = function () {
    self.URL.revokeObjectURL(dataStruct.psDataURL);
    const gsArgs = buildGhostscriptArgs(dataStruct.config || {});
    // Ghostscript writes a file even when it had to give up; these say what went wrong
    let pages = 0;
    let gaveUp = false;
    let gaps = false;
    let noMemory = false;

    Module = {
      preRun: [
        function () {
          self.Module.FS.writeFile("input.pdf", new Uint8Array(xhr.response));
        },
      ],
      postRun: [
        function () {
          try {
            // lib/say.ts turns these into words for the visitor
            if (noMemory) throw new Error("out of memory");
            if (gaveUp || !pages) throw new Error("invalid PDF");
            if (gaps) throw new Error("part of a page could not be read, so the smaller copy would have gaps");
            var uarray = self.Module.FS.readFile("output.pdf", { encoding: "binary" });
            const originalSize = xhr.response.byteLength;
            let finalData;
            let wasFallback = false;
            if (uarray.length >= originalSize) {
              // GS output larger than input — return the original untouched.
              finalData = new Uint8Array(xhr.response);
              wasFallback = true;
            } else {
              finalData = uarray;
            }
            var blob = new Blob([finalData], { type: "application/pdf" });
            responseCallback({
              pdfDataURL: self.URL.createObjectURL(blob),
              originalSize,
              compressedSize: finalData.length,
              wasFallback,
            });
          } catch (error) {
            responseCallback({ error: String((error && error.message) || error) });
          }
        },
      ],
      arguments: gsArgs,
      print: function (text) {
        // Without -dQUIET, Ghostscript prints "Processing pages 1 through N."
        // then "Page K" — surface that as progress.
        try {
          var totalMatch = /Processing pages \d+ through (\d+)/.exec(text);
          if (totalMatch) self._gsTotalPages = parseInt(totalMatch[1], 10);
          var pageMatch = /^Page (\d+)/.exec(text);
          if (/insufficient data for an image|page may be incomplete|did not complete the page/.test(text)) gaps = true;
          if (/VMerror/.test(text)) noMemory = true;
          if (pageMatch) {
            pages++;
            self.postMessage({
              type: "progress",
              page: parseInt(pageMatch[1], 10),
              total: self._gsTotalPages || 0,
            });
          }
        } catch (e) {}
      },
      printErr: function (text) {
        console.error("Ghostscript:", text);
        if (/Unrecoverable error, exit code/.test(text)) gaveUp = true;
        if (/not enough memory/.test(text)) noMemory = true;
      },
      totalDependencies: 0,
      noExitRuntime: 0,
    };

    self.Module = Module;
    importScripts("./gs-worker.js");
  };

  xhr.onerror = function () {
    responseCallback({ error: "Failed to load PDF file" });
  };

  xhr.send();
}

self.addEventListener("message", function ({ data: e }) {
  if (e.target !== "wasm") return;
  _GSPS2PDF(e.data, answer);
});
