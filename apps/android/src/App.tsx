import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App as CapApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";
import QRCode from "qrcode";
import {
  Activity,
  ArrowDownToLine,
  ArrowUpRight,
  Check,
  Clipboard,
  Copy,
  ExternalLink,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Laptop,
  Moon,
  QrCode,
  Radio,
  Send,
  Settings2,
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
import {
  AndroidSignalingClient,
  formatBytes,
  formatSpeed,
  loadOrCreateProfile,
  newUuid,
  normalizeRoomCode,
  saveProfile,
  type ClipboardEntry,
  type DeviceKind,
  type LocalDeviceProfile,
  type PeerDevice,
  type TransferItem,
} from "./lib/beamCore";
import {
  consumePendingShare,
  downloadUrlToBeam,
  onBeamLanPeers,
  onBeamProgress,
  onBeamShare,
  pickNativeFiles,
  readNativeClipboard,
  startLanServices,
  streamUriToLan,
  updateLanIdentity,
  writeNativeClipboard,
  type LanPeerEvent,
  type NativeShareBundle,
  type NativeSharedFile,
} from "./lib/nativeBridge";

type TabId = "drop" | "clipboard" | "activity";

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) || "";
const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || "";
const THEME_KEY = "beam_android_dark_v1";
const TRUST_KEY = "beam_trusted_ids_v1";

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

  const [lanInfo, setLanInfo] = useState<{ lanUrl: string; lanToken: string } | null>(null);
  const [cloudPeers, setCloudPeers] = useState<PeerDevice[]>([]);
  const [lanPeers, setLanPeers] = useState<LanPeerEvent[]>([]);
  const [clipboardItems, setClipboardItems] = useState<ClipboardEntry[]>([]);
  const [clipInput, setClipInput] = useState("");
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [queuedSharedFiles, setQueuedSharedFiles] = useState<NativeSharedFile[]>([]);
  const [cloudStatus, setCloudStatus] = useState<"offline" | "connecting" | "connected">("offline");

  const [showQrSheet, setShowQrSheet] = useState(false);
  const [showSettingsSheet, setShowSettingsSheet] = useState(false);
  const [qrUrl, setQrUrl] = useState("");
  const [roomDraft, setRoomDraft] = useState(profile.roomCode);
  const [nameDraft, setNameDraft] = useState(profile.name);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const sigRef = useRef<AndroidSignalingClient | null>(null);
  const fallbackFileRef = useRef<HTMLInputElement | null>(null);

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    localStorage.setItem(THEME_KEY, dark ? "1" : "0");
    document.documentElement.classList.toggle("dark", dark);
    if (Capacitor.isNativePlatform()) {
      void StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light });
      void StatusBar.setBackgroundColor({ color: dark ? "#09090b" : "#ffffff" });
    }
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

  const handleIncomingShareBundle = useCallback(
    (bundle: NativeShareBundle | null) => {
      if (!bundle) return;
      if (bundle.text && bundle.text.trim()) {
        setClipInput(bundle.text.trim());
        setTab("clipboard");
        flashToast("Shared text ready to Beam");
      }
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
      onClip: (entry) => {
        setClipboardItems((prev) =>
          prev.some((x) => x.id === entry.id) ? prev : [entry, ...prev].slice(0, 30)
        );
      },
      onClipHistory: setClipboardItems,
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

  const handleBeamClip = async (overrideText?: string) => {
    const val = (overrideText ?? clipInput).trim();
    if (!val || !sigRef.current) return;
    const entry = await sigRef.current.sendClipboard(val);
    setClipboardItems((prev) => [entry, ...prev].slice(0, 30));
    if (!overrideText) setClipInput("");
    flashToast("Beamed to paired devices");
  };

  const handlePasteAndBeam = async () => {
    const clip = await readNativeClipboard();
    if (clip.trim()) {
      await handleBeamClip(clip);
    } else {
      flashToast("Clipboard is empty");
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

  const activeTransfers = transfers.filter(
    (t) => t.status === "transferring" || t.status === "pending-accept"
  );

  const navItems: { id: TabId; label: string; badge?: number; Icon: typeof Radio }[] = [
    { id: "drop", label: "Drop", badge: mergedPeers.length || undefined, Icon: Radio },
    { id: "clipboard", label: "Clipboard", badge: clipboardItems.length || undefined, Icon: Clipboard },
    { id: "activity", label: "Transfers", badge: activeTransfers.length || undefined, Icon: Activity },
  ];

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-zinc-50 dark:bg-[#09090b] text-zinc-950 dark:text-zinc-100 select-none overflow-hidden">
      {/* Clean Stash-Style Header */}
      <header className="safe-top shrink-0 flex items-center justify-between px-4 pb-3 border-b border-zinc-200 dark:border-zinc-800/80 bg-white/95 dark:bg-[#09090b]/95 backdrop-blur">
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
            onClick={() => setDark((d) => !d)}
            className="p-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300"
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
            className="p-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300"
            aria-label="Device settings"
          >
            <Settings2 className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Responsive Tablet Left Rail + Main Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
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
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500 text-black">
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

        <main className="flex-1 overflow-y-auto px-4 pt-4 pb-24 space-y-4">
          {toast && (
            <div className="rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-300 px-4 py-2.5 text-xs font-medium text-center">
              {toast}
            </div>
          )}

          {tab === "drop" && (
            <>
              {queuedSharedFiles.length > 0 && (
                <div className="rounded-3xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-amber-600 dark:text-amber-300">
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
                <div className="rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-8 text-center space-y-4">
                  <div className="relative w-16 h-16 mx-auto flex items-center justify-center">
                    <span className="absolute inset-0 rounded-full border-2 border-zinc-400/50 dark:border-zinc-600 beam-radar-ring" />
                    <div className="w-12 h-12 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center">
                      <Radio className="w-6 h-6" />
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

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {mergedPeers.map((peer) => (
                      <div
                        key={peer.deviceId}
                        className="rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75 p-4 flex flex-col justify-between gap-4 shadow-sm"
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
                          className="w-full flex items-center justify-center gap-2 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 py-3 text-xs font-semibold active:scale-[0.98] transition"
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
                          <span className={`font-semibold shrink-0 ${t.status === "pending-accept" ? "text-amber-500" : "text-emerald-500"}`}>
                            {t.status === "pending-accept"
                              ? "Waiting for PC..."
                              : `${pct}% • ${formatSpeed(t.speedBps)}`}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                          <div
                            className={`h-full ${t.status === "pending-accept" ? "bg-amber-500 animate-pulse" : "bg-emerald-500"}`}
                            style={{ width: `${t.status === "pending-accept" ? 35 : pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {tab === "clipboard" && (
            <div className="max-w-2xl mx-auto space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold">Universal Clipboard</h2>
                  <p className="text-xs text-zinc-500">
                    Auto-expires in 10 minutes across your paired devices
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handlePasteAndBeam()}
                  className="rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-3.5 py-2 text-xs font-semibold active:scale-95 transition shrink-0"
                >
                  Paste &amp; Beam
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleBeamClip();
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={clipInput}
                  onChange={(e) => setClipInput(e.target.value)}
                  placeholder="Type or paste a link, OTP, or note..."
                  className="flex-1 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3.5 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-400"
                />
                <button
                  type="submit"
                  className="rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-4 py-3 text-xs font-semibold flex items-center gap-1.5 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Beam</span>
                </button>
              </form>

              <div className="space-y-2">
                {clipboardItems.length === 0 ? (
                  <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-8 text-center text-xs text-zinc-500">
                    Nothing beamed yet. Copy a link on your PC (`Ctrl+Alt+V`) and it pops up here instantly.
                  </div>
                ) : (
                  clipboardItems.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75 p-3.5 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[10px] text-zinc-500 mb-1">
                          <span className="font-semibold text-zinc-700 dark:text-zinc-300">
                            {c.senderName}
                          </span>
                          <span className="uppercase px-1.5 py-0.2 rounded bg-zinc-100 dark:bg-zinc-800">
                            {c.kind}
                          </span>
                        </div>
                        <p className="text-sm break-all line-clamp-3">{c.content}</p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {c.kind === "link" && (
                          <a
                            href={c.content}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-2 rounded-xl bg-zinc-100 dark:bg-zinc-800"
                          >
                            <ExternalLink className="w-4 h-4" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            void writeNativeClipboard(c.content);
                            setCopiedId(c.id);
                            window.setTimeout(() => setCopiedId(null), 1500);
                          }}
                          className="p-2 rounded-xl bg-zinc-100 dark:bg-zinc-800"
                        >
                          {copiedId === c.id ? (
                            <Check className="w-4 h-4 text-emerald-500" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === "activity" && (
            <div className="max-w-2xl mx-auto space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold">Transfer History</h2>
                  <p className="text-xs text-zinc-500">
                    Incoming movies, videos, PDFs &amp; photos save to Downloads/Beam
                  </p>
                </div>
                {transfers.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setTransfers([])}
                    className="text-xs text-zinc-500"
                  >
                    Clear
                  </button>
                )}
              </div>

              {transfers.length === 0 ? (
                <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center text-xs text-zinc-500">
                  No transfers yet.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {transfers.map((t) => {
                    const pct =
                      t.fileSize > 0
                        ? Math.min(100, Math.round((t.bytesTransferred / t.fileSize) * 100))
                        : 0;
                    return (
                      <div
                        key={t.id}
                        className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75 p-3.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <FileTypeIcon name={t.fileName} />
                            <div className="min-w-0">
                              <div className="text-sm font-medium truncate">{t.fileName}</div>
                              <div className="text-[11px] text-zinc-500">
                                {t.direction === "send" ? "To" : "From"} {t.peerName} &bull;{" "}
                                {formatBytes(t.fileSize)}
                              </div>
                            </div>
                          </div>
                          <span
                            className={`text-xs font-semibold shrink-0 ${
                              t.status === "completed"
                                ? "text-emerald-500"
                                : t.status === "failed"
                                  ? "text-red-500"
                                  : "text-amber-500"
                            }`}
                          >
                            {t.status === "transferring"
                              ? `${pct}% (${formatSpeed(t.speedBps)})`
                              : t.status === "completed"
                                ? "Saved"
                                : t.status === "pending-accept"
                                  ? "Waiting for PC"
                                  : "Failed"}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                          <div
                            className={`h-full ${
                              t.status === "completed"
                                ? "bg-emerald-500"
                                : t.status === "failed"
                                  ? "bg-red-500"
                                  : t.status === "pending-accept"
                                    ? "bg-amber-500"
                                    : "bg-zinc-900 dark:bg-white"
                            }`}
                            style={{ width: `${t.status === "completed" || t.status === "failed" ? 100 : pct}%` }}
                          />
                        </div>
                        {t.error && (
                          <div
                            className={`text-[11px] break-words ${
                              t.status === "failed" ? "text-red-500 dark:text-red-400" : "text-amber-500"
                            }`}
                          >
                            {t.error}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Mobile Bottom Nav */}
      <nav className="md:hidden safe-bottom shrink-0 grid grid-cols-3 border-t border-zinc-200 dark:border-zinc-800/80 bg-white/95 dark:bg-[#09090b]/95 backdrop-blur px-2 pt-1.5">
        {navItems.map(({ id, label, badge, Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex flex-col items-center justify-center py-1.5 rounded-xl transition ${
                active
                  ? "text-zinc-950 dark:text-white font-semibold"
                  : "text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300"
              }`}
            >
              <div className="relative">
                <Icon className="w-5 h-5" />
                {badge !== undefined && badge > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-[10px] font-bold text-black flex items-center justify-center">
                    {badge}
                  </span>
                )}
              </div>
              <span className="text-[10px] mt-1">{label}</span>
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
