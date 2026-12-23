import { useEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import {
  classifyFileCategory,
  computeHistoryStats,
  exportHistoryToCsv,
  exportHistoryToJson,
  filterAndSortHistory,
  formatBytes,
  formatDuration,
  formatSpeed,
  formatTimestamp,
  getDistinctHosts,
  getFileExtensionLabel,
  groupHistoryItems,
  type FileCategory,
  type HistoryCategoryFilter,
  type HistoryDateFilter,
  type HistoryDirectionFilter,
  type HistoryGroupBy,
  type HistorySortBy,
  type HistoryStatusFilter,
  type HistoryViewMode,
  type TransferItem,
  type TrashPurgeDays,
} from "@beam/core";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileArchive,
  FileText,
  Film,
  FolderOpen,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Info,
  Laptop,
  LayoutGrid,
  List,
  MoreHorizontal,
  Music,
  Play,
  RotateCcw,
  RotateCw,
  Search,
  SlidersHorizontal,
  Smartphone,
  Square,
  Tablet,
  Trash2,
  X,
} from "lucide-react";

interface TransferHistoryPanelProps {
  transfers: TransferItem[];
  purgeDays: TrashPurgeDays;
  onChangePurgeDays: (days: TrashPurgeDays) => void;
  onSoftDelete: (id: string) => void;
  onSoftDeleteMany: (ids: string[]) => void;
  onRestore: (id: string) => void;
  onRestoreMany: (ids: string[]) => void;
  onHardDelete: (id: string, deleteDiskFile: boolean) => Promise<void> | void;
  onHardDeleteMany: (ids: string[], deleteDiskFiles: boolean) => Promise<void> | void;
  onClearVisible: (ids: string[]) => void;
  onRestoreAllTrash: () => void;
  onEmptyTrash: (deleteDiskFiles: boolean) => Promise<void> | void;
  onOpenFile: (savedPath: string) => void;
  onShowInFolder: (savedPath: string) => void;
  onCancelTransfer: (id: string) => void;
  onRetryTransfer: (item: TransferItem) => void;
  loadThumbnail: (filePath: string) => Promise<string | null>;
}

function CategoryIcon({ item, size = "w-4 h-4" }: { item: TransferItem; size?: string }) {
  const cat = classifyFileCategory(item.fileName, item.mimeType);
  switch (cat) {
    case "video":
      return <Film className={`${size} text-amber-500`} />;
    case "image":
      return <ImageIcon className={`${size} text-sky-500`} />;
    case "audio":
      return <Music className={`${size} text-violet-500`} />;
    case "archive":
      return <FileArchive className={`${size} text-orange-500`} />;
    case "document":
    default:
      return <FileText className={`${size} text-zinc-400`} />;
  }
}

function getCategoryBackdrop(cat: FileCategory): string {
  switch (cat) {
    case "video":
      return "from-amber-500/20 via-orange-500/5 to-zinc-100 dark:from-amber-500/20 dark:via-zinc-900 dark:to-zinc-950";
    case "image":
      return "from-sky-500/20 via-cyan-500/5 to-zinc-100 dark:from-sky-500/20 dark:via-zinc-900 dark:to-zinc-950";
    case "audio":
      return "from-violet-500/20 via-fuchsia-500/5 to-zinc-100 dark:from-violet-500/20 dark:via-zinc-900 dark:to-zinc-950";
    case "archive":
      return "from-orange-500/20 via-amber-500/5 to-zinc-100 dark:from-orange-500/20 dark:via-zinc-900 dark:to-zinc-950";
    default:
      return "from-zinc-400/15 via-zinc-100 to-zinc-50 dark:from-zinc-800/60 dark:via-zinc-900 dark:to-zinc-950";
  }
}

function getPinAspectClass(item: TransferItem, cat: FileCategory): string {
  const hash = item.id.charCodeAt(0) % 3;
  if (cat === "image") {
    return hash === 0 ? "aspect-[4/5]" : hash === 1 ? "aspect-square" : "aspect-[3/4]";
  }
  if (cat === "video") {
    return hash === 0 ? "aspect-[4/3]" : "aspect-video";
  }
  if (cat === "document" || cat === "archive") {
    return hash === 0 ? "aspect-[16/10]" : "aspect-[5/3]";
  }
  return "aspect-[2/1]";
}

function useDesktopThumbnail(
  item: TransferItem,
  cache: Record<string, string | null>,
  requestThumb: (key: string, filePath: string) => void
): string | null {
  const cat = classifyFileCategory(item.fileName, item.mimeType);
  const path = item.savedPath || item.sourcePath || "";
  const isMedia = cat === "image" || cat === "video";
  const src = item.thumbDataUrl || (path ? cache[path] : null);

  useEffect(() => {
    if (isMedia && path && !(path in cache) && item.status !== "failed") {
      requestThumb(path, path);
    }
  }, [isMedia, path, cache, item.status, requestThumb]);

  return isMedia && src ? src : null;
}

