import { createClient } from "@supabase/supabase-js";
const PROFILE_KEY = "beam_android_profile_v1";
export function newUuid() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === "x" ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}
export function generateRoomCode() {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const pick = () => alphabet[Math.floor(Math.random() * alphabet.length)];
    return `BEAM-${pick()}${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}${pick()}`;
}
export function normalizeRoomCode(code) {
    return code.trim().toUpperCase().replace(/\s+/g, "");
}
export function detectAndroidKind() {
    if (typeof window === "undefined")
        return "android";
    const shortest = Math.min(window.screen.width, window.screen.height);
    return shortest >= 600 ? "tablet" : "android";
}
export function loadOrCreateProfile() {
    try {
        const raw = localStorage.getItem(PROFILE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed.deviceId && parsed.roomCode) {
                const kind = parsed.kind ?? detectAndroidKind();
                return {
                    deviceId: parsed.deviceId,
                    name: parsed.name || (kind === "tablet" ? "Android Tablet" : "Android Phone"),
                    kind,
                    roomCode: normalizeRoomCode(parsed.roomCode),
                };
            }
        }
    }
    catch {
        // Ignore parse error
    }
    const kind = detectAndroidKind();
    const profile = {
        deviceId: newUuid(),
        name: kind === "tablet" ? "Android Tablet" : "Android Phone",
        kind,
        roomCode: generateRoomCode(),
    };
    saveProfile(profile);
    return profile;
}
export function saveProfile(profile) {
    try {
        localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    }
    catch { }
}
export async function sha256Hex(input) {
    if (typeof crypto !== "undefined" && crypto.subtle) {
        const bytes = new TextEncoder().encode(input);
        const hash = await crypto.subtle.digest("SHA-256", bytes);
        return Array.from(new Uint8Array(hash))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");
    }
    let h = 2166136261;
    for (let i = 0; i < input.length; i += 1) {
        h ^= input.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return `beam_${(h >>> 0).toString(16).padStart(16, "0")}`;
}
export function classifyClipboard(text) {
    const trimmed = text.trim();
    if (/^https?:\/\/\S+$/i.test(trimmed))
        return "link";
    if (/^\d{4,8}$/.test(trimmed))
        return "otp";
    return "text";
}
export function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0)
        return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let idx = 0;
    let value = bytes;
    while (value >= 1024 && idx < units.length - 1) {
        value /= 1024;
        idx += 1;
    }
    return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}
