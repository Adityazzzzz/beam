import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  BeamSignalingClient,
  formatBytes,
  formatSpeed,
  loadOrCreateDeviceProfile,
  loadTransferHistory,
  mergeTransferUpdate,
  newUuid,
  normalizeRoomCode,
  purgeExpiredTrash,
  saveDeviceProfile,
  saveTransferHistory,
  type DeviceKind,
  type LocalDeviceProfile,
  type PeerDevice,
  type TransferItem,
  type TrashPurgeDays,
} from "@beam/core";
import {
  Activity,
  ArrowUpRight,
  FolderOpen,
  Globe,
  Laptop,
  Minus,
  Moon,
  QrCode,
  Radio,
  Settings2,
  Shield,
  ShieldCheck,
  Smartphone,
  Sun,
  Tablet,
  Wifi,
  X,
} from "lucide-react";
import { TransferHistoryPanel } from "./components/TransferHistoryPanel";
import type { DesktopIncomingPrompt, LanPeerBeacon } from "./types";

type HubTab = "drop" | "transfers";

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) || "";
const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || "";
const THEME_KEY = "beam_desktop_dark_v1";
const TRUST_KEY = "beam_desktop_trusted_ids_v1";
const HISTORY_KEY = "beam_desktop_history_v1";
const PURGE_KEY = "beam_desktop_purge_days_v1";