function DesktopPinVisual({
  item,
  cache,
  requestThumb,
}: {
  item: TransferItem;
  cache: Record<string, string | null>;
  requestThumb: (key: string, filePath: string) => void;
}) {
  const cat = classifyFileCategory(item.fileName, item.mimeType);
  const src = useDesktopThumbnail(item, cache, requestThumb);

  if (src) {
    return (
      <>
        <img
          src={src}
          alt=""
          className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
        />
        {cat === "video" && (
          <div className="absolute inset-0 bg-black/25 flex items-center justify-center pointer-events-none">
            <div className="w-9 h-9 rounded-full bg-black/60 backdrop-blur flex items-center justify-center">
              <Play className="w-4 h-4 text-white fill-white ml-0.5" />
            </div>
          </div>
        )}
      </>
    );
  }
  return (
    <div className="w-11 h-11 rounded-2xl bg-white/75 dark:bg-black/35 backdrop-blur flex items-center justify-center shadow-sm">
      <CategoryIcon item={item} size="w-5 h-5" />
    </div>
  );
}

function DesktopListThumb({
  item,
  cache,
  requestThumb,
}: {
  item: TransferItem;
  cache: Record<string, string | null>;
  requestThumb: (key: string, filePath: string) => void;
}) {
  const src = useDesktopThumbnail(item, cache, requestThumb);
  return (
    <div className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center shrink-0 overflow-hidden">
      {src ? <img src={src} alt="" className="w-full h-full object-cover" /> : <CategoryIcon item={item} />}
    </div>
  );
}

function HostKindIcon({ kind }: { kind?: TransferItem["peerKind"] }) {
  switch (kind) {
    case "desktop":
      return <Laptop className="w-3.5 h-3.5" />;
    case "tablet":
      return <Tablet className="w-3.5 h-3.5" />;
    case "android":
      return <Smartphone className="w-3.5 h-3.5" />;
    default:
      return <Globe className="w-3.5 h-3.5" />;
  }
}

