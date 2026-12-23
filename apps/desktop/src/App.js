import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { BeamSignalingClient, formatBytes, formatSpeed, loadOrCreateDeviceProfile, newUuid, normalizeRoomCode, saveDeviceProfile, } from "@beam/core";
import { Activity, ArrowUpRight, Check, Clipboard, Copy, FileText, Film, FolderOpen, Globe, Image as ImageIcon, Laptop, Minus, Moon, QrCode, Radio, Send, Settings2, Shield, ShieldCheck, Smartphone, Sun, Tablet, Wifi, X, } from "lucide-react";
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || "";
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || "";
const THEME_KEY = "beam_desktop_dark_v1";
const TRUST_KEY = "beam_desktop_trusted_ids_v1";
function BeamLogo({ size = 24 }) {
    return (_jsxs("svg", { width: size, height: size, viewBox: "0 0 32 32", fill: "none", className: "shrink-0", children: [_jsx("rect", { width: "32", height: "32", rx: "9", fill: "#09090b", className: "dark:fill-white" }), _jsx("path", { d: "M9.5 22L22 9.5M22 9.5H14M22 9.5V17.5", stroke: "#ffffff", className: "dark:stroke-[#09090b]", strokeWidth: "2.8", strokeLinecap: "round", strokeLinejoin: "round" }), _jsx("circle", { cx: "9.5", cy: "22", r: "2.1", fill: "#ffffff", className: "dark:fill-[#09090b]" })] }));
}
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
    const [profile, setProfile] = useState(() => loadOrCreateDeviceProfile("desktop"));
    const [trustedIds, setTrustedIds] = useState(() => {
        try {
            const raw = localStorage.getItem(TRUST_KEY);
            return raw ? JSON.parse(raw) : [];
        }
        catch {
            return [];
        }
    });
    const [autoAcceptPaired, setAutoAcceptPaired] = useState(true);
    const [liveClipSync, setLiveClipSync] = useState(true);
    const liveClipRef = useRef(true);
    liveClipRef.current = liveClipSync;
    const [lanInfo, setLanInfo] = useState(null);
    const [cloudPeers, setCloudPeers] = useState([]);
    const [lanPeers, setLanPeers] = useState([]);
    const [clipboardItems, setClipboardItems] = useState([]);
    const [clipInput, setClipInput] = useState("");
    const [transfers, setTransfers] = useState([]);
    const [prompts, setPrompts] = useState([]);
    const [cloudStatus, setCloudStatus] = useState("offline");
    const [showQr, setShowQr] = useState(false);
    const [showSettings, setShowSettings] = useState(false);
    const [qrDataUrl, setQrDataUrl] = useState("");
    const [roomDraft, setRoomDraft] = useState(profile.roomCode);
    const [nameDraft, setNameDraft] = useState(profile.name);
    const [copiedId, setCopiedId] = useState(null);
    const [dragPeerId, setDragPeerId] = useState(null);
    const signalingRef = useRef(null);
    useEffect(() => {
        localStorage.setItem(THEME_KEY, dark ? "1" : "0");
        document.documentElement.classList.toggle("dark", dark);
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
    useEffect(() => {
        void window.beamDesktop?.getLanInfo().then((info) => {
            if (info)
                setLanInfo(info);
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
                setClipboardItems((prev) => prev.some((x) => x.id === entry.id) ? prev : [entry, ...prev].slice(0, 30));
                if (liveClipRef.current) {
                    window.beamDesktop?.writeClipboardText(entry.content);
                }
            },
            onClipboardHistory: setClipboardItems,
            onSignal: () => { },
            onStatusChange: setCloudStatus,
        });
        signalingRef.current = sig;
        void sig.connect();
        const offClip = window.beamDesktop?.onClipboardChanged((text) => {
            if (!liveClipRef.current)
                return;
            void sig.sendClipboard(text).then((entry) => {
                setClipboardItems((prev) => [entry, ...prev].slice(0, 30));
            });
        });
        const offLanPeers = window.beamDesktop?.onLanPeers(setLanPeers);
        const offProgress = window.beamDesktop?.onTransferProgress((item) => {
            upsertTransfer(item);
        });
        const offPrompt = window.beamDesktop?.onIncomingPrompt((prompt) => {
            setPrompts((prev) => prev.some((p) => p.transferId === prompt.transferId) ? prev : [prompt, ...prev]);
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
    const lanQrUrl = lanInfo ? `${lanInfo.lanUrl}/?token=${encodeURIComponent(lanInfo.lanToken)}` : "";
    useEffect(() => {
        if (!showQr || !lanQrUrl)
            return;
        void QRCode.toDataURL(lanQrUrl, {
            width: 220,
            margin: 2,
            color: { dark: "#09090b", light: "#ffffff" },
        }).then(setQrDataUrl);
    }, [showQr, lanQrUrl]);
    const sendPathsToPeer = async (peer, paths) => {
        for (const filePath of paths) {
            if (!filePath)
                continue;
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
            }
            else if (signalingRef.current) {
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
    const handlePickAndSend = async (peer) => {
        const paths = await window.beamDesktop?.pickFiles();
        if (!paths || paths.length === 0)
            return;
        await sendPathsToPeer(peer, paths);
    };
    const handleSendClipboard = async (override) => {
        const val = (override ?? clipInput).trim();
        if (!val || !signalingRef.current)
            return;
        const entry = await signalingRef.current.sendClipboard(val);
        setClipboardItems((prev) => [entry, ...prev].slice(0, 30));
        if (!override)
            setClipInput("");
    };
    const handlePasteAndBeam = async () => {
        const text = (await window.beamDesktop?.getClipboardText()) || "";
        if (text.trim()) {
            await handleSendClipboard(text);
        }
    };
    const toggleTrust = (deviceId) => {
        setTrustedIds((prev) => prev.includes(deviceId) ? prev.filter((id) => id !== deviceId) : [...prev, deviceId]);
    };
    const saveSettings = (e) => {
        e.preventDefault();
        const cleanName = nameDraft.trim() || profile.name;
        const cleanRoom = normalizeRoomCode(roomDraft) || profile.roomCode;
        const updated = { ...profile, name: cleanName, roomCode: cleanRoom };
        saveDeviceProfile(updated);
        setProfile(updated);
        setShowSettings(false);
    };
    const activeTransfers = transfers.filter((t) => t.status === "transferring");
    return (_jsxs("div", { className: "h-screen w-screen flex flex-col bg-zinc-50 dark:bg-[#09090b] text-zinc-950 dark:text-zinc-100 select-none overflow-hidden border border-zinc-200 dark:border-zinc-800/80", children: [_jsxs("header", { className: "drag-region h-13 px-4 flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-950 shrink-0", children: [_jsxs("div", { className: "flex items-center gap-2.5", children: [_jsx(BeamLogo, { size: 26 }), _jsx("span", { className: "font-bold text-sm tracking-tight", children: "Beam" }), _jsxs("span", { className: `inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${cloudStatus === "connected"
                                    ? "bg-emerald-500/15 text-emerald-500"
                                    : "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300"}`, children: [_jsx(Wifi, { className: "w-2.5 h-2.5" }), _jsx("span", { children: cloudStatus === "connected" ? "Wi-Fi + Cloud" : "Wi-Fi Ready" })] })] }), _jsxs("div", { className: "no-drag flex items-center gap-1.5", children: [_jsxs("button", { type: "button", onClick: () => setShowQr(true), className: "flex items-center gap-1.5 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-3 py-1.5 text-xs font-semibold hover:opacity-90", children: [_jsx(QrCode, { className: "w-3.5 h-3.5" }), _jsx("span", { children: "Wi-Fi QR" })] }), _jsx("button", { type: "button", onClick: () => window.beamDesktop?.openDownloadsDir(), className: "p-2 rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800", title: "Open Downloads\\\\Beam", children: _jsx(FolderOpen, { className: "w-4 h-4" }) }), _jsx("button", { type: "button", onClick: () => setDark((d) => !d), className: "p-2 rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800", title: "Toggle Light / Dark theme", children: dark ? _jsx(Sun, { className: "w-4 h-4" }) : _jsx(Moon, { className: "w-4 h-4" }) }), _jsx("button", { type: "button", onClick: () => {
                                    setNameDraft(profile.name);
                                    setRoomDraft(profile.roomCode);
                                    setShowSettings(true);
                                }, className: "p-2 rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800", title: "Settings & Pairing", children: _jsx(Settings2, { className: "w-4 h-4" }) }), _jsx("button", { type: "button", onClick: () => window.beamDesktop?.minimizeWindow(), className: "p-2 rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800", title: "Minimize", children: _jsx(Minus, { className: "w-4 h-4" }) }), _jsx("button", { type: "button", onClick: () => window.beamDesktop?.hideWindow(), className: "p-2 rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800", title: "Hide to Windows Tray", children: _jsx(X, { className: "w-4 h-4" }) })] })] }), _jsxs("div", { className: "px-4 pt-3 pb-2 flex items-center justify-between gap-2 shrink-0", children: [_jsx("div", { className: "inline-flex rounded-2xl bg-zinc-200/70 dark:bg-zinc-900 p-1 gap-1", children: [
                            { id: "drop", label: "Drop", badge: mergedPeers.length, Icon: Radio },
                            { id: "clipboard", label: "Clipboard", badge: clipboardItems.length, Icon: Clipboard },
                            { id: "transfers", label: "Transfers", badge: activeTransfers.length, Icon: Activity },
                        ].map(({ id, label, badge, Icon }) => {
                            const active = tab === id;
                            return (_jsxs("button", { type: "button", onClick: () => setTab(id), className: `flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${active
                                    ? "bg-white dark:bg-zinc-950 text-zinc-950 dark:text-white shadow-sm"
                                    : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"}`, children: [_jsx(Icon, { className: "w-3.5 h-3.5" }), _jsx("span", { children: label }), badge > 0 && (_jsx("span", { className: "px-1.5 py-0.2 rounded-full bg-amber-500 text-black text-[10px] font-bold", children: badge }))] }, id));
                        }) }), _jsxs("div", { className: "flex items-center gap-2 text-[11px] text-zinc-500", children: [_jsx("span", { children: "Shortcut:" }), _jsx("kbd", { className: "rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px]", children: "Ctrl+Alt+V" })] })] }), _jsxs("main", { className: "flex-1 overflow-y-auto px-4 pb-5 pt-2 space-y-4", children: [tab === "drop" && (_jsxs(_Fragment, { children: [mergedPeers.length === 0 ? (_jsxs("div", { className: "rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-10 text-center space-y-4", children: [_jsxs("div", { className: "relative w-16 h-16 mx-auto flex items-center justify-center", children: [_jsx("span", { className: "absolute inset-0 rounded-full border-2 border-zinc-400/50 dark:border-zinc-600 beam-radar-ring" }), _jsx("div", { className: "w-12 h-12 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center", children: _jsx(Radio, { className: "w-6 h-6" }) })] }), _jsxs("div", { children: [_jsx("h2", { className: "text-base font-semibold", children: "Searching for Phone & Tablet..." }), _jsxs("p", { className: "text-xs text-zinc-500 mt-1 max-w-sm mx-auto leading-relaxed", children: ["Open ", _jsx("strong", { children: "Beam" }), " on your Android Phone or Tablet on the same Wi-Fi \u2014 they appear here automatically, or use ", _jsx("strong", { children: "Wi-Fi QR" }), "."] })] })] })) : (_jsx("div", { className: "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3", children: mergedPeers.map((peer) => {
                                    const dragging = dragPeerId === peer.deviceId;
                                    return (_jsxs("div", { onDragOver: (e) => {
                                            e.preventDefault();
                                            setDragPeerId(peer.deviceId);
                                        }, onDragLeave: () => setDragPeerId(null), onDrop: (e) => {
                                            e.preventDefault();
                                            setDragPeerId(null);
                                            const files = Array.from(e.dataTransfer.files || []);
                                            const paths = files
                                                .map((f) => window.beamDesktop?.getPathForFile(f) || "")
                                                .filter(Boolean);
                                            if (paths.length > 0) {
                                                void sendPathsToPeer(peer, paths);
                                            }
                                        }, className: `rounded-3xl border p-4 flex flex-col justify-between gap-4 transition ${dragging
                                            ? "border-zinc-900 dark:border-white bg-zinc-100 dark:bg-zinc-800"
                                            : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75"}`, children: [_jsxs("div", { className: "flex items-start justify-between gap-2", children: [_jsxs("div", { className: "flex items-center gap-3 min-w-0", children: [_jsx("div", { className: "w-11 h-11 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center shrink-0", children: _jsx(DeviceIcon, { kind: peer.kind }) }), _jsxs("div", { className: "min-w-0", children: [_jsx("div", { className: "font-semibold text-sm truncate", children: peer.name }), _jsxs("div", { className: "flex items-center gap-1.5 text-[11px] text-emerald-500 font-medium mt-0.5", children: [_jsx("span", { className: "w-1.5 h-1.5 rounded-full bg-emerald-500" }), _jsx("span", { children: peer.lanUrl ? "Same Wi-Fi • Fast" : "Cloud P2P" })] })] })] }), _jsxs("button", { type: "button", onClick: () => toggleTrust(peer.deviceId), className: `flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-semibold ${peer.paired
                                                            ? "bg-emerald-500/15 text-emerald-500"
                                                            : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"}`, children: [peer.paired ? _jsx(ShieldCheck, { className: "w-3 h-3" }) : _jsx(Shield, { className: "w-3 h-3" }), _jsx("span", { children: peer.paired ? "Trusted" : "Trust" })] })] }), _jsxs("button", { type: "button", onClick: () => void handlePickAndSend(peer), className: "w-full flex items-center justify-center gap-2 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 py-2.5 text-xs font-semibold hover:opacity-90 active:scale-[0.99] transition", children: [_jsx(ArrowUpRight, { className: "w-4 h-4" }), _jsx("span", { children: dragging ? "Drop to Send!" : "Drop or Choose Files" })] })] }, peer.deviceId));
                                }) })), activeTransfers.length > 0 && (_jsxs("div", { className: "space-y-2 pt-1", children: [_jsx("div", { className: "text-[11px] font-semibold uppercase tracking-wider text-zinc-500", children: "Streaming Now" }), activeTransfers.map((t) => {
                                        const pct = t.fileSize > 0
                                            ? Math.min(100, Math.round((t.bytesTransferred / t.fileSize) * 100))
                                            : 0;
                                        return (_jsxs("div", { className: "rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-3 space-y-1.5", children: [_jsxs("div", { className: "flex items-center justify-between text-xs", children: [_jsx("span", { className: "font-semibold truncate", children: t.fileName }), _jsxs("span", { className: "text-emerald-500 font-semibold", children: [pct, "% \u2022 ", formatSpeed(t.speedBps)] })] }), _jsx("div", { className: "h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden", children: _jsx("div", { className: "h-full bg-emerald-500", style: { width: `${pct}%` } }) })] }, t.id));
                                    })] }))] })), tab === "clipboard" && (_jsxs("div", { className: "space-y-3 max-w-2xl mx-auto", children: [_jsxs("div", { className: "flex items-center justify-between gap-2", children: [_jsx("div", { className: "text-xs text-zinc-500", children: "Any link, OTP, or snippet copied syncs across your paired devices" }), _jsx("button", { type: "button", onClick: () => void handlePasteAndBeam(), className: "rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-3.5 py-1.5 text-xs font-semibold shrink-0", children: "Paste & Beam" })] }), _jsxs("form", { onSubmit: (e) => {
                                    e.preventDefault();
                                    void handleSendClipboard();
                                }, className: "flex gap-2", children: [_jsx("input", { type: "text", value: clipInput, onChange: (e) => setClipInput(e.target.value), placeholder: "Type or paste a link, OTP, or snippet...", className: "flex-1 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3.5 py-2.5 text-sm outline-none" }), _jsxs("button", { type: "submit", className: "rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-4 py-2.5 text-xs font-semibold flex items-center gap-1.5", children: [_jsx(Send, { className: "w-3.5 h-3.5" }), _jsx("span", { children: "Beam" })] })] }), _jsx("div", { className: "space-y-2", children: clipboardItems.length === 0 ? (_jsxs("div", { className: "rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-8 text-center text-xs text-zinc-500", children: ["No active clips yet. Press ", _jsx("code", { className: "font-mono", children: "Ctrl+Alt+V" }), " anytime."] })) : (clipboardItems.map((c) => (_jsxs("div", { className: "rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75 p-3 flex items-start justify-between gap-3", children: [_jsxs("div", { className: "min-w-0 flex-1", children: [_jsx("div", { className: "text-[10px] text-zinc-500 mb-0.5 font-medium", children: c.senderName }), _jsx("p", { className: "text-xs break-all line-clamp-3", children: c.content })] }), _jsx("button", { type: "button", onClick: () => {
                                                window.beamDesktop?.writeClipboardText(c.content);
                                                setCopiedId(c.id);
                                                window.setTimeout(() => setCopiedId(null), 1500);
                                            }, className: "p-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 shrink-0", children: copiedId === c.id ? (_jsx(Check, { className: "w-3.5 h-3.5 text-emerald-500" })) : (_jsx(Copy, { className: "w-3.5 h-3.5" })) })] }, c.id)))) })] })), tab === "transfers" && (_jsx("div", { className: "space-y-2.5 max-w-2xl mx-auto", children: transfers.length === 0 ? (_jsxs("div", { className: "rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center text-xs text-zinc-500", children: ["Received movies, PDFs & photos save straight into ", _jsx("code", { children: "Downloads\\Beam" }), "."] })) : (transfers.map((t) => {
                            const pct = t.fileSize > 0
                                ? Math.min(100, Math.round((t.bytesTransferred / t.fileSize) * 100))
                                : 0;
                            return (_jsxs("div", { className: "rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75 p-3.5 space-y-2", children: [_jsxs("div", { className: "flex items-center justify-between gap-2 text-xs", children: [_jsxs("div", { className: "flex items-center gap-2 min-w-0", children: [_jsx(FileTypeIcon, { name: t.fileName }), _jsxs("div", { className: "min-w-0", children: [_jsx("div", { className: "font-semibold truncate", children: t.fileName }), _jsxs("div", { className: "text-[11px] text-zinc-500", children: [t.direction === "send" ? "To" : "From", " ", t.peerName, " \u2022 ", formatBytes(t.fileSize)] })] })] }), _jsx("span", { className: "font-semibold text-emerald-500 shrink-0", children: t.status === "transferring" ? `${pct}% (${formatSpeed(t.speedBps)})` : t.status })] }), _jsx("div", { className: "h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden", children: _jsx("div", { className: "h-full bg-emerald-500", style: { width: `${t.status === "completed" ? 100 : pct}%` } }) })] }, t.id));
                        })) }))] }), showQr && (_jsx("div", { className: "fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4", onClick: () => setShowQr(false), children: _jsxs("div", { className: "w-full max-w-xs rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 text-center space-y-4 shadow-2xl", onClick: (e) => e.stopPropagation(), children: [_jsxs("div", { className: "flex items-center justify-between", children: [_jsx("span", { className: "text-sm font-semibold", children: "Wi-Fi QR Browser Drop" }), _jsx("button", { type: "button", onClick: () => setShowQr(false), children: _jsx(X, { className: "w-4 h-4 text-zinc-400" }) })] }), _jsx("div", { className: "bg-white rounded-2xl p-3 inline-flex items-center justify-center border border-zinc-200", children: qrDataUrl ? (_jsx("img", { src: qrDataUrl, alt: "Wi-Fi Drop QR", className: "w-44 h-44" })) : (_jsx("div", { className: "w-44 h-44 flex items-center justify-center text-xs text-zinc-500", children: lanQrUrl ? "Generating QR..." : "Starting local server..." })) }), _jsxs("p", { className: "text-xs text-zinc-500 leading-relaxed", children: ["Scan with any phone, tablet, or laptop camera on the same Wi-Fi or Hotspot to drop multi-GB movies directly into", " ", _jsx("strong", { children: "Downloads\\Beam" }), "."] }), lanQrUrl && (_jsx("code", { className: "block text-[10px] font-mono text-zinc-500 break-all bg-zinc-100 dark:bg-zinc-950 rounded-xl px-2.5 py-2", children: lanQrUrl }))] }) })), showSettings && (_jsx("div", { className: "fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4", onClick: () => setShowSettings(false), children: _jsxs("form", { onSubmit: saveSettings, className: "w-full max-w-sm rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4 shadow-2xl", onClick: (e) => e.stopPropagation(), children: [_jsxs("div", { className: "flex items-center justify-between", children: [_jsx("span", { className: "text-sm font-semibold", children: "Beam Preferences" }), _jsx("button", { type: "button", onClick: () => setShowSettings(false), children: _jsx(X, { className: "w-4 h-4 text-zinc-400" }) })] }), _jsxs("div", { className: "space-y-3", children: [_jsxs("div", { children: [_jsx("label", { className: "block text-xs text-zinc-500 mb-1", children: "Device Name" }), _jsx("input", { type: "text", value: nameDraft, onChange: (e) => setNameDraft(e.target.value), className: "w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2.5 text-sm outline-none" })] }), _jsxs("div", { children: [_jsx("label", { className: "block text-xs text-zinc-500 mb-1", children: "Personal Room Code (optional cross-network sync)" }), _jsx("input", { type: "text", value: roomDraft, onChange: (e) => setRoomDraft(e.target.value), className: "w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2.5 font-mono text-sm uppercase outline-none" })] }), _jsxs("button", { type: "button", onClick: () => setLiveClipSync((v) => !v), className: "w-full flex items-center justify-between rounded-2xl border border-zinc-200 dark:border-zinc-800 px-3.5 py-2.5 text-xs", children: [_jsx("span", { className: "font-medium", children: "Auto-Sync Windows Clipboard" }), _jsx("span", { className: `font-semibold ${liveClipSync ? "text-emerald-500" : "text-zinc-400"}`, children: liveClipSync ? "On" : "Off" })] }), _jsxs("button", { type: "button", onClick: () => setAutoAcceptPaired((v) => !v), className: "w-full flex items-center justify-between rounded-2xl border border-zinc-200 dark:border-zinc-800 px-3.5 py-2.5 text-xs", children: [_jsx("span", { className: "font-medium", children: "Auto-Accept Trusted Devices" }), _jsx("span", { className: `font-semibold ${autoAcceptPaired ? "text-emerald-500" : "text-zinc-400"}`, children: autoAcceptPaired ? "On" : "Off" })] })] }), _jsx("button", { type: "submit", className: "w-full rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 py-2.5 text-sm font-semibold", children: "Save Settings" })] }) })), prompts.length > 0 && (_jsx("div", { className: "fixed bottom-4 right-4 z-50 w-80 space-y-2", children: prompts.map((p) => (_jsxs("div", { className: "rounded-3xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 p-4 shadow-2xl space-y-3", children: [_jsxs("div", { children: [_jsx("div", { className: "text-[11px] font-semibold text-amber-500", children: "Incoming File Drop" }), _jsx("div", { className: "text-sm font-semibold truncate", children: p.fileName }), _jsxs("div", { className: "text-xs text-zinc-500", children: ["From ", p.fromName, " \u2022 ", formatBytes(p.fileSize)] })] }), _jsxs("div", { className: "grid grid-cols-2 gap-2", children: [_jsx("button", { type: "button", onClick: () => {
                                        window.beamDesktop?.resolveIncomingPrompt(p.transferId, false);
                                        setPrompts((prev) => prev.filter((x) => x.transferId !== p.transferId));
                                    }, className: "py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-semibold", children: "Decline" }), _jsx("button", { type: "button", onClick: () => {
                                        window.beamDesktop?.resolveIncomingPrompt(p.transferId, true);
                                        setPrompts((prev) => prev.filter((x) => x.transferId !== p.transferId));
                                    }, className: "py-2 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 text-xs font-semibold", children: "Accept" })] })] }, p.transferId))) }))] }));
}
