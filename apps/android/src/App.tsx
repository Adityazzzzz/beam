import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { App as CapApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";
import QRCode from "qrcode";
import gsap from "gsap";
import {
  Activity,
  ArrowUpRight,
  Clapperboard,
  FileText,
  Film,
  Gamepad2,
  Globe,
  Image as ImageIcon,
  Laptop,
  Moon,
  QrCode,
  Radio,
  ScanLine,
  Settings,
  Share2,
  Shield,
  ShieldCheck,
  Smartphone,
  Sun,
  Tablet,
  Wifi,
  X,
} from "lucide-react";
import { BeamLogo } from "./components/BeamLogo";
import { BeamMascot3D } from "./components/BeamMascot3D";
import { BeamScene3D } from "./components/BeamScene3D";
import { CinemaPanel } from "./components/CinemaPanel";
import { LensPanel } from "./components/LensPanel";
import { RemoteDeckPanel } from "./components/RemoteDeckPanel";
import { TransferHistoryPanel } from "./components/TransferHistoryPanel";
import {
  AndroidSignalingClient,
  formatBytes,
  formatSpeed,
  loadOrCreateProfile,
  newUuid,
  normalizeRoomCode,
  saveProfile,
  type DeviceKind,
  type LocalDeviceProfile,
  type PeerDevice,
  type TransferItem,
} from "./lib/beamCore";
import {
  cancelNativeTransfer,
  consumePendingShare,
  deleteNativeSavedFile,
  downloadUrlToBeam,
  getNativeMediaThumbnail,
  onBeamLanPeers,
  onBeamProgress,
  onBeamShare,
  openNativeSavedFile,
  pickNativeFiles,
  saveNativeExport,
  startLanServices,
  streamUriToLan,
  updateLanIdentity,
  type LanPeerEvent,
  type NativeShareBundle,
  type NativeSharedFile,
} from "./lib/nativeBridge";
import {
  loadTransferHistory,
  mergeTransferUpdate,
  purgeExpiredTrash,
  saveTransferHistory,
  type TrashPurgeDays,
} from "./lib/transferHistory";

type TabId = "drop" | "activity" | "cinema" | "remote" | "lens";

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) || "";
const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || "";
const THEME_KEY = "beam_android_dark_v1";
const TRUST_KEY = "beam_trusted_ids_v1";
const HISTORY_KEY = "beam_android_history_v1";
const PURGE_KEY = "beam_android_purge_days_v1";

