import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BeamSignalingClient,
  WebRTCTransferManager,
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
  type PendingIncomingOffer,
  type TransferItem,
} from "@beam/core";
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
  Smartphone,
  Sun,
  Tablet,
  Wifi,
  X,
} from "lucide-react";
import { BeamLogo } from "./components/BeamLogo";
import { QrDropModal } from "./components/QrDropModal";

type WebTab = "drop" | "clipboard" | "transfers";

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) || "";
const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || "";
const THEME_KEY = "beam_web_dark_v1";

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
  const [clipboardItems, setClipboardItems] = useState<ClipboardEntry[]>([]);
  const [clipInput, setClipInput] = useState("");
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [incomingOffers, setIncomingOffers] = useState<PendingIncomingOffer[]>([]);
  const [status, setStatus] = useState<"offline" | "connecting" | "connected">("offline");
  const [showQr, setShowQr] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [roomDraft, setRoomDraft] = useState(profile.roomCode);
  const [nameDraft, setNameDraft] = useState(profile.name);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [dragPeerId, setDragPeerId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const targetPeerRef = useRef<PeerDevice | null>(null);
  const signalingRef = useRef<BeamSignalingClient | null>(null);
  const rtcRef = useRef<WebRTCTransferManager | null>(null);

  useEffect(() => {
    localStorage.setItem(THEME_KEY, dark ? "1" : "0");
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  const upsertTransfer = useCallback((item: TransferItem) => {
    setTransfers((prev) => {
      const idx = prev.findIndex((t) => t.id === item.id);
      if (idx >= 0) return prev.map((t) => (t.id === item.id ? { ...t, ...item } : t));
      return [item, ...prev].slice(0, 35);
    });
  }, []);

  useEffect(() => {
    const sig = new BeamSignalingClient(SUPABASE_URL, SUPABASE_KEY, profile, {
      onPeersChange: setPeers,
      onClipboardItem: (entry) => {
        setClipboardItems((prev) =>
          prev.some((x) => x.id === entry.id) ? prev : [entry, ...prev].slice(0, 30)
        );
      },
      onClipboardHistory: setClipboardItems,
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

  const sendViaLanHttp = (peer: PeerDevice, file: File): Promise<boolean> => {
    const lanBase = peer.lanUrl;
    if (!lanBase) return Promise.resolve(false);
    const transferId = newUuid();
    const startedAt = Date.now();

    return new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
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
        direction: "send",
        transport: "lan-http",
        status: "transferring",
        bytesTransferred: 0,
        speedBps: 0,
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
          direction: "send",
          transport: "lan-http",
          status: "transferring",
          bytesTransferred: e.loaded,
          speedBps: e.loaded / elapsed,
          createdAt: startedAt,
        });
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          upsertTransfer({
            id: transferId,
            fileName: file.name,
            fileSize: file.size,
            mimeType: file.type || "application/octet-stream",
            peerId: peer.deviceId,
            peerName: peer.name,
            direction: "send",
            transport: "lan-http",
            status: "completed",
            bytesTransferred: file.size,
            speedBps: 0,
            createdAt: startedAt,
          });
          resolve(true);
        } else {
          resolve(false);
        }
      };

      xhr.onerror = () => resolve(false);
      xhr.send(file);
    });
  };

  const sendFilesToPeer = async (peer: PeerDevice, fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    for (const file of files) {
      let sentViaLan = false;
      if (peer.lanUrl && window.location.protocol === "http:") {
        sentViaLan = await sendViaLanHttp(peer, file);
      }
      if (!sentViaLan && rtcRef.current) {
        await rtcRef.current.sendFile(newUuid(), peer.deviceId, peer.name, file, !guestMode);
      }
    }
  };

  const handleSendClipboard = async (textOverride?: string) => {
    const val = (textOverride ?? clipInput).trim();
    if (!val || !signalingRef.current) return;
    const entry = await signalingRef.current.sendClipboard(val);
    setClipboardItems((prev) => [entry, ...prev].slice(0, 30));
    if (!textOverride) setClipInput("");
  };

  const handlePasteAndBeam = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip.trim()) await handleSendClipboard(clip);
    } catch {}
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

  const visibleClipboard = useMemo(() => {
    const now = Date.now();
    return clipboardItems.filter((c) => Date.parse(c.expiresAt) > now);
  }, [clipboardItems]);

  const activeTransfers = transfers.filter((t) => t.status === "transferring");

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-[#09090b] text-zinc-950 dark:text-zinc-100 flex flex-col">
      <header className="border-b border-zinc-200 dark:border-zinc-800/80 bg-white/95 dark:bg-[#09090b]/95 backdrop-blur sticky top-0 z-30">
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
                setShowSettings(true);
              }}
              className="p-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300"
              aria-label="Settings"
            >
              <Settings2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-4xl w-full mx-auto px-4 py-6 space-y-5 flex-1">
        {/* Clean Pill Navigation */}
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-2xl bg-zinc-200/70 dark:bg-zinc-900 p-1 gap-1">
            {[
              { id: "drop" as WebTab, label: "Drop", badge: peers.length, Icon: Radio },
              { id: "clipboard" as WebTab, label: "Clipboard", badge: visibleClipboard.length, Icon: Clipboard },
              { id: "transfers" as WebTab, label: "Transfers", badge: activeTransfers.length, Icon: Activity },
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
                    <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-black text-[10px] font-bold">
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
          <>
            {peers.length === 0 ? (
              <div className="rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 p-12 text-center space-y-4">
                <div className="relative w-16 h-16 mx-auto flex items-center justify-center">
                  <span className="absolute inset-0 rounded-full border-2 border-zinc-400/50 dark:border-zinc-600 beam-pulse" />
                  <div className="w-12 h-12 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center">
                    <Radio className="w-6 h-6" />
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
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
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
                      className={`rounded-3xl border p-4 flex flex-col justify-between gap-4 transition ${
                        dragging
                          ? "border-zinc-900 dark:border-white bg-zinc-100 dark:bg-zinc-800"
                          : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center shrink-0">
                          <DeviceIcon kind={peer.kind} />
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-sm truncate">{peer.name}</div>
                          <div className="flex items-center gap-1.5 text-[11px] text-emerald-500 font-medium mt-0.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            <span>{peer.via === "both" ? "LAN + P2P Ready" : "WebRTC P2P"}</span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          targetPeerRef.current = peer;
                          fileInputRef.current?.click();
                        }}
                        className="w-full flex items-center justify-center gap-2 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 py-2.5 text-xs font-semibold hover:opacity-90 active:scale-[0.99] transition"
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
          <div className="max-w-2xl mx-auto space-y-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-zinc-500">
                Beamed links, OTPs &amp; snippets auto-expire after 10 minutes
              </p>
              <button
                type="button"
                onClick={() => void handlePasteAndBeam()}
                className="rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-3.5 py-2 text-xs font-semibold shrink-0"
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
                placeholder="Send a link, OTP, or note..."
                className="flex-1 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3.5 py-3 text-sm outline-none"
              />
              <button
                type="submit"
                className="rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-4 py-3 text-xs font-semibold flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Beam</span>
              </button>
            </form>

            <div className="space-y-2">
              {visibleClipboard.length === 0 ? (
                <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-8 text-center text-xs text-zinc-500">
                  No active clips yet.
                </div>
              ) : (
                visibleClipboard.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75 p-3.5 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[10px] text-zinc-500 mb-0.5 font-medium">{c.senderName}</div>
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
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(c.content);
                            setCopiedId(c.id);
                            window.setTimeout(() => setCopiedId(null), 1500);
                          } catch {}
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

        {tab === "transfers" && (
          <div className="max-w-2xl mx-auto space-y-2.5">
            {transfers.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center text-xs text-zinc-500">
                No file transfers yet.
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
                    {t.downloadUrl && (
                      <a
                        href={t.downloadUrl}
                        download={t.fileName}
                        className="inline-flex items-center gap-1 text-xs text-emerald-500 hover:underline"
                      >
                        <ArrowDownToLine className="w-3.5 h-3.5" /> Save file
                      </a>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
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
                <div className="text-xs font-semibold text-amber-500">Incoming File</div>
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
