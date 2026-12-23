import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";

export type DeviceKind = "desktop" | "android" | "tablet" | "web";

export interface PeerDevice {
  deviceId: string;
  name: string;
  kind: DeviceKind;
  paired: boolean;
  online: boolean;
  via: "lan" | "cloud" | "both";
  lanUrl?: string;
  lanToken?: string;
  lastSeenAt: number;
}

export interface ClipboardEntry {
  id: string;
  senderDeviceId: string;
  senderName: string;
  senderKind: DeviceKind;
  kind: "text" | "link" | "otp";
  content: string;
  createdAt: string;
  expiresAt: string;
}

export interface TransferItem {
  id: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  peerId: string;
  peerName: string;
  peerKind?: DeviceKind;
  direction: "send" | "receive";
  transport: "lan-http" | "webrtc";
  status: "pending-accept" | "transferring" | "completed" | "declined" | "failed";
  bytesTransferred: number;
  speedBps: number;
  avgSpeedBps?: number;
  durationMs?: number;
  savedPath?: string;
  sourcePath?: string;
  localUri?: string;
  sourceUri?: string;
  thumbDataUrl?: string;
  downloadUrl?: string;
  error?: string;
  createdAt: number;
  completedAt?: number;
  deletedAt?: number;
}

export interface LocalDeviceProfile {
  deviceId: string;
  name: string;
  kind: DeviceKind;
  roomCode: string;
}

const PROFILE_KEY = "beam_android_profile_v1";

export function newUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function generateRoomCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const pick = () => alphabet[Math.floor(Math.random() * alphabet.length)];
  return `BEAM-${pick()}${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}${pick()}`;
}

export function normalizeRoomCode(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, "");
}

export function detectAndroidKind(): DeviceKind {
  if (typeof window === "undefined") return "android";
  const shortest = Math.min(window.screen.width, window.screen.height);
  return shortest >= 600 ? "tablet" : "android";
}

export function loadOrCreateProfile(): LocalDeviceProfile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalDeviceProfile>;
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
  } catch {
    // Ignore parse error
  }
  const kind = detectAndroidKind();
  const profile: LocalDeviceProfile = {
    deviceId: newUuid(),
    name: kind === "tablet" ? "Android Tablet" : "Android Phone",
    kind,
    roomCode: generateRoomCode(),
  };
  saveProfile(profile);
  return profile;
}

export function saveProfile(profile: LocalDeviceProfile): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {}
}

export async function sha256Hex(input: string): Promise<string> {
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

export function classifyClipboard(text: string): "text" | "link" | "otp" {
  const trimmed = text.trim();
  if (/^https?:\/\/\S+$/i.test(trimmed)) return "link";
  if (/^\d{4,8}$/.test(trimmed)) return "otp";
  return "text";
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return "0 MB/s";
  return `${formatBytes(bps)}/s`;
}

export interface LanOfferSignal {
  type: "lan-offer";
  transferId: string;
  fromDeviceId: string;
  toDeviceId: string;
  fromName: string;
  fromKind: DeviceKind;
  paired: boolean;
  fileName: string;
  fileSize: number;
  mimeType: string;
  lanDownloadUrl: string;
}

export class AndroidSignalingClient {
  private client: SupabaseClient | null = null;
  private channel: RealtimeChannel | null = null;
  private profile: LocalDeviceProfile;
  private lanUrl?: string;
  private lanToken?: string;
  private roomHash = "";
  private heartbeatTimer: number | null = null;
  private onPeers: (peers: PeerDevice[]) => void;
  private onLanOffer: (offer: LanOfferSignal) => void;
  private onStatus: (status: "offline" | "connecting" | "connected") => void;

  constructor(
    supabaseUrl: string,
    supabaseAnonKey: string,
    profile: LocalDeviceProfile,
    callbacks: {
      onPeers: (peers: PeerDevice[]) => void;
      onLanOffer: (offer: LanOfferSignal) => void;
      onStatus: (status: "offline" | "connecting" | "connected") => void;
    }
  ) {
    this.profile = profile;
    this.onPeers = callbacks.onPeers;
    this.onLanOffer = callbacks.onLanOffer;
    this.onStatus = callbacks.onStatus;

    if (supabaseUrl.trim() && supabaseAnonKey.trim()) {
      this.client = createClient(supabaseUrl.trim(), supabaseAnonKey.trim(), {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });
    }
  }

  updateInfo(profile: LocalDeviceProfile, lanUrl?: string, lanToken?: string): void {
    const changed = normalizeRoomCode(profile.roomCode) !== normalizeRoomCode(this.profile.roomCode);
    this.profile = profile;
    this.lanUrl = lanUrl;
    this.lanToken = lanToken;
    if (changed) void this.connect();
    else if (this.channel) void this.track();
  }

  async connect(): Promise<void> {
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
      const state = ch.presenceState<{
        deviceId: string;
        name: string;
        kind: DeviceKind;
        lanUrl?: string;
        lanToken?: string;
        updatedAt: number;
      }>();
      const list: PeerDevice[] = [];
      for (const items of Object.values(state)) {
        const p = items[0];
        if (!p || p.deviceId === this.profile.deviceId) continue;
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

    ch.on("broadcast", { event: "signal" }, ({ payload }) => {
      const sig = payload as LanOfferSignal | undefined;
      if (sig?.type === "lan-offer" && sig.toDeviceId === this.profile.deviceId) {
        this.onLanOffer(sig);
      }
    });

    ch.subscribe(async (status) => {
      if (status === "SUBSCRIBED") {
        this.onStatus("connected");
        await this.track();
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        this.onStatus("offline");
      }
    });

    this.channel = ch;
    this.heartbeatTimer = window.setInterval(() => void this.track(), 20000);
  }

  disconnect(): void {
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

  private async track(): Promise<void> {
    if (!this.channel) return;
    try {
      await this.channel.track({
        deviceId: this.profile.deviceId,
        name: this.profile.name,
        kind: this.profile.kind,
        lanUrl: this.lanUrl,
        lanToken: this.lanToken,
        updatedAt: Date.now(),
      });
    } catch {}
  }
}
