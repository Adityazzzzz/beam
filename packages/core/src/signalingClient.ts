import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import { classifyClipboard, newUuid, normalizeRoomCode, sha256Hex } from "./roomIdentity";
import type { ClipboardEntry, LocalDeviceProfile, PeerDevice, SignalPayload } from "./types";

interface PresencePayload {
  deviceId: string;
  name: string;
  kind: LocalDeviceProfile["kind"];
  lanUrl?: string;
  lanToken?: string;
  updatedAt: number;
}

export interface SignalingCallbacks {
  onPeersChange: (peers: PeerDevice[]) => void;
  onClipboardItem: (entry: ClipboardEntry) => void;
  onClipboardHistory: (entries: ClipboardEntry[]) => void;
  onSignal: (signal: SignalPayload) => void;
  onStatusChange: (status: "offline" | "connecting" | "connected") => void;
}

export class BeamSignalingClient {
  private client: SupabaseClient | null = null;
  private channel: RealtimeChannel | null = null;
  private profile: LocalDeviceProfile;
  private lanUrl?: string;
  private lanToken?: string;
  private roomHash = "";
  private callbacks: SignalingCallbacks;
  private heartbeatTimer: number | null = null;

  constructor(
    supabaseUrl: string,
    supabaseAnonKey: string,
    profile: LocalDeviceProfile,
    callbacks: SignalingCallbacks
  ) {
    this.profile = profile;
    this.callbacks = callbacks;

    if (supabaseUrl.trim() && supabaseAnonKey.trim()) {
      this.client = createClient(supabaseUrl.trim(), supabaseAnonKey.trim(), {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });
    }
  }

  isCloudConfigured(): boolean {
    return this.client !== null;
  }

  updateLocalInfo(profile: LocalDeviceProfile, lanUrl?: string, lanToken?: string): void {
    const roomChanged =
      normalizeRoomCode(profile.roomCode) !== normalizeRoomCode(this.profile.roomCode);
    this.profile = profile;
    this.lanUrl = lanUrl;
    this.lanToken = lanToken;

    if (roomChanged) {
      void this.connect();
    } else if (this.channel) {
      void this.trackPresence();
    }
  }

  async connect(): Promise<void> {
    this.disconnect();
    if (!this.client) {
      this.callbacks.onStatusChange("offline");
      return;
    }

    this.callbacks.onStatusChange("connecting");
    const cleanCode = normalizeRoomCode(this.profile.roomCode);
    this.roomHash = await sha256Hex(`beam:${cleanCode}`);

    const ch = this.client.channel(`beam-room-${this.roomHash}`, {
      config: { presence: { key: this.profile.deviceId } },
    });

    ch.on("presence", { event: "sync" }, () => {
      const state = ch.presenceState<PresencePayload>();
      const peers: PeerDevice[] = [];
      const now = Date.now();
      for (const list of Object.values(state)) {
        const latest = list[0];
        if (!latest || latest.deviceId === this.profile.deviceId) continue;
        peers.push({
          deviceId: latest.deviceId,
          name: latest.name,
          kind: latest.kind,
          paired: true,
          online: true,
          via: latest.lanUrl ? "both" : "cloud",
          lanUrl: latest.lanUrl,
          lanToken: latest.lanToken,
          lastSeenAt: latest.updatedAt || now,
        });
      }
      this.callbacks.onPeersChange(peers);
    });

    ch.on("broadcast", { event: "clipboard" }, ({ payload }) => {
      const entry = payload as ClipboardEntry | undefined;
      if (!entry || entry.senderDeviceId === this.profile.deviceId) return;
      this.callbacks.onClipboardItem(entry);
    });

    ch.on("broadcast", { event: "signal" }, ({ payload }) => {
      const signal = payload as SignalPayload | undefined;
      if (!signal || signal.toDeviceId !== this.profile.deviceId) return;
      this.callbacks.onSignal(signal);
    });

    ch.subscribe(async (status) => {
      if (status === "SUBSCRIBED") {
        this.callbacks.onStatusChange("connected");
        await this.trackPresence();
        await this.fetchRecentClipboard();
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        this.callbacks.onStatusChange("offline");
      }
    });

    this.channel = ch;

    this.heartbeatTimer = window.setInterval(() => {
      void this.trackPresence();
    }, 20000);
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
    this.callbacks.onPeersChange([]);
    this.callbacks.onStatusChange("offline");
  }

  private async trackPresence(): Promise<void> {
    if (!this.channel) return;
    try {
      await this.channel.track({
        deviceId: this.profile.deviceId,
        name: this.profile.name,
        kind: this.profile.kind,
        lanUrl: this.lanUrl,
        lanToken: this.lanToken,
        updatedAt: Date.now(),
      } satisfies PresencePayload);
    } catch {
      // Ignore transient presence tracking error
    }
  }

  private async fetchRecentClipboard(): Promise<void> {
    if (!this.client || !this.roomHash) return;
    try {
      const { data, error } = await this.client
        .from("beam_clipboard")
        .select("*")
        .eq("room_hash", this.roomHash)
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false })
        .limit(20);

      if (error || !Array.isArray(data)) return;
      const entries: ClipboardEntry[] = data.map((r) => ({
        id: String(r.id),
        senderDeviceId: String(r.sender_device_id),
        senderName: String(r.sender_name),
        senderKind: r.sender_kind as LocalDeviceProfile["kind"],
        kind: r.kind as ClipboardEntry["kind"],
        content: String(r.content),
        createdAt: String(r.created_at),
        expiresAt: String(r.expires_at),
      }));
      this.callbacks.onClipboardHistory(entries);
    } catch {
      // Table may not be created yet if user relies strictly on ephemeral broadcast/LAN
    }
  }

  async sendClipboard(content: string): Promise<ClipboardEntry> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
    const entry: ClipboardEntry = {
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
      await this.channel.send({
        type: "broadcast",
        event: "clipboard",
        payload: entry,
      });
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
      } catch {
        // Optional cloud history persistence
      }
    }

    return entry;
  }

  async sendSignal(signal: SignalPayload): Promise<void> {
    if (!this.channel) return;
    await this.channel.send({
      type: "broadcast",
      event: "signal",
      payload: signal,
    });
  }
}
