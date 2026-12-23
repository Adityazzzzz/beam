import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  BeamSignalingClient,
  formatBytes,
  formatSpeed,
  loadOrCreateDeviceProfile,
  newUuid,
  normalizeRoomCode,
  saveDeviceProfile,
  type ClipboardEntry,
  type DeviceKind,
  type LocalDeviceProfile,
  type PeerDevice,
  type TransferItem,
} from "@beam/core";
import {
  Activity,
  ArrowUpRight,
  Check,
  Clipboard,
  Copy,
  FileText,
  Film,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Laptop,
  Minus,
  Moon,
  QrCode,
  Radio,
  Send,
  Settings2,
  Shield,
  ShieldCheck,
  Smartphone,
  Sun,
  Tablet,
  Wifi,
  X,
} from "lucide-react";
import type { DesktopIncomingPrompt, LanPeerBeacon } from "./types";

type HubTab = "drop" | "clipboard" | "transfers";

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) || "";
const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || "";
const THEME_KEY = "beam_desktop_dark_v1";
const TRUST_KEY = "beam_desktop_trusted_ids_v1";

function BeamLogo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" className="shrink-0">
      <rect width="32" height="32" rx="9" fill="#09090b" className="dark:fill-white" />
      <path
        d="M9.5 22L22 9.5M22 9.5H14M22 9.5V17.5"
        stroke="#ffffff"
        className="dark:stroke-[#09090b]"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="9.5" cy="22" r="2.1" fill="#ffffff" className="dark:fill-[#09090b]" />
    </svg>
  );
}

function DeviceIcon({ kind, className = "w-5 h-5" }: { kind: DeviceKind; className?: string }) {
  switch (kind) {
    case "desktop":
      return <Laptop className={className} />;
    case "tablet":
      return <Tablet className={className} />;
    case "android":
      return <Smartphone className={className} />;
    case "web":
    default:
      return <Globe className={className} />;
  }
}

function FileTypeIcon({ name }: { name: string }) {
  const lower = name.toLowerCase();
  if (/\.(mp4|mkv|mov|avi|webm)$/.test(lower)) return <Film className="w-4 h-4 text-amber-500" />;
  if (/\.(jpg|jpeg|png|webp|gif|heic)$/.test(lower)) return <ImageIcon className="w-4 h-4 text-sky-500" />;
  return <FileText className="w-4 h-4 text-zinc-400" />;
}

