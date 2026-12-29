import { useEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import { formatBytes, type PeerDevice } from "@beam/core";
import { Clapperboard, Film, Image as ImageIcon, Play, UploadCloud, X } from "lucide-react";

interface WebLocalMedia {
  id: string;
  name: string;
  size: number;
  kind: "video" | "image";
  url: string;
}

interface CinemaPanelProps {
  peers: PeerDevice[];
}

export function CinemaPanel({ peers }: CinemaPanelProps) {
  const [localFiles, setLocalFiles] = useState<WebLocalMedia[]>([]);
  const [previewItem, setPreviewItem] = useState<WebLocalMedia | null>(null);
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
  }, [localFiles.length]);

  const lanPeers = useMemo(() => peers.filter((p) => Boolean(p.lanUrl)), [peers]);

  const handlePickFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: WebLocalMedia[] = [];
    for (const file of Array.from(files)) {
      const isVid = file.type.startsWith("video/") || /\.(mp4|mkv|webm|mov)$/i.test(file.name);
      const isImg = file.type.startsWith("image/") || /\.(jpg|jpeg|png|webp|gif)$/i.test(file.name);
      if (!isVid && !isImg) continue;
      added.push({
        id: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
        name: file.name,
        size: file.size,
        kind: isVid ? "video" : "image",
        url: URL.createObjectURL(file),
      });
    }
    if (added.length > 0) setLocalFiles((prev) => [...added, ...prev]);
  };

  return (
    <div ref={panelRef} className="space-y-4">
      <div className="beam-surface-glow beam-stagger-card rounded-3xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-500">
            <Clapperboard className="w-3 h-3" />
            <span>Beam Cinema</span>
          </div>
          <h2 className="text-lg font-bold tracking-tight">Browser Cinema &amp; Instant Preview</h2>
          <p className="text-xs text-zinc-500 max-w-lg leading-relaxed">
            {lanPeers.length > 0
              ? `Detected ${lanPeers.length} LAN device(s). Open Beam on Android/Tablet to stream your Windows PC movie folders directly.`
              : "Preview local .mp4 / .mkv movies & photo slideshows instantly right in the browser, or connect Desktop + Android on Wi-Fi for zero-copy streaming."}
          </p>
        </div>

        <label className="inline-flex items-center gap-2 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-4 py-2.5 text-xs font-semibold cursor-pointer hover:opacity-90">
          <UploadCloud className="w-4 h-4" />
          <span>Open Local Video / Photos</span>
          <input
            type="file"
            multiple
            accept="video/*,image/*,.mkv"
            className="hidden"
            onChange={(e) => {
              handlePickFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
      </div>

      {localFiles.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center space-y-2">
          <Film className="w-8 h-8 text-zinc-400 mx-auto" />
          <div className="text-xs font-medium text-zinc-500">
            Load any local movie or photo folder here for instant Theater playback, or use the Android &amp; Windows Desktop Beam apps for direct SSD Wi-Fi streaming.
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {localFiles.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPreviewItem(item)}
              className="beam-surface beam-stagger-card text-left group rounded-3xl overflow-hidden hover:-translate-y-0.5 transition"
            >
              <div className="aspect-[16/10] bg-zinc-950 relative flex items-center justify-center overflow-hidden">
                {item.kind === "image" ? (
                  <img src={item.url} alt={item.name} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center text-white">
                    <Play className="w-4 h-4 fill-white ml-0.5" />
                  </div>
                )}
              </div>
              <div className="p-2.5 space-y-0.5">
                <div className="text-xs font-semibold truncate">{item.name}</div>
                <div className="text-[10px] text-zinc-500 flex items-center gap-1">
                  {item.kind === "video" ? <Film className="w-3 h-3" /> : <ImageIcon className="w-3 h-3" />}
                  <span>{formatBytes(item.size)}</span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {previewItem && (
        <div
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-xl flex flex-col justify-between p-4 sm:p-6"
          onClick={() => setPreviewItem(null)}
        >
          <div className="flex items-center justify-between text-white" onClick={(e) => e.stopPropagation()}>
            <span className="text-sm font-semibold truncate">{previewItem.name}</span>
            <button
              type="button"
              onClick={() => setPreviewItem(null)}
              className="p-2 rounded-full bg-white/10 text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 min-h-0 flex items-center justify-center my-3" onClick={(e) => e.stopPropagation()}>
            {previewItem.kind === "video" ? (
              <video src={previewItem.url} controls autoPlay className="max-h-[76vh] max-w-full rounded-2xl" />
            ) : (
              <img src={previewItem.url} alt={previewItem.name} className="max-h-[76vh] max-w-full rounded-2xl object-contain" />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
