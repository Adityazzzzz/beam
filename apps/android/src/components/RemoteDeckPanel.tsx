import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import gsap from "gsap";
import type { PeerDevice } from "../lib/beamCore";
import { saveNativeBase64File, sendNativeDeckUdp } from "../lib/nativeBridge";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Command,
  CornerDownLeft,
  Delete,
  Download,
  Gamepad2,
  Keyboard,
  Laptop,
  Lock,
  Maximize2,
  Monitor,
  MousePointerClick,
  Pause,
  Play,
  Presentation,
  RefreshCw,
  Send,
  SkipBack,
  SkipForward,
  Terminal,
  Volume1,
  Volume2,
  VolumeX,
  X,
  Zap,
  Moon,
} from "lucide-react";

interface DeckMacroTile {
  id: string;
  label: string;
  kind: "app" | "script" | "hotkey";
  command: string;
  color?: string;
}

interface RemoteDeckPanelProps {
  peers: PeerDevice[];
}

function getHostFromLanUrl(lanUrl?: string): string {
  if (!lanUrl) return "";
  try {
    return new URL(lanUrl).hostname;
  } catch {
    return "";
  }
}

export function RemoteDeckPanel({ peers }: RemoteDeckPanelProps) {
  const lanPeers = useMemo(() => peers.filter((p) => Boolean(p.lanUrl && p.lanToken)), [peers]);
  const [selectedPeerId, setSelectedPeerId] = useState("");
  const targetPeer = useMemo(
    () => lanPeers.find((p) => p.deviceId === selectedPeerId) || lanPeers[0] || null,
    [lanPeers, selectedPeerId]
  );

  const [subTab, setSubTab] = useState<"trackpad" | "media" | "macros">("trackpad");
  const [sensitivity, setSensitivity] = useState(1.85);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [textDraft, setTextDraft] = useState("");
  const [macros, setMacros] = useState<DeckMacroTile[]>([]);
  const [deckEnabled, setDeckEnabled] = useState(true);
  const [loadingMacros, setLoadingMacros] = useState(false);
  const [confirmSleep, setConfirmSleep] = useState(false);
  const [shotLoading, setShotLoading] = useState(false);
  const [shotPreview, setShotPreview] = useState<{ dataUrl: string; savedPath?: string } | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // Trackpad touch gesture refs
  const touchStateRef = useRef<{
    fingers: number;
    lastX: number;
    lastY: number;
    startX: number;
    startY: number;
    startTime: number;
    lastDist: number;
    moved: boolean;
    dragging: boolean;
    lastTapAt: number;
  }>({
    fingers: 0,
    lastX: 0,
    lastY: 0,
    startX: 0,
    startY: 0,
    startTime: 0,
    lastDist: 0,
    moved: false,
    dragging: false,
    lastTapAt: 0,
  });

  const scrollRailLastYRef = useRef<number | null>(null);
  const trackpadRef = useRef<HTMLDivElement | null>(null);
  const [touchSpot, setTouchSpot] = useState<{ x: number; y: number; active: boolean }>({
    x: 50,
    y: 50,
    active: false,
  });

  const updateTouchSpot = (clientX: number, clientY: number, active: boolean) => {
    const rect = trackpadRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    setTouchSpot({
      x: Math.max(8, Math.min(92, ((clientX - rect.left) / rect.width) * 100)),
      y: Math.max(8, Math.min(92, ((clientY - rect.top) / rect.height) * 100)),
      active,
    });
  };

  const pcHost = useMemo(() => getHostFromLanUrl(targetPeer?.lanUrl), [targetPeer?.lanUrl]);

  const buzz = (ms = 8) => {
    try {
      navigator.vibrate?.(ms);
    } catch {}
  };

  const flashNote = (msg: string) => {
    setStatusNote(msg);
    window.setTimeout(() => setStatusNote(null), 2000);
  };

  const sendUdp = useCallback(
    (payload: Record<string, unknown>) => {
      if (!pcHost || !targetPeer?.lanToken) return;
      sendNativeDeckUdp(pcHost, {
        magic: "BEAM_DECK_V1",
        token: targetPeer.lanToken,
        ...payload,
      });
    },
    [pcHost, targetPeer?.lanToken]
  );

  const sendHttpAction = useCallback(
    async (payload: Record<string, unknown>) => {
      if (!targetPeer?.lanUrl || !targetPeer.lanToken) return;
      const base = targetPeer.lanUrl.replace(/\/$/, "");
      try {
        await fetch(`${base}/beam-deck/action`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: targetPeer.lanToken, ...payload }),
        });
      } catch {}
    },
    [targetPeer]
  );

  const fetchMacros = useCallback(async () => {
    if (!targetPeer?.lanUrl || !targetPeer.lanToken) {
      setMacros([]);
      return;
    }
    setLoadingMacros(true);
    try {
      const base = targetPeer.lanUrl.replace(/\/$/, "");
      const res = await fetch(
        `${base}/beam-deck/macros?token=${encodeURIComponent(targetPeer.lanToken)}`
      );
      if (!res.ok) return;
      const json = (await res.json()) as {
        ok?: boolean;
        enabled?: boolean;
        macros?: DeckMacroTile[];
      };
      if (typeof json.enabled === "boolean") setDeckEnabled(json.enabled);
      if (Array.isArray(json.macros)) setMacros(json.macros);
    } catch {} finally {
      setLoadingMacros(false);
    }
  }, [targetPeer]);

  useEffect(() => {
    void fetchMacros();
  }, [fetchMacros]);

  const handleCaptureScreenshot = async () => {
    if (!targetPeer?.lanUrl || !targetPeer.lanToken || shotLoading) return;
    setShotLoading(true);
    buzz(14);
    try {
      const base = targetPeer.lanUrl.replace(/\/$/, "");
      const res = await fetch(
        `${base}/beam-deck/screenshot?token=${encodeURIComponent(targetPeer.lanToken)}`
      );
      if (!res.ok) throw new Error("Failed");
      const blob = await res.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Read error"));
        reader.readAsDataURL(blob);
      });
      setShotPreview({ dataUrl });
    } catch {
      flashNote("Screenshot capture failed on PC");
    } finally {
      setShotLoading(false);
    }
  };

  const handleSaveScreenshotToPhone = async () => {
    if (!shotPreview?.dataUrl) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const res = await saveNativeBase64File({
      fileName: `beam-pc-shot-${stamp}.png`,
      mimeType: "image/png",
      base64: shotPreview.dataUrl,
    });
    if (res.ok) {
      setShotPreview((prev) => (prev ? { ...prev, savedPath: res.savedPath || "Downloads/Beam" } : null));
      flashNote("Saved screenshot to Downloads/Beam");
    }
  };

  const handleSendText = async () => {
    if (!textDraft) return;
    const toSend = textDraft;
    setTextDraft("");
    buzz(8);
    await sendHttpAction({ type: "text", text: toSend });
  };

  const dist2 = (t1: React.Touch, t2: React.Touch) =>
    Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);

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
            { y: 0, opacity: 1, duration: 0.34, stagger: 0.038, ease: "power3.out", clearProps: "transform,opacity" }
          );
        }
      }}
      className="space-y-3.5"
    >
      {/* Header + Target PC Strip */}
      <div className="beam-surface-glow beam-stagger-card rounded-3xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
              <Gamepad2 className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-bold leading-tight">Remote Deck</div>
              <div className="text-[11px] text-emerald-500 font-medium">
                {targetPeer ? `~5ms Wi-Fi UDP • ${targetPeer.name}` : "Waiting for PC on Wi-Fi"}
              </div>
            </div>
          </div>

          <div className="inline-flex rounded-2xl bg-zinc-200/70 dark:bg-zinc-950 p-1 gap-1">
            {(
              [
                { id: "trackpad", label: "Trackpad" },
                { id: "media", label: "Media & PPT" },
                { id: "macros", label: "Macros" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubTab(item.id)}
                className={`rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  subTab === item.id
                    ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-sm"
                    : "text-zinc-500"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {lanPeers.length > 1 && (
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
        )}

        {!deckEnabled && (
          <div className="rounded-2xl bg-red-500/10 border border-red-500/25 px-3 py-2 text-[11px] text-red-400">
            Remote control is paused on your PC. Click <strong>Receiver Active</strong> in Beam Desktop &rarr; Remote tab.
          </div>
        )}
      </div>

      {statusNote && (
        <div className="rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 px-3 py-2 text-xs font-medium text-center">
          {statusNote}
        </div>
      )}

      {/* TRACKPAD & KEYBOARD TAB */}
      {subTab === "trackpad" && (
        <div className="space-y-3">
          {/* Speed + Quick Toolbar */}
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2 text-[11px] text-zinc-500">
              <span>Speed</span>
              <input
                type="range"
                min={0.8}
                max={3.5}
                step={0.15}
                value={sensitivity}
                onChange={(e) => setSensitivity(Number(e.target.value))}
                className="w-24 accent-emerald-500"
              />
              <span className="font-mono text-[10px]">{sensitivity.toFixed(1)}x</span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCaptureScreenshot()}
                disabled={!targetPeer || shotLoading}
                className="inline-flex items-center gap-1 rounded-xl border border-zinc-200 dark:border-white/10 bg-white/80 dark:bg-zinc-900/80 px-2.5 py-1.5 text-[11px] font-semibold disabled:opacity-45"
              >
                <Camera className={`w-3.5 h-3.5 text-emerald-500 ${shotLoading ? "animate-pulse" : ""}`} />
                <span>{shotLoading ? "..." : "Shot"}</span>
              </button>
              <button
                type="button"
                onClick={() => setKeyboardOpen((k) => !k)}
                className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  keyboardOpen
                    ? "bg-emerald-500 text-zinc-950"
                    : "border border-zinc-200 dark:border-white/10 bg-white/80 dark:bg-zinc-900/80"
                }`}
              >
                <Keyboard className="w-3.5 h-3.5" />
                <span>Keys</span>
              </button>
            </div>
          </div>

          {/* Wireless Keyboard Bar (Expandable) */}
          {keyboardOpen && (
            <div className="rounded-3xl border border-zinc-200/90 dark:border-white/10 bg-white/90 dark:bg-zinc-900/85 backdrop-blur-xl p-3 space-y-2.5">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={textDraft}
                  onChange={(e) => setTextDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleSendText().then(() => sendHttpAction({ type: "key", key: "enter" }));
                    }
                  }}
                  placeholder="Type text & press Enter to beam onto PC..."
                  className="flex-1 rounded-2xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2 text-xs outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleSendText()}
                  className="p-2.5 rounded-2xl bg-emerald-500 text-zinc-950"
                  title="Send text"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5 text-[11px]">
                {[
                  { label: "Backspace", action: { type: "key", key: "backspace" }, icon: Delete },
                  { label: "Enter", action: { type: "key", key: "enter" }, icon: CornerDownLeft },
                  { label: "Esc", action: { type: "key", key: "esc" } },
                  { label: "Tab", action: { type: "key", key: "tab" } },
                  { label: "Alt+Tab", action: { type: "hotkey", combo: "Alt+Tab" } },
                  { label: "Win+D", action: { type: "hotkey", combo: "Win+D" } },
                  { label: "Copy", action: { type: "hotkey", combo: "Ctrl+C" } },
                  { label: "Paste", action: { type: "hotkey", combo: "Ctrl+V" } },
                  { label: "Undo", action: { type: "hotkey", combo: "Ctrl+Z" } },
                  { label: "Close Tab", action: { type: "hotkey", combo: "Ctrl+W" } },
                ].map((k) => (
                  <button
                    key={k.label}
                    type="button"
                    onClick={() => {
                      buzz(6);
                      void sendHttpAction(k.action);
                    }}
                    className="inline-flex items-center gap-1 rounded-xl bg-zinc-100 dark:bg-zinc-800 px-2.5 py-1.5 font-semibold active:scale-95"
                  >
                    {k.icon && <k.icon className="w-3 h-3" />}
                    <span>{k.label}</span>
                  </button>
                ))}
              </div>

              {/* Compact Arrow Pad */}
              <div className="flex items-center justify-center gap-1.5 pt-0.5">
                {[
                  { key: "left", Icon: ArrowLeft },
                  { key: "up", Icon: ArrowUp },
                  { key: "down", Icon: ArrowDown },
                  { key: "right", Icon: ArrowRight },
                ].map(({ key, Icon }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      buzz(6);
                      void sendHttpAction({ type: "key", key });
                    }}
                    className="flex-1 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center active:scale-95"
                  >
                    <Icon className="w-4 h-4" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Glass Precision Trackpad + Right-Edge Scroll Rail */}
          <div className="flex gap-2">
            <div
              ref={trackpadRef}
              onTouchStart={(e) => {
                const ts = touchStateRef.current;
                const now = Date.now();
                ts.fingers = e.touches.length;
                ts.moved = false;
                ts.startTime = now;
                if (e.touches[0]) updateTouchSpot(e.touches[0].clientX, e.touches[0].clientY, true);
                if (e.touches.length === 1) {
                  const t = e.touches[0];
                  ts.lastX = t.clientX;
                  ts.lastY = t.clientY;
                  ts.startX = t.clientX;
                  ts.startY = t.clientY;
                  if (now - ts.lastTapAt < 250) {
                    ts.dragging = true;
                    sendUdp({ type: "mouse", button: "left", down: true });
                    buzz(10);
                  }
                } else if (e.touches.length >= 2) {
                  const t1 = e.touches[0];
                  const t2 = e.touches[1];
                  ts.lastX = (t1.clientX + t2.clientX) * 0.5;
                  ts.lastY = (t1.clientY + t2.clientY) * 0.5;
                  ts.startX = ts.lastX;
                  ts.startY = ts.lastY;
                  ts.lastDist = dist2(t1, t2);
                }
              }}
              onTouchMove={(e) => {
                const ts = touchStateRef.current;
                if (e.touches[0]) updateTouchSpot(e.touches[0].clientX, e.touches[0].clientY, true);
                if (e.touches.length === 1 && ts.fingers === 1) {
                  const t = e.touches[0];
                  const rawDx = t.clientX - ts.lastX;
                  const rawDy = t.clientY - ts.lastY;
                  ts.lastX = t.clientX;
                  ts.lastY = t.clientY;
                  if (Math.hypot(t.clientX - ts.startX, t.clientY - ts.startY) > 6) {
                    ts.moved = true;
                  }
                  // Smooth acceleration curve
                  const spd = Math.hypot(rawDx, rawDy);
                  const boost = spd > 14 ? 1.45 : spd > 5 ? 1.15 : 0.9;
                  sendUdp({
                    type: "move",
                    dx: rawDx * sensitivity * boost,
                    dy: rawDy * sensitivity * boost,
                  });
                } else if (e.touches.length >= 2) {
                  const t1 = e.touches[0];
                  const t2 = e.touches[1];
                  const mx = (t1.clientX + t2.clientX) * 0.5;
                  const my = (t1.clientY + t2.clientY) * 0.5;
                  const d = dist2(t1, t2);
                  const distDelta = d - ts.lastDist;
                  const dy = my - ts.lastY;
                  const dx = mx - ts.lastX;
                  ts.lastX = mx;
                  ts.lastY = my;
                  ts.lastDist = d;
                  if (Math.hypot(mx - ts.startX, my - ts.startY) > 8 || Math.abs(distDelta) > 6) {
                    ts.moved = true;
                  }
                  if (Math.abs(distDelta) > Math.abs(dy) * 1.1 && Math.abs(distDelta) > 3) {
                    sendUdp({ type: "pinch", delta: distDelta * 4.2 });
                  } else if (Math.abs(dy) > 1.2 || Math.abs(dx) > 2) {
                    sendUdp({ type: "scroll", dx: dx * 3.2, dy: dy * 4.5 });
                  }
                }
              }}
              onTouchEnd={(e) => {
                const ts = touchStateRef.current;
                const elapsed = Date.now() - ts.startTime;
                if (e.touches.length === 0) setTouchSpot((prev) => ({ ...prev, active: false }));
                if (ts.dragging && e.touches.length === 0) {
                  ts.dragging = false;
                  sendUdp({ type: "mouse", button: "left", down: false });
                  return;
                }
                if (!ts.moved && elapsed < 240 && e.touches.length === 0) {
                  if (ts.fingers >= 2) {
                    buzz(12);
                    sendUdp({ type: "click", button: "right" });
                  } else {
                    buzz(6);
                    ts.lastTapAt = Date.now();
                    sendUdp({ type: "click", button: "left" });
                  }
                }
                ts.fingers = e.touches.length;
              }}
              style={{ touchAction: "none" }}
              className="beam-surface beam-trackpad-grid beam-stagger-card flex-1 h-64 sm:h-72 rounded-3xl relative overflow-hidden flex flex-col items-center justify-center p-4 text-center select-none"
            >
              <div
                aria-hidden
                className="pointer-events-none absolute w-40 h-40 -translate-x-1/2 -translate-y-1/2 rounded-full bg-emerald-400/20 blur-2xl transition-opacity duration-200"
                style={{
                  left: `${touchSpot.x}%`,
                  top: `${touchSpot.y}%`,
                  opacity: touchSpot.active ? 1 : 0,
                }}
              />
              <MousePointerClick className="w-6 h-6 text-emerald-500/60 mb-1.5 relative z-10" />
              <div className="text-xs font-semibold text-zinc-600 dark:text-zinc-300 relative z-10">
                Precision Wi-Fi Trackpad
              </div>
              <div className="text-[10px] text-zinc-500 mt-1 max-w-[210px] leading-relaxed relative z-10">
                1-finger move &amp; tap &bull; 2-finger scroll, pinch-zoom &amp; right-tap
              </div>
            </div>

            {/* Right-Thumb Vertical Scroll Rail */}
            <div
              onTouchStart={(e) => {
                if (e.touches[0]) scrollRailLastYRef.current = e.touches[0].clientY;
              }}
              onTouchMove={(e) => {
                const t = e.touches[0];
                if (!t || scrollRailLastYRef.current === null) return;
                const dy = t.clientY - scrollRailLastYRef.current;
                scrollRailLastYRef.current = t.clientY;
                sendUdp({ type: "scroll", dx: 0, dy: -dy * 5.2 });
              }}
              onTouchEnd={() => {
                scrollRailLastYRef.current = null;
              }}
              style={{ touchAction: "none" }}
              className="beam-surface beam-stagger-card w-11 h-64 sm:h-72 rounded-3xl flex flex-col items-center justify-between py-4 text-zinc-400 select-none"
              title="One-thumb scroll rail"
            >
              <ArrowUp className="w-3.5 h-3.5" />
              <span className="text-[9px] font-bold tracking-widest uppercase [writing-mode:vertical-rl]">
                Scroll
              </span>
              <ArrowDown className="w-3.5 h-3.5" />
            </div>
          </div>

          {/* Left / Middle / Right Click Bar */}
          <div className="grid grid-cols-5 gap-2">
            <button
              type="button"
              onClick={() => {
                buzz(8);
                sendUdp({ type: "click", button: "left" });
              }}
              className="beam-surface col-span-2 py-3.5 rounded-2xl text-xs font-semibold active:scale-95 transition"
            >
              Left Click
            </button>
            <button
              type="button"
              onClick={() => {
                buzz(8);
                sendUdp({ type: "click", button: "dbl" });
              }}
              className="beam-surface col-span-1 py-3.5 rounded-2xl text-[11px] font-semibold active:scale-95 transition"
            >
              2x
            </button>
            <button
              type="button"
              onClick={() => {
                buzz(10);
                sendUdp({ type: "click", button: "right" });
              }}
              className="beam-surface col-span-2 py-3.5 rounded-2xl text-xs font-semibold active:scale-95 transition"
            >
              Right Click
            </button>
          </div>
        </div>
      )}

      {/* MEDIA & PPT CLICKER TAB */}
      {subTab === "media" && (
        <div className="space-y-3.5">
          {/* Spotify / YouTube / VLC Media Deck */}
          <div className="beam-surface beam-stagger-card rounded-3xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                Spotify / YouTube / VLC Media Deck
              </div>
              <button
                type="button"
                onClick={() => {
                  buzz(8);
                  void sendHttpAction({ type: "key", key: "f" });
                }}
                className="inline-flex items-center gap-1 rounded-xl bg-zinc-100 dark:bg-zinc-800 px-2.5 py-1 text-[11px] font-semibold"
              >
                <Maximize2 className="w-3 h-3" /> Fullscreen
              </button>
            </div>

            <div className="flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={() => {
                  buzz(10);
                  void sendHttpAction({ type: "key", key: "prev_track" });
                }}
                className="p-4 rounded-2xl bg-zinc-100 dark:bg-zinc-800 active:scale-90 transition"
              >
                <SkipBack className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  buzz(14);
                  void sendHttpAction({ type: "key", key: "play_pause" });
                }}
                className="w-16 h-16 rounded-full bg-emerald-500 text-zinc-950 flex items-center justify-center shadow-lg active:scale-90 transition"
              >
                <Play className="w-6 h-6 fill-zinc-950 ml-0.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  buzz(10);
                  void sendHttpAction({ type: "key", key: "next_track" });
                }}
                className="p-4 rounded-2xl bg-zinc-100 dark:bg-zinc-800 active:scale-90 transition"
              >
                <SkipForward className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  buzz(8);
                  void sendHttpAction({ type: "key", key: "vol_down" });
                }}
                className="py-3 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center gap-1.5 text-xs font-semibold active:scale-95"
              >
                <Volume1 className="w-4 h-4" /> Vol -
              </button>
              <button
                type="button"
                onClick={() => {
                  buzz(10);
                  void sendHttpAction({ type: "key", key: "vol_mute" });
                }}
                className="py-3 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center gap-1.5 text-xs font-semibold active:scale-95"
              >
                <VolumeX className="w-4 h-4" /> Mute
              </button>
              <button
                type="button"
                onClick={() => {
                  buzz(8);
                  void sendHttpAction({ type: "key", key: "vol_up" });
                }}
                className="py-3 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center gap-1.5 text-xs font-semibold active:scale-95"
              >
                <Volume2 className="w-4 h-4" /> Vol +
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => void sendHttpAction({ type: "key", key: "left" })}
                className="py-2 rounded-xl border border-zinc-200 dark:border-white/10 font-semibold"
              >
                &larr; Rewind
              </button>
              <button
                type="button"
                onClick={() => void sendHttpAction({ type: "key", key: "space" })}
                className="py-2 rounded-xl border border-zinc-200 dark:border-white/10 font-semibold"
              >
                Space
              </button>
              <button
                type="button"
                onClick={() => void sendHttpAction({ type: "key", key: "right" })}
                className="py-2 rounded-xl border border-zinc-200 dark:border-white/10 font-semibold"
              >
                Forward &rarr;
              </button>
            </div>
          </div>

          {/* PPT Presentation Slide Clicker */}
          <div className="beam-surface beam-stagger-card rounded-3xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-500">
                <Presentation className="w-3.5 h-3.5 text-emerald-500" />
                <span>Presentation Slide Clicker</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void sendHttpAction({ type: "key", key: "f5" })}
                  className="rounded-xl bg-emerald-500/15 text-emerald-500 px-2.5 py-1 text-[11px] font-bold"
                >
                  Start (F5)
                </button>
                <button
                  type="button"
                  onClick={() => void sendHttpAction({ type: "key", key: "esc" })}
                  className="rounded-xl bg-zinc-100 dark:bg-zinc-800 px-2.5 py-1 text-[11px] font-semibold"
                >
                  End
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  buzz(10);
                  void sendHttpAction({ type: "key", key: "left" });
                }}
                className="py-5 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex flex-col items-center justify-center gap-1 text-xs font-semibold active:scale-95 transition"
              >
                <ArrowLeft className="w-5 h-5" />
                <span>Prev</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  buzz(14);
                  void sendHttpAction({ type: "key", key: "right" });
                }}
                className="col-span-2 py-5 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 flex flex-col items-center justify-center gap-1 text-sm font-bold shadow-md active:scale-95 transition"
              >
                <ArrowRight className="w-5 h-5" />
                <span>Next Slide</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                buzz(8);
                void sendHttpAction({ type: "key", key: "b" });
              }}
              className="w-full py-2 rounded-xl border border-zinc-200 dark:border-white/10 text-[11px] font-medium text-zinc-500"
            >
              Toggle Black Screen (B)
            </button>
          </div>
        </div>
      )}

      {/* MACROS, SCREENSHOT & POWER TAB */}
      {subTab === "macros" && (
        <div className="space-y-4">
          {/* Quick System Actions */}
          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              disabled={!targetPeer || shotLoading}
              onClick={() => void handleCaptureScreenshot()}
              className="rounded-3xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 flex flex-col items-center justify-center gap-1.5 text-center disabled:opacity-45 active:scale-95 transition"
            >
              <Camera className={`w-5 h-5 text-emerald-500 ${shotLoading ? "animate-pulse" : ""}`} />
              <span className="text-[11px] font-bold text-emerald-500">
                {shotLoading ? "Capturing..." : "Screenshot"}
              </span>
            </button>

            <button
              type="button"
              disabled={!targetPeer}
              onClick={() => {
                buzz(18);
                void sendHttpAction({ type: "power", mode: "lock" });
                flashNote("PC Locked");
              }}
              className="beam-surface beam-stagger-card rounded-3xl p-3.5 flex flex-col items-center justify-center gap-1.5 text-center disabled:opacity-45 active:scale-95 transition"
            >
              <Lock className="w-5 h-5 text-sky-500" />
              <span className="text-[11px] font-bold">Lock PC</span>
            </button>

            {confirmSleep ? (
              <button
                type="button"
                onClick={() => {
                  setConfirmSleep(false);
                  buzz(20);
                  void sendHttpAction({ type: "power", mode: "sleep" });
                  flashNote("Sleep command sent");
                }}
                className="beam-stagger-card rounded-3xl bg-red-600 text-white p-3.5 flex flex-col items-center justify-center gap-1.5 text-center active:scale-95 transition"
              >
                <Moon className="w-5 h-5" />
                <span className="text-[11px] font-bold">Tap to Sleep!</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!targetPeer}
                onClick={() => {
                  setConfirmSleep(true);
                  window.setTimeout(() => setConfirmSleep(false), 3500);
                }}
                className="beam-surface beam-stagger-card rounded-3xl p-3.5 flex flex-col items-center justify-center gap-1.5 text-center disabled:opacity-45 active:scale-95 transition"
              >
                <Moon className="w-5 h-5 text-violet-500" />
                <span className="text-[11px] font-bold">Sleep PC</span>
              </button>
            )}
          </div>

          {/* Shortcut Tiles Grid */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Custom Shortcut Tiles ({macros.length})
              </span>
              <button
                type="button"
                onClick={() => void fetchMacros()}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-500"
              >
                <RefreshCw className={`w-3 h-3 ${loadingMacros ? "animate-spin" : ""}`} /> Sync
              </button>
            </div>

            {macros.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-8 text-center text-xs text-zinc-500">
                Connect to your Windows PC to load custom app &amp; script tiles. Add new tiles from Beam Desktop &rarr; Remote tab.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {macros.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    disabled={!targetPeer}
                    onClick={() => {
                      buzz(12);
                      void sendHttpAction({ type: "macro", id: m.id });
                      flashNote(`Launched ${m.label}`);
                    }}
                    className="beam-surface beam-stagger-card text-left rounded-3xl p-4 flex flex-col justify-between gap-2.5 active:scale-95 transition disabled:opacity-45"
                  >
                    <div className="w-9 h-9 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center">
                      {m.kind === "script" ? (
                        <Terminal className="w-4 h-4 text-sky-500" />
                      ) : m.kind === "hotkey" ? (
                        <Command className="w-4 h-4 text-violet-500" />
                      ) : (
                        <Zap className="w-4 h-4 text-emerald-500" />
                      )}
                    </div>
                    <div>
                      <div className="text-xs font-bold truncate">{m.label}</div>
                      <div className="text-[10px] text-zinc-500 capitalize">{m.kind}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Fullscreen Screenshot to Phone Preview Modal */}
      {shotPreview &&
        createPortal(
          <div
            className="fixed inset-0 z-[120] bg-black/92 backdrop-blur-xl flex flex-col justify-between p-4"
            onClick={() => setShotPreview(null)}
          >
            <div className="flex items-center justify-between text-white safe-top" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Monitor className="w-4 h-4 text-emerald-400" />
                <span>Live PC Screenshot</span>
              </div>
              <button
                type="button"
                onClick={() => setShotPreview(null)}
                className="p-2 rounded-full bg-white/15"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 flex items-center justify-center my-3" onClick={(e) => e.stopPropagation()}>
              <img
                src={shotPreview.dataUrl}
                alt="PC Screenshot"
                className="max-h-[72vh] max-w-full rounded-2xl object-contain border border-white/10 shadow-2xl"
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-white safe-bottom pb-4" onClick={(e) => e.stopPropagation()}>
              <div className="text-xs text-zinc-400 truncate">
                {shotPreview.savedPath ? `Saved: ${shotPreview.savedPath}` : "Captured from Windows Display"}
              </div>
              <button
                type="button"
                onClick={() => void handleSaveScreenshotToPhone()}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-emerald-500 text-zinc-950 px-4 py-2.5 text-xs font-bold shrink-0"
              >
                <Download className="w-4 h-4" /> Save to Phone
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
