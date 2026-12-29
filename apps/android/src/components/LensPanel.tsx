import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import gsap from "gsap";
import { formatBytes, type PeerDevice } from "../lib/beamCore";
import {
  DEFAULT_QUAD,
  detectDocumentQuad,
  renderScannedPage,
  rotateDataUrl90,
  type ScanFilter,
  type ScanQuad,
} from "../lib/docScanner";
import {
  captureNativeDocumentPhoto,
  ensureNativeCameraPermission,
  pickNativeScanImages,
  saveNativeBase64File,
} from "../lib/nativeBridge";
import { buildMultiPagePdf } from "../lib/pdfBuilder";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  Crop,
  Download,
  FilePlus2,
  FlipHorizontal2,
  ImagePlus,
  Laptop,
  Pause,
  Play,
  RotateCw,
  ScanLine,
  Send,
  Sparkles,
  Trash2,
  Video,
  VideoOff,
  Wand2,
  X,
} from "lucide-react";

interface ScannedPage {
  id: string;
  rawDataUrl: string;
  quad: ScanQuad;
  filter: ScanFilter;
  renderedDataUrl: string;
  width: number;
  height: number;
}

interface LensPanelProps {
  profileName: string;
  peers: PeerDevice[];
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

export function LensPanel({ profileName, peers }: LensPanelProps) {
  const lanPeers = useMemo(() => peers.filter((p) => Boolean(p.lanUrl && p.lanToken)), [peers]);
  const [selectedPeerId, setSelectedPeerId] = useState("");
  const targetPeer = useMemo(
    () => lanPeers.find((p) => p.deviceId === selectedPeerId) || lanPeers[0] || null,
    [lanPeers, selectedPeerId]
  );

  const [subTab, setSubTab] = useState<"scan" | "cam">("scan");
  const [pages, setPages] = useState<ScannedPage[]>([]);
  const [pdfName, setPdfName] = useState(
    () => `Beam-Scan-${new Date().toISOString().slice(0, 10)}.pdf`
  );
  const [processingMsg, setProcessingMsg] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [sendingPdf, setSendingPdf] = useState(false);

  // Interactive 4-Corner Crop Editor State
  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [editRawUrl, setEditRawUrl] = useState("");
  const [editQuad, setEditQuad] = useState<ScanQuad>(DEFAULT_QUAD);
  const [editFilter, setEditFilter] = useState<ScanFilter>("magic");
  const [dragCornerIdx, setDragCornerIdx] = useState<number | null>(null);
  const cropStageRef = useRef<HTMLDivElement | null>(null);

  // Live Cam State
  const [camRunning, setCamRunning] = useState(false);
  const [camPaused, setCamPaused] = useState(false);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [camError, setCamError] = useState<string | null>(null);
  const [camFps, setCamFps] = useState(0);
  const [camKbps, setCamKbps] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const camActiveRef = useRef(false);
  const camPausedRef = useRef(false);
  camPausedRef.current = camPaused;

  const flashNote = (msg: string) => {
    setStatusNote(msg);
    window.setTimeout(() => setStatusNote(null), 2800);
  };

  const processNewRawImage = useCallback(async (rawDataUrl: string, openEditor: boolean) => {
    setProcessingMsg("Detecting edges & cleaning scan...");
    try {
      const quad = await detectDocumentQuad(rawDataUrl);
      const rendered = await renderScannedPage(rawDataUrl, quad, "magic");
      const id = `pg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const entry: ScannedPage = {
        id,
        rawDataUrl,
        quad,
        filter: "magic",
        renderedDataUrl: rendered.dataUrl,
        width: rendered.width,
        height: rendered.height,
      };
      setPages((prev) => [...prev, entry]);
      if (openEditor) {
        setEditingPageId(id);
        setEditRawUrl(rawDataUrl);
        setEditQuad(quad);
        setEditFilter("magic");
      }
    } catch {
      flashNote("Could not process page image");
    } finally {
      setProcessingMsg(null);
    }
  }, []);

  const handleShootHdPage = async () => {
    const granted = await ensureNativeCameraPermission();
    if (!granted) {
      flashNote("Camera permission required");
      return;
    }
    const res = await captureNativeDocumentPhoto();
    if (res.ok && res.dataUrl) {
      await processNewRawImage(res.dataUrl, true);
    } else if (res.error) {
      flashNote(res.error);
    }
  };

  const handleImportGalleryPages = async () => {
    const imgs = await pickNativeScanImages();
    if (imgs.length === 0) return;
    setProcessingMsg(`Scanning ${imgs.length} page(s)...`);
    for (let i = 0; i < imgs.length; i++) {
      await processNewRawImage(imgs[i], imgs.length === 1);
    }
    setProcessingMsg(null);
  };

  const openCropEditor = (p: ScannedPage) => {
    setEditingPageId(p.id);
    setEditRawUrl(p.rawDataUrl);
    setEditQuad(p.quad);
    setEditFilter(p.filter);
  };

  const applyEditorChanges = async () => {
    if (!editingPageId) return;
    setProcessingMsg("Applying crop & filter...");
    try {
      const rendered = await renderScannedPage(editRawUrl, editQuad, editFilter);
      setPages((prev) =>
        prev.map((p) =>
          p.id === editingPageId
            ? {
                ...p,
                rawDataUrl: editRawUrl,
                quad: editQuad,
                filter: editFilter,
                renderedDataUrl: rendered.dataUrl,
                width: rendered.width,
                height: rendered.height,
              }
            : p
        )
      );
      setEditingPageId(null);
    } finally {
      setProcessingMsg(null);
    }
  };

  const handleRotateInEditor = async () => {
    const nextRaw = await rotateDataUrl90(editRawUrl);
    setEditRawUrl(nextRaw);
    setEditQuad(DEFAULT_QUAD);
  };

  const changePageFilterQuick = async (pageId: string, nextFilter: ScanFilter) => {
    const target = pages.find((p) => p.id === pageId);
    if (!target) return;
    setProcessingMsg("Applying filter...");
    try {
      const rendered = await renderScannedPage(target.rawDataUrl, target.quad, nextFilter);
      setPages((prev) =>
        prev.map((p) =>
          p.id === pageId
            ? {
                ...p,
                filter: nextFilter,
                renderedDataUrl: rendered.dataUrl,
                width: rendered.width,
                height: rendered.height,
              }
            : p
        )
      );
    } finally {
      setProcessingMsg(null);
    }
  };

  const movePage = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= pages.length) return;
    setPages((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const handleBeamPdfToPc = async () => {
    if (pages.length === 0) return;
    if (!targetPeer?.lanUrl || !targetPeer.lanToken) {
      flashNote("Connect Windows PC on same Wi-Fi to beam PDF");
      return;
    }
    setSendingPdf(true);
    try {
      const pdfBytes = buildMultiPagePdf(
        pages.map((p) => ({ dataUrl: p.renderedDataUrl, width: p.width, height: p.height }))
      );
      const cleanName = pdfName.trim().endsWith(".pdf")
        ? pdfName.trim()
        : `${pdfName.trim() || "Beam-Scan"}.pdf`;
      const base = targetPeer.lanUrl.replace(/\/$/, "");
      const bodyBytes = new Uint8Array(pdfBytes.byteLength);
      bodyBytes.set(pdfBytes);
      const res = await fetch(`${base}/beam-lens/upload-pdf`, {
        method: "POST",
        headers: {
          "X-Beam-Token": targetPeer.lanToken,
          "X-Beam-File-Name": encodeURIComponent(cleanName),
          "X-Beam-Sender-Name": encodeURIComponent(profileName),
          "Content-Type": "application/pdf",
        },
        body: new Blob([bodyBytes], { type: "application/pdf" }),
      });
      if (!res.ok) throw new Error("Upload failed");
      flashNote(`Beamed ${cleanName} (${formatBytes(pdfBytes.length)}) straight to PC!`);
    } catch {
      flashNote("Could not reach PC. Ensure Beam Desktop is open.");
    } finally {
      setSendingPdf(false);
    }
  };

  const handleSavePdfOnPhone = async () => {
    if (pages.length === 0) return;
    setProcessingMsg("Bundling PDF...");
    try {
      const pdfBytes = buildMultiPagePdf(
        pages.map((p) => ({ dataUrl: p.renderedDataUrl, width: p.width, height: p.height }))
      );
      const cleanName = pdfName.trim().endsWith(".pdf")
        ? pdfName.trim()
        : `${pdfName.trim() || "Beam-Scan"}.pdf`;
      const res = await saveNativeBase64File({
        fileName: cleanName,
        mimeType: "application/pdf",
        base64: uint8ToBase64(pdfBytes),
      });
      if (res.ok) {
        flashNote(`Saved ${cleanName} to Downloads/Beam`);
      } else {
        flashNote(res.error || "Save failed");
      }
    } finally {
      setProcessingMsg(null);
    }
  };

  // Live Cam Stream Lifecycle
  const stopLiveCam = useCallback(async () => {
    camActiveRef.current = false;
    setCamRunning(false);
    setCamPaused(false);
    setCamFps(0);
    setCamKbps(0);
    if (streamRef.current) {
      for (const tr of streamRef.current.getTracks()) tr.stop();
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (targetPeer?.lanUrl && targetPeer.lanToken) {
      try {
        await fetch(`${targetPeer.lanUrl.replace(/\/$/, "")}/beam-lens/stop`, {
          method: "POST",
          headers: { "X-Beam-Token": targetPeer.lanToken },
        });
      } catch {}
    }
  }, [targetPeer]);

  const startLiveCam = useCallback(
    async (face: "environment" | "user") => {
      setCamError(null);
      const granted = await ensureNativeCameraPermission();
      if (!granted) {
        setCamError("Camera permission denied. Enable Camera access for Beam.");
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setCamError("In-app live camera is unavailable on this WebView — use Shoot Page (HD) for scanning.");
        return;
      }
      if (streamRef.current) {
        for (const tr of streamRef.current.getTracks()) tr.stop();
        streamRef.current = null;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: face }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        camActiveRef.current = true;
        setCamRunning(true);
        setCamPaused(false);

        if (!targetPeer?.lanUrl || !targetPeer.lanToken) return;

        // Pipelined adaptive HTTP JPEG streaming loop
        const base = targetPeer.lanUrl.replace(/\/$/, "");
        const token = targetPeer.lanToken;
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");

        let framesSent = 0;
        let bytesSent = 0;
        let statWindowStart = performance.now();

        const pumpFrame = async () => {
          while (camActiveRef.current) {
            if (camPausedRef.current || !videoRef.current || videoRef.current.readyState < 2 || !ctx) {
              await new Promise((r) => window.setTimeout(r, 90));
              continue;
            }
            const vw = videoRef.current.videoWidth || 960;
            const vh = videoRef.current.videoHeight || 540;
            const outW = Math.min(960, vw);
            const outH = Math.round((vh / Math.max(1, vw)) * outW);
            if (canvas.width !== outW || canvas.height !== outH) {
              canvas.width = outW;
              canvas.height = outH;
            }
            ctx.drawImage(videoRef.current, 0, 0, outW, outH);
            const blob = await new Promise<Blob | null>((resolve) =>
              canvas.toBlob((b) => resolve(b), "image/jpeg", 0.65)
            );
            if (!camActiveRef.current) break;
            if (blob) {
              try {
                await fetch(`${base}/beam-lens/frame`, {
                  method: "POST",
                  headers: {
                    "X-Beam-Token": token,
                    "X-Beam-Sender-Name": encodeURIComponent(profileName),
                    "Content-Type": "image/jpeg",
                  },
                  body: blob,
                });
                framesSent++;
                bytesSent += blob.size;
              } catch {
                await new Promise((r) => window.setTimeout(r, 150));
              }
            }
            const now = performance.now();
            if (now - statWindowStart >= 1000) {
              const sec = (now - statWindowStart) / 1000;
              setCamFps(Math.round(framesSent / sec));
              setCamKbps(Math.round(bytesSent / 1024 / sec));
              framesSent = 0;
              bytesSent = 0;
              statWindowStart = now;
            }
          }
        };
        void pumpFrame();
      } catch (err) {
        setCamError(err instanceof Error ? err.message : "Could not open camera");
      }
    },
    [targetPeer, profileName]
  );

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        for (const tr of streamRef.current.getTracks()) tr.stop();
      }
      camActiveRef.current = false;
    };
  }, []);

  const handleSnapLiveFrameToScanner = async () => {
    const vid = videoRef.current;
    if (!vid || vid.readyState < 2) return;
    const canvas = document.createElement("canvas");
    canvas.width = vid.videoWidth || 1280;
    canvas.height = vid.videoHeight || 720;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
    setSubTab("scan");
    await processNewRawImage(dataUrl, true);
  };

  return (
    <div
      ref={(el) => {
        if (!el || el.dataset.animTab === subTab) return;
        el.dataset.animTab = subTab;
        const cards = el.querySelectorAll(".beam-stagger-card");
        if (cards.length > 0) {
          gsap.fromTo(
            cards,
            { y: 12, opacity: 0 },
            { y: 0, opacity: 1, duration: 0.34, stagger: 0.04, ease: "power3.out", clearProps: "transform,opacity" }
          );
        }
      }}
      className="space-y-4"
    >
      {/* Header + Mode Switcher */}
      <div className="beam-surface-glow beam-stagger-card rounded-3xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
              <ScanLine className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-bold leading-tight">Beam Lens</div>
              <div className="text-[11px] text-zinc-500">
                Doc scanner &rarr; PC PDF &amp; Live Desk Cam
              </div>
            </div>
          </div>

          <div className="inline-flex rounded-2xl bg-zinc-200/70 dark:bg-zinc-950 p-1 gap-1">
            <button
              type="button"
              onClick={() => {
                if (camRunning) void stopLiveCam();
                setSubTab("scan");
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                subTab === "scan"
                  ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-sm"
                  : "text-zinc-500"
              }`}
            >
              <ScanLine className="w-3 h-3" /> Doc &rarr; PDF
            </button>
            <button
              type="button"
              onClick={() => setSubTab("cam")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                subTab === "cam"
                  ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-sm"
                  : "text-zinc-500"
              }`}
            >
              <Video className="w-3 h-3" /> Live Cam
            </button>
          </div>
        </div>

        {lanPeers.length > 0 ? (
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
            {lanPeers.map((p) => {
              const active = targetPeer?.deviceId === p.deviceId;
              return (
                <button
                  key={p.deviceId}
                  type="button"
                  onClick={() => setSelectedPeerId(p.deviceId)}
                  className={`inline-flex items-center gap-1.5 rounded-2xl px-3 py-1.5 text-xs font-semibold shrink-0 ${
                    active
                      ? "bg-emerald-500 text-zinc-950"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
                  }`}
                >
                  <Laptop className="w-3.5 h-3.5" />
                  <span>{p.name}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="rounded-2xl bg-zinc-100/80 dark:bg-zinc-950/70 px-3 py-2 text-[11px] text-zinc-500">
            Open Beam on your Windows PC on the same Wi-Fi to beam PDFs to Desktop or stream Live Cam.
          </div>
        )}
      </div>

      {statusNote && (
        <div className="rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 px-3 py-2 text-xs font-medium text-center">
          {statusNote}
        </div>
      )}

      {processingMsg && (
        <div className="rounded-2xl bg-zinc-900 dark:bg-zinc-800 text-white px-3 py-2 text-xs font-medium flex items-center justify-center gap-2">
          <Sparkles className="w-3.5 h-3.5 text-emerald-400 animate-spin" />
          <span>{processingMsg}</span>
        </div>
      )}

      {/* SCANNER -> MULTI-PAGE PDF TAB */}
      {subTab === "scan" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => void handleShootHdPage()}
              className="rounded-3xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 p-4 flex flex-col items-center justify-center gap-1.5 shadow-sm active:scale-95 transition"
            >
              <Camera className="w-5 h-5" />
              <span className="text-xs font-bold">Shoot Page (HD)</span>
            </button>

            <button
              type="button"
              onClick={() => void handleImportGalleryPages()}
              className="beam-surface beam-stagger-card rounded-3xl p-4 flex flex-col items-center justify-center gap-1.5 active:scale-95 transition"
            >
              <ImagePlus className="w-5 h-5 text-emerald-500" />
              <span className="text-xs font-bold">Import Photos</span>
            </button>
          </div>

          {pages.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-8 text-center space-y-2">
              <FilePlus2 className="w-8 h-8 text-zinc-400 mx-auto" />
              <div className="text-xs font-semibold">No scanned pages yet</div>
              <p className="text-[11px] text-zinc-500 max-w-xs mx-auto leading-relaxed">
                Shoot notes, receipts, or whiteboards — Beam auto-detects paper edges, removes shadows, bundles a multi-page PDF, and sends it straight onto your PC Desktop.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Bundle & Beam Controls */}
              <div className="beam-surface-glow beam-stagger-card rounded-3xl p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={pdfName}
                    onChange={(e) => setPdfName(e.target.value)}
                    className="flex-1 rounded-2xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-xs font-mono outline-none"
                    placeholder="Beam-Scan.pdf"
                  />
                  <span className="text-[11px] font-bold text-emerald-500 shrink-0">
                    {pages.length} page{pages.length > 1 ? "s" : ""}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={sendingPdf || !targetPeer}
                    onClick={() => void handleBeamPdfToPc()}
                    className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-2xl bg-emerald-500 text-zinc-950 py-2.5 px-3 text-xs font-bold disabled:opacity-45 active:scale-95 transition"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{sendingPdf ? "Beaming PDF..." : "Beam PDF to PC Desktop"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSavePdfOnPhone()}
                    className="inline-flex items-center justify-center gap-1 rounded-2xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-800 py-2.5 px-2 text-xs font-semibold active:scale-95 transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Save</span>
                  </button>
                </div>
              </div>

              {/* Scanned Page Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {pages.map((p, idx) => (
                  <div
                    key={p.id}
                    className="beam-surface beam-stagger-card rounded-3xl overflow-hidden flex flex-col justify-between"
                  >
                    <div
                      onClick={() => openCropEditor(p)}
                      className="aspect-[3/4] bg-zinc-950 relative overflow-hidden cursor-pointer"
                    >
                      <img
                        src={p.renderedDataUrl}
                        alt={`Page ${idx + 1}`}
                        className="w-full h-full object-contain"
                      />
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/65 backdrop-blur text-[10px] font-bold text-white">
                        Page {idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openCropEditor(p);
                        }}
                        className="absolute bottom-2 right-2 p-1.5 rounded-full bg-black/65 text-white backdrop-blur"
                        title="Adjust edges & filter"
                      >
                        <Crop className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="p-2 space-y-1.5">
                      <div className="flex items-center gap-1">
                        {(["magic", "bw", "color", "original"] as ScanFilter[]).map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => void changePageFilterQuick(p.id, f)}
                            className={`flex-1 py-1 rounded-lg text-[9px] font-bold capitalize transition ${
                              p.filter === f
                                ? "bg-emerald-500 text-zinc-950"
                                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
                            }`}
                          >
                            {f === "bw" ? "B&W" : f === "original" ? "Raw" : f}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center justify-between gap-1 pt-0.5">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => movePage(idx, -1)}
                            className="p-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 disabled:opacity-35"
                          >
                            <ArrowLeft className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === pages.length - 1}
                            onClick={() => movePage(idx, 1)}
                            className="p-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 disabled:opacity-35"
                          >
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPages((prev) => prev.filter((x) => x.id !== p.id))}
                          className="p-1 rounded-lg text-zinc-400 hover:text-red-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* LIVE CAM STREAM -> PC SCREEN */}
      {subTab === "cam" && (
        <div className="space-y-3">
          <div className="beam-stagger-card rounded-3xl border border-white/12 bg-zinc-950 shadow-2xl overflow-hidden relative aspect-[4/3] flex items-center justify-center">
            <span className="pointer-events-none absolute top-3 left-3 w-4 h-4 border-t-2 border-l-2 border-emerald-400/70 rounded-tl-md z-10" />
            <span className="pointer-events-none absolute top-3 right-3 w-4 h-4 border-t-2 border-r-2 border-emerald-400/70 rounded-tr-md z-10" />
            <span className="pointer-events-none absolute bottom-3 left-3 w-4 h-4 border-b-2 border-l-2 border-emerald-400/70 rounded-bl-md z-10" />
            <span className="pointer-events-none absolute bottom-3 right-3 w-4 h-4 border-b-2 border-r-2 border-emerald-400/70 rounded-br-md z-10" />
            <video
              ref={videoRef}
              muted
              playsInline
              className={`w-full h-full object-cover ${camRunning ? "block" : "hidden"}`}
            />

            {!camRunning && (
              <div className="text-center p-6 space-y-3">
                <Video className="w-9 h-9 text-emerald-500 mx-auto" />
                <div className="text-sm font-bold text-white">Wireless Document / Desk Camera</div>
                <p className="text-xs text-zinc-400 max-w-xs mx-auto leading-relaxed">
                  Stream your live phone camera straight onto your PC screen for hardware demos or live sketches.
                </p>
                {camError && (
                  <div className="rounded-xl bg-red-500/20 border border-red-400/30 text-red-300 px-3 py-2 text-[11px]">
                    {camError}
                  </div>
                )}
              </div>
            )}

            {camRunning && (
              <div className="absolute top-3 left-3 right-3 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-black/65 backdrop-blur px-2.5 py-1 text-[10px] font-bold text-emerald-400">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  LIVE TO PC &bull; {camFps} FPS &bull; {camKbps} KB/s
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const nextFace = facing === "environment" ? "user" : "environment";
                    setFacing(nextFace);
                    void startLiveCam(nextFace);
                  }}
                  className="p-2 rounded-full bg-black/65 text-white backdrop-blur"
                  title="Flip camera"
                >
                  <FlipHorizontal2 className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2">
            {!camRunning ? (
              <button
                type="button"
                onClick={() => void startLiveCam(facing)}
                className="col-span-3 inline-flex items-center justify-center gap-2 rounded-2xl bg-emerald-500 text-zinc-950 py-3.5 text-xs font-bold shadow-lg active:scale-95 transition"
              >
                <Video className="w-4 h-4" />
                <span>Start Live Feed to PC</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setCamPaused((p) => !p)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-zinc-200 dark:bg-zinc-800 py-3 text-xs font-semibold"
                >
                  {camPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                  <span>{camPaused ? "Resume" : "Freeze"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSnapLiveFrameToScanner()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 py-3 text-xs font-bold"
                >
                  <Camera className="w-4 h-4" />
                  <span>Scan Frame</span>
                </button>
                <button
                  type="button"
                  onClick={() => void stopLiveCam()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-red-600 text-white py-3 text-xs font-bold"
                >
                  <VideoOff className="w-4 h-4" />
                  <span>Stop</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* INTERACTIVE 4-CORNER AUTO-EDGE CROP MODAL */}
      {editingPageId &&
        createPortal(
          <div className="fixed inset-0 z-[120] bg-black/95 backdrop-blur-xl flex flex-col justify-between p-4">
            <div className="flex items-center justify-between text-white safe-top">
              <div className="flex items-center gap-2">
                <Crop className="w-4 h-4 text-emerald-400" />
                <span className="text-sm font-bold">Adjust Document Edges</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleRotateInEditor()}
                  className="p-2 rounded-xl bg-white/10 text-white"
                  title="Rotate 90°"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const q = await detectDocumentQuad(editRawUrl);
                    setEditQuad(q);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold"
                >
                  <Wand2 className="w-3.5 h-3.5 text-emerald-400" /> Auto-Edge
                </button>
                <button
                  type="button"
                  onClick={() => setEditingPageId(null)}
                  className="p-2 rounded-xl bg-white/10 text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Draggable 4-Corner SVG Overlay */}
            <div className="flex-1 min-h-0 flex items-center justify-center my-3">
              <div
                ref={cropStageRef}
                onPointerMove={(e) => {
                  if (dragCornerIdx === null || !cropStageRef.current) return;
                  const rect = cropStageRef.current.getBoundingClientRect();
                  const nx = Math.max(0.01, Math.min(0.99, (e.clientX - rect.left) / Math.max(1, rect.width)));
                  const ny = Math.max(0.01, Math.min(0.99, (e.clientY - rect.top) / Math.max(1, rect.height)));
                  setEditQuad((prev) => {
                    const copy = [...prev] as ScanQuad;
                    copy[dragCornerIdx] = { x: nx, y: ny };
                    return copy;
                  });
                }}
                onPointerUp={() => setDragCornerIdx(null)}
                onPointerCancel={() => setDragCornerIdx(null)}
                style={{ touchAction: "none" }}
                className="relative inline-block max-h-[66vh] max-w-full select-none"
              >
                <img
                  src={editRawUrl}
                  alt="Crop document"
                  className="max-h-[66vh] max-w-full object-contain rounded-xl pointer-events-none"
                />
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="absolute inset-0 w-full h-full pointer-events-none"
                >
                  <polygon
                    points={editQuad.map((pt) => `${pt.x * 100},${pt.y * 100}`).join(" ")}
                    fill="rgba(16,185,129,0.14)"
                    stroke="#10b981"
                    strokeWidth="0.9"
                  />
                </svg>
                {editQuad.map((pt, idx) => (
                  <div
                    key={idx}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                      setDragCornerIdx(idx);
                    }}
                    style={{
                      left: `${pt.x * 100}%`,
                      top: `${pt.y * 100}%`,
                    }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center cursor-grab active:cursor-grabbing"
                  >
                    <span className="w-5 h-5 rounded-full bg-emerald-500 border-2 border-white shadow-lg" />
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3 safe-bottom pb-4 text-white">
              <div className="grid grid-cols-4 gap-1.5">
                {(["magic", "bw", "color", "original"] as ScanFilter[]).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setEditFilter(f)}
                    className={`py-2 rounded-xl text-xs font-semibold capitalize ${
                      editFilter === f
                        ? "bg-emerald-500 text-zinc-950"
                        : "bg-white/10 text-zinc-300"
                    }`}
                  >
                    {f === "bw" ? "B&W Scan" : f === "magic" ? "Magic Clean" : f === "original" ? "Original" : "Color"}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void applyEditorChanges()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-white text-zinc-950 py-3 text-xs font-bold"
              >
                <Check className="w-4 h-4" /> Apply Crop &amp; Clean Page
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