export function formatSpeed(bps) {
    if (!Number.isFinite(bps) || bps <= 0)
        return "0 MB/s";
    return `${formatBytes(bps)}/s`;
}
export class AndroidSignalingClient {
    client = null;
    channel = null;
    profile;
    lanUrl;
    lanToken;
    roomHash = "";
    heartbeatTimer = null;
    onPeers;
    onClip;
    onClipHistory;
    onLanOffer;
    onStatus;
    constructor(supabaseUrl, supabaseAnonKey, profile, callbacks) {
        this.profile = profile;
        this.onPeers = callbacks.onPeers;
        this.onClip = callbacks.onClip;
        this.onClipHistory = callbacks.onClipHistory;
        this.onLanOffer = callbacks.onLanOffer;
        this.onStatus = callbacks.onStatus;
        if (supabaseUrl.trim() && supabaseAnonKey.trim()) {
            this.client = createClient(supabaseUrl.trim(), supabaseAnonKey.trim(), {
                auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
            });
        }
    }
    updateInfo(profile, lanUrl, lanToken) {
        const changed = normalizeRoomCode(profile.roomCode) !== normalizeRoomCode(this.profile.roomCode);
        this.profile = profile;
        this.lanUrl = lanUrl;
        this.lanToken = lanToken;
        if (changed)
            void this.connect();
        else if (this.channel)
            void this.track();
    }
    async connect() {
        this.disconnect();
        if (!this.client) {
            this.onStatus("offline");
            return;
        }
        this.onStatus("connecting");
        this.roomHash = await sha256Hex(`beam:${normalizeRoomCode(this.profile.roomCode)}`);
        const ch = this.client.channel(`beam-room-${this.roomHash}`, {
            config: { presence: { key: this.profile.deviceId } },
        });
        ch.on("presence", { event: "sync" }, () => {
            const state = ch.presenceState();
            const list = [];
            for (const items of Object.values(state)) {
                const p = items[0];
                if (!p || p.deviceId === this.profile.deviceId)
                    continue;
                list.push({
                    deviceId: p.deviceId,
                    name: p.name,
                    kind: p.kind,
                    paired: true,
                    online: true,
                    via: p.lanUrl ? "both" : "cloud",
                    lanUrl: p.lanUrl,
                    lanToken: p.lanToken,
                    lastSeenAt: p.updatedAt || Date.now(),
                });
            }
            this.onPeers(list);
        });
        ch.on("broadcast", { event: "clipboard" }, ({ payload }) => {
            const entry = payload;
            if (entry && entry.senderDeviceId !== this.profile.deviceId) {
                this.onClip(entry);
            }
        });
        ch.on("broadcast", { event: "signal" }, ({ payload }) => {
            const sig = payload;
            if (sig?.type === "lan-offer" && sig.toDeviceId === this.profile.deviceId) {
                this.onLanOffer(sig);
            }
        });
        ch.subscribe(async (status) => {
            if (status === "SUBSCRIBED") {
                this.onStatus("connected");
                await this.track();
                await this.fetchHistory();
            }
            else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
                this.onStatus("offline");
            }
        });
        this.channel = ch;
        this.heartbeatTimer = window.setInterval(() => void this.track(), 20000);
    }
    disconnect() {
        if (this.heartbeatTimer !== null) {
            window.clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
        if (this.channel && this.client) {
            void this.client.removeChannel(this.channel);
            this.channel = null;
        }
        this.onPeers([]);
        this.onStatus("offline");
    }
    async track() {
        if (!this.channel)
            return;
        try {
            await this.channel.track({
                deviceId: this.profile.deviceId,
                name: this.profile.name,
                kind: this.profile.kind,
                lanUrl: this.lanUrl,
                lanToken: this.lanToken,
                updatedAt: Date.now(),
            });
        }
        catch { }
    }
    async fetchHistory() {
        if (!this.client || !this.roomHash)
            return;
        try {
            const { data, error } = await this.client
                .from("beam_clipboard")
                .select("*")
                .eq("room_hash", this.roomHash)
                .gt("expires_at", new Date().toISOString())
                .order("created_at", { ascending: false })
                .limit(20);
            if (error || !Array.isArray(data))
                return;
            this.onClipHistory(data.map((r) => ({
                id: String(r.id),
                senderDeviceId: String(r.sender_device_id),
                senderName: String(r.sender_name),
                senderKind: r.sender_kind,
                kind: r.kind,
                content: String(r.content),
                createdAt: String(r.created_at),
                expiresAt: String(r.expires_at),
            })));
        }
        catch { }
    }
    async sendClipboard(content) {
        const now = new Date();
        const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
        const entry = {
            id: newUuid(),
            senderDeviceId: this.profile.deviceId,
            senderName: this.profile.name,
            senderKind: this.profile.kind,
            kind: classifyClipboard(content),
            content: content.slice(0, 50000),
            createdAt: now.toISOString(),
            expiresAt,
        };
        if (this.channel) {
            await this.channel.send({ type: "broadcast", event: "clipboard", payload: entry });
        }
        if (this.client && this.roomHash) {
            try {
                await this.client.from("beam_clipboard").insert({
                    id: entry.id,
                    room_hash: this.roomHash,
                    sender_device_id: entry.senderDeviceId,
                    sender_name: entry.senderName,
                    sender_kind: entry.senderKind,
                    kind: entry.kind,
                    content: entry.content,
                    expires_at: entry.expiresAt,
                });
            }
            catch { }
        }
        return entry;
    }
}
