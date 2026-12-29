import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import gsap from "gsap";
import { formatBytes } from "@beam/core";
import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Film,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Subtitles,
  Trash2,
  Tv,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { CinemaCastState, CinemaLibraryPayload, CinemaMediaItem } from "../types";

interface CinemaPanelProps {
  lanUrl: string;
  lanToken: string;
  castSession: CinemaCastState | null;
  onCastStateChange: (next: CinemaCastState | null) => void;
}

function fmtClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
    : `${m}:${String(r).padStart(2, "0")}`;
}

export function CinemaPanel({
  lanUrl,
  lanToken,
  castSession,
  onCastStateChange,
}: CinemaPanelProps) {
  const [library, setLibrary] = useState<CinemaLibraryPayload>({ folders: [], items: [] });
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "video" | "image" | "audio">("all");
  const [localPreview, setLocalPreview] = useState<CinemaMediaItem | null>(null);
  const [activeSubId, setActiveSubId] = useState<string>("");
  const [castMinimized, setCastMinimized] = useState(false);
  const [autoSlide, setAutoSlide] = useState(true);

  const castVideoRef = useRef<HTMLVideoElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const cards = el.querySelectorAll(".beam-stagger-card");
    if (cards.length === 0) return;
    gsap.fromTo(
      cards,
      { y: 14, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.42, stagger: 0.045, ease: "power3.out", clearProps: "transform,opacity" }
    );
  }, []);

  const refreshLibrary = async () => {
    if (!window.beamDesktop?.cinemaGetLibrary) return;
    setLoading(true);
    try {
      const [res] = await Promise.all([
        window.beamDesktop.cinemaGetLibrary(),
        new Promise((resolve) => window.setTimeout(resolve, 600)),
      ]);
      if (res) setLibrary(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshLibrary();
  }, []);

  useEffect(() => {
    if (!window.beamDesktop) return;
    const offCmd = window.beamDesktop.onCinemaCastCommand(({ action, value, state }) => {
      onCastStateChange(state.active ? state : null);
      const vid = castVideoRef.current;
      if (action === "play" && vid) void vid.play().catch(() => {});
      else if (action === "pause" && vid) vid.pause();
      else if (action === "toggle" && vid) {
        if (vid.paused) void vid.play().catch(() => {});
        else vid.pause();
      } else if (action === "seek" && vid && typeof value === "number") {
        vid.currentTime = Math.max(0, value);
      } else if (action === "skip" && vid && typeof value === "number") {
        vid.currentTime = Math.max(0, vid.currentTime + value);
      } else if (action === "volume" && vid && typeof value === "number") {
        vid.volume = Math.max(0, Math.min(1, value));
      } else if (action === "mute" && vid) {
        vid.muted = typeof value === "boolean" ? value : !vid.muted;
      } else if (action === "stop") {
        setCastMinimized(false);
      }
    });
    return () => {
      offCmd();
    };
  }, [onCastStateChange]);

  // Auto-advance slideshow when enabled on PC Theater
  useEffect(() => {
    if (!castSession?.active || castSession.mode !== "slideshow" || !castSession.playing || !autoSlide) return;
    if (castSession.items.length <= 1) return;
    const timer = window.setInterval(() => {
      const nextIdx = (castSession.index + 1) % castSession.items.length;
      const updated: CinemaCastState = {
        ...castSession,
        index: nextIdx,
        title: castSession.items[nextIdx]?.title || castSession.title,
      };
      onCastStateChange(updated);
      window.beamDesktop?.cinemaUpdateCastState({ index: nextIdx, title: updated.title });
    }, 4500);
    return () => window.clearInterval(timer);
  }, [castSession, autoSlide, onCastStateChange]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return library.items.filter((item) => {
      if (kindFilter !== "all" && item.kind !== kindFilter) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.folderName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [library.items, search, kindFilter]);

  const counts = useMemo(
    () => ({
      video: library.items.filter((i) => i.kind === "video").length,
      image: library.items.filter((i) => i.kind === "image").length,
      audio: library.items.filter((i) => i.kind === "audio").length,
    }),
    [library.items]
  );

  const handleAddFolder = async () => {
    const res = await window.beamDesktop?.cinemaAddFolder();
    if (res) setLibrary(res);
  };

  const handleRemoveFolder = async (folderPath: string) => {
    const res = await window.beamDesktop?.cinemaRemoveFolder(folderPath);
    if (res) setLibrary(res);
  };

  const currentCastEntry =
    castSession?.active && castSession.items.length > 0
      ? castSession.items[castSession.index] || castSession.items[0]
      : null;

  const stopCast = () => {
    window.beamDesktop?.cinemaUpdateCastState({ active: false, playing: false, fullscreen: false });
    onCastStateChange(null);
    setCastMinimized(false);
  };

  return (
    <div ref={panelRef} className="max-w-5xl mx-auto space-y-4">
      {/* Header Studio Card */}
      <div className="beam-surface-glow beam-stagger-card rounded-3xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-500">
            <Clapperboard className="w-3 h-3" />
            <span>Zero-Copy LAN Cinema Server</span>
          </div>
          <h2 className="text-lg font-bold tracking-tight">
            Stream Movies &amp; Cast Phone Media
          </h2>
          <p className="text-xs text-zinc-500 max-w-xl leading-relaxed">
            Folders below stream directly from your SSD via HTTP Byte-Range to your Phone or Tablet with subtitles &amp; zero copying. Casting from Phone opens right here.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={() => void refreshLibrary()}
            className="inline-flex items-center gap-1.5 rounded-2xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-950/70 px-3 py-2 text-xs font-medium hover:border-emerald-500/40 disabled:opacity-75 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-emerald-500" : ""}`} />
            <span>{loading ? "Rescanning..." : "Rescan"}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleAddFolder()}
            className="inline-flex items-center gap-1.5 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-3.5 py-2 text-xs font-semibold hover:opacity-90 active:scale-95 transition"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>Add Media Folder</span>
          </button>
        </div>
      </div>

      {/* Shared Cinema Folders */}
      <div className="beam-surface beam-stagger-card rounded-3xl p-4 space-y-2.5">
        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
          <span>Streamed PC Folders ({library.folders.length})</span>
          <span>
            {counts.video} movies &bull; {counts.image} photos &bull; {counts.audio} audio
          </span>
        </div>
        {library.folders.length === 0 ? (
          <div className="text-xs text-zinc-500 py-2">
            No folders shared yet — click <strong>Add Media Folder</strong> to share your Movies folder.
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {library.folders.map((folder) => (
              <div
                key={folder}
                className="inline-flex items-center gap-2 rounded-2xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950/75 px-3 py-1.5 text-xs"
              >
                <FolderOpen className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span className="font-mono text-[11px] truncate max-w-[260px]" title={folder}>
                  {folder}
                </span>
                <button
                  type="button"
                  onClick={() => void handleRemoveFolder(folder)}
                  className="text-zinc-400 hover:text-red-500 p-0.5"
                  title="Stop sharing folder"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Minimized Cast Bar */}
      {castSession?.active && currentCastEntry && castMinimized && (
        <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 backdrop-blur-xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Tv className="w-4 h-4 text-emerald-500 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">{castSession.title}</div>
              <div className="text-[11px] text-zinc-500">Casting from {castSession.fromName}</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setCastMinimized(false)}
              className="rounded-xl bg-emerald-500 text-zinc-950 px-3 py-1.5 text-xs font-semibold"
            >
              Open Theater
            </button>
            <button
              type="button"
              onClick={stopCast}
              className="rounded-xl bg-red-500/15 text-red-500 px-2.5 py-1.5 text-xs font-semibold"
            >
              Stop
            </button>
          </div>
        </div>
      )}

      {/* Search & Category Filter */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search PC movies, series, folders..."
            className="w-full rounded-2xl border border-zinc-200 dark:border-white/10 bg-white/80 dark:bg-zinc-900/75 pl-9 pr-3 py-2 text-xs outline-none"
          />
        </div>
        <div className="inline-flex rounded-2xl border border-zinc-200 dark:border-white/10 bg-white/80 dark:bg-zinc-900/75 p-1 gap-1">
          {(["all", "video", "image", "audio"] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKindFilter(k)}
              className={`rounded-xl px-2.5 py-1 text-[11px] font-semibold capitalize transition ${
                kindFilter === k
                  ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                  : "text-zinc-500"
              }`}
            >
              {k === "all" ? "All" : k === "video" ? "Movies" : k === "image" ? "Photos" : "Audio"}
            </button>
          ))}
        </div>
      </div>

      {/* Media Library Grid */}
      {filteredItems.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center space-y-2">
          <Film className="w-8 h-8 text-zinc-400 mx-auto" />
          <div className="text-sm font-semibold">No media found in selected folders</div>
          <p className="text-xs text-zinc-500 max-w-sm mx-auto">
            Add your Movies or Downloads folder above — they appear instantly on your Phone &amp; Tablet’s Stream tab.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {filteredItems.map((item) => {
            const thumb = lanUrl && lanToken ? `${lanUrl}${item.thumbPath}?token=${lanToken}` : "";
            return (
              <div
                key={item.id}
                onClick={() => {
                  setLocalPreview(item);
                  setActiveSubId(item.subtitles[0]?.id || "");
                }}
                className="beam-surface beam-stagger-card group rounded-3xl overflow-hidden cursor-pointer hover:-translate-y-1 transition duration-300"
              >
                <div className="aspect-[16/10] relative bg-zinc-950 flex items-center justify-center overflow-hidden">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={item.name}
                      loading="lazy"
                      className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition duration-500"
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                    />
                  ) : null}
                  {item.kind === "video" ? (
                    <div className="relative z-10 w-9 h-9 rounded-full bg-black/60 backdrop-blur flex items-center justify-center text-white pointer-events-none">
                      <Play className="w-4 h-4 fill-white ml-0.5" />
                    </div>
                  ) : item.kind === "audio" ? (
                    <Music className="relative z-10 w-7 h-7 text-violet-400" />
                  ) : !thumb ? (
                    <ImageIcon className="relative z-10 w-7 h-7 text-sky-400 opacity-50" />
                  ) : null}
                  <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur text-[9px] font-bold text-white">
                    {item.ext}
                  </span>
                  {item.subtitles.length > 0 && (
                    <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded-full bg-emerald-500 text-zinc-950 text-[9px] font-bold inline-flex items-center gap-0.5">
                      <Subtitles className="w-2.5 h-2.5" /> CC
                    </span>
                  )}
                </div>
                <div className="p-3 space-y-1">
                  <div className="text-xs font-semibold truncate">{item.name}</div>
                  <div className="text-[10px] text-zinc-500 flex items-center justify-between gap-1">
                    <span className="truncate">{item.folderName}</span>
                    <span className="shrink-0">{formatBytes(item.size)}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Local Test / Quick Player Modal (Portaled above window header) */}
      {localPreview &&
        createPortal(
          <div
            className="no-drag fixed inset-0 z-[120] bg-black/92 backdrop-blur-xl flex flex-col justify-between p-4 sm:p-6"
            onClick={() => setLocalPreview(null)}
          >
            <div className="no-drag flex items-center justify-between text-white" onClick={(e) => e.stopPropagation()}>
              <div className="min-w-0">
                <div className="text-sm font-semibold truncate">{localPreview.name}</div>
                <div className="text-[11px] text-zinc-400">{formatBytes(localPreview.size)}</div>
              </div>
              <div className="flex items-center gap-2">
                {localPreview.subtitles.length > 0 && (
                  <select
                    value={activeSubId}
                    onChange={(e) => setActiveSubId(e.target.value)}
                    className="rounded-xl bg-zinc-900 border border-white/15 px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="">Subtitles: Off</option>
                    {localPreview.subtitles.map((s) => (
                      <option key={s.id} value={s.id}>
                        CC: {s.label}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => setLocalPreview(null)}
                  className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 flex items-center justify-center my-3" onClick={(e) => e.stopPropagation()}>
              {localPreview.kind === "video" ? (
                <video
                  key={localPreview.id}
                  src={`${lanUrl}${localPreview.streamPath}?token=${lanToken}`}
                  controls
                  autoPlay
                  className="max-h-[75vh] max-w-full rounded-2xl shadow-2xl"
                >
                  {localPreview.subtitles.map((sub) =>
                    sub.id === activeSubId ? (
                      <track
                        key={sub.id}
                        kind="subtitles"
                        label={sub.label}
                        srcLang={sub.lang}
                        src={`${lanUrl}${sub.subPath}?token=${lanToken}`}
                        default
                      />
                    ) : null
                  )}
                </video>
              ) : localPreview.kind === "audio" ? (
                <audio
                  key={localPreview.id}
                  src={`${lanUrl}${localPreview.streamPath}?token=${lanToken}`}
                  controls
                  autoPlay
                  className="w-full max-w-md"
                />
              ) : (
                <img
                  src={`${lanUrl}${localPreview.streamPath}?token=${lanToken}`}
                  alt={localPreview.name}
                  className="max-h-[75vh] max-w-full rounded-2xl object-contain"
                />
              )}
            </div>
          </div>,
          document.body
        )}

      {/* Fullscreen / Theater Phone-to-PC Cast Stage (Portaled above drag header) */}
      {castSession?.active &&
        currentCastEntry &&
        !castMinimized &&
        createPortal(
          <div className="no-drag fixed inset-0 z-[120] bg-[#050507]/96 backdrop-blur-2xl flex flex-col justify-between p-4 sm:p-6">
            <div className="no-drag flex items-center justify-between gap-3 text-white">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 text-emerald-400 px-2.5 py-1 text-[11px] font-semibold shrink-0">
                  <Sparkles className="w-3 h-3" /> Cast from {castSession.fromName}
                </span>
                <span className="text-sm font-semibold truncate">{currentCastEntry.title}</span>
                {castSession.items.length > 1 && (
                  <span className="text-xs text-zinc-400 shrink-0">
                    ({castSession.index + 1} / {castSession.items.length})
                  </span>
                )}
              </div>

              <div className="no-drag flex items-center gap-2 shrink-0">
                {castSession.mode === "slideshow" && (
                  <button
                    type="button"
                    onClick={() => setAutoSlide((v) => !v)}
                    className={`rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                      autoSlide ? "bg-emerald-500 text-zinc-950" : "bg-white/10 text-zinc-300"
                    }`}
                  >
                    Auto-Slide: {autoSlide ? "On" : "Off"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const nextFs = !castSession.fullscreen;
                    onCastStateChange({ ...castSession, fullscreen: nextFs });
                    window.beamDesktop?.cinemaUpdateCastState({ fullscreen: nextFs });
                  }}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                  title="Toggle Fullscreen"
                >
                  {castSession.fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    window.beamDesktop?.cinemaUpdateCastState({ fullscreen: false });
                    setCastMinimized(true);
                  }}
                  className="rounded-xl bg-white/10 hover:bg-white/20 px-2.5 py-1.5 text-xs text-zinc-200 cursor-pointer"
                >
                  Minimize
                </button>
                <button
                  type="button"
                  onClick={stopCast}
                  className="rounded-xl bg-red-600 hover:bg-red-500 text-white px-3 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  Stop Cast
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 flex items-center justify-center relative my-3">
              {castSession.items.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const prevIdx =
                      (castSession.index - 1 + castSession.items.length) % castSession.items.length;
                    const updated = {
                      ...castSession,
                      index: prevIdx,
                      title: castSession.items[prevIdx]?.title || castSession.title,
                    };
                    onCastStateChange(updated);
                    window.beamDesktop?.cinemaUpdateCastState({ index: prevIdx, title: updated.title });
                  }}
                  className="absolute left-2 z-10 p-3 rounded-full bg-white/10 hover:bg-white/25 text-white cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              {currentCastEntry.kind === "video" ? (
                <video
                  ref={castVideoRef}
                  key={currentCastEntry.mediaUrl}
                  src={currentCastEntry.mediaUrl}
                  autoPlay
                  controls
                  onPlay={() => {
                    window.beamDesktop?.cinemaUpdateCastState({ playing: true });
                  }}
                  onPause={() => {
                    window.beamDesktop?.cinemaUpdateCastState({ playing: false });
                  }}
                  onTimeUpdate={(e) => {
                    const el = e.currentTarget;
                    window.beamDesktop?.cinemaUpdateCastState({
                      currentTime: el.currentTime,
                      duration: Number.isFinite(el.duration) ? el.duration : 0,
                      volume: el.volume,
                      muted: el.muted,
                    });
                  }}
                  onEnded={() => {
                    if (castSession.items.length > 1) {
                      const nextIdx = (castSession.index + 1) % castSession.items.length;
                      const updated = {
                        ...castSession,
                        index: nextIdx,
                        title: castSession.items[nextIdx]?.title || castSession.title,
                      };
                      onCastStateChange(updated);
                      window.beamDesktop?.cinemaUpdateCastState({ index: nextIdx, title: updated.title });
                    }
                  }}
                  className="max-h-[76vh] max-w-[92%] rounded-2xl shadow-2xl"
                />
              ) : (
                <img
                  key={currentCastEntry.mediaUrl}
                  src={currentCastEntry.mediaUrl}
                  alt={currentCastEntry.title}
                  className="max-h-[76vh] max-w-[92%] rounded-2xl object-contain shadow-2xl"
                />
              )}

              {castSession.items.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const nextIdx = (castSession.index + 1) % castSession.items.length;
                    const updated = {
                      ...castSession,
                      index: nextIdx,
                      title: castSession.items[nextIdx]?.title || castSession.title,
                    };
                    onCastStateChange(updated);
                    window.beamDesktop?.cinemaUpdateCastState({ index: nextIdx, title: updated.title });
                  }}
                  className="absolute right-2 z-10 p-3 rounded-full bg-white/10 hover:bg-white/25 text-white cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between text-xs text-zinc-400">
              <div className="flex items-center gap-2">
                {castSession.playing ? <Pause className="w-3.5 h-3.5 text-emerald-400" /> : <Play className="w-3.5 h-3.5" />}
                <span>
                  {currentCastEntry.kind === "video"
                    ? `${fmtClock(castSession.currentTime)} / ${fmtClock(castSession.duration)}`
                    : `Slide ${castSession.index + 1} of ${castSession.items.length}`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {castSession.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                <span>Control directly from your Phone Remote</span>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
