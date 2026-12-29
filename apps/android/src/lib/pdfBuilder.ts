export interface PdfPageInput {
  dataUrl: string;
  width: number;
  height: number;
}

function dataUrlToJpegBytes(dataUrl: string): Uint8Array {
  const b64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Zero-dependency valid PDF 1.4 generator embedding lossless JPEG /DCTDecode streams per page.
 */
export function buildMultiPagePdf(pages: PdfPageInput[]): Uint8Array {
  if (pages.length === 0) throw new Error("No pages to bundle");

  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0]; // obj 0 is free
  let cursor = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    cursor += bytes.length;
  };
  const pushStr = (s: string) => pushBytes(enc.encode(s));

  pushStr("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

  const pageObjIds: number[] = [];
  let nextObjId = 3; // 1 = Catalog, 2 = Pages

  const deferredObjects: { id: number; write: () => void }[] = [];

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const jpeg = dataUrlToJpegBytes(p.dataUrl);
    const ptW = 595;
    const ptH = Math.max(200, Math.round((p.height / Math.max(1, p.width)) * ptW));

    const imgObjId = nextObjId++;
    const contentObjId = nextObjId++;
    const pageObjId = nextObjId++;
    pageObjIds.push(pageObjId);

    const imgName = `/Im${i + 1}`;
    const contentStream = `q\n${ptW} 0 0 ${ptH} 0 0 cm\n${imgName} Do\nQ\n`;
    const contentBytes = enc.encode(contentStream);

    deferredObjects.push({
      id: imgObjId,
      write: () => {
        pushStr(
          `${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`
        );
        pushBytes(jpeg);
        pushStr("\nendstream\nendobj\n");
      },
    });

    deferredObjects.push({
      id: contentObjId,
      write: () => {
        pushStr(`${contentObjId} 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
        pushBytes(contentBytes);
        pushStr("endstream\nendobj\n");
      },
    });

    deferredObjects.push({
      id: pageObjId,
      write: () => {
        pushStr(
          `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] /Resources << /XObject << ${imgName} ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
        );
      },
    });
  }

  // Object 1: Catalog
  offsets[1] = cursor;
  pushStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  // Object 2: Pages
  offsets[2] = cursor;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjIds.length} >>\nendobj\n`);

  for (const obj of deferredObjects) {
    offsets[obj.id] = cursor;
    obj.write();
  }

  const xrefOffset = cursor;
  const totalObjs = nextObjId;
  pushStr(`xref\n0 ${totalObjs}\n0000000000 65535 f \n`);
  for (let id = 1; id < totalObjs; id++) {
    pushStr(`${String(offsets[id] || 0).padStart(10, "0")} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const result = new Uint8Array(cursor);
  let pos = 0;
  for (const c of chunks) {
    result.set(c, pos);
    pos += c.length;
  }
  return result;
}