function loadPurgeDays(): TrashPurgeDays {
  const raw = Number(localStorage.getItem(PURGE_KEY) || "0");
  return raw === 7 || raw === 30 ? raw : 0;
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
  const [tab, setTab] = useState<TabId>("drop");
  const [dark, setDark] = useState<boolean>(() => {
    const saved = localStorage.getItem(THEME_KEY);
    return saved ? saved === "1" : true;
  });

  const [profile, setProfile] = useState<LocalDeviceProfile>(() => loadOrCreateProfile());
  const [trustedIds, setTrustedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(TRUST_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const [lanInfo, setLanInfo] = useState<{ lanUrl: string; loopbackUrl?: string; lanToken: string } | null>(null);
  const [cloudPeers, setCloudPeers] = useState<PeerDevice[]>([]);
  const [lanPeers, setLanPeers] = useState<LanPeerEvent[]>([]);
  const [purgeDays, setPurgeDays] = useState<TrashPurgeDays>(() => loadPurgeDays());
  const [transfers, setTransfers] = useState<TransferItem[]>(() =>
    purgeExpiredTrash(loadTransferHistory(HISTORY_KEY), loadPurgeDays())
  );
  const [queuedSharedFiles, setQueuedSharedFiles] = useState<NativeSharedFile[]>([]);
  const [cloudStatus, setCloudStatus] = useState<"offline" | "connecting" | "connected">("offline");

  const [showQrSheet, setShowQrSheet] = useState(false);
  const [showSettingsSheet, setShowSettingsSheet] = useState(false);
  const [qrUrl, setQrUrl] = useState("");
  const [roomDraft, setRoomDraft] = useState(profile.roomCode);
  const [nameDraft, setNameDraft] = useState(profile.name);
  const [toast, setToast] = useState<string | null>(null);

  const sigRef = useRef<AndroidSignalingClient | null>(null);
  const fallbackFileRef = useRef<HTMLInputElement | null>(null);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const lanPeersRef = useRef<LanPeerEvent[]>([]);
  lanPeersRef.current = lanPeers;
  const cloudPeersRef = useRef<PeerDevice[]>([]);
  cloudPeersRef.current = cloudPeers;

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    localStorage.setItem(THEME_KEY, dark ? "1" : "0");
    document.documentElement.classList.toggle("dark", dark);
    if (Capacitor.isNativePlatform()) {
      void StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light });
      void StatusBar.setBackgroundColor({ color: dark ? "#070709" : "#ffffff" });
    }
  }, [dark]);

  const toggleTheme = (e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = rect.left + rect.width * 0.5;
    const y = rect.top + rect.height * 0.5;
    const endRadius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => { ready: Promise<void> };
    };
    if (!doc.startViewTransition) {
      setDark((d) => !d);
      return;
    }
    const transition = doc.startViewTransition(() => {
      flushSync(() => {
        setDark((d) => {
          const next = !d;
          document.documentElement.classList.toggle("dark", next);
          return next;
        });
      });
    });
    void transition.ready.then(() => {
      document.documentElement.animate(
        {
          clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endRadius}px at ${x}px ${y}px)`],
        },
        {
          duration: 380,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          pseudoElement: "::view-transition-new(root)",
        }
      );
    });
  };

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

  const upsertTransfer = useCallback((item: TransferItem) => {
    const matchedLan = lanPeersRef.current.find((p) => p.deviceId === item.peerId || p.name === item.peerName);
    const matchedCloud = cloudPeersRef.current.find((p) => p.deviceId === item.peerId || p.name === item.peerName);
    const peerKind = item.peerKind || matchedLan?.kind || matchedCloud?.kind;
    setTransfers((prev) => mergeTransferUpdate(prev, peerKind ? { ...item, peerKind } : item));
  }, []);

  const handleIncomingShareBundle = useCallback(
    (bundle: NativeShareBundle | null) => {
      if (!bundle) return;
      if (bundle.files && bundle.files.length > 0) {
        setQueuedSharedFiles(bundle.files);
        setTab("drop");
        flashToast(`${bundle.files.length} shared file(s) ready — tap a device`);
      }
    },
    [flashToast]
  );

  useEffect(() => {
    const sig = new AndroidSignalingClient(SUPABASE_URL, SUPABASE_KEY, profile, {
      onPeers: setCloudPeers,
      onLanOffer: (offer) => {
        void downloadUrlToBeam({
          transferId: offer.transferId,
          url: offer.lanDownloadUrl,
          token: "",
          fileName: offer.fileName,
          fileSize: offer.fileSize,
          peerId: offer.fromDeviceId,
          peerName: offer.fromName,
        });
      },
      onStatus: setCloudStatus,
    });
    sigRef.current = sig;
    void sig.connect();

    void startLanServices({
      deviceId: profile.deviceId,
      name: profile.name,
      kind: profile.kind,
      roomCode: profile.roomCode,
      autoAcceptPaired: true,
    }).then((info) => {
      if (info) {
        setLanInfo(info);
        sig.updateInfo(profile, info.lanUrl, info.lanToken);
      }
    });

    void consumePendingShare().then(handleIncomingShareBundle);
    const offShare = onBeamShare(handleIncomingShareBundle);
    const offLan = onBeamLanPeers(setLanPeers);
    const offProg = onBeamProgress(upsertTransfer);

    const urlSub = Capacitor.isNativePlatform()
      ? CapApp.addListener("appUrlOpen", ({ url }) => {
          const match = /[?&]room=([^&]+)/i.exec(url);
          if (match) {
            const nextCode = normalizeRoomCode(decodeURIComponent(match[1]));
            const updated = { ...profile, roomCode: nextCode };
            saveProfile(updated);
            setProfile(updated);
            setRoomDraft(nextCode);
            flashToast(`Paired to ${nextCode}`);
          }
        })
      : null;

    return () => {
      offShare();
      offLan();
      offProg();
      void urlSub?.then((h) => h.remove());
      sig.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void updateLanIdentity({
      deviceId: profile.deviceId,
      name: profile.name,
      kind: profile.kind,
      roomCode: profile.roomCode,
      autoAcceptPaired: true,
    });
    sigRef.current?.updateInfo(profile, lanInfo?.lanUrl, lanInfo?.lanToken);
  }, [profile, lanInfo]);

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

  useEffect(() => {
    if (!showQrSheet || !lanInfo) return;
    const dropLink = `${lanInfo.lanUrl}/?token=${encodeURIComponent(lanInfo.lanToken)}`;
    void QRCode.toDataURL(dropLink, {
      width: 220,
      margin: 2,
      color: { dark: "#09090b", light: "#ffffff" },
    }).then(setQrUrl);
  }, [showQrSheet, lanInfo]);

  const toggleTrust = (deviceId: string) => {
    setTrustedIds((prev) =>
      prev.includes(deviceId) ? prev.filter((id) => id !== deviceId) : [...prev, deviceId]
    );
  };

  const sendNativeFilesToPeer = async (peer: PeerDevice, files: NativeSharedFile[]) => {
    if (!peer.lanUrl) {
      flashToast(`Connect ${peer.name} to the same Wi-Fi for direct file streaming`);
      return;
    }
    for (const file of files) {
      const tid = newUuid();
      const res = await streamUriToLan({
        transferId: tid,
        uri: file.uri,
        fileName: file.name,
        fileSize: file.size,
        targetLanUrl: peer.lanUrl,
        targetToken: peer.lanToken || "",
        senderName: profile.name,
        peerId: peer.deviceId,
        peerName: peer.name,
      });
      if (res && !res.ok && res.error) {
        flashToast(res.error);
      }
    }
  };

  const handleTapPeer = async (peer: PeerDevice) => {
    if (queuedSharedFiles.length > 0) {
      const batch = [...queuedSharedFiles];
      setQueuedSharedFiles([]);
      await sendNativeFilesToPeer(peer, batch);
      return;
    }

    if (Capacitor.isNativePlatform()) {
      const picked = await pickNativeFiles();
      if (picked.length > 0) {
        await sendNativeFilesToPeer(peer, picked);
      }
    } else {
      fallbackFileRef.current?.click();
    }
  };

  const saveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = nameDraft.trim() || profile.name;
    const cleanRoom = normalizeRoomCode(roomDraft) || profile.roomCode;
    const updated = { ...profile, name: cleanName, roomCode: cleanRoom };
    saveProfile(updated);
    setProfile(updated);
    setShowSettingsSheet(false);
    flashToast("Device settings updated");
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
    flashToast("Moved to Removed");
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
    flashToast(`Moved ${ids.length} item(s) to Removed`);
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

  const handleHardDelete = async (id: string, deleteDeviceFile: boolean) => {
    const target = transfers.find((t) => t.id === id);
    if (target && (target.status === "transferring" || target.status === "pending-accept")) {
      handleCancelTransfer(id);
    }
    if (deleteDeviceFile && target && (target.localUri || target.savedPath)) {
      await deleteNativeSavedFile({ localUri: target.localUri, savedPath: target.savedPath });
    }
    setTransfers((prev) => prev.filter((t) => t.id !== id));
  };

  const handleHardDeleteMany = async (ids: string[], deleteDeviceFiles: boolean) => {
    const setIds = new Set(ids);
    for (const t of transfers) {
      if (setIds.has(t.id) && (t.status === "transferring" || t.status === "pending-accept")) {
        handleCancelTransfer(t.id);
      }
    }
    if (deleteDeviceFiles) {
      for (const t of transfers) {
        if (setIds.has(t.id) && t.direction === "receive" && t.status === "completed" && (t.localUri || t.savedPath)) {
          await deleteNativeSavedFile({ localUri: t.localUri, savedPath: t.savedPath });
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

  const handleEmptyTrash = async (deleteDeviceFiles: boolean) => {
    if (deleteDeviceFiles) {
      for (const t of transfers) {
        if (t.deletedAt && t.direction === "receive" && t.status === "completed" && (t.localUri || t.savedPath)) {
          await deleteNativeSavedFile({ localUri: t.localUri, savedPath: t.savedPath });
        }
      }
    }
    setTransfers((prev) => prev.filter((t) => !t.deletedAt));
  };

  const handleCancelTransfer = (id: string) => {
    void cancelNativeTransfer(id);
  };

  const handleRetryTransfer = (item: TransferItem) => {
    if (!item.sourceUri) return;
    const peer = mergedPeers.find((p) => p.deviceId === item.peerId || p.name === item.peerName);
    if (!peer) {
      flashToast(`${item.peerName} is offline — open Beam on Wi-Fi to resend`);
      return;
    }
    void sendNativeFilesToPeer(peer, [
      {
        uri: item.sourceUri,
        name: item.fileName,
        size: item.fileSize,
        mimeType: item.mimeType || "application/octet-stream",
      },
    ]);
  };

  const handleExportHistory = (fileName: string, mimeType: string, content: string) => {
    if (Capacitor.isNativePlatform()) {
      void saveNativeExport({ fileName, mimeType, content }).then((res) => {
        if (res.ok) flashToast(`Exported to ${res.savedPath || "Downloads/Beam"}`);
        else flashToast(res.error || "Export failed");
      });
    } else {
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
  };

  const activeTransfers = transfers.filter(
    (t) => !t.deletedAt && (t.status === "transferring" || t.status === "pending-accept")
  );
  const dropStageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (tab !== "drop" || !dropStageRef.current) return;
    const cards = dropStageRef.current.querySelectorAll(".beam-stagger-card");
    if (cards.length === 0) return;
    const anim = gsap.fromTo(
      cards,
      { y: 16, opacity: 0, scale: 0.97 },
      { y: 0, opacity: 1, scale: 1, duration: 0.45, stagger: 0.06, ease: "power3.out", clearProps: "transform" }
    );
    return () => {
      anim.kill();
    };
  }, [tab, mergedPeers.length]);

  const navItems: { id: TabId; label: string; badge?: number; Icon: typeof Radio }[] = [
    { id: "drop", label: "Drop", badge: mergedPeers.length || undefined, Icon: Radio },
    { id: "activity", label: "Transfers", badge: activeTransfers.length || undefined, Icon: Activity },
    { id: "cinema", label: "Stream", Icon: Clapperboard },
    { id: "remote", label: "Remote", Icon: Gamepad2 },
    { id: "lens", label: "Lens", Icon: ScanLine },
  ];

  return (
    <div className="relative h-[100dvh] w-full flex flex-col bg-zinc-50 dark:bg-[#070709] text-zinc-950 dark:text-zinc-100 select-none overflow-hidden">
      <BeamScene3D dark={dark} activeStreams={activeTransfers.length} peerCount={mergedPeers.length} />

      {/* Clean Header */}
      <header className="relative z-10 safe-top shrink-0 flex items-center justify-between px-4 pb-3 border-b border-zinc-200/80 dark:border-zinc-800/70 bg-white/85 dark:bg-[#09090b]/80 backdrop-blur-xl">
        <div className="flex items-center gap-2.5 min-w-0">
          <BeamLogo size={26} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-bold tracking-tight text-base">Beam</span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  cloudStatus === "connected"
                    ? "bg-emerald-500/15 text-emerald-500"
                    : "bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
                }`}
              >
                <Wifi className="w-2.5 h-2.5" />
                <span>{cloudStatus === "connected" ? "Wi-Fi + Cloud" : "Wi-Fi Ready"}</span>
              </span>
            </div>
            <div className="text-[11px] text-zinc-500 truncate">{profile.name}</div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowQrSheet(true)}
            className="flex items-center gap-1.5 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-3 py-2 text-xs font-semibold active:scale-95 transition"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>QR Drop</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 active:scale-90 transition"
            aria-label="Toggle theme"
          >
            {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => {
              setNameDraft(profile.name);
              setRoomDraft(profile.roomCode);
              setShowSettingsSheet(true);
            }}
            className="inline-flex p-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 active:scale-90 transition"
            aria-label="Device settings"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Responsive Tablet Left Rail + Main Body */}
      <div className="relative z-10 flex-1 flex min-h-0 overflow-hidden">
        <aside className="hidden md:flex w-52 shrink-0 flex-col justify-between border-r border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-950/60 p-3">
          <div className="space-y-1">
            {navItems.map(({ id, label, badge, Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`w-full flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-sm font-medium transition ${
                    active
                      ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                      : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4" />
                    <span>{label}</span>
                  </span>
                  {badge !== undefined && (
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500 text-zinc-950">
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 p-3 text-xs space-y-1">
            <div className="font-semibold text-zinc-800 dark:text-zinc-200">Personal Room</div>
            <code className="block font-mono text-[11px] text-zinc-500">{profile.roomCode}</code>
          </div>
        </aside>

        <main ref={mainScrollRef} className="flex-1 overflow-y-auto px-4 pt-4 pb-28 space-y-4">
          {toast && (
            <div className="rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-300 px-4 py-2.5 text-xs font-medium text-center">
              {toast}
            </div>
          )}

          {tab === "drop" && (
            <div ref={dropStageRef} className="space-y-4">
              {/* Interactive 3D Wolf Banner */}
              <div className="beam-stagger-card rounded-3xl border border-zinc-200/90 dark:border-white/10 bg-white/80 dark:bg-zinc-900/65 backdrop-blur-xl px-4 py-3.5 flex items-center justify-between gap-3 shadow-sm">
                <div className="space-y-1 min-w-0">
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-500">
                    <Wifi className="w-3 h-3" />
                    <span>{lanPeers.length > 0 ? "Wi-Fi Fast Ready" : "Beam Radar"}</span>
                  </div>
                  <div className="text-sm font-bold tracking-tight truncate">{profile.name}</div>
                  <div className="text-[11px] text-zinc-500">
                    Room <code className="font-mono font-semibold text-zinc-800 dark:text-zinc-200">{profile.roomCode}</code> • Tap or scroll
                  </div>
                </div>
                <div className="flex items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500/[0.1] via-zinc-950/10 to-sky-500/[0.08] dark:from-emerald-500/[0.12] dark:via-zinc-950/50 dark:to-sky-500/[0.08] border border-emerald-500/20 p-1 shrink-0">
                  <BeamMascot3D
                    dark={dark}
                    activeStreams={activeTransfers.length}
                    scrollContainerRef={mainScrollRef}
                    className="w-24 h-24 sm:w-28 sm:h-28"
                  />
                </div>
              </div>
              {queuedSharedFiles.length > 0 && (
                <div className="rounded-3xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-emerald-600 dark:text-emerald-300">
                      <Share2 className="w-4 h-4" />
                      <span>
                        {queuedSharedFiles.length} shared file{queuedSharedFiles.length > 1 ? "s" : ""} ready — tap a device below
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setQueuedSharedFiles([])}
                      className="text-xs text-zinc-500"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="space-y-1">
                    {queuedSharedFiles.map((f, i) => (
                      <div
                        key={i}
                        className="flex items-center gap-2 rounded-xl bg-white/80 dark:bg-zinc-950/70 px-3 py-2 text-xs"
                      >
                        <FileTypeIcon name={f.name} />
                        <span className="font-medium truncate flex-1">{f.name}</span>
                        <span className="text-zinc-500 shrink-0">{formatBytes(f.size)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <input
                ref={fallbackFileRef}
                type="file"
                multiple
                className="hidden"
                onChange={() => {}}
              />

              {mergedPeers.length === 0 ? (
                <div className="relative overflow-hidden rounded-3xl border border-zinc-200 dark:border-zinc-800/90 bg-gradient-to-b from-white to-zinc-50/80 dark:from-zinc-900/70 dark:to-zinc-950 p-8 text-center space-y-4">
                  <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
                    <span className="absolute inset-0 rounded-full border border-emerald-500/35 beam-radar-ring" />
                    <span className="absolute inset-2 rounded-full border border-zinc-400/35 dark:border-zinc-600/50 beam-radar-ring" style={{ animationDelay: "0.7s" }} />
                    <div className="w-12 h-12 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 flex items-center justify-center shadow-lg beam-float">
                      <Radio className="w-5 h-5" />
                    </div>
                  </div>
                  <div>
                    <h2 className="text-base font-semibold">Looking for your devices...</h2>
                    <p className="text-xs text-zinc-500 mt-1 max-w-xs mx-auto leading-relaxed">
                      Open <strong>Beam</strong> on your Windows PC, Tablet, or Phone on the same Wi-Fi — they appear here automatically.
                    </p>
                  </div>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowQrSheet(true)}
                      className="rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-4 py-2.5 text-xs font-semibold"
                    >
                      Show Wi-Fi QR
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowSettingsSheet(true)}
                      className="rounded-2xl border border-zinc-200 dark:border-zinc-700 px-4 py-2.5 text-xs font-semibold"
                    >
                      Pair Room Code
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between px-0.5">
                    <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                      Tap a device to send photos, PDFs &amp; GB movies ({mergedPeers.length})
                    </h2>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {mergedPeers.map((peer) => (
                      <div
                        key={peer.deviceId}
                        className={`beam-stagger-card relative overflow-hidden rounded-3xl border p-4 flex flex-col justify-between gap-4 transition-all duration-200 backdrop-blur-xl ${
                          peer.paired
                            ? "border-emerald-500/35 bg-gradient-to-br from-emerald-500/[0.1] via-white/85 to-white/75 dark:from-emerald-500/[0.1] dark:via-zinc-900/80 dark:to-zinc-950/85 shadow-[0_12px_30px_-14px_rgba(16,185,129,0.28)]"
                            : "border-zinc-200 dark:border-white/10 bg-white/80 dark:bg-zinc-900/70 shadow-sm"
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
                                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
                            }`}
                          >
                            {peer.paired ? (
                              <ShieldCheck className="w-3 h-3" />
                            ) : (
                              <Shield className="w-3 h-3" />
                            )}
                            <span>{peer.paired ? "Trusted" : "Trust"}</span>
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleTapPeer(peer)}
                          className="w-full flex items-center justify-center gap-2 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 py-3 text-xs font-semibold active:scale-[0.98] transition shadow-sm"
                        >
                          <ArrowUpRight className="w-4 h-4" />
                          <span>
                            {queuedSharedFiles.length > 0
                              ? `Send ${queuedSharedFiles.length} Shared Item(s)`
                              : "Choose Files / Movies"}
                          </span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeTransfers.length > 0 && (
                <div className="space-y-2 pt-2">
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
                        className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-3.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold truncate">{t.fileName}</span>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className={`font-semibold ${t.status === "pending-accept" ? "text-sky-500" : "text-emerald-500"}`}>
                              {t.status === "pending-accept"
                                ? "Waiting for PC..."
                                : `${pct}% • ${formatSpeed(t.speedBps)}`}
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
                          <div
                            className={`h-full ${t.status === "pending-accept" ? "bg-sky-500 animate-pulse" : "bg-emerald-500"}`}
                            style={{ width: `${t.status === "pending-accept" ? 35 : pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === "activity" && (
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
              onOpenFile={(item) => void openNativeSavedFile({ localUri: item.localUri, savedPath: item.savedPath })}
              onCancelTransfer={handleCancelTransfer}
              onRetryTransfer={handleRetryTransfer}
              loadThumbnail={(uri) => getNativeMediaThumbnail(uri)}
              onExport={handleExportHistory}
            />
          )}

          {tab === "cinema" && (
            <CinemaPanel
              profileName={profile.name}
              peers={mergedPeers}
              transfers={transfers}
              loopbackUrl={lanInfo?.loopbackUrl || ""}
              localToken={lanInfo?.lanToken || ""}
            />
          )}

          {tab === "remote" && <RemoteDeckPanel peers={mergedPeers} />}

          {tab === "lens" && <LensPanel profileName={profile.name} peers={mergedPeers} />}
        </main>
      </div>

      {/* Theme-Matched Floating Pill Dock (Bottom Nav — Roomy 5 Core Tabs) */}
      <nav
        aria-label="Primary navigation"
        className="md:hidden fixed bottom-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1.5 rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/92 dark:bg-[#131317]/94 p-1.5 shadow-[0_14px_38px_-10px_rgba(0,0,0,0.48)] backdrop-blur-2xl transition-all duration-300"
      >
        {navItems.map(({ id, label, badge, Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-label={label}
              className={`relative w-12 h-11 rounded-full flex items-center justify-center transition-all duration-300 ease-out active:scale-90 ${
                active
                  ? "bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 ring-2 ring-emerald-500/45 shadow-[0_6px_22px_-4px_rgba(16,185,129,0.5)] scale-105"
                  : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100/80 dark:hover:bg-white/5"
              }`}
            >
              <Icon className="w-5 h-5" />
              {badge !== undefined && badge > 0 && (
                <span
                  className={`absolute top-1.5 right-1.5 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-bold flex items-center justify-center transition ${
                    active ? "bg-emerald-500 text-zinc-950" : "bg-emerald-500/90 text-zinc-950"
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* QR Drop Sheet */}
      {showQrSheet && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setShowQrSheet(false)}
        >
          <div
            className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl bg-white dark:bg-zinc-900 p-6 safe-bottom border-t sm:border border-zinc-200 dark:border-zinc-800 text-center space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">Wi-Fi QR Browser Drop</span>
              <button type="button" onClick={() => setShowQrSheet(false)}>
                <X className="w-4 h-4 text-zinc-400" />
              </button>
            </div>
            <div className="bg-white rounded-2xl p-4 inline-block border border-zinc-200">
              {qrUrl ? (
                <img src={qrUrl} alt="Beam QR" className="w-48 h-48" />
              ) : (
                <div className="w-48 h-48 flex items-center justify-center text-xs text-zinc-500">
                  Starting local Wi-Fi drop...
                </div>
              )}
            </div>
            <p className="text-xs text-zinc-500 leading-relaxed">
              Scan with any phone, tablet, or laptop camera on the same Wi-Fi to send files straight into{" "}
              <strong>Downloads/Beam</strong>.
            </p>
          </div>
        </div>
      )}

      {/* Clean Device & Room Settings Sheet */}
      {showSettingsSheet && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setShowSettingsSheet(false)}
        >
          <form
            onSubmit={saveSettings}
            className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl bg-white dark:bg-zinc-900 p-6 safe-bottom border-t sm:border border-zinc-200 dark:border-zinc-800 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">Device &amp; Pairing Settings</span>
              <button type="button" onClick={() => setShowSettingsSheet(false)}>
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
                  Personal Room Code (optional, for cross-network sync)
                </label>
                <input
                  type="text"
                  value={roomDraft}
                  onChange={(e) => setRoomDraft(e.target.value)}
                  className="w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2.5 font-mono text-sm uppercase outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 py-3 text-sm font-semibold"
            >
              Save Changes
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