function loadPurgeDays(): TrashPurgeDays {
  const raw = Number(localStorage.getItem(PURGE_KEY) || "0");
  return raw === 7 || raw === 30 ? raw : 0;
}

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

  const [lanInfo, setLanInfo] = useState<{
    lanUrl: string;
    lanToken: string;
    downloadsDir: string;
  } | null>(null);
  const [cloudPeers, setCloudPeers] = useState<PeerDevice[]>([]);
  const [lanPeers, setLanPeers] = useState<LanPeerBeacon[]>([]);
  const [purgeDays, setPurgeDays] = useState<TrashPurgeDays>(() => loadPurgeDays());
  const [transfers, setTransfers] = useState<TransferItem[]>(() =>
    purgeExpiredTrash(loadTransferHistory(HISTORY_KEY), loadPurgeDays())
  );
  const [prompts, setPrompts] = useState<DesktopIncomingPrompt[]>([]);
  const [cloudStatus, setCloudStatus] = useState<"offline" | "connecting" | "connected">("offline");

  const [showQr, setShowQr] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [roomDraft, setRoomDraft] = useState(profile.roomCode);
  const [nameDraft, setNameDraft] = useState(profile.name);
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

  useEffect(() => {
    localStorage.setItem(PURGE_KEY, String(purgeDays));
    setTransfers((prev) => purgeExpiredTrash(prev, purgeDays));
  }, [purgeDays]);

  useEffect(() => {
    saveTransferHistory(HISTORY_KEY, transfers);
  }, [transfers]);

  const lanPeersRef = useRef<LanPeerBeacon[]>([]);
  lanPeersRef.current = lanPeers;
  const cloudPeersRef = useRef<PeerDevice[]>([]);
  cloudPeersRef.current = cloudPeers;

  const upsertTransfer = useCallback((item: TransferItem) => {
    const matchedLan = lanPeersRef.current.find((p) => p.deviceId === item.peerId || p.name === item.peerName);
    const matchedCloud = cloudPeersRef.current.find((p) => p.deviceId === item.peerId || p.name === item.peerName);
    const peerKind = item.peerKind || matchedLan?.kind || matchedCloud?.kind;
    setTransfers((prev) => mergeTransferUpdate(prev, peerKind ? { ...item, peerKind } : item));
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
      onSignal: () => {},
      onStatusChange: setCloudStatus,
    });

    signalingRef.current = sig;
    void sig.connect();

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

  const handleSoftDelete = (id: string) => {
    const target = transfers.find((t) => t.id === id);
    if (target && (target.status === "transferring" || target.status === "pending-accept")) {
      handleCancelTransfer(id);
    }
    setTransfers((prev) =>
      prev.map((t) =>
        t.id === id
          ? {
              ...t,
              status:
                t.status === "transferring" || t.status === "pending-accept" ? "failed" : t.status,
              error:
                t.status === "transferring" || t.status === "pending-accept"
                  ? "Cancelled & removed"
                  : t.error,
              speedBps: 0,
              deletedAt: Date.now(),
            }
          : t
      )
    );
  };

  const handleSoftDeleteMany = (ids: string[]) => {
    const setIds = new Set(ids);
    const now = Date.now();
    for (const t of transfers) {
      if (setIds.has(t.id) && (t.status === "transferring" || t.status === "pending-accept")) {
        handleCancelTransfer(t.id);
      }
    }
    setTransfers((prev) =>
      prev.map((t) =>
        setIds.has(t.id)
          ? {
              ...t,
              status:
                t.status === "transferring" || t.status === "pending-accept" ? "failed" : t.status,
              error:
                t.status === "transferring" || t.status === "pending-accept"
                  ? "Cancelled & removed"
                  : t.error,
              speedBps: 0,
              deletedAt: now,
            }
          : t
      )
    );
  };

  const handleRestore = (id: string) => {
    setTransfers((prev) => prev.map((t) => (t.id === id ? { ...t, deletedAt: undefined } : t)));
  };

  const handleRestoreMany = (ids: string[]) => {
    const setIds = new Set(ids);
    setTransfers((prev) =>
      prev.map((t) => (setIds.has(t.id) ? { ...t, deletedAt: undefined } : t))
    );
  };

  const handleHardDelete = async (id: string, deleteDiskFile: boolean) => {
    const target = transfers.find((t) => t.id === id);
    if (target && (target.status === "transferring" || target.status === "pending-accept")) {
      handleCancelTransfer(id);
    }
    if (deleteDiskFile && target?.savedPath) {
      await window.beamDesktop?.deleteSavedFile(target.savedPath);
    }
    setTransfers((prev) => prev.filter((t) => t.id !== id));
  };

  const handleHardDeleteMany = async (ids: string[], deleteDiskFiles: boolean) => {
    const setIds = new Set(ids);
    for (const t of transfers) {
      if (setIds.has(t.id) && (t.status === "transferring" || t.status === "pending-accept")) {
        handleCancelTransfer(t.id);
      }
    }
    if (deleteDiskFiles) {
      for (const t of transfers) {
        if (setIds.has(t.id) && t.savedPath && t.direction === "receive" && t.status === "completed") {
          await window.beamDesktop?.deleteSavedFile(t.savedPath);
        }
      }
    }
    setTransfers((prev) => prev.filter((t) => !setIds.has(t.id)));
  };

  const handleClearVisible = (ids: string[]) => {
    handleSoftDeleteMany(ids);
  };

  const handleRestoreAllTrash = () => {
    setTransfers((prev) => prev.map((t) => (t.deletedAt ? { ...t, deletedAt: undefined } : t)));
  };

  const handleEmptyTrash = async (deleteDiskFiles: boolean) => {
    if (deleteDiskFiles) {
      for (const t of transfers) {
        if (t.deletedAt && t.savedPath && t.direction === "receive" && t.status === "completed") {
          await window.beamDesktop?.deleteSavedFile(t.savedPath);
        }
      }
    }
    setTransfers((prev) => prev.filter((t) => !t.deletedAt));
  };

  const handleCancelTransfer = (id: string) => {
    void window.beamDesktop?.cancelTransfer(id);
  };

  const handleRetryTransfer = (item: TransferItem) => {
    if (!item.sourcePath) return;
    const peer = mergedPeers.find((p) => p.deviceId === item.peerId || p.name === item.peerName);
    if (!peer) return;
    void sendPathsToPeer(peer, [item.sourcePath]);
  };

  const activeTransfers = transfers.filter((t) => !t.deletedAt && t.status === "transferring");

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

        <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-zinc-500 shrink-0">
          <span>Show/Hide</span>
          <kbd className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px]">
            Ctrl+Alt+B
          </kbd>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-4 pb-5 pt-2 space-y-4">
        {tab === "drop" && (
          <>
            {mergedPeers.length === 0 ? (
              <div className="relative overflow-hidden rounded-3xl border border-zinc-200 dark:border-zinc-800/90 bg-gradient-to-b from-white to-zinc-50/80 dark:from-zinc-900/70 dark:to-zinc-950 p-10 text-center space-y-4">
                <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
                  <span className="absolute inset-0 rounded-full border border-emerald-500/35 beam-radar-ring" />
                  <span className="absolute inset-2 rounded-full border border-zinc-400/35 dark:border-zinc-600/50 beam-radar-ring" style={{ animationDelay: "0.7s" }} />
                  <div className="w-12 h-12 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 flex items-center justify-center shadow-lg">
                    <Radio className="w-5 h-5" />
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
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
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
                      className={`group relative overflow-hidden rounded-3xl border p-4 flex flex-col justify-between gap-4 transition-all duration-200 ${
                        dragging
                          ? "border-orange-500 bg-orange-500/10 scale-[1.01]"
                          : peer.paired
                            ? "border-emerald-500/35 bg-gradient-to-br from-emerald-500/[0.08] via-white to-white dark:from-emerald-500/[0.08] dark:via-zinc-900/90 dark:to-zinc-950 shadow-[0_12px_30px_-14px_rgba(16,185,129,0.28)]"
                            : "border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-900/75 hover:border-zinc-300 dark:hover:border-zinc-700 hover:-translate-y-0.5"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 transition ${
                              peer.paired
                                ? "bg-emerald-500/15 text-emerald-500 ring-1 ring-emerald-500/30"
                                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200"
                            }`}
                          >
                            <DeviceIcon kind={peer.kind} />
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-sm truncate">{peer.name}</div>
                            <div className="flex items-center gap-1.5 text-[11px] font-medium mt-0.5">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                              <span className={peer.lanUrl ? "text-emerald-500" : "text-zinc-500"}>
                                {peer.lanUrl ? "Same Wi-Fi • Fast" : "Cloud P2P"}
                              </span>
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => toggleTrust(peer.deviceId)}
                          className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-semibold transition ${
                            peer.paired
                              ? "bg-emerald-500/15 text-emerald-500 ring-1 ring-emerald-500/25"
                              : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                          }`}
                        >
                          {peer.paired ? <ShieldCheck className="w-3 h-3" /> : <Shield className="w-3 h-3" />}
                          <span>{peer.paired ? "Trusted" : "Trust"}</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handlePickAndSend(peer)}
                        className="w-full flex items-center justify-center gap-2 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 py-2.5 text-xs font-semibold hover:opacity-90 active:scale-[0.98] transition shadow-sm"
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
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold truncate">{t.fileName}</span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-emerald-500 font-semibold">
                            {pct}% &bull; {formatSpeed(t.speedBps)}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCancelTransfer(t.id)}
                            className="px-2 py-0.5 rounded-lg bg-red-500/15 text-red-500 text-[10px] font-semibold"
                          >
                            Cancel
                          </button>
                        </div>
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

        {tab === "transfers" && (
          <TransferHistoryPanel
            transfers={transfers}
            purgeDays={purgeDays}
            onChangePurgeDays={setPurgeDays}
            onSoftDelete={handleSoftDelete}
            onSoftDeleteMany={handleSoftDeleteMany}
            onRestore={handleRestore}
            onRestoreMany={handleRestoreMany}
            onHardDelete={handleHardDelete}
            onHardDeleteMany={handleHardDeleteMany}
            onClearVisible={handleClearVisible}
            onRestoreAllTrash={handleRestoreAllTrash}
            onEmptyTrash={handleEmptyTrash}
            onOpenFile={(savedPath) => void window.beamDesktop?.openSavedFile(savedPath)}
            onShowInFolder={(savedPath) => window.beamDesktop?.showInFolder(savedPath)}
            onCancelTransfer={handleCancelTransfer}
            onRetryTransfer={handleRetryTransfer}
            loadThumbnail={(filePath) =>
              window.beamDesktop?.getThumbnail(filePath) ?? Promise.resolve(null)
            }
          />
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
