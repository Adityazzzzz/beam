import { useEffect, useState } from "react";
import { formatBytes } from "@beam/core";
import {
  Camera,
  Check,
  ExternalLink,
  FileText,
  FlipHorizontal,
  FolderOpen,
  PictureInPicture2,
  RotateCw,
  ScanLine,
  Video,
  VideoOff,
} from "lucide-react";
import type { LensStatePayload } from "../types";

interface LensPanelProps {
  lanUrl: string;
  lanToken: string;
}

export function LensPanel({ lanUrl, lanToken }: LensPanelProps) {
  const [state, setState] = useState<LensStatePayload>({
    saveToDesktop: true,
    camActive: false,
    camFromName: "",
    lastFrameAt: 0,
    scans: [],
  });
  const [rotation, setRotation] = useState(0);
  const [mirrored, setMirrored] = useState(false);
  const [snapNote, setSnapNote] = useState<string | null>(null);

  useEffect(() => {
    void window.beamDesktop?.lensGetState().then((s) => {
      if (s) setState(s);
    });
    const off = window.beamDesktop?.onLensUpdate((s) => {
      if (s) setState(s);
    });
    return () => {
      off?.();
    };
  }, []);

  const toggleSaveLocation = async (desktop: boolean) => {
    const res = await window.beamDesktop?.lensSetSaveDesktop(desktop);
    if (res) setState((prev) => ({ ...prev, saveToDesktop: res.saveToDesktop }));
  };

  const handleSaveSnapshot = async () => {
    const res = await window.beamDesktop?.lensSaveSnapshot();
    if (res?.ok) {
      setSnapNote(`Snapshot saved: ${res.savedPath}`);
      window.setTimeout(() => setSnapNote(null), 3000);
    }
  };

  const mjpegUrl =
    lanUrl && lanToken ? `http://127.0.0.1:${new URL(lanUrl).port || 4848}/beam-lens/mjpeg?token=${encodeURIComponent(lanToken)}` : "";

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      {/* Header Studio Card */}
      <div className="rounded-3xl border border-zinc-200/90 dark:border-white/10 bg-white/80 dark:bg-zinc-900/65 backdrop-blur-xl p-5 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="space-y-1 min-w-0">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-500">
            <ScanLine className="w-3 h-3" />
            <span>Beam Lens &bull; Scanner &amp; Live Cam</span>
          </div>
          <h2 className="text-lg font-bold tracking-tight">
            Scanned Phone PDFs &amp; Wireless Desk Camera
          </h2>
          <p className="text-xs text-zinc-500 max-w-xl leading-relaxed">
            Multi-page PDFs scanned on your Phone land directly in your chosen folder below. Live Cam lets you show physical sketches or hardware right beside video calls.
          </p>
        </div>

        <div className="inline-flex rounded-2xl bg-zinc-200/75 dark:bg-zinc-950 p-1 gap-1 shrink-0">
          <button
            type="button"
            onClick={() => void toggleSaveLocation(true)}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              state.saveToDesktop
                ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-sm"
                : "text-zinc-500"
            }`}
          >
            Save to Desktop
          </button>
          <button
            type="button"
            onClick={() => void toggleSaveLocation(false)}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              !state.saveToDesktop
                ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-sm"
                : "text-zinc-500"
            }`}
          >
            Downloads\Beam\Scans
          </button>
        </div>
      </div>

      {snapNote && (
        <div className="rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 px-4 py-2 text-xs font-medium flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span className="truncate">{snapNote}</span>
        </div>
      )}

      {/* Live Phone Camera Stage */}
      <div className="rounded-3xl border border-zinc-200/90 dark:border-white/10 bg-white/80 dark:bg-zinc-900/70 backdrop-blur-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {state.camActive ? (
              <Video className="w-4 h-4 text-emerald-500 animate-pulse" />
            ) : (
              <VideoOff className="w-4 h-4 text-zinc-400" />
            )}
            <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
              {state.camActive
                ? `Live Feed from ${state.camFromName || "Phone Cam"}`
                : "Live Phone Camera Feed"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setRotation((r) => (r + 90) % 360)}
              className="inline-flex items-center gap-1 rounded-xl border border-zinc-200 dark:border-white/10 px-2.5 py-1.5 text-[11px] font-semibold"
            >
              <RotateCw className="w-3.5 h-3.5" /> Rotate
            </button>
            <button
              type="button"
              onClick={() => setMirrored((m) => !m)}
              className="inline-flex items-center gap-1 rounded-xl border border-zinc-200 dark:border-white/10 px-2.5 py-1.5 text-[11px] font-semibold"
            >
              <FlipHorizontal className="w-3.5 h-3.5" /> Mirror
            </button>
            {state.camActive && (
              <button
                type="button"
                onClick={() => void handleSaveSnapshot()}
                className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-500 px-2.5 py-1.5 text-[11px] font-semibold"
              >
                <Camera className="w-3.5 h-3.5" /> Snap Frame
              </button>
            )}
            <button
              type="button"
              onClick={() => void window.beamDesktop?.lensOpenPopout()}
              className="inline-flex items-center gap-1 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-3 py-1.5 text-[11px] font-semibold"
            >
              <PictureInPicture2 className="w-3.5 h-3.5" /> Float Window
            </button>
          </div>
        </div>

        <div className="aspect-video max-h-[380px] w-full rounded-2xl bg-zinc-950 border border-white/10 overflow-hidden flex items-center justify-center relative">
          {state.camActive && mjpegUrl ? (
            <img
              src={mjpegUrl}
              alt="Live Beam Lens Cam"
              style={{
                transform: `rotate(${rotation}deg) scaleX(${mirrored ? -1 : 1})`,
              }}
              className="w-full h-full object-contain transition-transform duration-200"
            />
          ) : (
            <div className="text-center space-y-2 p-6">
              <VideoOff className="w-8 h-8 text-zinc-600 mx-auto" />
              <div className="text-xs font-semibold text-zinc-400">
                Open <strong>Lens &rarr; Live Cam</strong> on your Phone or Tablet and tap Start Feed
              </div>
              <p className="text-[11px] text-zinc-500 max-w-sm mx-auto">
                Click <strong>Float Window</strong> anytime to keep an always-on-top mini desk camera next to Zoom or Google Meet.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Beamed Scanned PDFs */}
      <div className="space-y-2.5">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 px-1">
          Recent Scanned PDFs ({state.scans.length})
        </div>
        {state.scans.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-8 text-center text-xs text-zinc-500">
            Shoot pages on your Phone in the <strong>Lens</strong> tab and tap <strong>Beam PDF to PC Desktop</strong> — they appear here and directly on your Desktop.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {state.scans.map((s) => (
              <div
                key={s.id}
                className="rounded-3xl border border-zinc-200/90 dark:border-white/10 bg-white/80 dark:bg-zinc-900/75 p-4 flex flex-col justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{s.fileName}</div>
                    <div className="text-[10px] text-zinc-500 mt-0.5">
                      From {s.fromName} &bull; {formatBytes(s.fileSize)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void window.beamDesktop?.openSavedFile(s.savedPath)}
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 py-2 text-[11px] font-semibold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Open PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => window.beamDesktop?.showInFolder(s.savedPath)}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-zinc-200 dark:border-white/10 px-3 py-2 text-[11px] font-medium"
                  >
                    <FolderOpen className="w-3.5 h-3.5" /> Locate
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
