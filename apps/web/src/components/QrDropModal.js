import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Check, Copy, Link2, QrCode, X } from "lucide-react";
export function QrDropModal({ roomCode, onClose }) {
    const [mode, setMode] = useState("guest");
    const [dataUrl, setDataUrl] = useState("");
    const [copied, setCopied] = useState(false);
    const targetUrl = typeof window !== "undefined"
        ? `${window.location.origin}/?${mode === "pair" ? "room" : "guest"}=${encodeURIComponent(roomCode)}`
        : "";
    useEffect(() => {
        if (!targetUrl)
            return;
        void QRCode.toDataURL(targetUrl, {
            width: 240,
            margin: 2,
            color: { dark: "#09090b", light: "#ffffff" },
        }).then(setDataUrl);
    }, [targetUrl]);
    const copyLink = async () => {
        try {
            await navigator.clipboard.writeText(targetUrl);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1800);
        }
        catch { }
    };
    return (_jsx("div", { className: "fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4", onClick: onClose, children: _jsxs("div", { className: "w-full max-w-sm rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 text-zinc-950 dark:text-zinc-100 space-y-4 shadow-2xl", onClick: (e) => e.stopPropagation(), children: [_jsxs("div", { className: "flex items-center justify-between", children: [_jsxs("div", { className: "flex items-center gap-2", children: [_jsx(QrCode, { className: "w-4 h-4" }), _jsx("h3", { className: "font-semibold text-sm", children: "QR Browser Drop & Pairing" })] }), _jsx("button", { type: "button", onClick: onClose, className: "p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800", children: _jsx(X, { className: "w-4 h-4" }) })] }), _jsxs("div", { className: "grid grid-cols-2 gap-1 rounded-2xl bg-zinc-100 dark:bg-zinc-800 p-1", children: [_jsx("button", { type: "button", onClick: () => setMode("guest"), className: `py-2 rounded-xl text-xs font-semibold transition ${mode === "guest" ? "bg-white dark:bg-zinc-950 shadow-sm" : "text-zinc-500"}`, children: "Guest Drop (Ask)" }), _jsx("button", { type: "button", onClick: () => setMode("pair"), className: `py-2 rounded-xl text-xs font-semibold transition ${mode === "pair" ? "bg-white dark:bg-zinc-950 shadow-sm" : "text-zinc-500"}`, children: "Pair My Device" })] }), _jsx("div", { className: "flex flex-col items-center justify-center rounded-2xl bg-white p-4 border border-zinc-200", children: dataUrl ? (_jsx("img", { src: dataUrl, alt: "Beam QR Code", className: "w-48 h-48" })) : (_jsx("div", { className: "w-48 h-48 flex items-center justify-center text-xs text-zinc-500", children: "Generating QR..." })) }), _jsx("p", { className: "text-xs text-zinc-500 text-center leading-relaxed", children: mode === "guest"
                        ? "Anyone can scan this to send files to you. You'll get an Accept / Decline prompt first."
                        : "Scan on your Phone or Tablet to auto-pair into your Personal Room." }), _jsxs("div", { className: "flex items-center gap-2 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 px-3 py-2", children: [_jsx(Link2, { className: "w-3.5 h-3.5 text-zinc-500 shrink-0" }), _jsx("span", { className: "text-[11px] font-mono truncate flex-1", children: targetUrl }), _jsxs("button", { type: "button", onClick: () => void copyLink(), className: "flex items-center gap-1 rounded-lg bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-2.5 py-1 text-[11px] font-semibold shrink-0", children: [copied ? _jsx(Check, { className: "w-3 h-3 text-emerald-400" }) : _jsx(Copy, { className: "w-3 h-3" }), _jsx("span", { children: copied ? "Copied" : "Copy" })] })] })] }) }));
}