function downloadTextFile(fileName: string, mimeType: string, content: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function TransferHistoryPanel({
  transfers,
  purgeDays,
  onChangePurgeDays,
  onSoftDelete,
  onSoftDeleteMany,
  onRestore,
  onRestoreMany,
  onHardDelete,
  onHardDeleteMany,
  onClearVisible,
  onRestoreAllTrash,
  onEmptyTrash,
  onOpenFile,
  onShowInFolder,
  onCancelTransfer,
  onRetryTransfer,
  loadThumbnail,
}: TransferHistoryPanelProps) {
  const [view, setView] = useState<HistoryViewMode>("active");
  const [layoutMode, setLayoutMode] = useState<"grid" | "list">("grid");
  const [search, setSearch] = useState("");
  const [host, setHost] = useState("all");
  const [direction, setDirection] = useState<HistoryDirectionFilter>("all");
  const [status, setStatus] = useState<HistoryStatusFilter>("all");
  const [dateRange, setDateRange] = useState<HistoryDateFilter>("all");
  const [category, setCategory] = useState<HistoryCategoryFilter>("all");
  const [sortBy, setSortBy] = useState<HistorySortBy>("newest");
  const [groupBy, setGroupBy] = useState<HistoryGroupBy>("none");
  const [showFilters, setShowFilters] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const [lightboxId, setLightboxId] = useState<string | null>(null);
  const [confirmHardId, setConfirmHardId] = useState<string | null>(null);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
  const [thumbCache, setThumbCache] = useState<Record<string, string | null>>({});
  const inflightThumbsRef = useRef(new Set<string>());
  const pressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);
  const gridContainerRef = useRef<HTMLDivElement | null>(null);

  const requestThumb = (key: string, filePath: string) => {
    if (inflightThumbsRef.current.has(key)) return;
    inflightThumbsRef.current.add(key);
    void loadThumbnail(filePath).then((url) => {
      setThumbCache((prev) => ({ ...prev, [key]: url }));
    });
  };

  const startLongPress = (id: string) => {
    longPressFiredRef.current = false;
    if (pressTimerRef.current !== null) window.clearTimeout(pressTimerRef.current);
    pressTimerRef.current = window.setTimeout(() => {
      longPressFiredRef.current = true;
      setRevealedId((prev) => (prev === id ? null : id));
    }, 360);
  };

  const endLongPress = () => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const trashCount = useMemo(() => transfers.filter((t) => Boolean(t.deletedAt)).length, [transfers]);
  const activeCount = transfers.length - trashCount;
  const hosts = useMemo(() => getDistinctHosts(transfers, view === "trash"), [transfers, view]);

  const filtered = useMemo(
    () =>
      filterAndSortHistory(transfers, {
        view,
        search,
        host,
        direction,
        status,
        dateRange,
        category,
        sortBy,
      }),
    [transfers, view, search, host, direction, status, dateRange, category, sortBy]
  );

  const groups = useMemo(() => groupHistoryItems(filtered, groupBy), [filtered, groupBy]);
  const stats = useMemo(() => computeHistoryStats(filtered), [filtered]);
  const lightboxIndex = useMemo(
    () => (lightboxId ? filtered.findIndex((x) => x.id === lightboxId) : -1),
    [filtered, lightboxId]
  );
  const lightboxItem = lightboxIndex >= 0 ? filtered[lightboxIndex] : null;

  useEffect(() => {
    if (!lightboxId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxId(null);
      else if (e.key === "ArrowLeft" && filtered.length > 1) {
        const idx = filtered.findIndex((x) => x.id === lightboxId);
        const nextIdx = (idx - 1 + filtered.length) % filtered.length;
        setLightboxId(filtered[nextIdx]?.id ?? null);
      } else if (e.key === "ArrowRight" && filtered.length > 1) {
        const idx = filtered.findIndex((x) => x.id === lightboxId);
        const nextIdx = (idx + 1) % filtered.length;
        setLightboxId(filtered[nextIdx]?.id ?? null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxId, filtered]);

  useEffect(() => {
    const visibleSet = new Set(filtered.map((t) => t.id));
    setSelectedIds((prev) => prev.filter((id) => visibleSet.has(id)));
  }, [filtered]);

  useEffect(() => {
    if (!gridContainerRef.current || filtered.length === 0) return;
    const els = gridContainerRef.current.querySelectorAll(".beam-pin-card");
    if (els.length === 0) return;
    const anim = gsap.fromTo(
      els,
      { y: 14, opacity: 0, scale: 0.96 },
      { y: 0, opacity: 1, scale: 1, duration: 0.42, stagger: 0.04, ease: "power2.out", clearProps: "transform" }
    );
    return () => {
      anim.kill();
    };
  }, [view, layoutMode, filtered.length]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedItems = useMemo(
    () => filtered.filter((t) => selectedSet.has(t.id)),
    [filtered, selectedSet]
  );
  const selectedBytes = useMemo(
    () => selectedItems.reduce((acc, t) => acc + (t.fileSize || t.bytesTransferred || 0), 0),
    [selectedItems]
  );

  const hasActiveFilters =
    host !== "all" ||
    direction !== "all" ||
    status !== "all" ||
    dateRange !== "all" ||
    category !== "all" ||
    search.trim().length > 0;

  const resetFilters = () => {
    setSearch("");
    setHost("all");
    setDirection("all");
    setStatus("all");
    setDateRange("all");
    setCategory("all");
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleExport = (fmt: "csv" | "json") => {
    const source = selectedItems.length > 0 ? selectedItems : filtered;
    if (source.length === 0) return;
    const stamp = new Date().toISOString().slice(0, 10);
    if (fmt === "csv") {
      downloadTextFile(`beam-transfers-${stamp}.csv`, "text/csv;charset=utf-8", exportHistoryToCsv(source));
    } else {
      downloadTextFile(
        `beam-transfers-${stamp}.json`,
        "application/json;charset=utf-8",
        exportHistoryToJson(source)
      );
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-3.5" onClick={() => setRevealedId(null)}>
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-2xl bg-zinc-200/70 dark:bg-zinc-900 p-1 gap-1">
          <button
            type="button"
            onClick={() => {
              setView("active");
              setHost("all");
              setSelectedIds([]);
              setConfirmBatchDelete(false);
              setRevealedId(null);
            }}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              view === "active"
                ? "bg-white dark:bg-zinc-950 text-zinc-950 dark:text-white shadow-sm"
                : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
            }`}
          >
            History ({activeCount})
          </button>
          <button
            type="button"
            onClick={() => {
              setView("trash");
              setHost("all");
              setSelectedIds([]);
              setConfirmBatchDelete(false);
              setRevealedId(null);
            }}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition flex items-center gap-1.5 ${
              view === "trash"
                ? "bg-white dark:bg-zinc-950 text-zinc-950 dark:text-white shadow-sm"
                : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
            }`}
          >
            <span>Removed</span>
            {trashCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-zinc-300 dark:bg-zinc-800 text-[10px] font-bold">
                {trashCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-0.5">
            <button
              type="button"
              onClick={() => setLayoutMode("grid")}
              className={`p-1.5 rounded-lg transition ${
                layoutMode === "grid"
                  ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                  : "text-zinc-400"
              }`}
              title="Masonry Grid"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode("list")}
              className={`p-1.5 rounded-lg transition ${
                layoutMode === "list"
                  ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                  : "text-zinc-400"
              }`}
              title="List View"
            >
              <List className="w-3.5 h-3.5" />
            </button>
          </div>

          {filtered.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => {
                  setSelectMode((s) => {
                    if (s) setSelectedIds([]);
                    return !s;
                  });
                  setConfirmBatchDelete(false);
                }}
                className={`flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                  selectMode
                    ? "border-zinc-900 dark:border-white bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                    : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300"
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span>Select</span>
              </button>

              <button
                type="button"
                onClick={() => handleExport("csv")}
                className="flex items-center gap-1 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <Download className="w-3 h-3" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport("json")}
                className="flex items-center gap-1 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <Download className="w-3 h-3" />
                <span>JSON</span>
              </button>
            </>
          )}

          {view === "active" && filtered.length > 0 && !selectMode && (
            <button
              type="button"
              onClick={() => onClearVisible(filtered.map((t) => t.id))}
              className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition"
            >
              Clear {hasActiveFilters ? "Filtered" : "All"}
            </button>
          )}
          {view === "trash" && (
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={purgeDays}
                onChange={(e) => onChangePurgeDays(Number(e.target.value) as TrashPurgeDays)}
                aria-label="Auto-purge removed history"
                className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs font-medium outline-none"
              >
                <option value={0}>Auto-purge: Off</option>
                <option value={7}>Auto-purge: 7d</option>
                <option value={30}>Auto-purge: 30d</option>
              </select>

              {trashCount > 0 && !selectMode && (
                <>
                  <button
                    type="button"
                    onClick={onRestoreAllTrash}
                    className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition"
                  >
                    Restore All
                  </button>
                  {!confirmEmptyTrash ? (
                    <button
                      type="button"
                      onClick={() => setConfirmEmptyTrash(true)}
                      className="rounded-xl bg-red-500/15 text-red-500 px-3 py-1.5 text-xs font-semibold hover:bg-red-500/25 transition"
                    >
                      Empty Trash
                    </button>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          void onEmptyTrash(false);
                          setConfirmEmptyTrash(false);
                        }}
                        className="rounded-xl bg-zinc-800 text-white px-2.5 py-1.5 text-[11px] font-semibold"
                      >
                        Keep saved files
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void onEmptyTrash(true);
                          setConfirmEmptyTrash(false);
                        }}
                        className="rounded-xl bg-red-600 text-white px-2.5 py-1.5 text-[11px] font-semibold"
                      >
                        Delete files too
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmEmptyTrash(false)}
                        className="rounded-xl border border-zinc-300 dark:border-zinc-700 px-2 py-1.5 text-[11px]"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Multi-Select Bar */}
      {selectMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold">
              {selectedIds.length} selected {selectedBytes > 0 ? `(${formatBytes(selectedBytes)})` : ""}
            </span>
            <button
              type="button"
              onClick={() => setSelectedIds(filtered.map((t) => t.id))}
              className="text-zinc-500 hover:text-zinc-900 dark:hover:text-white underline"
            >
              All ({filtered.length})
            </button>
            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedIds([]);
                  setConfirmBatchDelete(false);
                }}
                className="text-zinc-500 hover:text-zinc-900 dark:hover:text-white underline"
              >
                None
              </button>
            )}
          </div>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {view === "active" ? (
                <button
                  type="button"
                  onClick={() => {
                    onSoftDeleteMany(selectedIds);
                    setSelectedIds([]);
                  }}
                  className="rounded-xl bg-red-500/15 text-red-500 px-3 py-1.5 font-semibold"
                >
                  Move to Removed ({selectedIds.length})
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onRestoreMany(selectedIds);
                      setSelectedIds([]);
                    }}
                    className="rounded-xl bg-emerald-500/15 text-emerald-500 px-3 py-1.5 font-semibold"
                  >
                    Restore ({selectedIds.length})
                  </button>
                  {!confirmBatchDelete ? (
                    <button
                      type="button"
                      onClick={() => setConfirmBatchDelete(true)}
                      className="rounded-xl bg-red-600 text-white px-3 py-1.5 font-semibold"
                    >
                      Delete Forever ({selectedIds.length})
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          void onHardDeleteMany(selectedIds, false);
                          setSelectedIds([]);
                          setConfirmBatchDelete(false);
                        }}
                        className="rounded-xl bg-zinc-800 text-white px-2.5 py-1.5 text-[11px] font-semibold"
                      >
                        Keep saved files
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void onHardDeleteMany(selectedIds, true);
                          setSelectedIds([]);
                          setConfirmBatchDelete(false);
                        }}
                        className="rounded-xl bg-red-600 text-white px-2.5 py-1.5 text-[11px] font-semibold"
                      >
                        Delete files too
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmBatchDelete(false)}
                        className="rounded-xl border border-zinc-300 dark:border-zinc-700 px-2.5 py-1.5 text-[11px]"
                      >
                        Cancel
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Summary Strip */}
      {transfers.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-900/60 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Shown</div>
            <div className="text-sm font-semibold mt-0.5">
              {stats.totalCount} file{stats.totalCount === 1 ? "" : "s"}
            </div>
          </div>
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-900/60 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Total Data</div>
            <div className="text-sm font-semibold mt-0.5">{formatBytes(stats.totalBytes)}</div>
          </div>
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-900/60 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Sent / Recv</div>
            <div className="text-xs font-semibold mt-1 truncate">
              {formatBytes(stats.sentBytes)} / {formatBytes(stats.receivedBytes)}
            </div>
          </div>
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-900/60 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Avg Wi-Fi Speed</div>
            <div className="text-sm font-semibold mt-0.5 text-emerald-500">
              {stats.avgSpeedBps > 0 ? formatSpeed(stats.avgSpeedBps) : "—"}
            </div>
          </div>
        </div>
      )}

      {/* Search + Sort + Group + Filter */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search filename, host, path..."
              className="w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 pl-8 pr-7 py-2 text-xs outline-none focus:ring-2 focus:ring-zinc-400/40"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as HistorySortBy)}
            aria-label="Sort transfers"
            className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs font-medium outline-none"
          >
            <option value="newest">Latest First</option>
            <option value="oldest">Oldest First</option>
            <option value="largest">Largest Size</option>
            <option value="smallest">Smallest Size</option>
            <option value="fastest">Fastest Speed</option>
            <option value="name">Name (A-Z)</option>
          </select>

          <select
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value as HistoryGroupBy)}
            aria-label="Group transfers"
            className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs font-medium outline-none"
          >
            <option value="none">Flat View</option>
            <option value="host">Group by Host</option>
            <option value="date">Group by Date</option>
          </select>

          <button
            type="button"
            onClick={() => setShowFilters((s) => !s)}
            className={`flex items-center gap-1.5 rounded-2xl border px-3 py-2 text-xs font-semibold transition ${
              showFilters || hasActiveFilters
                ? "border-zinc-900 dark:border-white bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Filters</span>
          </button>
        </div>

        {showFilters && (
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-zinc-500 w-14">Date</span>
              {(
                [
                  ["all", "All Time"],
                  ["today", "Today"],
                  ["week", "Last Week"],
                  ["month", "30 Days"],
                  ["older", "Older"],
                ] as [HistoryDateFilter, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setDateRange(id)}
                  className={`rounded-xl px-2.5 py-1 text-[11px] font-semibold transition ${
                    dateRange === id
                      ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-zinc-500 w-14">Flow</span>
              {(
                [
                  ["all", "All"],
                  ["send", "Sent"],
                  ["receive", "Received"],
                ] as [HistoryDirectionFilter, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setDirection(id)}
                  className={`rounded-xl px-2.5 py-1 text-[11px] font-semibold transition ${
                    direction === id
                      ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
                  }`}
                >
                  {label}
                </button>
              ))}

              <span className="text-[11px] font-medium text-zinc-500 ml-2">Status</span>
              {(
                [
                  ["all", "All"],
                  ["completed", "Saved"],
                  ["failed", "Failed"],
                ] as [HistoryStatusFilter, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setStatus(id)}
                  className={`rounded-xl px-2.5 py-1 text-[11px] font-semibold transition ${
                    status === id
                      ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-zinc-500 w-14">Type</span>
              {(
                [
                  ["all", "All"],
                  ["video", "Videos"],
                  ["image", "Photos"],
                  ["document", "Docs"],
                  ["audio", "Audio"],
                  ["archive", "Archives"],
                ] as [HistoryCategoryFilter, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setCategory(id)}
                  className={`rounded-xl px-2.5 py-1 text-[11px] font-semibold transition ${
                    category === id
                      ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-zinc-200 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-medium text-zinc-500">Host</span>
                <select
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 px-2.5 py-1 text-xs outline-none"
                >
                  <option value="all">All Devices ({hosts.length})</option>
                  {hosts.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="text-[11px] font-semibold text-amber-500 hover:underline"
                >
                  Reset Filters
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Empty State or Masonry/List */}
      {filtered.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center space-y-2">
          <div className="text-xs font-medium text-zinc-500">
            {view === "trash"
              ? "Removed items appear here for recovery or permanent deletion."
              : hasActiveFilters
                ? "No transfers match your current filters."
                : "Received movies, PDFs & photos save straight into Downloads\\Beam."}
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-3 py-1.5 text-xs font-semibold"
            >
              Clear Filters
            </button>
          )}
        </div>
      ) : (
        <div ref={gridContainerRef} className="space-y-5">
          {groups.map((grp) => (
            <div key={grp.key} className="space-y-2.5">
              {groupBy !== "none" && (
                <div className="flex items-center justify-between px-1 pt-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                    {groupBy === "host" && <HostKindIcon kind={grp.kind} />}
                    <span>{grp.label}</span>
                    <span className="text-[11px] font-normal text-zinc-500">
                      ({grp.count} file{grp.count === 1 ? "" : "s"} &bull; {formatBytes(grp.totalBytes)})
                    </span>
                  </div>
                </div>
              )}

              <div
                className={
                  layoutMode === "grid"
                    ? "columns-1 sm:columns-2 md:columns-3 gap-3"
                    : "space-y-2"
                }
              >
                {grp.items.map((t) => {
                  const pct =
                    t.fileSize > 0
                      ? Math.min(100, Math.round((t.bytesTransferred / t.fileSize) * 100))
                      : 0;
                  const cat = classifyFileCategory(t.fileName, t.mimeType);
                  const isExpanded = expandedId === t.id;
                  const isRevealed = revealedId === t.id;
                  const isSelected = selectedSet.has(t.id);
                  const isActiveStream = t.status === "transferring" || t.status === "pending-accept";
                  const extLabel = getFileExtensionLabel(t.fileName);
                  const dur = formatDuration(t.durationMs);
                  const spd = t.avgSpeedBps || t.speedBps || 0;
                  const hasDiskFile = Boolean(t.savedPath && t.direction === "receive" && t.status === "completed");
                  const canRetry = Boolean(t.direction === "send" && t.sourcePath && !isActiveStream && view === "active");

                  if (layoutMode === "list") {
                    return (
                      <div
                        key={t.id}
                        onClick={() => {
                          if (selectMode) toggleSelect(t.id);
                        }}
                        className={`rounded-2xl border p-3.5 space-y-2 transition ${
                          isSelected
                            ? "border-zinc-900 dark:border-white bg-zinc-100/80 dark:bg-zinc-900"
                            : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/75"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2.5 text-xs">
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            {selectMode && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleSelect(t.id);
                                }}
                                className="mt-2.5 text-zinc-500 shrink-0"
                              >
                                {isSelected ? (
                                  <span className="w-4 h-4 rounded bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 flex items-center justify-center">
                                    <Check className="w-3 h-3" />
                                  </span>
                                ) : (
                                  <Square className="w-4 h-4" />
                                )}
                              </button>
                            )}
                            <DesktopListThumb item={t} cache={thumbCache} requestThumb={requestThumb} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold truncate text-[13px]">{t.fileName}</span>
                                <span className="px-1.5 py-0.2 rounded bg-zinc-100 dark:bg-zinc-800 text-[9px] font-bold text-zinc-500 shrink-0">
                                  {extLabel}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-500 mt-0.5">
                                <span>
                                  {t.direction === "send" ? "To" : "From"} {t.peerName}
                                </span>
                                <span>&bull;</span>
                                <span>{formatBytes(t.fileSize || t.bytesTransferred)}</span>
                                <span>&bull;</span>
                                <span>{formatTimestamp(t.createdAt)}</span>
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {isActiveStream && (
                              <button
                                type="button"
                                onClick={() => onCancelTransfer(t.id)}
                                className="px-2 py-1 rounded-lg bg-red-500/15 text-red-500 font-semibold text-[10px]"
                              >
                                Cancel
                              </button>
                            )}
                            {canRetry && (
                              <button
                                type="button"
                                onClick={() => onRetryTransfer(t)}
                                className="p-1.5 rounded-lg text-amber-500"
                              >
                                <RotateCw className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {hasDiskFile && view === "active" && t.savedPath && (
                              <button
                                type="button"
                                onClick={() => onOpenFile(t.savedPath!)}
                                className="p-1.5 rounded-lg text-emerald-500"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setLightboxId(t.id)}
                              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
                              title="HD Preview"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setExpandedId(isExpanded ? null : t.id)}
                              className="p-1.5 rounded-lg text-zinc-400"
                            >
                              <Info className="w-3.5 h-3.5" />
                            </button>
                            {view === "active" ? (
                              <button
                                type="button"
                                onClick={() => onSoftDelete(t.id)}
                                className="p-1.5 rounded-lg text-zinc-400 hover:text-red-500"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onRestore(t.id)}
                                  className="p-1.5 rounded-lg text-emerald-500"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmHardId(confirmHardId === t.id ? null : t.id)}
                                  className="p-1.5 rounded-lg text-red-500"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  }

                  // Pinterest-Style Masonry Pin Card
                  return (
                    <div
                      key={t.id}
                      onTouchStart={() => startLongPress(t.id)}
                      onTouchEnd={endLongPress}
                      onTouchMove={endLongPress}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setRevealedId((prev) => (prev === t.id ? null : t.id));
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (longPressFiredRef.current) return;
                        if (selectMode) {
                          toggleSelect(t.id);
                        } else {
                          setRevealedId((prev) => (prev === t.id ? null : t.id));
                        }
                      }}
                      className={`beam-pin-card group break-inside-avoid mb-3 relative overflow-hidden rounded-3xl border backdrop-blur-xl transition-all duration-300 ease-out cursor-pointer select-none ${
                        isSelected
                          ? "border-emerald-500 ring-2 ring-emerald-500/40 bg-zinc-100/90 dark:bg-zinc-900"
                          : isRevealed
                            ? "border-zinc-400 dark:border-white/30 scale-[1.02] shadow-2xl bg-white/95 dark:bg-zinc-900/95 z-10"
                            : "border-zinc-200/90 dark:border-white/10 bg-white/80 dark:bg-zinc-900/75 hover:-translate-y-0.5 hover:shadow-xl"
                      }`}
                    >
                      <div
                        className={`relative w-full ${cat === "image" && (thumbCache[t.savedPath || t.sourcePath || ""] || t.thumbDataUrl) ? "min-h-[120px] max-h-72" : getPinAspectClass(t, cat)} overflow-hidden bg-gradient-to-br ${getCategoryBackdrop(cat)} flex items-center justify-center`}
                      >
                        <DesktopPinVisual item={t} cache={thumbCache} requestThumb={requestThumb} />

                        <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-1.5">
                          <span className="px-2 py-0.5 rounded-full bg-black/55 backdrop-blur-md text-[9px] font-bold text-white tracking-wide">
                            {extLabel}
                          </span>
                          {selectMode ? (
                            <span
                              className={`w-5 h-5 rounded-full flex items-center justify-center border ${
                                isSelected
                                  ? "bg-emerald-500 border-emerald-500 text-white"
                                  : "bg-black/40 border-white/50 text-transparent"
                              }`}
                            >
                              <Check className="w-3 h-3" />
                            </span>
                          ) : (
                            <span
                              className={`px-2 py-0.5 rounded-full backdrop-blur-md text-[10px] font-semibold ${
                                t.status === "completed"
                                  ? "bg-emerald-500/85 text-white"
                                  : t.status === "failed" || t.status === "declined"
                                    ? "bg-red-500/85 text-white"
                                    : t.status === "pending-accept"
                                      ? "bg-sky-500/90 text-white"
                                      : "bg-emerald-500/90 text-zinc-950"
                              }`}
                            >
                              {t.status === "transferring"
                                ? `${pct}%`
                                : t.status === "completed"
                                  ? "Saved"
                                  : t.status === "pending-accept"
                                    ? "Waiting"
                                    : "Failed"}
                            </span>
                          )}
                        </div>

                        {!selectMode && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className={`absolute inset-0 bg-zinc-950/75 backdrop-blur-md flex flex-col items-center justify-center gap-2 p-3 transition-all duration-200 ${
                              isRevealed
                                ? "opacity-100 pointer-events-auto"
                                : "opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto"
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setLightboxId(t.id)}
                                className="inline-flex items-center gap-1 rounded-full bg-emerald-500 text-zinc-950 px-3 py-1.5 text-[11px] font-semibold shadow-sm"
                              >
                                <Eye className="w-3.5 h-3.5" /> Preview
                              </button>
                              {hasDiskFile && view === "active" && t.savedPath && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => onOpenFile(t.savedPath!)}
                                    className="inline-flex items-center gap-1 rounded-full bg-white text-zinc-950 px-3 py-1.5 text-[11px] font-semibold shadow-sm"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" /> Open
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onShowInFolder(t.savedPath!)}
                                    className="inline-flex items-center gap-1 rounded-full bg-white/15 text-white px-2.5 py-1.5 text-[11px] font-medium hover:bg-white/25"
                                  >
                                    <FolderOpen className="w-3.5 h-3.5" /> Folder
                                  </button>
                                </>
                              )}
                              {isActiveStream && (
                                <button
                                  type="button"
                                  onClick={() => onCancelTransfer(t.id)}
                                  className="inline-flex items-center gap-1 rounded-full bg-red-600 text-white px-3 py-1.5 text-[11px] font-semibold"
                                >
                                  <X className="w-3.5 h-3.5" /> Cancel
                                </button>
                              )}
                              {canRetry && (
                                <button
                                  type="button"
                                  onClick={() => onRetryTransfer(t)}
                                  className="inline-flex items-center gap-1 rounded-full bg-emerald-500 text-zinc-950 px-3 py-1.5 text-[11px] font-semibold"
                                >
                                  <RotateCw className="w-3.5 h-3.5" /> Resend
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setExpandedId(isExpanded ? null : t.id)}
                                className="inline-flex items-center gap-1 rounded-full bg-white/15 text-white px-2.5 py-1.5 text-[11px] font-medium hover:bg-white/25"
                              >
                                <Info className="w-3.5 h-3.5" /> Info
                              </button>
                            </div>

                            <div className="flex items-center gap-1.5">
                              {view === "active" ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onSoftDelete(t.id);
                                    setRevealedId(null);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-full bg-red-500/20 text-red-300 border border-red-400/30 px-3 py-1.5 text-[11px] font-semibold"
                                >
                                  <Trash2 className="w-3.5 h-3.5" /> Remove
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onRestore(t.id);
                                      setRevealedId(null);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-full bg-emerald-500 text-white px-3 py-1.5 text-[11px] font-semibold"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" /> Restore
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmHardId(confirmHardId === t.id ? null : t.id)}
                                    className="inline-flex items-center gap-1 rounded-full bg-red-600 text-white px-3 py-1.5 text-[11px] font-semibold"
                                  >
                                    <X className="w-3.5 h-3.5" /> Delete Forever
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="p-3 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-xs font-semibold line-clamp-2 leading-snug">{t.fileName}</div>
                          {!selectMode && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setRevealedId(isRevealed ? null : t.id);
                              }}
                              className="p-1 -mr-1 -mt-0.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-white shrink-0"
                            >
                              <MoreHorizontal className="w-4 h-4" />
                            </button>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-zinc-500">
                          <span className="inline-flex items-center gap-0.5 font-medium text-zinc-700 dark:text-zinc-300">
                            {t.direction === "send" ? (
                              <ArrowUpRight className="w-3 h-3 text-amber-500" />
                            ) : (
                              <ArrowDownLeft className="w-3 h-3 text-emerald-500" />
                            )}
                            {t.peerName}
                          </span>
                          <span>&bull;</span>
                          <span>{formatBytes(t.fileSize || t.bytesTransferred)}</span>
                          <span>&bull;</span>
                          <span>{formatTimestamp(t.createdAt)}</span>
                        </div>

                        {(isActiveStream || t.status === "failed") && (
                          <div className="h-1 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                            <div
                              className={`h-full ${
                                t.status === "failed"
                                  ? "bg-red-500"
                                  : t.status === "pending-accept"
                                    ? "bg-sky-500 animate-pulse"
                                    : "bg-emerald-500"
                              }`}
                              style={{ width: `${t.status === "failed" ? 100 : t.status === "pending-accept" ? 35 : pct}%` }}
                            />
                          </div>
                        )}

                        {t.error && (
                          <div className={`text-[10px] break-words ${t.status === "failed" ? "text-red-500" : "text-amber-500"}`}>
                            {t.error}
                          </div>
                        )}

                        {confirmHardId === t.id && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="rounded-xl bg-red-500/10 border border-red-500/25 p-2.5 text-[11px] space-y-2"
                          >
                            <div className="text-red-500 font-medium">Permanently delete?</div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  void onHardDelete(t.id, false);
                                  setConfirmHardId(null);
                                }}
                                className="rounded-lg bg-zinc-800 text-white px-2.5 py-1 font-semibold"
                              >
                                Keep saved file
                              </button>
                              {hasDiskFile && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    void onHardDelete(t.id, true);
                                    setConfirmHardId(null);
                                  }}
                                  className="rounded-lg bg-red-600 text-white px-2.5 py-1 font-semibold"
                                >
                                  Delete file too
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setConfirmHardId(null)}
                                className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-2 py-1"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}

                        {isExpanded && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="rounded-xl bg-zinc-50 dark:bg-zinc-950/75 border border-zinc-200 dark:border-zinc-800 p-2.5 grid grid-cols-2 gap-2 text-[10px]"
                          >
                            <div>
                              <div className="text-zinc-500">Time</div>
                              <div className="font-medium">{new Date(t.createdAt).toLocaleString()}</div>
                            </div>
                            <div>
                              <div className="text-zinc-500">Speed / Time</div>
                              <div className="font-medium">
                                {dur || "—"} {spd > 0 ? `(${formatSpeed(spd)})` : ""}
                              </div>
                            </div>
                            <div>
                              <div className="text-zinc-500">Transport</div>
                              <div className="font-medium uppercase">{t.transport}</div>
                            </div>
                            <div>
                              <div className="text-zinc-500">Category</div>
                              <div className="font-medium capitalize">{cat}</div>
                            </div>
                            {(t.savedPath || t.sourcePath) && (
                              <div className="col-span-2 flex items-center gap-1 text-zinc-500 pt-1 border-t border-zinc-200 dark:border-zinc-800">
                                <HardDrive className="w-3 h-3 shrink-0" />
                                <span className="truncate font-mono">{t.savedPath || t.sourcePath}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* HD Lightbox Preview Modal */}
      {lightboxItem && (() => {
        const key = lightboxItem.savedPath || lightboxItem.sourcePath || "";
        const src = lightboxItem.thumbDataUrl || (key ? thumbCache[key] : null);
        const lbCat = classifyFileCategory(lightboxItem.fileName, lightboxItem.mimeType);
        const lbHasDisk = Boolean(
          lightboxItem.savedPath && lightboxItem.direction === "receive" && lightboxItem.status === "completed"
        );
        const lbSpd = lightboxItem.avgSpeedBps || lightboxItem.speedBps || 0;
        const stepItem = (dir: -1 | 1) => {
          if (filtered.length <= 1) return;
          const nextIdx = (lightboxIndex + dir + filtered.length) % filtered.length;
          setLightboxId(filtered[nextIdx]?.id ?? null);
        };
        return (
          <div
            className="fixed inset-0 z-50 bg-black/90 backdrop-blur-xl flex flex-col justify-between p-4 sm:p-6"
            onClick={() => setLightboxId(null)}
          >
            <div
              className="flex items-center justify-between gap-3 text-white"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2.5 py-0.5 rounded-full bg-white/15 text-[10px] font-bold tracking-wide">
                  {getFileExtensionLabel(lightboxItem.fileName)}
                </span>
                <span className="text-sm font-semibold truncate">{lightboxItem.fileName}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs text-zinc-400">
                  {lightboxIndex + 1} / {filtered.length}
                </span>
                <button
                  type="button"
                  onClick={() => setLightboxId(null)}
                  className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div
              className="flex-1 min-h-0 flex items-center justify-center relative my-3"
              onClick={(e) => e.stopPropagation()}
            >
              {filtered.length > 1 && (
                <button
                  type="button"
                  onClick={() => stepItem(-1)}
                  className="absolute left-1 sm:left-3 z-10 p-2.5 rounded-full bg-white/10 hover:bg-white/25 text-white backdrop-blur transition"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              {src ? (
                <img
                  src={src}
                  alt={lightboxItem.fileName}
                  className="max-h-[70vh] max-w-[90%] rounded-2xl object-contain shadow-2xl border border-white/10"
                />
              ) : (
                <div className="w-56 h-56 rounded-3xl bg-white/5 border border-white/10 flex flex-col items-center justify-center gap-3 text-white">
                  <CategoryIcon item={lightboxItem} size="w-12 h-12" />
                  <span className="text-xs text-zinc-400 capitalize">{lbCat} file</span>
                </div>
              )}

              {filtered.length > 1 && (
                <button
                  type="button"
                  onClick={() => stepItem(1)}
                  className="absolute right-1 sm:right-3 z-10 p-2.5 rounded-full bg-white/10 hover:bg-white/25 text-white backdrop-blur transition"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>

            <div
              className="max-w-3xl w-full mx-auto rounded-2xl border border-white/10 bg-white/10 backdrop-blur-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-white"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="text-xs text-zinc-300 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-semibold text-white">
                  {lightboxItem.direction === "send" ? "To" : "From"} {lightboxItem.peerName}
                </span>
                <span>&bull;</span>
                <span>{formatBytes(lightboxItem.fileSize || lightboxItem.bytesTransferred)}</span>
                {lbSpd > 0 && (
                  <>
                    <span>&bull;</span>
                    <span className="text-emerald-400">{formatSpeed(lbSpd)}</span>
                  </>
                )}
                <span>&bull;</span>
                <span className="text-zinc-400">{formatTimestamp(lightboxItem.createdAt)}</span>
              </div>
              <div className="flex items-center gap-2">
                {lbHasDisk && lightboxItem.savedPath && (
                  <>
                    <button
                      type="button"
                      onClick={() => onOpenFile(lightboxItem.savedPath!)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-white text-zinc-950 px-3 py-1.5 text-xs font-semibold"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Open
                    </button>
                    <button
                      type="button"
                      onClick={() => onShowInFolder(lightboxItem.savedPath!)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white px-3 py-1.5 text-xs font-medium"
                    >
                      <FolderOpen className="w-3.5 h-3.5" /> Folder
                    </button>
                  </>
                )}
                {view === "active" && (
                  <button
                    type="button"
                    onClick={() => {
                      const id = lightboxItem.id;
                      if (filtered.length > 1) stepItem(1);
                      else setLightboxId(null);
                      onSoftDelete(id);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-red-500/20 text-red-300 border border-red-400/30 px-3 py-1.5 text-xs font-semibold"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remove
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
