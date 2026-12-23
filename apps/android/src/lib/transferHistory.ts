import type { DeviceKind, TransferItem } from "./beamCore";

export type HistoryViewMode = "active" | "trash";
export type HistoryDirectionFilter = "all" | "send" | "receive";
export type HistoryStatusFilter = "all" | "completed" | "failed" | "active";
export type HistoryDateFilter = "all" | "today" | "week" | "month" | "older";
export type FileCategory = "video" | "image" | "document" | "audio" | "archive" | "other";
export type HistoryCategoryFilter = "all" | FileCategory;
export type HistorySortBy = "newest" | "oldest" | "largest" | "smallest" | "fastest" | "name";
export type HistoryGroupBy = "none" | "host" | "date";
export type TrashPurgeDays = 0 | 7 | 30;

export interface HistoryFilterOptions {
  view: HistoryViewMode;
  search: string;
  host: string;
  direction: HistoryDirectionFilter;
  status: HistoryStatusFilter;
  dateRange: HistoryDateFilter;
  category: HistoryCategoryFilter;
  sortBy: HistorySortBy;
}

export interface TransferHistoryGroup {
  key: string;
  label: string;
  kind?: DeviceKind;
  totalBytes: number;
  count: number;
  items: TransferItem[];
}

export interface TransferHistoryStats {
  totalCount: number;
  completedCount: number;
  failedCount: number;
  totalBytes: number;
  sentBytes: number;
  receivedBytes: number;
  avgSpeedBps: number;
}

const MAX_HISTORY_ITEMS = 300;
const DAY_MS = 24 * 60 * 60 * 1000;

export function classifyFileCategory(fileName: string, mimeType?: string): FileCategory {
  const lower = (fileName || "").toLowerCase();
  const mime = (mimeType || "").toLowerCase();
  if (/\.(mp4|mkv|mov|avi|webm|m4v|3gp)$/.test(lower) || mime.startsWith("video/")) return "video";
  if (/\.(jpg|jpeg|png|webp|gif|heic|svg|avif|bmp)$/.test(lower) || mime.startsWith("image/")) {
    return "image";
  }
  if (/\.(pdf|doc|docx|txt|md|csv|xls|xlsx|ppt|pptx|json|xml|epub)$/.test(lower)) {
    return "document";
  }
  if (/\.(mp3|wav|flac|aac|m4a|ogg)$/.test(lower) || mime.startsWith("audio/")) return "audio";
  if (/\.(zip|rar|7z|tar|gz|apk|exe|msi|iso|dmg)$/.test(lower)) return "archive";
  return "other";
}

export function getFileExtensionLabel(fileName: string): string {
  const parts = (fileName || "").split(".");
  if (parts.length < 2) return "FILE";
  return parts[parts.length - 1].toUpperCase().slice(0, 6) || "FILE";
}

