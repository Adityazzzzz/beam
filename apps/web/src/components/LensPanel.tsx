import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Download, FilePlus2, ScanLine, Trash2, UploadCloud } from "lucide-react";
import { formatBytes, type PeerDevice } from "@beam/core";
import {
  detectDocumentQuad,
  renderScannedPage,
  type ScanFilter,
  type ScanQuad,
} from "../lib/docScanner";
import { buildMultiPagePdf } from "../lib/pdfBuilder";

interface WebScannedPage {
  id: string;
  rawDataUrl: string;
  quad: ScanQuad;
  filter: ScanFilter;
  renderedDataUrl: string;
  width: number;
  height: number;
}

interface LensPanelProps {
  peers: PeerDevice[];
}

export function LensPanel({ peers }: LensPanelProps) {
  const [pages, setPages] = useState<WebScannedPage[]>([]);
  const [busy, setBusy] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const cards = el.querySelectorAll(".beam-stagger-card");
    if (cards.length > 0) {
      gsap.fromTo(
        cards,
        { y: 12, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.36, stagger: 0.04, ease: "power3.out", clearProps: "transform,opacity" }
      );
    }
  }, [pages.length]);

  const lanCount = peers.filter((p) => Boolean(p.lanUrl)).length;

  const handleImport = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    try {
      for (const file of Array.from(files)) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ""));
          r.onerror = () => reject(new Error("Read error"));
          r.readAsDataURL(file);
        });
        const quad = await detectDocumentQuad(dataUrl);
        const out = await renderScannedPage(dataUrl, quad, "magic");
        setPages((prev) => [
          ...prev,
          {
            id: `${file.name}-${Date.now()}-${Math.random()}`,
            rawDataUrl: dataUrl,
            quad,
            filter: "magic",
            renderedDataUrl: out.dataUrl,
            width: out.width,
            height: out.height,
          },
        ]);
      }
    } finally {
      setBusy(false);
    }
  };

  const downloadPdf = () => {
    if (pages.length === 0) return;
    const pdfBytes = buildMultiPagePdf(
      pages.map((p) => ({ dataUrl: p.renderedDataUrl, width: p.width, height: p.height }))
    );
    const copy = new Uint8Array(pdfBytes.byteLength);
    copy.set(pdfBytes);
    const blob = new Blob([copy], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Beam-Scan-${new Date().toISOString().slice(0, 10)}.pdf`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  return (
    <div ref={panelRef} className="space-y-4">
      <div className="beam-surface-glow beam-stagger-card rounded-3xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-500">
            <ScanLine className="w-3 h-3" />
            <span>Beam Lens Studio</span>
          </div>
          <h2 className="text-lg font-bold tracking-tight">
            Auto-Crop Document Scanner &amp; Multi-Page PDF Builder
          </h2>
          <p className="text-xs text-zinc-500 max-w-xl leading-relaxed">
            Upload photos of notes or whiteboards to auto-clean shadows and export a single PDF. {lanCount > 0 ? `${lanCount} LAN device(s) online.` : "Use the Beam Android app to shoot directly with your phone camera and beam to Windows Desktop."}
          </p>
        </div>

        <label className="inline-flex items-center gap-2 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-4 py-2.5 text-xs font-semibold cursor-pointer hover:opacity-90">
          <UploadCloud className="w-4 h-4" />
          <span>{busy ? "Cleaning..." : "Add Document Photos"}</span>
          <input
            type="file"
            multiple
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              void handleImport(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
      </div>

      {pages.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center space-y-2">
          <FilePlus2 className="w-8 h-8 text-zinc-400 mx-auto" />
          <div className="text-xs font-medium text-zinc-500">
            Drop document images above or shoot directly from <strong>Beam Android &rarr; Lens</strong> to beam PDFs onto your Windows Desktop.
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-500">{pages.length} cleaned page(s)</span>
            <button
              type="button"
              onClick={downloadPdf}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-emerald-500 text-zinc-950 px-4 py-2 text-xs font-bold"
            >
              <Download className="w-3.5 h-3.5" /> Download Multi-Page PDF
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {pages.map((p, idx) => (
              <div
                key={p.id}
                className="beam-surface beam-stagger-card rounded-3xl overflow-hidden hover:-translate-y-0.5 transition duration-300"
              >
                <div className="aspect-[3/4] bg-zinc-950 relative">
                  <img src={p.renderedDataUrl} alt={`Page ${idx + 1}`} className="w-full h-full object-contain" />
                  <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/60 text-[10px] font-bold text-white">
                    Page {idx + 1}
                  </span>
                </div>
                <div className="p-2 flex items-center justify-between text-[10px] text-zinc-500">
                  <span>{formatBytes(p.renderedDataUrl.length * 0.75)}</span>
                  <button
                    type="button"
                    onClick={() => setPages((prev) => prev.filter((x) => x.id !== p.id))}
                    className="text-zinc-400 hover:text-red-500 p-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
