import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import gsap from "gsap";
import {
  BeamSignalingClient,
  WebRTCTransferManager,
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
  type PendingIncomingOffer,
  type TransferItem,
  type TrashPurgeDays,
} from "@beam/core";
import {
  Activity,
  ArrowUpRight,
  Clapperboard,
  Gamepad2,
  Globe,
  Laptop,
  Moon,
  QrCode,
  Radio,
  ScanLine,
  Settings,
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
import { QrDropModal } from "./components/QrDropModal";
import { RemoteDeckPanel } from "./components/RemoteDeckPanel";
import { TransferHistoryPanel } from "./components/TransferHistoryPanel";

type WebTab = "drop" | "transfers" | "cinema" | "remote" | "lens";

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) || "";
const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || "";
const THEME_KEY = "beam_web_dark_v1";
const HISTORY_KEY = "beam_web_history_v1";
const PURGE_KEY = "beam_web_purge_days_v1";

function loadPurgeDays(): TrashPurgeDays {
  const raw = Number(localStorage.getItem(PURGE_KEY) || "0");
  return raw === 7 || raw === 30 ? raw : 0;
}

async function createImageThumbnail(blob: Blob, fileName: string): Promise<string | undefined> {
  const isImg = /\.(jpg|jpeg|png|webp|gif|bmp)$/i.test(fileName) || blob.type.startsWith("image/");
  if (!isImg) return undefined;
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const maxSide = 512;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL("image/jpeg", 0.88));
        } else {
          resolve(undefined);
        }
      } catch {
        resolve(undefined);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(undefined);
    };
    img.src = url;
  });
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
  const [tab, setTab] = useState<WebTab>("drop");
  const [dark, setDark] = useState<boolean>(() => {
    const saved = localStorage.getItem(THEME_KEY);
    return saved ? saved === "1" : true;
  });

  const [profile, setProfile] = useState<LocalDeviceProfile>(() => {
    const base = loadOrCreateDeviceProfile();
    const params = new URLSearchParams(window.location.search);
    const pairRoom = params.get("room") || params.get("guest");
    if (pairRoom) {
      const updated = { ...base, roomCode: normalizeRoomCode(pairRoom) };
      saveDeviceProfile(updated);
      return updated;
    }
    return base;
  });

  const [guestMode] = useState<boolean>(() =>
    Boolean(new URLSearchParams(window.location.search).get("guest"))
  );
  const [autoAcceptPaired, setAutoAcceptPaired] = useState<boolean>(true);
  const autoAcceptRef = useRef(autoAcceptPaired);
  autoAcceptRef.current = autoAcceptPaired;

  const [peers, setPeers] = useState<PeerDevice[]>([]);
  const peersRef = useRef<PeerDevice[]>([]);
  peersRef.current = peers;
  const [purgeDays, setPurgeDays] = useState<TrashPurgeDays>(() => loadPurgeDays());
  const [transfers, setTransfers] = useState<TransferItem[]>(() =>
    purgeExpiredTrash(loadTransferHistory(HISTORY_KEY), loadPurgeDays())
  );
  const [incomingOffers, setIncomingOffers] = useState<PendingIncomingOffer[]>([]);
  const [status, setStatus] = useState<"offline" | "connecting" | "connected">("offline");
  const [showQr, setShowQr] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [roomDraft, setRoomDraft] = useState(profile.roomCode);
  const [nameDraft, setNameDraft] = useState(profile.name);
  const [dragPeerId, setDragPeerId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const targetPeerRef = useRef<PeerDevice | null>(null);
  const signalingRef = useRef<BeamSignalingClient | null>(null);
  const rtcRef = useRef<WebRTCTransferManager | null>(null);
  const activeXhrRef = useRef<Map<string, XMLHttpRequest>>(new Map());
  const cancelledIdsRef = useRef<Set<string>>(new Set());
  const sentFilesRef = useRef<Map<string, File>>(new Map());

  useEffect(() => {
    localStorage.setItem(THEME_KEY, dark ? "1" : "0");
    document.documentElement.classList.toggle("dark", dark);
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
    localStorage.setItem(PURGE_KEY, String(purgeDays));
    setTransfers((prev) => purgeExpiredTrash(prev, purgeDays));
  }, [purgeDays]);

  useEffect(() => {
    saveTransferHistory(HISTORY_KEY, transfers);
  }, [transfers]);

  const upsertTransfer = useCallback((item: TransferItem) => {
    const peer = peersRef.current.find((p) => p.deviceId === item.peerId || p.name === item.peerName);
    const enriched = peer && !item.peerKind ? { ...item, peerKind: peer.kind } : item;
    setTransfers((prev) => mergeTransferUpdate(prev, enriched));
  }, []);

  useEffect(() => {
    const sig = new BeamSignalingClient(SUPABASE_URL, SUPABASE_KEY, profile, {
      onPeersChange: setPeers,
      onSignal: (signal) => {
        void rtcRef.current?.handleSignal(signal);
      },
      onStatusChange: setStatus,
    });

    const rtc = new WebRTCTransferManager(profile.deviceId, profile.name, profile.kind, {
      sendSignal: (signal) => sig.sendSignal(signal),
      onIncomingOffer: (offer) => {
        setIncomingOffers((prev) =>
          prev.some((o) => o.transferId === offer.transferId) ? prev : [offer, ...prev]
        );
      },
      onTransferProgress: upsertTransfer,
      onFileReceived: (transferId, fileName, blob) => {
        const downloadUrl = URL.createObjectURL(blob);
        setTransfers((prev) =>
          prev.map((t) =>
            t.id === transferId
              ? { ...t, status: "completed", bytesTransferred: t.fileSize, downloadUrl }
              : t
          )
        );
        void createImageThumbnail(blob, fileName).then((thumbDataUrl) => {
          if (thumbDataUrl) {
            setTransfers((prev) =>
              prev.map((t) => (t.id === transferId ? { ...t, thumbDataUrl } : t))
            );
          }
        });
        const a = document.createElement("a");
        a.href = downloadUrl;
        a.download = fileName;
        a.click();
      },
      isAutoAcceptPaired: () => autoAcceptRef.current,
    });

    signalingRef.current = sig;
    rtcRef.current = rtc;
    void sig.connect();

    return () => {
      sig.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    signalingRef.current?.updateLocalInfo(profile);
    rtcRef.current?.updateIdentity(profile.deviceId, profile.name, profile.kind);
  }, [profile]);

  const sendViaLanHttp = (peer: PeerDevice, file: File, transferId: string, thumbDataUrl?: string): Promise<boolean> => {
    const lanBase = peer.lanUrl;
    if (!lanBase) return Promise.resolve(false);
    const startedAt = Date.now();

    return new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      activeXhrRef.current.set(transferId, xhr);
      const target = `${lanBase.replace(/\/$/, "")}/beam-upload`;
      xhr.open("POST", target, true);
      if (peer.lanToken) xhr.setRequestHeader("X-Beam-Token", peer.lanToken);
      xhr.setRequestHeader("X-Beam-File-Name", encodeURIComponent(file.name));
      xhr.setRequestHeader("X-Beam-File-Size", String(file.size));
      xhr.setRequestHeader("X-Beam-Sender-Id", profile.deviceId);
      xhr.setRequestHeader("X-Beam-Sender-Name", encodeURIComponent(profile.name));
      xhr.setRequestHeader("X-Beam-Room", profile.roomCode);
      xhr.setRequestHeader("X-Beam-Paired", guestMode ? "0" : "1");

      upsertTransfer({
        id: transferId,
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type || "application/octet-stream",
        peerId: peer.deviceId,
        peerName: peer.name,
        peerKind: peer.kind,
        direction: "send",
        transport: "lan-http",
        status: "transferring",
        bytesTransferred: 0,
        speedBps: 0,
        thumbDataUrl,
        createdAt: startedAt,
      });

      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable) return;
        const elapsed = Math.max(0.1, (Date.now() - startedAt) / 1000);
        upsertTransfer({
          id: transferId,
          fileName: file.name,
          fileSize: file.size,
          mimeType: file.type || "application/octet-stream",
          peerId: peer.deviceId,
          peerName: peer.name,
          peerKind: peer.kind,
          direction: "send",
          transport: "lan-http",
          status: "transferring",
          bytesTransferred: e.loaded,
          speedBps: e.loaded / elapsed,
          thumbDataUrl,
          createdAt: startedAt,
        });
      };

      xhr.onload = () => {
        activeXhrRef.current.delete(transferId);
        if (xhr.status >= 200 && xhr.status < 300) {
          upsertTransfer({
            id: transferId,
            fileName: file.name,
            fileSize: file.size,
            mimeType: file.type || "application/octet-stream",
            peerId: peer.deviceId,
            peerName: peer.name,
            peerKind: peer.kind,
            direction: "send",
            transport: "lan-http",
            status: "completed",
            bytesTransferred: file.size,
            speedBps: 0,
            thumbDataUrl,
            createdAt: startedAt,
          });
          resolve(true);
        } else {
          resolve(false);
        }
      };

      xhr.onabort = () => {
        activeXhrRef.current.delete(transferId);
        upsertTransfer({
          id: transferId,
          fileName: file.name,
          fileSize: file.size,
          mimeType: file.type || "application/octet-stream",
          peerId: peer.deviceId,
          peerName: peer.name,
          peerKind: peer.kind,
          direction: "send",
          transport: "lan-http",
          status: "failed",
          bytesTransferred: 0,
          speedBps: 0,
          thumbDataUrl,
          error: "Cancelled by user",
          createdAt: startedAt,
        });
        resolve(false);
      };

      xhr.onerror = () => {
        activeXhrRef.current.delete(transferId);
        resolve(false);
      };
      xhr.send(file);
    });
  };

  const sendFilesToPeer = async (peer: PeerDevice, fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    for (const file of files) {
      const tid = newUuid();
      sentFilesRef.current.set(tid, file);
      const thumbDataUrl = await createImageThumbnail(file, file.name);
      if (thumbDataUrl) {
        upsertTransfer({
          id: tid,
          fileName: file.name,
          fileSize: file.size,
          mimeType: file.type || "application/octet-stream",
          peerId: peer.deviceId,
          peerName: peer.name,
          peerKind: peer.kind,
          direction: "send",
          transport: peer.lanUrl && window.location.protocol === "http:" ? "lan-http" : "webrtc",
          status: "pending-accept",
          bytesTransferred: 0,
          speedBps: 0,
          thumbDataUrl,
          createdAt: Date.now(),
        });
      }

      let sentViaLan = false;
      if (peer.lanUrl && window.location.protocol === "http:") {
        sentViaLan = await sendViaLanHttp(peer, file, tid, thumbDataUrl);
      }
      if (!sentViaLan && !cancelledIdsRef.current.has(tid) && rtcRef.current) {
        await rtcRef.current.sendFile(tid, peer.deviceId, peer.name, file, !guestMode);
      }
    }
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

  const handleHardDelete = (id: string) => {
    const target = transfers.find((t) => t.id === id);
    if (target && (target.status === "transferring" || target.status === "pending-accept")) {
      handleCancelTransfer(id);
    }
    setTransfers((prev) => {
      if (target?.downloadUrl) URL.revokeObjectURL(target.downloadUrl);
      return prev.filter((t) => t.id !== id);
    });
  };

  const handleHardDeleteMany = (ids: string[]) => {
    const setIds = new Set(ids);
    for (const t of transfers) {
      if (setIds.has(t.id) && (t.status === "transferring" || t.status === "pending-accept")) {
        handleCancelTransfer(t.id);
      }
    }
    setTransfers((prev) => {
      for (const t of prev) {
        if (setIds.has(t.id) && t.downloadUrl) URL.revokeObjectURL(t.downloadUrl);
      }
      return prev.filter((t) => !setIds.has(t.id));
    });
  };

  const handleClearVisible = (ids: string[]) => {
    handleSoftDeleteMany(ids);
  };

  const handleRestoreAllTrash = () => {
    setTransfers((prev) => prev.map((t) => (t.deletedAt ? { ...t, deletedAt: undefined } : t)));
  };

  const handleEmptyTrash = () => {
    setTransfers((prev) => {
      for (const t of prev) {
        if (t.deletedAt && t.downloadUrl) URL.revokeObjectURL(t.downloadUrl);
      }
      return prev.filter((t) => !t.deletedAt);
    });
  };

  const handleCancelTransfer = (id: string) => {
    cancelledIdsRef.current.add(id);
    const xhr = activeXhrRef.current.get(id);
    if (xhr) {
      xhr.abort();
      return;
    }
    rtcRef.current?.cancelTransfer(id);
  };

  const handleRetryTransfer = (item: TransferItem) => {
    const peer = peersRef.current.find((p) => p.deviceId === item.peerId || p.name === item.peerName);
    const cachedFile = sentFilesRef.current.get(item.id);
    if (!peer || !cachedFile) return;
    void sendFilesToPeer(peer, [cachedFile]);
  };

  const canRetryTransfer = (item: TransferItem) =>
    sentFilesRef.current.has(item.id) &&
    peers.some((p) => p.deviceId === item.peerId || p.name === item.peerName);

  const activeTransfers = transfers.filter((t) => !t.deletedAt && t.status === "transferring");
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
  }, [tab, peers.length]);

  return (
    <div className="relative min-h-screen bg-zinc-50 dark:bg-[#070709] text-zinc-950 dark:text-zinc-100 flex flex-col overflow-x-hidden">
      <BeamScene3D dark={dark} activeStreams={activeTransfers.length} peerCount={peers.length} />

      <header className="border-b border-zinc-200/80 dark:border-zinc-800/70 bg-white/85 dark:bg-[#09090b]/80 backdrop-blur-xl sticky top-0 z-30">
        <div className="max-w-4xl mx-auto px-4 h-15 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <BeamLogo size={28} />
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold tracking-tight text-base">Beam</span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                    status === "connected"
                      ? "bg-emerald-500/15 text-emerald-500"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
                  }`}
                >
                  <Wifi className="w-2.5 h-2.5" />
                  {status === "connected" ? "Radar Live" : "Ready"}
                </span>
              </div>
              <div className="text-[11px] text-zinc-500">{profile.name}</div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowQr(true)}
              className="flex items-center gap-1.5 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-3.5 py-2 text-xs font-semibold hover:opacity-90 active:scale-95 transition"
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
                setShowSettings(true);
              }}
              className="p-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300"
              aria-label="Settings"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 max-w-4xl w-full mx-auto px-4 py-6 space-y-5 flex-1">
        {/* Clean Pill Navigation */}
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-2xl bg-zinc-200/70 dark:bg-zinc-900 p-1 gap-1">
            {[
              { id: "drop" as WebTab, label: "Drop", badge: peers.length, Icon: Radio },
              { id: "transfers" as WebTab, label: "Transfers", badge: activeTransfers.length, Icon: Activity },
              { id: "cinema" as WebTab, label: "Stream", badge: 0, Icon: Clapperboard },
              { id: "remote" as WebTab, label: "Remote", badge: 0, Icon: Gamepad2 },
              { id: "lens" as WebTab, label: "Lens", badge: 0, Icon: ScanLine },
            ].map(({ id, label, badge, Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold transition ${
                    active
                      ? "bg-white dark:bg-zinc-950 text-zinc-950 dark:text-white shadow-sm"
                      : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                  {badge > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-emerald-500 text-zinc-950 text-[10px] font-bold">
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="*/*"
          className="hidden"
          onChange={(e) => {
            const peer = targetPeerRef.current;
            if (peer && e.target.files?.length) {
              void sendFilesToPeer(peer, e.target.files);
            }
            e.target.value = "";
          }}
        />

        {tab === "drop" && (
          <div ref={dropStageRef} className="space-y-4">
            {/* Interactive 3D Wolf Studio Banner */}
            <div className="beam-stagger-card rounded-3xl border border-zinc-200 dark:border-white/10 bg-white/80 dark:bg-zinc-900/65 backdrop-blur-xl p-5 flex items-center justify-between gap-4 shadow-sm">
              <div className="space-y-1.5 min-w-0">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-500">
                  <Wifi className="w-3 h-3" />
                  <span>Direct Cross-Device Studio</span>
                </div>
                <h1 className="text-lg sm:text-xl font-bold tracking-tight">
                  Instant AirDrop for Web, Android &amp; Windows
                </h1>
                <p className="text-xs text-zinc-500 max-w-md leading-relaxed">
                  Room <code className="font-mono font-semibold text-zinc-800 dark:text-zinc-200">{profile.roomCode}</code> is live. Share photos, PDFs, or multi-GB movies directly across your devices.
                </p>
              </div>
              <div className="flex items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500/[0.1] via-zinc-950/10 to-sky-500/[0.08] dark:from-emerald-500/[0.12] dark:via-zinc-950/50 dark:to-sky-500/[0.08] border border-emerald-500/20 p-1 shrink-0">
                <BeamMascot3D
                  dark={dark}
                  activeStreams={activeTransfers.length}
                  className="w-24 h-24 sm:w-32 sm:h-32"
                />
              </div>
            </div>

            {peers.length === 0 ? (
              <div className="beam-stagger-card relative overflow-hidden rounded-3xl border border-zinc-200 dark:border-white/10 bg-white/80 dark:bg-zinc-900/65 backdrop-blur-xl p-12 text-center space-y-4">
                <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
                  <span className="absolute inset-0 rounded-full border border-emerald-500/35 beam-pulse" />
                  <span className="absolute inset-2 rounded-full border border-zinc-400/30 dark:border-zinc-600/50 beam-pulse" style={{ animationDelay: "0.7s" }} />
                  <div className="w-12 h-12 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 flex items-center justify-center shadow-lg beam-float">
                    <Radio className="w-5 h-5" />
                  </div>
                </div>
                <div>
                  <div className="text-base font-semibold">Waiting for your Phone, Tablet, or PC...</div>
                  <p className="text-xs text-zinc-500 max-w-sm mx-auto mt-1 leading-relaxed">
                    Open Beam on your other devices with Room <code className="font-mono">{profile.roomCode}</code>, or click{" "}
                    <strong>QR Drop</strong> to pair in one scan.
                  </p>
                </div>
                <div className="flex justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowQr(true)}
                    className="rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-4 py-2.5 text-xs font-semibold"
                  >
                    Show Pair QR
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSettings(true)}
                    className="rounded-2xl border border-zinc-200 dark:border-zinc-700 px-4 py-2.5 text-xs font-semibold"
                  >
                    Enter Room Code
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {peers.map((peer) => {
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
                        if (e.dataTransfer.files?.length) {
                          void sendFilesToPeer(peer, e.dataTransfer.files);
                        }
                      }}
                      className={`beam-stagger-card group relative overflow-hidden rounded-3xl border p-4 flex flex-col justify-between gap-4 transition-all duration-200 backdrop-blur-xl ${
                        dragging
                          ? "border-emerald-400 bg-emerald-500/15 scale-[1.01]"
                          : peer.paired
                            ? "border-emerald-500/35 bg-gradient-to-br from-emerald-500/[0.08] via-white/85 to-white/75 dark:from-emerald-500/[0.08] dark:via-zinc-900/80 dark:to-zinc-950/85 shadow-[0_12px_30px_-14px_rgba(16,185,129,0.28)]"
                            : "border-zinc-200 dark:border-white/10 bg-white/80 dark:bg-zinc-900/70 hover:border-zinc-300 dark:hover:border-white/25 hover:-translate-y-0.5"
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
                                {peer.via === "both" ? "LAN Direct + Cloud" : "WebRTC P2P"}
                              </span>
                            </div>
                          </div>
                        </div>
                        {peer.paired && (
                          <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-500 shrink-0">
                            Paired
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          targetPeerRef.current = peer;
                          fileInputRef.current?.click();
                        }}
                        className="w-full flex items-center justify-center gap-2 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 py-2.5 text-xs font-semibold hover:opacity-90 active:scale-[0.98] transition shadow-sm"
                      >
                        <ArrowUpRight className="w-4 h-4" />
                        <span>{dragging ? "Drop to Send!" : "Send Files / Movies"}</span>
                      </button>
                    </div>
                  );
                })}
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
                      className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-3.5 space-y-1.5"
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
          </div>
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
            onCancelTransfer={handleCancelTransfer}
            onRetryTransfer={handleRetryTransfer}
            canRetryTransfer={canRetryTransfer}
          />
        )}

        {tab === "cinema" && <CinemaPanel peers={peers} />}

        {tab === "remote" && <RemoteDeckPanel peers={peers} />}

        {tab === "lens" && <LensPanel peers={peers} />}
      </main>

      {showQr && <QrDropModal roomCode={profile.roomCode} onClose={() => setShowQr(false)} />}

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
                <label className="block text-xs text-zinc-500 mb-1">Personal Room Code</label>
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
                <span className="font-medium">Auto-Accept Paired Devices</span>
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

      {incomingOffers.length > 0 && (
        <div className="fixed bottom-5 right-5 z-50 w-full max-w-sm space-y-2 px-4 sm:px-0">
          {incomingOffers.map((offer) => (
            <div
              key={offer.transferId}
              className="rounded-3xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 p-4 shadow-2xl space-y-3"
            >
              <div>
                <div className="text-xs font-semibold text-emerald-500">Incoming File</div>
                <div className="text-sm font-semibold truncate">{offer.fileName}</div>
                <div className="text-xs text-zinc-500">
                  From {offer.fromName} &bull; {formatBytes(offer.fileSize)}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void rtcRef.current?.declineIncoming(offer.transferId);
                    setIncomingOffers((prev) => prev.filter((o) => o.transferId !== offer.transferId));
                  }}
                  className="py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-semibold"
                >
                  Decline
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void rtcRef.current?.acceptIncoming(offer.transferId);
                    setIncomingOffers((prev) => prev.filter((o) => o.transferId !== offer.transferId));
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
