import type { ClipboardKind, DeviceKind, LocalDeviceProfile } from "./types";

const PROFILE_KEY = "beam_device_profile_v1";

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

export function detectDefaultDeviceKind(): DeviceKind {
  if (typeof navigator === "undefined") return "desktop";
  const ua = navigator.userAgent.toLowerCase();
  if (/android/.test(ua)) {
    const shortest = typeof window !== "undefined" ? Math.min(window.screen.width, window.screen.height) : 400;
    return shortest >= 600 || !/mobile/.test(ua) ? "tablet" : "android";
  }
  if (/electron/.test(ua)) return "desktop";
  return "web";
}

export function detectDefaultDeviceName(kind: DeviceKind): string {
  switch (kind) {
    case "desktop":
      return "Windows PC";
    case "tablet":
      return "Android Tablet";
    case "android":
      return "Android Phone";
    case "web":
    default:
      return "Web Browser";
  }
}

export function loadOrCreateDeviceProfile(preferredKind?: DeviceKind): LocalDeviceProfile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalDeviceProfile>;
      if (parsed.deviceId && parsed.roomCode) {
        const kind = preferredKind ?? parsed.kind ?? detectDefaultDeviceKind();
        return {
          deviceId: parsed.deviceId,
          name: parsed.name || detectDefaultDeviceName(kind),
          kind,
          roomCode: normalizeRoomCode(parsed.roomCode),
          pairedRoomCodes: Array.isArray(parsed.pairedRoomCodes) ? parsed.pairedRoomCodes : [],
        };
      }
    }
  } catch {
    // Ignore parse errors
  }

  const kind = preferredKind ?? detectDefaultDeviceKind();
  const profile: LocalDeviceProfile = {
    deviceId: newUuid(),
    name: detectDefaultDeviceName(kind),
    kind,
    roomCode: generateRoomCode(),
    pairedRoomCodes: [],
  };
  saveDeviceProfile(profile);
  return profile;
}

export function saveDeviceProfile(profile: LocalDeviceProfile): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

export async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const bytes = new TextEncoder().encode(input);
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // Fallback deterministic non-crypto hash for non-HTTPS test environments
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `beam_${(h >>> 0).toString(16).padStart(16, "0")}`;
}

export function classifyClipboard(text: string): ClipboardKind {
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
