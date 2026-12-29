import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import gsap from "gsap";
import { formatBytes, type PeerDevice, type TransferItem } from "../lib/beamCore";
import {
  openExternalMediaStream,
  pickNativeCastMedia,
  registerNativeCastUris,
  type NativeCastMediaItem,
} from "../lib/nativeBridge";
import {
  Cast,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Laptop,
  Maximize2,
  Minimize2,
  MonitorPlay,
  Music,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  Sparkles,
  Square,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";

interface RemoteSubtitle {
  id: string;
  label: string;
  lang: string;
  subPath: string;
}

interface RemoteCinemaItem {
  id: string;
  name: string;
  folderName: string;
  ext: string;
  kind: "video" | "image" | "audio";
  mimeType: string;
  size: number;
  streamPath: string;
  thumbPath: string;
  subtitles: RemoteSubtitle[];
}

interface CastSessionSnapshot {
  active: boolean;
  sessionId: string;
  mode: "video" | "slideshow";
  title: string;
  index: number;
  items: { title: string; mediaUrl: string; kind: "video" | "image" }[];
  playing: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  fullscreen: boolean;
}

interface CinemaPanelProps {
  profileName: string;
  peers: PeerDevice[];
  transfers: TransferItem[];
  loopbackUrl?: string;
  localToken?: string;
}

function fmtTime(sec: number): string {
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
  profileName,
  peers,
  transfers,
  loopbackUrl = "",
  localToken = "",
}: CinemaPanelProps) {
  const desktopLanPeers = useMemo(
    () => peers.filter((p) => Boolean(p.lanUrl && p.lanToken)),
    [peers]
  );

  const toPlayableUrl = useCallback(
    (directHttpUrl: string): string => {
      if (!directHttpUrl) return "";
      if (loopbackUrl && localToken && directHttpUrl.startsWith("http://")) {
        return `${loopbackUrl}/beam-cinema/proxy?target=${encodeURIComponent(directHttpUrl)}&token=${encodeURIComponent(localToken)}`;
      }
      return directHttpUrl;
    },
    [loopbackUrl, localToken]
  );

  const [subTab, setSubTab] = useState<"watch" | "cast">("watch");
  const [selectedPeerId, setSelectedPeerId] = useState<string>("");
  const targetPeer = useMemo(
    () => desktopLanPeers.find((p) => p.deviceId === selectedPeerId) || desktopLanPeers[0] || null,
    [desktopLanPeers, selectedPeerId]
  );

  // PC Movie Browser & Zero-Copy Player State
  const [pcItems, setPcItems] = useState<RemoteCinemaItem[]>([]);
  const [loadingLib, setLoadingLib] = useState(false);
  const [libError, setLibError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "video" | "image" | "audio">("all");

  const [playingItem, setPlayingItem] = useState<RemoteCinemaItem | null>(null);
  const [activeSubId, setActiveSubId] = useState<string>("");
  const [playbackRate, setPlaybackRate] = useState(1);
  const [audioTrackList, setAudioTrackList] = useState<{ index: number; label: string }[]>([]);
  const [activeAudioIdx, setActiveAudioIdx] = useState(0);
  const [playerPaused, setPlayerPaused] = useState(false);
  const [playerTime, setPlayerTime] = useState(0);
  const [playerDur, setPlayerDur] = useState(0);
  const [videoError, setVideoError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Reverse Cast (Phone -> PC) + Live Remote State
  const [pickedCastItems, setPickedCastItems] = useState<NativeCastMediaItem[]>([]);
  const [castState, setCastState] = useState<CastSessionSnapshot | null>(null);
  const [castingBusy, setCastingBusy] = useState(false);

  const fetchPcLibrary = useCallback(async () => {
    if (!targetPeer?.lanUrl || !targetPeer.lanToken) {
      setPcItems([]);
      return;
    }
    setLoadingLib(true);
    setLibError(null);
    const minSpin = new Promise((resolve) => window.setTimeout(resolve, 600));
    try {
      const base = targetPeer.lanUrl.replace(/\/$/, "");
      const res = await fetch(
        `${base}/beam-cinema/list?token=${encodeURIComponent(targetPeer.lanToken)}`
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { ok?: boolean; items?: RemoteCinemaItem[] };
      await minSpin;
      setPcItems(Array.isArray(json.items) ? json.items : []);
    } catch {
      await minSpin;
      setLibError("Could not load PC folders. Keep Beam open on your PC on the same Wi-Fi.");
    } finally {
      setLoadingLib(false);
    }
  }, [targetPeer]);

  useEffect(() => {
    void fetchPcLibrary();
  }, [fetchPcLibrary]);

  // Poll cast-state when remote is active so phone seekbar stays synced with PC
  useEffect(() => {
    if (!targetPeer?.lanUrl || !targetPeer.lanToken) return;
    if (subTab !== "cast" && !castState?.active) return;

    const poll = async () => {
      try {
        const base = targetPeer.lanUrl!.replace(/\/$/, "");
        const res = await fetch(
          `${base}/beam-cinema/cast-state?token=${encodeURIComponent(targetPeer.lanToken!)}`
        );
        if (!res.ok) return;
        const json = (await res.json()) as { ok?: boolean; state?: CastSessionSnapshot };
        if (json.state) {
          setCastState(json.state.active ? json.state : null);
        }
      } catch {}
    };
    void poll();
    const id = window.setInterval(() => void poll(), 1000);
    return () => window.clearInterval(id);
  }, [targetPeer, subTab, castState?.active]);

  const filteredPcItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pcItems.filter((item) => {
      if (kindFilter !== "all" && item.kind !== kindFilter) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.folderName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [pcItems, search, kindFilter]);

  const recentLocalMedia = useMemo(
    () =>
      transfers
        .filter(
          (t) =>
            !t.deletedAt &&
            t.status === "completed" &&
            (t.localUri || t.sourceUri) &&
            /\.(mp4|mkv|mov|webm|m4v|jpg|jpeg|png|webp|gif)$/i.test(t.fileName)
        )
        .slice(0, 8),
    [transfers]
  );

  const sendRemoteCmd = async (action: string, value?: number | boolean) => {
    if (!targetPeer?.lanUrl || !targetPeer.lanToken) return;
    const base = targetPeer.lanUrl.replace(/\/$/, "");
    try {
      const res = await fetch(`${base}/beam-cinema/cast-control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: targetPeer.lanToken, action, value }),
      });
      if (res.ok) {
        const json = (await res.json()) as { state?: CastSessionSnapshot };
        if (json.state) setCastState(json.state.active ? json.state : null);
      }
    } catch {}
  };

  const startCastToPc = async (items: NativeCastMediaItem[], modeOverride?: "video" | "slideshow") => {
    if (!targetPeer?.lanUrl || !targetPeer.lanToken || items.length === 0) return;
    setCastingBusy(true);
    try {
      const mode =
        modeOverride ||
        (items.length > 1 || items.every((i) => i.kind === "image") ? "slideshow" : "video");
      const base = targetPeer.lanUrl.replace(/\/$/, "");
      const res = await fetch(`${base}/beam-cinema/cast`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: targetPeer.lanToken,
          fromName: profileName,
          mode,
          title: mode === "slideshow" ? `Slideshow (${items.length})` : items[0].title,
          items: items.map((i) => ({ title: i.title, mediaUrl: i.mediaUrl, kind: i.kind })),
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { state?: CastSessionSnapshot };
        if (json.state) setCastState(json.state);
      }
    } finally {
      setCastingBusy(false);
    }
  };

  const handlePickAndCast = async () => {
    const items = await pickNativeCastMedia();
    if (items.length === 0) return;
    setPickedCastItems(items);
    await startCastToPc(items);
  };

  const handleQuickCastHistory = async (item: TransferItem) => {
    const uri = item.localUri || item.sourceUri;
    if (!uri) return;
    const registered = await registerNativeCastUris([uri]);
    if (registered.length > 0) {
      setPickedCastItems(registered);
      await startCastToPc(registered);
    }
  };

  const activeStreamUrl =
    playingItem && targetPeer?.lanUrl && targetPeer.lanToken
      ? `${targetPeer.lanUrl.replace(/\/$/, "")}${playingItem.streamPath}?token=${encodeURIComponent(targetPeer.lanToken)}`
      : "";

  return (
    <div ref={(el) => {
      if (!el) return;
      if (el.dataset.animTab === subTab) return;
      el.dataset.animTab = subTab;
      const cards = el.querySelectorAll(".beam-stagger-card");
      if (cards.length > 0) {
        gsap.fromTo(
          cards,
          { y: 14, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.36, stagger: 0.04, ease: "power3.out", clearProps: "transform,opacity" }
        );
      }
    }} className="space-y-4">
      {/* Cinema Mode Header + Peer Picker */}
      <div className="beam-surface-glow beam-stagger-card rounded-3xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
              <Clapperboard className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-bold leading-tight">Beam Cinema</div>
              <div className="text-[11px] text-zinc-500">Zero-copy Wi-Fi movie player &amp; PC remote</div>
            </div>
          </div>

          <div className="inline-flex rounded-2xl bg-zinc-200/70 dark:bg-zinc-950 p-1 gap-1">
            <button
              type="button"
              onClick={() => setSubTab("watch")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                subTab === "watch"
                  ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-sm"
                  : "text-zinc-500"
              }`}
            >
              <Play className="w-3 h-3" /> Watch PC
            </button>
            <button
              type="button"
              onClick={() => setSubTab("cast")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                subTab === "cast"
                  ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-sm"
                  : "text-zinc-500"
              }`}
            >
              <Cast className="w-3 h-3" /> Play on PC
            </button>
          </div>
        </div>

        {desktopLanPeers.length === 0 ? (
          <div className="rounded-2xl bg-zinc-100/80 dark:bg-zinc-950/70 px-3.5 py-2.5 text-xs text-zinc-500">
            Open <strong>Beam</strong> on your Windows PC on the same Wi-Fi/Hotspot to stream its folders or cast to it.
          </div>
        ) : (
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
            {desktopLanPeers.map((p) => {
              const active = targetPeer?.deviceId === p.deviceId;
              return (
                <button
                  key={p.deviceId}
                  type="button"
                  onClick={() => setSelectedPeerId(p.deviceId)}
                  className={`inline-flex items-center gap-1.5 rounded-2xl px-3 py-1.5 text-xs font-semibold shrink-0 transition ${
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
        )}
      </div>

      {/* WATCH FROM PC (ZERO-COPY STREAMING) */}
      {subTab === "watch" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search PC movies, shows, photos..."
                className="w-full rounded-2xl border border-zinc-200 dark:border-white/10 bg-white/80 dark:bg-zinc-900/75 pl-9 pr-3 py-2 text-xs outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => void fetchPcLibrary()}
              className="p-2 rounded-2xl border border-zinc-200 dark:border-white/10 bg-white/80 dark:bg-zinc-900/75"
              title="Refresh PC folders"
            >
              <RefreshCw className={`w-4 h-4 ${loadingLib ? "animate-spin" : ""}`} />
            </button>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {(["all", "video", "image", "audio"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKindFilter(k)}
                className={`rounded-xl px-3 py-1.5 text-[11px] font-semibold shrink-0 transition ${
                  kindFilter === k
                    ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                    : "bg-white/75 dark:bg-zinc-900/70 border border-zinc-200 dark:border-white/10 text-zinc-500"
                }`}
              >
                {k === "all" ? "All Media" : k === "video" ? "Movies" : k === "image" ? "Photos" : "Audio"}
              </button>
            ))}
          </div>

          {libError && (
            <div className="rounded-2xl bg-red-500/10 border border-red-500/25 px-3.5 py-2.5 text-xs text-red-400">
              {libError}
            </div>
          )}

          {filteredPcItems.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-8 text-center space-y-2">
              <Film className="w-7 h-7 text-zinc-400 mx-auto" />
              <div className="text-xs font-medium text-zinc-500">
                {targetPeer
                  ? "No movies/photos found in the PC's shared Cinema folders."
                  : "Waiting for your Windows PC to appear on Wi-Fi..."}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {filteredPcItems.map((item) => {
                const rawThumb =
                  targetPeer?.lanUrl && targetPeer.lanToken
                    ? `${targetPeer.lanUrl.replace(/\/$/, "")}${item.thumbPath}?token=${encodeURIComponent(targetPeer.lanToken)}`
                    : "";
                const thumbUrl = toPlayableUrl(rawThumb);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setPlayingItem(item);
                      setActiveSubId(item.subtitles[0]?.id || "");
                      setAudioTrackList([]);
                      setPlaybackRate(1);
                      setVideoError(null);
                      setPlayerTime(0);
                      setPlayerDur(0);
                    }}
                    className="beam-surface beam-stagger-card text-left group rounded-3xl overflow-hidden active:scale-[0.98] transition"
                  >
                    <div className="aspect-[16/10] relative bg-zinc-950 flex items-center justify-center overflow-hidden">
                      {thumbUrl && (
                        <img
                          src={thumbUrl}
                          alt={item.name}
                          loading="lazy"
                          className="absolute inset-0 w-full h-full object-cover"
                          onError={(e) => {
                            e.currentTarget.style.display = "none";
                          }}
                        />
                      )}
                      {item.kind === "video" ? (
                        <div className="relative z-10 w-9 h-9 rounded-full bg-black/60 backdrop-blur flex items-center justify-center text-white">
                          <Play className="w-4 h-4 fill-white ml-0.5" />
                        </div>
                      ) : item.kind === "audio" ? (
                        <Music className="relative z-10 w-6 h-6 text-violet-400" />
                      ) : !thumbUrl ? (
                        <ImageIcon className="relative z-10 w-6 h-6 text-sky-400 opacity-60" />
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
                    <div className="p-2.5 space-y-0.5">
                      <div className="text-xs font-semibold truncate">{item.name}</div>
                      <div className="text-[10px] text-zinc-500 flex items-center justify-between gap-1">
                        <span className="truncate">{item.folderName}</span>
                        <span className="shrink-0">{formatBytes(item.size)}</span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* REVERSE CAST (PLAY ON PC + REMOTE CONTROL) */}
      {subTab === "cast" && (
        <div className="space-y-4">
          <div className="beam-surface beam-stagger-card rounded-3xl p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold">Cast Video or Photo Slideshow to PC</h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Streams straight from your phone over Wi-Fi onto your Windows screen — zero permanent copy on PC.
                </p>
              </div>
              <MonitorPlay className="w-5 h-5 text-emerald-500 shrink-0" />
            </div>

            <button
              type="button"
              disabled={!targetPeer || castingBusy}
              onClick={() => void handlePickAndCast()}
              className="w-full flex items-center justify-center gap-2 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 py-3 text-xs font-semibold disabled:opacity-45 active:scale-[0.98] transition"
            >
              <Cast className="w-4 h-4" />
              <span>
                {castingBusy ? "Starting Cast..." : "Pick Video / Photos & Play on PC"}
              </span>
            </button>

            {pickedCastItems.length > 0 && !castState?.active && targetPeer && (
              <button
                type="button"
                onClick={() => void startCastToPc(pickedCastItems)}
                className="w-full rounded-2xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-500 py-2.5 text-xs font-semibold"
              >
                Replay Last Cast ({pickedCastItems[0].title})
              </button>
            )}
          </div>

          {/* Live Phone Playback Remote */}
          {castState?.active && (
            <div className="rounded-3xl border border-emerald-500/40 bg-gradient-to-br from-emerald-500/[0.12] via-white/90 to-white/80 dark:from-emerald-500/[0.14] dark:via-zinc-900/90 dark:to-zinc-950/90 backdrop-blur-xl p-5 space-y-4 shadow-xl">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-emerald-500">
                    <Sparkles className="w-3 h-3" /> Now Playing on {targetPeer?.name || "PC"}
                  </div>
                  <div className="text-sm font-bold truncate mt-0.5">{castState.title}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void sendRemoteCmd("stop")}
                  className="inline-flex items-center gap-1 rounded-xl bg-red-600 text-white px-2.5 py-1.5 text-[11px] font-semibold shrink-0"
                >
                  <Square className="w-3 h-3 fill-white" /> Stop
                </button>
              </div>

              {castState.mode === "video" && (
                <div className="space-y-1.5">
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, castState.duration || 100)}
                    value={Math.min(castState.currentTime, Math.max(1, castState.duration || 100))}
                    onChange={(e) => void sendRemoteCmd("seek", Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                  <div className="flex justify-between text-[10px] text-zinc-500 font-mono">
                    <span>{fmtTime(castState.currentTime)}</span>
                    <span>{fmtTime(castState.duration)}</span>
                  </div>
                </div>
              )}

              {/* Transport Controls */}
              <div className="flex items-center justify-center gap-3">
                {castState.items.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => void sendRemoteCmd("prev")}
                    className="p-3 rounded-2xl bg-zinc-200/80 dark:bg-zinc-800"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void sendRemoteCmd("skip", -10)}
                    className="p-3 rounded-2xl bg-zinc-200/80 dark:bg-zinc-800 inline-flex items-center gap-1 text-xs font-semibold"
                  >
                    <RotateCcw className="w-4 h-4" /> 10s
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void sendRemoteCmd("toggle")}
                  className="w-14 h-14 rounded-full bg-emerald-500 text-zinc-950 flex items-center justify-center shadow-lg active:scale-95 transition"
                >
                  {castState.playing ? (
                    <Pause className="w-6 h-6 fill-zinc-950" />
                  ) : (
                    <Play className="w-6 h-6 fill-zinc-950 ml-0.5" />
                  )}
                </button>

                {castState.items.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => void sendRemoteCmd("next")}
                    className="p-3 rounded-2xl bg-zinc-200/80 dark:bg-zinc-800"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void sendRemoteCmd("skip", 10)}
                    className="p-3 rounded-2xl bg-zinc-200/80 dark:bg-zinc-800 inline-flex items-center gap-1 text-xs font-semibold"
                  >
                    10s <RotateCw className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Volume + Fullscreen */}
              <div className="flex items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => void sendRemoteCmd("mute", !castState.muted)}
                  className="p-2 rounded-xl bg-zinc-200/80 dark:bg-zinc-800 shrink-0"
                >
                  {castState.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={castState.muted ? 0 : castState.volume}
                  onChange={(e) => void sendRemoteCmd("volume", Number(e.target.value))}
                  className="flex-1 accent-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => void sendRemoteCmd("fullscreen", !castState.fullscreen)}
                  className="inline-flex items-center gap-1 rounded-xl bg-zinc-200/80 dark:bg-zinc-800 px-3 py-2 text-xs font-semibold shrink-0"
                >
                  {castState.fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                  <span>TV Full</span>
                </button>
              </div>
            </div>
          )}

          {/* One-Tap Cast from Recent Beam Transfers */}
          {recentLocalMedia.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 px-1">
                Quick Cast Recent Phone Media
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {recentLocalMedia.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={!targetPeer}
                    onClick={() => void handleQuickCastHistory(item)}
                    className="text-left rounded-2xl border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-zinc-900/65 p-3 flex items-center justify-between gap-2.5 disabled:opacity-45"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{item.fileName}</div>
                      <div className="text-[10px] text-zinc-500">{formatBytes(item.fileSize)}</div>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-xl bg-emerald-500/15 text-emerald-500 px-2.5 py-1 text-[10px] font-semibold shrink-0">
                      <Cast className="w-3 h-3" /> Play
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Fullscreen In-App Zero-Copy Cinema Player (Portaled above Bottom Pill Navbar) */}
      {playingItem &&
        activeStreamUrl &&
        createPortal(
          <div className="fixed inset-0 z-[120] bg-black flex flex-col justify-between">
            <div className="p-3 sm:p-4 safe-top flex items-center justify-between gap-2 bg-gradient-to-b from-black/90 to-transparent text-white">
              <div className="min-w-0">
                <div className="text-sm font-semibold truncate">{playingItem.name}</div>
                <div className="text-[10px] text-emerald-400">
                  Streaming from {targetPeer?.name} SSD &bull; Zero storage used
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    void openExternalMediaStream({
                      url: activeStreamUrl,
                      title: playingItem.name,
                      mimeType: playingItem.mimeType,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-xl bg-white/15 px-2.5 py-1.5 text-[11px] font-semibold"
                  title="Stream in VLC / MX Player (great for AC3/DTS MKV audio tracks)"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> VLC/MX
                </button>
                <button
                  type="button"
                  onClick={() => setPlayingItem(null)}
                  className="p-2 rounded-full bg-white/15"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 flex items-center justify-center px-2 relative">
              {playingItem.kind === "video" ? (
                videoError ? (
                  <div className="max-w-xs text-center space-y-3 p-5 rounded-3xl bg-zinc-900/90 border border-white/10 text-white">
                    <Film className="w-8 h-8 text-emerald-400 mx-auto" />
                    <div className="text-xs font-semibold">{videoError}</div>
                    <button
                      type="button"
                      onClick={() =>
                        void openExternalMediaStream({
                          url: activeStreamUrl,
                          title: playingItem.name,
                          mimeType: playingItem.mimeType,
                        })
                      }
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-2xl bg-emerald-500 text-zinc-950 py-2.5 px-4 text-xs font-bold"
                    >
                      <ExternalLink className="w-4 h-4" /> Open in VLC / MX Player
                    </button>
                  </div>
                ) : (
                  <video
                    ref={videoRef}
                    key={playingItem.id}
                    src={toPlayableUrl(activeStreamUrl)}
                    autoPlay
                    playsInline
                    crossOrigin="anonymous"
                    onLoadedMetadata={(e) => {
                      setVideoError(null);
                      const vid = e.currentTarget as HTMLVideoElement & {
                        audioTracks?: ArrayLike<{ enabled: boolean; label?: string; language?: string }>;
                      };
                      setPlayerDur(Number.isFinite(vid.duration) ? vid.duration : 0);
                      vid.playbackRate = playbackRate;
                      const tracks = vid.audioTracks;
                      if (tracks && tracks.length > 0) {
                        const parsed: { index: number; label: string }[] = [];
                        for (let i = 0; i < tracks.length; i += 1) {
                          parsed.push({
                            index: i,
                            label: tracks[i].label || tracks[i].language || `Track ${i + 1}`,
                          });
                        }
                        setAudioTrackList(parsed);
                      }
                    }}
                    onError={() =>
                      setVideoError(
                        `This ${playingItem.ext} video/audio codec isn't supported inside the built-in player. Stream it cleanly with VLC or MX Player!`
                      )
                    }
                    onTimeUpdate={(e) => setPlayerTime(e.currentTarget.currentTime)}
                    onPlay={() => setPlayerPaused(false)}
                    onPause={() => setPlayerPaused(true)}
                    className="max-h-full max-w-full rounded-xl"
                  >
                    {playingItem.subtitles.map((sub) =>
                      sub.id === activeSubId && targetPeer?.lanUrl && targetPeer.lanToken ? (
                        <track
                          key={sub.id}
                          kind="subtitles"
                          label={sub.label}
                          srcLang={sub.lang}
                          src={toPlayableUrl(
                            `${targetPeer.lanUrl.replace(/\/$/, "")}${sub.subPath}?token=${encodeURIComponent(targetPeer.lanToken)}`
                          )}
                          default
                        />
                      ) : null
                    )}
                  </video>
                )
              ) : playingItem.kind === "audio" ? (
                <audio
                  key={playingItem.id}
                  src={toPlayableUrl(activeStreamUrl)}
                  controls
                  autoPlay
                  className="w-full max-w-md"
                />
              ) : (
                <img
                  key={playingItem.id}
                  src={toPlayableUrl(activeStreamUrl)}
                  alt={playingItem.name}
                  className="max-h-full max-w-full object-contain rounded-xl"
                />
              )}
            </div>

            {playingItem.kind === "video" && !videoError && (
              <div className="p-4 pb-6 safe-bottom bg-gradient-to-t from-black/95 via-black/85 to-transparent text-white space-y-2.5">
                <div className="space-y-1">
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, playerDur)}
                    value={Math.min(playerTime, Math.max(1, playerDur))}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setPlayerTime(next);
                      if (videoRef.current) videoRef.current.currentTime = next;
                    }}
                    className="w-full accent-emerald-500"
                  />
                  <div className="flex justify-between text-[10px] text-zinc-400 font-mono">
                    <span>{fmtTime(playerTime)}</span>
                    <span>{fmtTime(playerDur)}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (videoRef.current) {
                          videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 10);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-white/10 text-xs font-semibold"
                    >
                      -10s
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const v = videoRef.current;
                        if (!v) return;
                        if (v.paused) void v.play();
                        else v.pause();
                      }}
                      className="w-10 h-10 rounded-full bg-emerald-500 text-zinc-950 flex items-center justify-center"
                    >
                      {playerPaused ? <Play className="w-4 h-4 fill-zinc-950 ml-0.5" /> : <Pause className="w-4 h-4 fill-zinc-950" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (videoRef.current) {
                          videoRef.current.currentTime += 10;
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-white/10 text-xs font-semibold"
                    >
                      +10s
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <select
                      value={playbackRate}
                      onChange={(e) => {
                        const r = Number(e.target.value);
                        setPlaybackRate(r);
                        if (videoRef.current) videoRef.current.playbackRate = r;
                      }}
                      className="rounded-xl bg-zinc-900 border border-white/15 px-2 py-1 text-white"
                    >
                      {[0.75, 1, 1.25, 1.5, 2].map((r) => (
                        <option key={r} value={r}>
                          {r}x
                        </option>
                      ))}
                    </select>

                    {playingItem.subtitles.length > 0 && (
                      <select
                        value={activeSubId}
                        onChange={(e) => setActiveSubId(e.target.value)}
                        className="rounded-xl bg-zinc-900 border border-white/15 px-2 py-1 text-white max-w-[130px]"
                      >
                        <option value="">CC: Off</option>
                        {playingItem.subtitles.map((s) => (
                          <option key={s.id} value={s.id}>
                            CC: {s.label}
                          </option>
                        ))}
                      </select>
                    )}

                    {audioTrackList.length > 1 && (
                      <select
                        value={activeAudioIdx}
                        onChange={(e) => {
                          const idx = Number(e.target.value);
                          setActiveAudioIdx(idx);
                          const vid = videoRef.current as (HTMLVideoElement & {
                            audioTracks?: ArrayLike<{ enabled: boolean }>;
                          }) | null;
                          if (vid?.audioTracks) {
                            for (let i = 0; i < vid.audioTracks.length; i += 1) {
                              vid.audioTracks[i].enabled = i === idx;
                            }
                          }
                        }}
                        className="rounded-xl bg-zinc-900 border border-white/15 px-2 py-1 text-white"
                      >
                        {audioTrackList.map((t) => (
                          <option key={t.index} value={t.index}>
                            Audio: {t.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