export function formatDuration(ms?: number): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return "";
  if (ms < 1000) return "<1s";
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min < 60) return sec > 0 ? `${min}m ${sec}s` : `${min}m`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hr}h ${remMin}m` : `${hr}h`;
}

export function formatTimestamp(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const d = new Date(ts);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = todayStart - DAY_MS;
  const timeStr = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  if (ts >= todayStart) return `Today, ${timeStr}`;
  if (ts >= yesterdayStart) return `Yesterday, ${timeStr}`;
  const dateStr = d.toLocaleDateString([], {
    day: "numeric",
    month: "short",
    year: d.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
  return `${dateStr}, ${timeStr}`;
}

export function getDateBucket(ts: number, nowTs = Date.now()): "Today" | "Yesterday" | "Last 7 Days" | "Older" {
  const now = new Date(nowTs);
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= todayStart) return "Today";
  if (ts >= todayStart - DAY_MS) return "Yesterday";
  if (ts >= todayStart - 7 * DAY_MS) return "Last 7 Days";
  return "Older";
}

export function loadTransferHistory(storageKey: string): TransferItem[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as TransferItem[])
      .filter((x) => x && typeof x.id === "string" && typeof x.fileName === "string")
      .map((item) => {
        const clean: TransferItem = {
          ...item,
          downloadUrl: undefined,
        };
        if (clean.status === "transferring" || clean.status === "pending-accept") {
          clean.status = "failed";
          clean.error = clean.error || "Interrupted when app closed";
        }
        return clean;
      })
      .slice(0, MAX_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

export function saveTransferHistory(storageKey: string, items: TransferItem[]): void {
  try {
    const serializable = items.slice(0, MAX_HISTORY_ITEMS).map((item) => {
      if (!item.downloadUrl && !item.thumbDataUrl) return item;
      const copy = { ...item };
      delete copy.downloadUrl;
      delete copy.thumbDataUrl;
      return copy;
    });
    localStorage.setItem(storageKey, JSON.stringify(serializable));
  } catch {
    // Ignore storage quota errors
  }
}

export function purgeExpiredTrash(
  items: TransferItem[],
  purgeDays: TrashPurgeDays,
  nowTs = Date.now()
): TransferItem[] {
  if (!purgeDays || purgeDays <= 0) return items;
  const maxAgeMs = purgeDays * DAY_MS;
  return items.filter((t) => !t.deletedAt || nowTs - t.deletedAt <= maxAgeMs);
}

export function mergeTransferUpdate(prev: TransferItem[], incoming: TransferItem): TransferItem[] {
  const now = Date.now();
  const idx = prev.findIndex((t) => t.id === incoming.id);
  const existing = idx >= 0 ? prev[idx] : undefined;

  // If user already removed this transfer while active, ignore further in-flight progress ticks
  if (existing?.deletedAt && (incoming.status === "transferring" || incoming.status === "pending-accept")) {
    return prev;
  }

  const createdAt = existing?.createdAt || incoming.createdAt || now;
  const merged: TransferItem = {
    ...(existing || {}),
    ...incoming,
    createdAt,
    peerKind: incoming.peerKind || existing?.peerKind,
    deletedAt: existing?.deletedAt,
    localUri: incoming.localUri || existing?.localUri,
    sourceUri: incoming.sourceUri || existing?.sourceUri,
    savedPath: incoming.savedPath || existing?.savedPath,
    sourcePath: incoming.sourcePath || existing?.sourcePath,
    thumbDataUrl: incoming.thumbDataUrl || existing?.thumbDataUrl,
  };

  if (merged.status === "completed") {
    const completedAt = existing?.completedAt || incoming.completedAt || now;
    const durationMs = existing?.durationMs || Math.max(100, completedAt - createdAt);
    const bytes = merged.bytesTransferred > 0 ? merged.bytesTransferred : merged.fileSize;
    const avgSpeedBps =
      existing?.avgSpeedBps ||
      incoming.avgSpeedBps ||
      (bytes > 0 ? bytes / Math.max(0.1, durationMs / 1000) : 0);
    merged.completedAt = completedAt;
    merged.durationMs = durationMs;
    merged.avgSpeedBps = avgSpeedBps;
  }

  if (idx >= 0) {
    return prev.map((t) => (t.id === incoming.id ? merged : t));
  }
  return [merged, ...prev].slice(0, MAX_HISTORY_ITEMS);
}

export function getDistinctHosts(items: TransferItem[], includeTrash = false): string[] {
  const set = new Set<string>();
  for (const item of items) {
    if (!includeTrash && item.deletedAt) continue;
    const name = (item.peerName || "").trim();
    if (name) set.add(name);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function filterAndSortHistory(
  items: TransferItem[],
  opts: HistoryFilterOptions,
  nowTs = Date.now()
): TransferItem[] {
  const now = new Date(nowTs);
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const weekStart = nowTs - 7 * DAY_MS;
  const monthStart = nowTs - 30 * DAY_MS;
  const q = opts.search.trim().toLowerCase();

  const filtered = items.filter((item) => {
    const isTrashed = Boolean(item.deletedAt);
    if (opts.view === "trash" && !isTrashed) return false;
    if (opts.view === "active" && isTrashed) return false;

    if (opts.host !== "all" && (item.peerName || "").trim() !== opts.host) return false;
    if (opts.direction !== "all" && item.direction !== opts.direction) return false;

    if (opts.status === "completed" && item.status !== "completed") return false;
    if (opts.status === "failed" && item.status !== "failed" && item.status !== "declined") return false;
    if (opts.status === "active" && item.status !== "transferring" && item.status !== "pending-accept") {
      return false;
    }

    if (opts.dateRange === "today" && item.createdAt < todayStart) return false;
    if (opts.dateRange === "week" && item.createdAt < weekStart) return false;
    if (opts.dateRange === "month" && item.createdAt < monthStart) return false;
    if (opts.dateRange === "older" && item.createdAt >= weekStart) return false;

    if (opts.category !== "all" && classifyFileCategory(item.fileName, item.mimeType) !== opts.category) {
      return false;
    }

    if (q) {
      const hay = `${item.fileName} ${item.peerName} ${item.savedPath || ""} ${item.error || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    switch (opts.sortBy) {
      case "oldest":
        return a.createdAt - b.createdAt;
      case "largest":
        return (b.fileSize || b.bytesTransferred) - (a.fileSize || a.bytesTransferred);
      case "smallest":
        return (a.fileSize || a.bytesTransferred) - (b.fileSize || b.bytesTransferred);
      case "fastest":
        return (b.avgSpeedBps || b.speedBps || 0) - (a.avgSpeedBps || a.speedBps || 0);
      case "name":
        return a.fileName.localeCompare(b.fileName);
      case "newest":
      default:
        return b.createdAt - a.createdAt;
    }
  });
  return sorted;
}

