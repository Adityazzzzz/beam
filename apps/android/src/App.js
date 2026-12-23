import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App as CapApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";
import QRCode from "qrcode";
import { Activity, ArrowUpRight, Check, Clipboard, Copy, ExternalLink, FileText, Film, Globe, Image as ImageIcon, Laptop, Moon, QrCode, Radio, Send, Settings2, Share2, Shield, ShieldCheck, Smartphone, Sun, Tablet, Wifi, X, } from "lucide-react";
import { BeamLogo } from "./components/BeamLogo";
import { AndroidSignalingClient, formatBytes, formatSpeed, loadOrCreateProfile, newUuid, normalizeRoomCode, saveProfile, } from "./lib/beamCore";
import { consumePendingShare, downloadUrlToBeam, onBeamLanPeers, onBeamProgress, onBeamShare, pickNativeFiles, readNativeClipboard, startLanServices, streamUriToLan, updateLanIdentity, writeNativeClipboard, } from "./lib/nativeBridge";
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || "";
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || "";
const THEME_KEY = "beam_android_dark_v1";
const TRUST_KEY = "beam_trusted_ids_v1";
function DeviceIcon({ kind, className = "w-5 h-5" }) {
    switch (kind) {
        case "desktop":
            return _jsx(Laptop, { className: className });
        case "tablet":
            return _jsx(Tablet, { className: className });
        case "android":
            return _jsx(Smartphone, { className: className });
        case "web":
        default:
            return _jsx(Globe, { className: className });
    }
}
function FileTypeIcon({ name }) {
    const lower = name.toLowerCase();
    if (/\.(mp4|mkv|mov|avi|webm)$/.test(lower))
        return _jsx(Film, { className: "w-4 h-4 text-amber-500" });
    if (/\.(jpg|jpeg|png|webp|gif|heic)$/.test(lower))
        return _jsx(ImageIcon, { className: "w-4 h-4 text-sky-500" });
    return _jsx(FileText, { className: "w-4 h-4 text-zinc-400" });
}
export default function App() {
    const [tab, setTab] = useState("drop");
    const [dark, setDark] = useState(() => {
        const saved = localStorage.getItem(THEME_KEY);
        return saved ? saved === "1" : true;
    });
    const [profile, setProfile] = useState(() => loadOrCreateProfile());
    const [trustedIds, setTrustedIds] = useState(() => {
        try {
            const raw = localStorage.getItem(TRUST_KEY);
            return raw ? JSON.parse(raw) : [];
        }
        catch {
            return [];
        }
    });
    const [lanInfo, setLanInfo] = useState(null);
    const [cloudPeers, setCloudPeers] = useState([]);
    const [lanPeers, setLanPeers] = useState([]);
    const [clipboardItems, setClipboardItems] = useState([]);
    const [clipInput, setClipInput] = useState("");
    const [transfers, setTransfers] = useState([]);
    const [queuedSharedFiles, setQueuedSharedFiles] = useState([]);
    const [cloudStatus, setCloudStatus] = useState("offline");
    const [showQrSheet, setShowQrSheet] = useState(false);
    const [showSettingsSheet, setShowSettingsSheet] = useState(false);
    const [qrUrl, setQrUrl] = useState("");
    const [roomDraft, setRoomDraft] = useState(profile.roomCode);
    const [nameDraft, setNameDraft] = useState(profile.name);
    const [copiedId, setCopiedId] = useState(null);
    const [toast, setToast] = useState(null);
    const sigRef = useRef(null);
    const fallbackFileRef = useRef(null);
    const flashToast = useCallback((msg) => {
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
        }
        catch { }
    }, [trustedIds]);
    const upsertTransfer = useCallback((item) => {
        setTransfers((prev) => {
            const idx = prev.findIndex((t) => t.id === item.id);
            if (idx >= 0)
                return prev.map((t) => (t.id === item.id ? { ...t, ...item } : t));
            return [item, ...prev].slice(0, 35);
        });
    }, []);
    const handleIncomingShareBundle = useCallback((bundle) => {
        if (!bundle)
            return;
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
    }, [flashToast]);
    useEffect(() => {
        const sig = new AndroidSignalingClient(SUPABASE_URL, SUPABASE_KEY, profile, {
            onPeers: setCloudPeers,
            onClip: (entry) => {
                setClipboardItems((prev) => prev.some((x) => x.id === entry.id) ? prev : [entry, ...prev].slice(0, 30));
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
    const mergedPeers = useMemo(() => {
        const map = new Map();
        for (const c of cloudPeers)
            map.set(c.deviceId, c);
        for (const l of lanPeers) {
            const existing = map.get(l.deviceId);
            const isTrusted = trustedIds.includes(l.deviceId) ||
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
            }
            else {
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
        if (!showQrSheet || !lanInfo)
            return;
        const dropLink = `${lanInfo.lanUrl}/?token=${encodeURIComponent(lanInfo.lanToken)}`;
        void QRCode.toDataURL(dropLink, {
            width: 220,
            margin: 2,
            color: { dark: "#09090b", light: "#ffffff" },
        }).then(setQrUrl);
    }, [showQrSheet, lanInfo]);
    const toggleTrust = (deviceId) => {
        setTrustedIds((prev) => prev.includes(deviceId) ? prev.filter((id) => id !== deviceId) : [...prev, deviceId]);
    };
    const sendNativeFilesToPeer = async (peer, files) => {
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
    const handleTapPeer = async (peer) => {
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
        }
        else {
            fallbackFileRef.current?.click();
        }
    };
    const handleBeamClip = async (overrideText) => {
        const val = (overrideText ?? clipInput).trim();
        if (!val || !sigRef.current)
            return;
        const entry = await sigRef.current.sendClipboard(val);
        setClipboardItems((prev) => [entry, ...prev].slice(0, 30));
        if (!overrideText)
            setClipInput("");
        flashToast("Beamed to paired devices");
    };
    const handlePasteAndBeam = async () => {
        const clip = await readNativeClipboard();
        if (clip.trim()) {
            await handleBeamClip(clip);
        }
        else {
            flashToast("Clipboard is empty");
        }
    };
    const saveSettings = (e) => {
        e.preventDefault();
        const cleanName = nameDraft.trim() || profile.name;
        const cleanRoom = normalizeRoomCode(roomDraft) || profile.roomCode;
        const updated = { ...profile, name: cleanName, roomCode: cleanRoom };
        saveProfile(updated);
        setProfile(updated);
        setShowSettingsSheet(false);
        flashToast("Device settings updated");
    };
    const activeTransfers = transfers.filter((t) => t.status === "transferring" || t.status === "pending-accept");
    const navItems = [
        { id: "drop", label: "Drop", badge: mergedPeers.length || undefined, Icon: Radio },
        { id: "clipboard", label: "Clipboard", badge: clipboardItems.length || undefined, Icon: Clipboard },
        { id: "activity", label: "Transfers", badge: activeTransfers.length || undefined, Icon: Activity },
    ];
    return (_jsxs("div", { className: "h-[100dvh] w-full flex flex-col bg-zinc-50 dark:bg-[#09090b] text-zinc-950 dark:text-zinc-100 select-none overflow-hidden", children: [_jsxs("header", { className: "safe-top shrink-0 flex items-center justify-between px-4 pb-3 border-b border-zinc-200 dark:border-zinc-800/80 bg-white/95 dark:bg-[#09090b]/95 backdrop-blur", children: [_jsxs("div", { className: "flex items-center gap-2.5 min-w-0", children: [_jsx(BeamLogo, { size: 26 }), _jsxs("div", { className: "min-w-0", children: [_jsxs("div", { className: "flex items-center gap-2", children: [_jsx("span", { className: "font-bold tracking-tight text-base", children: "Beam" }), _jsxs("span", { className: `inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${cloudStatus === "connected"
                                                    ? "bg-emerald-500/15 text-emerald-500"
                                                    : "bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300"}`, children: [_jsx(Wifi, { className: "w-2.5 h-2.5" }), _jsx("span", { children: cloudStatus === "connected" ? "Wi-Fi + Cloud" : "Wi-Fi Ready" })] })] }), _jsx("div", { className: "text-[11px] text-zinc-500 truncate", children: profile.name })] })] }), _jsxs("div", { className: "flex items-center gap-1.5", children: [_jsxs("button", { type: "button", onClick: () => setShowQrSheet(true), className: "flex items-center gap-1.5 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-3 py-2 text-xs font-semibold active:scale-95 transition", children: [_jsx(QrCode, { className: "w-3.5 h-3.5" }), _jsx("span", { children: "QR Drop" })] }), _jsx("button", { type: "button", onClick: () => setDark((d) => !d), className: "p-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300", "aria-label": "Toggle theme", children: dark ? _jsx(Sun, { className: "w-4 h-4" }) : _jsx(Moon, { className: "w-4 h-4" }) }), _jsx("button", { type: "button", onClick: () => {
                                    setNameDraft(profile.name);
                                    setRoomDraft(profile.roomCode);
                                    setShowSettingsSheet(true);
                                }, className: "p-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300", "aria-label": "Device settings", children: _jsx(Settings2, { className: "w-4 h-4" }) })] })] }), _jsxs("div", { className: "flex-1 flex min-h-0 overflow-hidden", children: [_jsxs("aside", { className: "hidden md:flex w-52 shrink-0 flex-col justify-between border-r border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-950/60 p-3", children: [_jsx("div", { className: "space-y-1", children: navItems.map(({ id, label, badge, Icon }) => {
                                    const active = tab === id;
                                    return (_jsxs("button", { type: "button", onClick: () => setTab(id), className: `w-full flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-sm font-medium transition ${active
                                            ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                                            : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900"}`, children: [_jsxs("span", { className: "flex items-center gap-2.5", children: [_jsx(Icon, { className: "w-4 h-4" }), _jsx("span", { children: label })] }), badge !== undefined && (_jsx("span", { className: "text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500 text-black", children: badge }))] }, id));
                                }) }), _jsxs("div", { className: "rounded-2xl border border-zinc-200 dark:border-zinc-800 p-3 text-xs space-y-1", children: [_jsx("div", { className: "font-semibold text-zinc-800 dark:text-zinc-200", children: "Personal Room" }), _jsx("code", { className: "block font-mono text-[11px] text-zinc-500", children: profile.roomCode })] })] }), _jsxs("main", { className: "flex-1 overflow-y-auto px-4 pt-4 pb-24 space-y-4", children: [toast && (_jsx("div", { className: "rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-300 px-4 py-2.5 text-xs font-medium text-center", children: toast })), tab === "drop" && (_jsxs(_Fragment, { children: [queuedSharedFiles.length > 0 && (_jsxs("div", { className: "rounded-3xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-2.5", children: [_jsxs("div", { className: "flex items-center justify-between gap-2", children: [_jsxs("div", { className: "flex items-center gap-2 text-xs font-semibold text-amber-600 dark:text-amber-300", children: [_jsx(Share2, { className: "w-4 h-4" }), _jsxs("span", { children: [queuedSharedFiles.length, " shared file", queuedSharedFiles.length > 1 ? "s" : "", " ready \u2014 tap a device below"] })] }), _jsx("button", { type: "button", onClick: () => setQueuedSharedFiles([]), className: "text-xs text-zinc-500", children: "Clear" })] }), _jsx("div", { className: "space-y-1", children: queuedSharedFiles.map((f, i) => (_jsxs("div", { className: "flex items-center gap-2 rounded-xl bg-white/80 dark:bg-zinc-950/70 px-3 py-2 text-xs", children: [_jsx(FileTypeIcon, { name: f.name }), _jsx("span", { className: "font-medium truncate flex-1", children: f.name }), _jsx("span", { className: "text-zinc-500 shrink-0", children: formatBytes(f.size) })] }, i))) })] })), _jsx("input", { ref: fallbackFileRef, type: "file", multiple: true, className: "hidden", onChange: () => { } }), mergedPeers.length === 0 ? (_jsxs("div", { className: "rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-8 text-center space-y-4", children: [_jsxs("div", { className: "relative w-16 h-16 mx-auto flex items-center justify-center", children: [_jsx("span", { className: "absolute inset-0 rounded-full border-2 border-zinc-400/50 dark:border-zinc-600 beam-radar-ring" }), _jsx("div", { className: "w-12 h-12 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center", children: _jsx(Radio, { className: "w-6 h-6" }) })] }), _jsxs("div", { children: [_jsx("h2", { className: "text-base font-semibold", children: "Looking for your devices..." }), _jsxs("p", { className: "text-xs text-zinc-500 mt-1 max-w-xs mx-auto leading-relaxed", children: ["Open ", _jsx("strong", { children: "Beam" }), " on your Windows PC, Tablet, or Phone on the same Wi-Fi \u2014 they appear here automatically."] })] }), _jsxs("div", { className: "flex items-center justify-center gap-2 pt-1", children: [_jsx("button", { type: "button", onClick: () => setShowQrSheet(true), className: "rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-4 py-2.5 text-xs font-semibold", children: "Show Wi-Fi QR" }), _jsx("button", { type: "button", onClick: () => setShowSettingsSheet(true), className: "rounded-2xl border border-zinc-200 dark:border-zinc-700 px-4 py-2.5 text-xs font-semibold", children: "Pair Room Code" })] })] })) : (_jsxs("div", { className: "space-y-3", children: [_jsx("div", { className: "flex items-center justify-between px-0.5", children: _jsxs("h2", { className: "text-[11px] font-semibold uppercase tracking-wider text-zinc-500", children: ["Tap a device to send photos, PDFs & GB movies (", mergedPeers.length, ")"] }) }), _jsx("div", { className: "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3", children: mergedPeers.map((peer) => (_jsxs("div", { className: "rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75 p-4 flex flex-col justify-between gap-4 shadow-sm", children: [_jsxs("div", { className: "flex items-start justify-between gap-2", children: [_jsxs("div", { className: "flex items-center gap-3 min-w-0", children: [_jsx("div", { className: "w-11 h-11 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center shrink-0", children: _jsx(DeviceIcon, { kind: peer.kind }) }), _jsxs("div", { className: "min-w-0", children: [_jsx("div", { className: "font-semibold text-sm truncate", children: peer.name }), _jsxs("div", { className: "flex items-center gap-1.5 text-[11px] text-emerald-500 font-medium mt-0.5", children: [_jsx("span", { className: "w-1.5 h-1.5 rounded-full bg-emerald-500" }), _jsx("span", { children: peer.lanUrl ? "Same Wi-Fi • Fast" : "Cloud P2P" })] })] })] }), _jsxs("button", { type: "button", onClick: () => toggleTrust(peer.deviceId), className: `flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-semibold ${peer.paired
                                                                        ? "bg-emerald-500/15 text-emerald-500"
                                                                        : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"}`, children: [peer.paired ? (_jsx(ShieldCheck, { className: "w-3 h-3" })) : (_jsx(Shield, { className: "w-3 h-3" })), _jsx("span", { children: peer.paired ? "Trusted" : "Trust" })] })] }), _jsxs("button", { type: "button", onClick: () => void handleTapPeer(peer), className: "w-full flex items-center justify-center gap-2 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 py-3 text-xs font-semibold active:scale-[0.98] transition", children: [_jsx(ArrowUpRight, { className: "w-4 h-4" }), _jsx("span", { children: queuedSharedFiles.length > 0
                                                                        ? `Send ${queuedSharedFiles.length} Shared Item(s)`
                                                                        : "Choose Files / Movies" })] })] }, peer.deviceId))) })] })), activeTransfers.length > 0 && (_jsxs("div", { className: "space-y-2 pt-2", children: [_jsx("div", { className: "text-[11px] font-semibold uppercase tracking-wider text-zinc-500", children: "Streaming Now" }), activeTransfers.map((t) => {
                                                const pct = t.fileSize > 0
                                                    ? Math.min(100, Math.round((t.bytesTransferred / t.fileSize) * 100))
                                                    : 0;
                                                return (_jsxs("div", { className: "rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-3.5 space-y-2", children: [_jsxs("div", { className: "flex items-center justify-between gap-2 text-xs", children: [_jsx("span", { className: "font-semibold truncate", children: t.fileName }), _jsx("span", { className: `font-semibold shrink-0 ${t.status === "pending-accept" ? "text-amber-500" : "text-emerald-500"}`, children: t.status === "pending-accept"
                                                                        ? "Waiting for PC..."
                                                                        : `${pct}% • ${formatSpeed(t.speedBps)}` })] }), _jsx("div", { className: "h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden", children: _jsx("div", { className: `h-full ${t.status === "pending-accept" ? "bg-amber-500 animate-pulse" : "bg-emerald-500"}`, style: { width: `${t.status === "pending-accept" ? 35 : pct}%` } }) })] }, t.id));
                                            })] }))] })), tab === "clipboard" && (_jsxs("div", { className: "max-w-2xl mx-auto space-y-4", children: [_jsxs("div", { className: "flex items-center justify-between gap-2", children: [_jsxs("div", { children: [_jsx("h2", { className: "text-base font-semibold", children: "Universal Clipboard" }), _jsx("p", { className: "text-xs text-zinc-500", children: "Auto-expires in 10 minutes across your paired devices" })] }), _jsx("button", { type: "button", onClick: () => void handlePasteAndBeam(), className: "rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-3.5 py-2 text-xs font-semibold active:scale-95 transition shrink-0", children: "Paste & Beam" })] }), _jsxs("form", { onSubmit: (e) => {
                                            e.preventDefault();
                                            void handleBeamClip();
                                        }, className: "flex gap-2", children: [_jsx("input", { type: "text", value: clipInput, onChange: (e) => setClipInput(e.target.value), placeholder: "Type or paste a link, OTP, or note...", className: "flex-1 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3.5 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-400" }), _jsxs("button", { type: "submit", className: "rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-4 py-3 text-xs font-semibold flex items-center gap-1.5 shrink-0", children: [_jsx(Send, { className: "w-3.5 h-3.5" }), _jsx("span", { children: "Beam" })] })] }), _jsx("div", { className: "space-y-2", children: clipboardItems.length === 0 ? (_jsx("div", { className: "rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-8 text-center text-xs text-zinc-500", children: "Nothing beamed yet. Copy a link on your PC (`Ctrl+Alt+V`) and it pops up here instantly." })) : (clipboardItems.map((c) => (_jsxs("div", { className: "rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75 p-3.5 flex items-start justify-between gap-3", children: [_jsxs("div", { className: "min-w-0 flex-1", children: [_jsxs("div", { className: "flex items-center gap-2 text-[10px] text-zinc-500 mb-1", children: [_jsx("span", { className: "font-semibold text-zinc-700 dark:text-zinc-300", children: c.senderName }), _jsx("span", { className: "uppercase px-1.5 py-0.2 rounded bg-zinc-100 dark:bg-zinc-800", children: c.kind })] }), _jsx("p", { className: "text-sm break-all line-clamp-3", children: c.content })] }), _jsxs("div", { className: "flex items-center gap-1.5 shrink-0", children: [c.kind === "link" && (_jsx("a", { href: c.content, target: "_blank", rel: "noopener noreferrer", className: "p-2 rounded-xl bg-zinc-100 dark:bg-zinc-800", children: _jsx(ExternalLink, { className: "w-4 h-4" }) })), _jsx("button", { type: "button", onClick: () => {
                                                                void writeNativeClipboard(c.content);
                                                                setCopiedId(c.id);
                                                                window.setTimeout(() => setCopiedId(null), 1500);
                                                            }, className: "p-2 rounded-xl bg-zinc-100 dark:bg-zinc-800", children: copiedId === c.id ? (_jsx(Check, { className: "w-4 h-4 text-emerald-500" })) : (_jsx(Copy, { className: "w-4 h-4" })) })] })] }, c.id)))) })] })), tab === "activity" && (_jsxs("div", { className: "max-w-2xl mx-auto space-y-4", children: [_jsxs("div", { className: "flex items-center justify-between", children: [_jsxs("div", { children: [_jsx("h2", { className: "text-base font-semibold", children: "Transfer History" }), _jsx("p", { className: "text-xs text-zinc-500", children: "Incoming movies, videos, PDFs & photos save to Downloads/Beam" })] }), transfers.length > 0 && (_jsx("button", { type: "button", onClick: () => setTransfers([]), className: "text-xs text-zinc-500", children: "Clear" }))] }), transfers.length === 0 ? (_jsx("div", { className: "rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center text-xs text-zinc-500", children: "No transfers yet." })) : (_jsx("div", { className: "space-y-2.5", children: transfers.map((t) => {
                                            const pct = t.fileSize > 0
                                                ? Math.min(100, Math.round((t.bytesTransferred / t.fileSize) * 100))
                                                : 0;
                                            return (_jsxs("div", { className: "rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75 p-3.5 space-y-2", children: [_jsxs("div", { className: "flex items-center justify-between gap-2", children: [_jsxs("div", { className: "flex items-center gap-2.5 min-w-0", children: [_jsx(FileTypeIcon, { name: t.fileName }), _jsxs("div", { className: "min-w-0", children: [_jsx("div", { className: "text-sm font-medium truncate", children: t.fileName }), _jsxs("div", { className: "text-[11px] text-zinc-500", children: [t.direction === "send" ? "To" : "From", " ", t.peerName, " \u2022", " ", formatBytes(t.fileSize)] })] })] }), _jsx("span", { className: `text-xs font-semibold shrink-0 ${t.status === "completed"
                                                                    ? "text-emerald-500"
                                                                    : t.status === "failed"
                                                                        ? "text-red-500"
                                                                        : "text-amber-500"}`, children: t.status === "transferring"
                                                                    ? `${pct}% (${formatSpeed(t.speedBps)})`
                                                                    : t.status === "completed"
                                                                        ? "Saved"
                                                                        : t.status === "pending-accept"
                                                                            ? "Waiting for PC"
                                                                            : "Failed" })] }), _jsx("div", { className: "h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden", children: _jsx("div", { className: `h-full ${t.status === "completed"
                                                                ? "bg-emerald-500"
                                                                : t.status === "failed"
                                                                    ? "bg-red-500"
                                                                    : t.status === "pending-accept"
                                                                        ? "bg-amber-500"
                                                                        : "bg-zinc-900 dark:bg-white"}`, style: { width: `${t.status === "completed" || t.status === "failed" ? 100 : pct}%` } }) }), t.error && (_jsx("div", { className: `text-[11px] break-words ${t.status === "failed" ? "text-red-500 dark:text-red-400" : "text-amber-500"}`, children: t.error }))] }, t.id));
                                        }) }))] }))] })] }), _jsx("nav", { className: "md:hidden safe-bottom shrink-0 grid grid-cols-3 border-t border-zinc-200 dark:border-zinc-800/80 bg-white/95 dark:bg-[#09090b]/95 backdrop-blur px-2 pt-1.5", children: navItems.map(({ id, label, badge, Icon }) => {
                    const active = tab === id;
                    return (_jsxs("button", { type: "button", onClick: () => setTab(id), className: `flex flex-col items-center justify-center py-1.5 rounded-xl transition ${active
                            ? "text-zinc-950 dark:text-white font-semibold"
                            : "text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300"}`, children: [_jsxs("div", { className: "relative", children: [_jsx(Icon, { className: "w-5 h-5" }), badge !== undefined && badge > 0 && (_jsx("span", { className: "absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-[10px] font-bold text-black flex items-center justify-center", children: badge }))] }), _jsx("span", { className: "text-[10px] mt-1", children: label })] }, id));
                }) }), showQrSheet && (_jsx("div", { className: "fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4", onClick: () => setShowQrSheet(false), children: _jsxs("div", { className: "w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl bg-white dark:bg-zinc-900 p-6 safe-bottom border-t sm:border border-zinc-200 dark:border-zinc-800 text-center space-y-4", onClick: (e) => e.stopPropagation(), children: [_jsxs("div", { className: "flex items-center justify-between", children: [_jsx("span", { className: "text-sm font-semibold", children: "Wi-Fi QR Browser Drop" }), _jsx("button", { type: "button", onClick: () => setShowQrSheet(false), children: _jsx(X, { className: "w-4 h-4 text-zinc-400" }) })] }), _jsx("div", { className: "bg-white rounded-2xl p-4 inline-block border border-zinc-200", children: qrUrl ? (_jsx("img", { src: qrUrl, alt: "Beam QR", className: "w-48 h-48" })) : (_jsx("div", { className: "w-48 h-48 flex items-center justify-center text-xs text-zinc-500", children: "Starting local Wi-Fi drop..." })) }), _jsxs("p", { className: "text-xs text-zinc-500 leading-relaxed", children: ["Scan with any phone, tablet, or laptop camera on the same Wi-Fi to send files straight into", " ", _jsx("strong", { children: "Downloads/Beam" }), "."] })] }) })), showSettingsSheet && (_jsx("div", { className: "fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4", onClick: () => setShowSettingsSheet(false), children: _jsxs("form", { onSubmit: saveSettings, className: "w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl bg-white dark:bg-zinc-900 p-6 safe-bottom border-t sm:border border-zinc-200 dark:border-zinc-800 space-y-4", onClick: (e) => e.stopPropagation(), children: [_jsxs("div", { className: "flex items-center justify-between", children: [_jsx("span", { className: "text-sm font-semibold", children: "Device & Pairing Settings" }), _jsx("button", { type: "button", onClick: () => setShowSettingsSheet(false), children: _jsx(X, { className: "w-4 h-4 text-zinc-400" }) })] }), _jsxs("div", { className: "space-y-3", children: [_jsxs("div", { children: [_jsx("label", { className: "block text-xs text-zinc-500 mb-1", children: "Device Name" }), _jsx("input", { type: "text", value: nameDraft, onChange: (e) => setNameDraft(e.target.value), className: "w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2.5 text-sm outline-none" })] }), _jsxs("div", { children: [_jsx("label", { className: "block text-xs text-zinc-500 mb-1", children: "Personal Room Code (optional, for cross-network sync)" }), _jsx("input", { type: "text", value: roomDraft, onChange: (e) => setRoomDraft(e.target.value), className: "w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2.5 font-mono text-sm uppercase outline-none" })] })] }), _jsx("button", { type: "submit", className: "w-full rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 py-3 text-sm font-semibold", children: "Save Changes" })] }) }))] }));
}