export default function App() {
  const [tab, setTab] = useState<HubTab>("drop");
  const [dark, setDark] = useState<boolean>(() => {
    const saved = localStorage.getItem(THEME_KEY);
    return saved ? saved === "1" : true;
  });

  const [profile, setProfile] = useState<LocalDeviceProfile>(() =>
    loadOrCreateDeviceProfile("desktop")
  );
  const [trustedIds, setTrustedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(TRUST_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [autoAcceptPaired, setAutoAcceptPaired] = useState(true);
  const [liveClipSync, setLiveClipSync] = useState(true);
  const liveClipRef = useRef(true);
  liveClipRef.current = liveClipSync;

  const [lanInfo, setLanInfo] = useState<{
    lanUrl: string;
    lanToken: string;
    downloadsDir: string;
  } | null>(null);
  const [cloudPeers, setCloudPeers] = useState<PeerDevice[]>([]);
  const [lanPeers, setLanPeers] = useState<LanPeerBeacon[]>([]);
  const [clipboardItems, setClipboardItems] = useState<ClipboardEntry[]>([]);
  const [clipInput, setClipInput] = useState("");
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [prompts, setPrompts] = useState<DesktopIncomingPrompt[]>([]);
  const [cloudStatus, setCloudStatus] = useState<"offline" | "connecting" | "connected">("offline");

  const [showQr, setShowQr] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [roomDraft, setRoomDraft] = useState(profile.roomCode);
  const [nameDraft, setNameDraft] = useState(profile.name);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [dragPeerId, setDragPeerId] = useState<string | null>(null);

  const signalingRef = useRef<BeamSignalingClient | null>(null);

  useEffect(() => {
    localStorage.setItem(THEME_KEY, dark ? "1" : "0");
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  useEffect(() => {
    try {
      localStorage.setItem(TRUST_KEY, JSON.stringify(trustedIds));
    } catch {}
  }, [trustedIds]);

  const upsertTransfer = useCallback((item: TransferItem) => {
    setTransfers((prev) => {
      const idx = prev.findIndex((t) => t.id === item.id);
      if (idx >= 0) return prev.map((t) => (t.id === item.id ? { ...t, ...item } : t));
      return [item, ...prev].slice(0, 35);
    });
  }, []);

  useEffect(() => {
    void window.beamDesktop?.getLanInfo().then((info) => {
      if (info) setLanInfo(info);
    });
  }, []);

  useEffect(() => {
    window.beamDesktop?.updateIdentity({
      deviceId: profile.deviceId,
      name: profile.name,
      roomCode: profile.roomCode,
      autoAcceptPaired,
      trustedIds,
    });
    signalingRef.current?.updateLocalInfo(profile, lanInfo?.lanUrl, lanInfo?.lanToken);
  }, [profile, autoAcceptPaired, trustedIds, lanInfo]);

  useEffect(() => {
    const sig = new BeamSignalingClient(SUPABASE_URL, SUPABASE_KEY, profile, {
      onPeersChange: setCloudPeers,
      onClipboardItem: (entry) => {
        setClipboardItems((prev) =>
          prev.some((x) => x.id === entry.id) ? prev : [entry, ...prev].slice(0, 30)
        );
        if (liveClipRef.current) {
          window.beamDesktop?.writeClipboardText(entry.content);
        }
      },
      onClipboardHistory: setClipboardItems,
      onSignal: () => {},
      onStatusChange: setCloudStatus,
    });

    signalingRef.current = sig;
    void sig.connect();

    const offClip = window.beamDesktop?.onClipboardChanged((text) => {
      if (!liveClipRef.current) return;
      void sig.sendClipboard(text).then((entry) => {
        setClipboardItems((prev) => [entry, ...prev].slice(0, 30));
      });
    });

    const offLanPeers = window.beamDesktop?.onLanPeers(setLanPeers);
    const offProgress = window.beamDesktop?.onTransferProgress((item) => {
      upsertTransfer(item);
    });
    const offPrompt = window.beamDesktop?.onIncomingPrompt((prompt) => {
      setPrompts((prev) =>
        prev.some((p) => p.transferId === prompt.transferId) ? prev : [prompt, ...prev]
      );
    });

    return () => {
      offClip?.();
      offLanPeers?.();
      offProgress?.();
      offPrompt?.();
      sig.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mergedPeers = useMemo<PeerDevice[]>(() => {
    const map = new Map<string, PeerDevice>();
    for (const c of cloudPeers) map.set(c.deviceId, c);
    for (const l of lanPeers) {
      const existing = map.get(l.deviceId);
      const isTrusted =
        trustedIds.includes(l.deviceId) ||
        Boolean(profile.roomCode && l.roomCode && l.roomCode === profile.roomCode);
      if (existing) {
        map.set(l.deviceId, {
          ...existing,
          paired: true,
          via: "both",
          lanUrl: l.lanUrl,
          lanToken: l.lanToken,
          lastSeenAt: Math.max(existing.lastSeenAt, l.lastSeenAt),
        });
      } else {
        map.set(l.deviceId, {
          deviceId: l.deviceId,
          name: l.name,
          kind: l.kind,
          paired: isTrusted,
          online: true,
          via: "lan",
          lanUrl: l.lanUrl,
          lanToken: l.lanToken,
          lastSeenAt: l.lastSeenAt,
        });
      }
    }
    return Array.from(map.values());
  }, [cloudPeers, lanPeers, trustedIds, profile.roomCode]);

  const lanQrUrl = lanInfo ? `${lanInfo.lanUrl}/?token=${encodeURIComponent(lanInfo.lanToken)}` : "";

  useEffect(() => {
    if (!showQr || !lanQrUrl) return;
    void QRCode.toDataURL(lanQrUrl, {
      width: 220,
      margin: 2,
      color: { dark: "#09090b", light: "#ffffff" },
    }).then(setQrDataUrl);
  }, [showQr, lanQrUrl]);

  const sendPathsToPeer = async (peer: PeerDevice, paths: string[]) => {
    for (const filePath of paths) {
      if (!filePath) continue;
      if (peer.lanUrl) {
        const transferId = newUuid();
        await window.beamDesktop?.sendFileToLanUrl({
          transferId,
          filePath,
          targetLanUrl: peer.lanUrl,
          targetToken: peer.lanToken,
          peerId: peer.deviceId,
          peerName: peer.name,
        });
      } else if (signalingRef.current) {
        const hosted = await window.beamDesktop?.hostFileForDownload(filePath);
        if (hosted) {
          await signalingRef.current.sendSignal({
            type: "lan-offer",
            transferId: hosted.id,
            fromDeviceId: profile.deviceId,
            toDeviceId: peer.deviceId,
            fromName: profile.name,
            fromKind: "desktop",
            paired: true,
            fileName: hosted.fileName,
            fileSize: hosted.fileSize,
            mimeType: "application/octet-stream",
            lanDownloadUrl: hosted.lanDownloadUrl,
          });
        }
      }
    }
  };

  const handlePickAndSend = async (peer: PeerDevice) => {
    const paths = await window.beamDesktop?.pickFiles();
    if (!paths || paths.length === 0) return;
    await sendPathsToPeer(peer, paths);
  };

  const handleSendClipboard = async (override?: string) => {
    const val = (override ?? clipInput).trim();
    if (!val || !signalingRef.current) return;
    const entry = await signalingRef.current.sendClipboard(val);
    setClipboardItems((prev) => [entry, ...prev].slice(0, 30));
    if (!override) setClipInput("");
  };

  const handlePasteAndBeam = async () => {
    const text = (await window.beamDesktop?.getClipboardText()) || "";
    if (text.trim()) {
      await handleSendClipboard(text);
    }
  };

  const toggleTrust = (deviceId: string) => {
    setTrustedIds((prev) =>
      prev.includes(deviceId) ? prev.filter((id) => id !== deviceId) : [...prev, deviceId]
    );
  };

  const saveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = nameDraft.trim() || profile.name;
    const cleanRoom = normalizeRoomCode(roomDraft) || profile.roomCode;
    const updated = { ...profile, name: cleanName, roomCode: cleanRoom };
    saveDeviceProfile(updated);
    setProfile(updated);
    setShowSettings(false);
  };

  const activeTransfers = transfers.filter((t) => t.status === "transferring");

  return (
    <div className="h-screen w-screen flex flex-col bg-zinc-50 dark:bg-[#09090b] text-zinc-950 dark:text-zinc-100 select-none overflow-hidden border border-zinc-200 dark:border-zinc-800/80">
      {/* Sleek Stash-Style Top Bar */}
      <header className="drag-region h-13 px-4 flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-950 shrink-0">
        <div className="flex items-center gap-2.5">
          <BeamLogo size={26} />
          <span className="font-bold text-sm tracking-tight">Beam</span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
              cloudStatus === "connected"
                ? "bg-emerald-500/15 text-emerald-500"
                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
            }`}
          >
            <Wifi className="w-2.5 h-2.5" />
            <span>{cloudStatus === "connected" ? "Wi-Fi + Cloud" : "Wi-Fi Ready"}</span>
          </span>
        </div>

        <div className="no-drag flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowQr(true)}
            className="flex items-center gap-1.5 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-3 py-1.5 text-xs font-semibold hover:opacity-90"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>Wi-Fi QR</span>
          </button>

          <button
            type="button"
            onClick={() => window.beamDesktop?.openDownloadsDir()}
            className="p-2 rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800"
            title="Open Downloads\\Beam"
          >
            <FolderOpen className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setDark((d) => !d)}
            className="p-2 rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800"
            title="Toggle Light / Dark theme"
          >
            {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => {
              setNameDraft(profile.name);
              setRoomDraft(profile.roomCode);
              setShowSettings(true);
            }}
            className="p-2 rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800"
            title="Settings & Pairing"
          >
            <Settings2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => window.beamDesktop?.minimizeWindow()}
            className="p-2 rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800"
            title="Minimize"
          >
            <Minus className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => window.beamDesktop?.hideWindow()}
            className="p-2 rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800"
            title="Hide to Windows Tray"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Clean Pill Tabs */}
      <div className="px-4 pt-3 pb-2 flex items-center justify-between gap-2 shrink-0">
        <div className="inline-flex rounded-2xl bg-zinc-200/70 dark:bg-zinc-900 p-1 gap-1">
          {[
            { id: "drop" as HubTab, label: "Drop", badge: mergedPeers.length, Icon: Radio },
            { id: "clipboard" as HubTab, label: "Clipboard", badge: clipboardItems.length, Icon: Clipboard },
            { id: "transfers" as HubTab, label: "Transfers", badge: activeTransfers.length, Icon: Activity },
          ].map(({ id, label, badge, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                  active
                    ? "bg-white dark:bg-zinc-950 text-zinc-950 dark:text-white shadow-sm"
                    : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
                {badge > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-black text-[10px] font-bold">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-zinc-500">
          <span>Shortcut:</span>
          <kbd className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px]">
            Ctrl+Alt+V
          </kbd>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-4 pb-5 pt-2 space-y-4">
        {tab === "drop" && (
          <>
            {mergedPeers.length === 0 ? (
              <div className="rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-10 text-center space-y-4">
                <div className="relative w-16 h-16 mx-auto flex items-center justify-center">
                  <span className="absolute inset-0 rounded-full border-2 border-zinc-400/50 dark:border-zinc-600 beam-radar-ring" />
                  <div className="w-12 h-12 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center">
                    <Radio className="w-6 h-6" />
                  </div>
                </div>
                <div>
                  <h2 className="text-base font-semibold">Searching for Phone &amp; Tablet...</h2>
                  <p className="text-xs text-zinc-500 mt-1 max-w-sm mx-auto leading-relaxed">
                    Open <strong>Beam</strong> on your Android Phone or Tablet on the same Wi-Fi — they appear here automatically, or use <strong>Wi-Fi QR</strong>.
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {mergedPeers.map((peer) => {
                  const dragging = dragPeerId === peer.deviceId;
                  return (
                    <div
                      key={peer.deviceId}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragPeerId(peer.deviceId);
                      }}
                      onDragLeave={() => setDragPeerId(null)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragPeerId(null);
                        const files = Array.from(e.dataTransfer.files || []);
                        const paths = files
                          .map((f) => window.beamDesktop?.getPathForFile(f) || "")
                          .filter(Boolean);
                        if (paths.length > 0) {
                          void sendPathsToPeer(peer, paths);
                        }
                      }}
                      className={`rounded-3xl border p-4 flex flex-col justify-between gap-4 transition ${
                        dragging
                          ? "border-zinc-900 dark:border-white bg-zinc-100 dark:bg-zinc-800"
                          : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center shrink-0">
                            <DeviceIcon kind={peer.kind} />
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-sm truncate">{peer.name}</div>
                            <div className="flex items-center gap-1.5 text-[11px] text-emerald-500 font-medium mt-0.5">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                              <span>{peer.lanUrl ? "Same Wi-Fi • Fast" : "Cloud P2P"}</span>
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => toggleTrust(peer.deviceId)}
                          className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-semibold ${
                            peer.paired
                              ? "bg-emerald-500/15 text-emerald-500"
                              : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
                          }`}
                        >
                          {peer.paired ? <ShieldCheck className="w-3 h-3" /> : <Shield className="w-3 h-3" />}
                          <span>{peer.paired ? "Trusted" : "Trust"}</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handlePickAndSend(peer)}
                        className="w-full flex items-center justify-center gap-2 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 py-2.5 text-xs font-semibold hover:opacity-90 active:scale-[0.99] transition"
                      >
                        <ArrowUpRight className="w-4 h-4" />
                        <span>{dragging ? "Drop to Send!" : "Drop or Choose Files"}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {activeTransfers.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Streaming Now
                </div>
                {activeTransfers.map((t) => {
                  const pct =
                    t.fileSize > 0
                      ? Math.min(100, Math.round((t.bytesTransferred / t.fileSize) * 100))
                      : 0;
                  return (
                    <div
                      key={t.id}
                      className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold truncate">{t.fileName}</span>
                        <span className="text-emerald-500 font-semibold">
                          {pct}% &bull; {formatSpeed(t.speedBps)}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                        <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {tab === "clipboard" && (
          <div className="space-y-3 max-w-2xl mx-auto">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs text-zinc-500">
                Any link, OTP, or snippet copied syncs across your paired devices
              </div>
              <button
                type="button"
                onClick={() => void handlePasteAndBeam()}
                className="rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-3.5 py-1.5 text-xs font-semibold shrink-0"
              >
                Paste &amp; Beam
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendClipboard();
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={clipInput}
                onChange={(e) => setClipInput(e.target.value)}
                placeholder="Type or paste a link, OTP, or snippet..."
                className="flex-1 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3.5 py-2.5 text-sm outline-none"
              />
              <button
                type="submit"
                className="rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-4 py-2.5 text-xs font-semibold flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Beam</span>
              </button>
            </form>

            <div className="space-y-2">
              {clipboardItems.length === 0 ? (
                <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-8 text-center text-xs text-zinc-500">
                  No active clips yet. Press <code className="font-mono">Ctrl+Alt+V</code> anytime.
                </div>
              ) : (
                clipboardItems.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75 p-3 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[10px] text-zinc-500 mb-0.5 font-medium">{c.senderName}</div>
                      <p className="text-xs break-all line-clamp-3">{c.content}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        window.beamDesktop?.writeClipboardText(c.content);
                        setCopiedId(c.id);
                        window.setTimeout(() => setCopiedId(null), 1500);
                      }}
                      className="p-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 shrink-0"
                    >
                      {copiedId === c.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === "transfers" && (
          <div className="space-y-2.5 max-w-2xl mx-auto">
            {transfers.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center text-xs text-zinc-500">
                Received movies, PDFs &amp; photos save straight into <code>Downloads\Beam</code>.
              </div>
            ) : (
              transfers.map((t) => {
                const pct =
                  t.fileSize > 0
                    ? Math.min(100, Math.round((t.bytesTransferred / t.fileSize) * 100))
                    : 0;
                return (
                  <div
                    key={t.id}
                    className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75 p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileTypeIcon name={t.fileName} />
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{t.fileName}</div>
                          <div className="text-[11px] text-zinc-500">
                            {t.direction === "send" ? "To" : "From"} {t.peerName} &bull; {formatBytes(t.fileSize)}
                          </div>
                        </div>
                      </div>
                      <span className="font-semibold text-emerald-500 shrink-0">
                        {t.status === "transferring" ? `${pct}% (${formatSpeed(t.speedBps)})` : t.status}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                      <div
                        className="h-full bg-emerald-500"
                        style={{ width: `${t.status === "completed" ? 100 : pct}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </main>

      {/* Wi-Fi QR Drop Modal */}
      {showQr && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowQr(false)}
        >
          <div
            className="w-full max-w-xs rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 text-center space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">Wi-Fi QR Browser Drop</span>
              <button type="button" onClick={() => setShowQr(false)}>
                <X className="w-4 h-4 text-zinc-400" />
              </button>
            </div>
            <div className="bg-white rounded-2xl p-3 inline-flex items-center justify-center border border-zinc-200">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt="Wi-Fi Drop QR" className="w-44 h-44" />
              ) : (
                <div className="w-44 h-44 flex items-center justify-center text-xs text-zinc-500">
                  {lanQrUrl ? "Generating QR..." : "Starting local server..."}
                </div>
              )}
            </div>
            <p className="text-xs text-zinc-500 leading-relaxed">
              Scan with any phone, tablet, or laptop camera on the same Wi-Fi or Hotspot to drop multi-GB movies directly into{" "}
              <strong>Downloads\Beam</strong>.
            </p>
            {lanQrUrl && (
              <code className="block text-[10px] font-mono text-zinc-500 break-all bg-zinc-100 dark:bg-zinc-950 rounded-xl px-2.5 py-2">
                {lanQrUrl}
              </code>
            )}
          </div>
        </div>
      )}

      {/* Clean Settings Modal */}
      {showSettings && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowSettings(false)}
        >
          <form
            onSubmit={saveSettings}
            className="w-full max-w-sm rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">Beam Preferences</span>
              <button type="button" onClick={() => setShowSettings(false)}>
                <X className="w-4 h-4 text-zinc-400" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs text-zinc-500 mb-1">Device Name</label>
                <input
                  type="text"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2.5 text-sm outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-zinc-500 mb-1">
                  Personal Room Code (optional cross-network sync)
                </label>
                <input
                  type="text"
                  value={roomDraft}
                  onChange={(e) => setRoomDraft(e.target.value)}
                  className="w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2.5 font-mono text-sm uppercase outline-none"
                />
              </div>

              <button
                type="button"
                onClick={() => setLiveClipSync((v) => !v)}
                className="w-full flex items-center justify-between rounded-2xl border border-zinc-200 dark:border-zinc-800 px-3.5 py-2.5 text-xs"
              >
                <span className="font-medium">Auto-Sync Windows Clipboard</span>
                <span className={`font-semibold ${liveClipSync ? "text-emerald-500" : "text-zinc-400"}`}>
                  {liveClipSync ? "On" : "Off"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setAutoAcceptPaired((v) => !v)}
                className="w-full flex items-center justify-between rounded-2xl border border-zinc-200 dark:border-zinc-800 px-3.5 py-2.5 text-xs"
              >
                <span className="font-medium">Auto-Accept Trusted Devices</span>
                <span className={`font-semibold ${autoAcceptPaired ? "text-emerald-500" : "text-zinc-400"}`}>
                  {autoAcceptPaired ? "On" : "Off"}
                </span>
              </button>
            </div>

            <button
              type="submit"
              className="w-full rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 py-2.5 text-sm font-semibold"
            >
              Save Settings
            </button>
          </form>
        </div>
      )}

      {/* Accept / Trust Confirmation Prompt */}
      {prompts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 w-80 space-y-2">
          {prompts.map((p) => (
            <div
              key={p.transferId}
              className="rounded-3xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 p-4 shadow-2xl space-y-3"
            >
              <div>
                <div className="text-[11px] font-semibold text-amber-500">Incoming File Drop</div>
                <div className="text-sm font-semibold truncate">{p.fileName}</div>
                <div className="text-xs text-zinc-500">
                  From {p.fromName} &bull; {formatBytes(p.fileSize)}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    window.beamDesktop?.resolveIncomingPrompt(p.transferId, false);
                    setPrompts((prev) => prev.filter((x) => x.transferId !== p.transferId));
                  }}
                  className="py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-semibold"
                >
                  Decline
                </button>
                <button
                  type="button"
                  onClick={() => {
                    window.beamDesktop?.resolveIncomingPrompt(p.transferId, true);
                    setPrompts((prev) => prev.filter((x) => x.transferId !== p.transferId));
                  }}
                  className="py-2 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 text-xs font-semibold"
                >
                  Accept
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