export function groupHistoryItems(
  items: TransferItem[],
  groupBy: HistoryGroupBy,
  nowTs = Date.now()
): TransferHistoryGroup[] {
  if (groupBy === "none") {
    return [
      {
        key: "all",
        label: "All Transfers",
        totalBytes: items.reduce((acc, x) => acc + (x.fileSize || x.bytesTransferred || 0), 0),
        count: items.length,
        items,
      },
    ];
  }

  const map = new Map<string, TransferHistoryGroup>();
  for (const item of items) {
    const key =
      groupBy === "host"
        ? (item.peerName || "Unknown Device").trim().toLowerCase()
        : getDateBucket(item.createdAt, nowTs);
    const label = groupBy === "host" ? (item.peerName || "Unknown Device").trim() : key;
    const existing = map.get(key);
    const size = item.fileSize || item.bytesTransferred || 0;
    if (existing) {
      existing.items.push(item);
      existing.count += 1;
      existing.totalBytes += size;
      if (!existing.kind && item.peerKind) existing.kind = item.peerKind;
    } else {
      map.set(key, {
        key,
        label,
        kind: groupBy === "host" ? item.peerKind : undefined,
        totalBytes: size,
        count: 1,
        items: [item],
      });
    }
  }
  return Array.from(map.values());
}

export function computeHistoryStats(items: TransferItem[]): TransferHistoryStats {
  let completedCount = 0;
  let failedCount = 0;
  let totalBytes = 0;
  let sentBytes = 0;
  let receivedBytes = 0;
  let speedSum = 0;
  let speedCount = 0;

  for (const item of items) {
    const bytes = item.fileSize || item.bytesTransferred || 0;
    if (item.status === "completed") {
      completedCount += 1;
      totalBytes += bytes;
      if (item.direction === "send") sentBytes += bytes;
      else receivedBytes += bytes;
      const spd = item.avgSpeedBps || item.speedBps || 0;
      if (spd > 0) {
        speedSum += spd;
        speedCount += 1;
      }
    } else if (item.status === "failed" || item.status === "declined") {
      failedCount += 1;
    }
  }

  return {
    totalCount: items.length,
    completedCount,
    failedCount,
    totalBytes,
    sentBytes,
    receivedBytes,
    avgSpeedBps: speedCount > 0 ? speedSum / speedCount : 0,
  };
}

function csvCell(val: unknown): string {
  const s = String(val ?? "");
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportHistoryToCsv(items: TransferItem[]): string {
  const headers = [
    "id",
    "fileName",
    "category",
    "direction",
    "status",
    "peerName",
    "peerId",
    "fileSizeBytes",
    "bytesTransferred",
    "avgSpeedBps",
    "durationMs",
    "transport",
    "createdAtIso",
    "completedAtIso",
    "savedPath",
    "error",
  ];
  const rows = items.map((t) =>
    [
      t.id,
      t.fileName,
      classifyFileCategory(t.fileName, t.mimeType),
      t.direction,
      t.status,
      t.peerName,
      t.peerId,
      t.fileSize,
      t.bytesTransferred,
      Math.round(t.avgSpeedBps || t.speedBps || 0),
      t.durationMs || 0,
      t.transport,
      new Date(t.createdAt).toISOString(),
      t.completedAt ? new Date(t.completedAt).toISOString() : "",
      t.savedPath || t.sourcePath || "",
      t.error || "",
    ]
      .map(csvCell)
      .join(",")
  );
  return [headers.join(","), ...rows].join("\r\n");
}

export function exportHistoryToJson(items: TransferItem[]): string {
  const clean = items.map((t) => {
    const copy = { ...t };
    delete copy.downloadUrl;
    delete copy.thumbDataUrl;
    return copy;
  });
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      count: clean.length,
      transfers: clean,
    },
    null,
    2
  );
}
