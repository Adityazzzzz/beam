import { useEffect, useMemo, useRef, useState } from "react";
import type { TransferItem } from "../lib/beamCore";
import { formatBytes, formatSpeed } from "../lib/beamCore";
import {
  classifyFileCategory,
  computeHistoryStats,
  exportHistoryToCsv,
  exportHistoryToJson,
  filterAndSortHistory,
  formatDuration,
  formatTimestamp,
  getDistinctHosts,
  getFileExtensionLabel,
  groupHistoryItems,
  type HistoryCategoryFilter,
  type HistoryDateFilter,
  type HistoryDirectionFilter,
  type HistoryGroupBy,
  type HistorySortBy,
  type HistoryStatusFilter,
  type HistoryViewMode,
  type TrashPurgeDays,
} from "../lib/transferHistory";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CheckSquare,
  ChevronUp,
  Download,
  ExternalLink,
  FileArchive,
  FileText,
  Film,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Info,
  Laptop,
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
  onHardDelete: (id: string, deleteDeviceFile: boolean) => Promise<void> | void;
  onHardDeleteMany: (ids: string[], deleteDeviceFiles: boolean) => Promise<void> | void;
  onClearVisible: (ids: string[]) => void;
  onRestoreAllTrash: () => void;
  onEmptyTrash: (deleteDeviceFiles: boolean) => Promise<void> | void;
  onOpenFile: (item: TransferItem) => void;
  onCancelTransfer: (id: string) => void;
  onRetryTransfer: (item: TransferItem) => void;
  loadThumbnail: (uri: string) => Promise<string | null>;
  onExport: (fileName: string, mimeType: string, content: string) => void;
}

function CategoryIcon({ item }: { item: TransferItem }) {
  const cat = classifyFileCategory(item.fileName, item.mimeType);
  switch (cat) {
    case "video":
      return <Film className="w-4 h-4 text-amber-500" />;
    case "image":
      return <ImageIcon className="w-4 h-4 text-sky-500" />;
    case "audio":
      return <Music className="w-4 h-4 text-violet-500" />;
    case "archive":
      return <FileArchive className="w-4 h-4 text-orange-500" />;
    case "document":
    default:
      return <FileText className="w-4 h-4 text-zinc-400" />;
  }
}

function AndroidThumb({
  item,
  cache,
  requestThumb,
}: {
  item: TransferItem;
  cache: Record<string, string | null>;
  requestThumb: (uri: string) => void;
}) {
  const cat = classifyFileCategory(item.fileName, item.mimeType);
  const uri = item.localUri || item.sourceUri || "";
  const isMedia = cat === "image" || cat === "video";
  const src = item.thumbDataUrl || (uri ? cache[uri] : null);

  useEffect(() => {
    if (isMedia && uri && !(uri in cache) && item.status !== "failed") {
      requestThumb(uri);
    }
  }, [isMedia, uri, cache, item.status, requestThumb]);

  if (src && isMedia) {
    return (
      <div className="relative w-9 h-9 rounded-xl overflow-hidden bg-zinc-100 dark:bg-zinc-800 shrink-0 mt-0.5 border border-zinc-200 dark:border-zinc-800">
        <img src={src} alt="" className="w-full h-full object-cover" />
        {cat === "video" && (
          <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
            <Play className="w-3 h-3 text-white fill-white" />
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center shrink-0 mt-0.5">
      <CategoryIcon item={item} />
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
  onCancelTransfer,
  onRetryTransfer,
  loadThumbnail,
  onExport,
}: TransferHistoryPanelProps) {
  const [view, setView] = useState<HistoryViewMode>("active");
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
  const [confirmHardId, setConfirmHardId] = useState<string | null>(null);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
  const [thumbCache, setThumbCache] = useState<Record<string, string | null>>({});
  const inflightThumbsRef = useRef(new Set<string>());

  const requestThumb = (uri: string) => {
    if (inflightThumbsRef.current.has(uri)) return;
    inflightThumbsRef.current.add(uri);
    void loadThumbnail(uri).then((url) => {
      setThumbCache((prev) => ({ ...prev, [uri]: url }));
    });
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

  useEffect(() => {
    const visibleSet = new Set(filtered.map((t) => t.id));
    setSelectedIds((prev) => prev.filter((id) => visibleSet.has(id)));
  }, [filtered]);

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

  const handleExportClick = (fmt: "csv" | "json") => {
    const source = selectedItems.length > 0 ? selectedItems : filtered;
    if (source.length === 0) return;
    const stamp = new Date().toISOString().slice(0, 10);
    if (fmt === "csv") {
      onExport(`beam-transfers-${stamp}.csv`, "text/csv", exportHistoryToCsv(source));
    } else {
      onExport(`beam-transfers-${stamp}.json`, "application/json", exportHistoryToJson(source));
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-3.5">
      {/* Header Row: History / Removed + Export + Select + Bulk Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-2xl bg-zinc-200/70 dark:bg-zinc-900 p-1 gap-1">
          <button
            type="button"
            onClick={() => {
              setView("active");
              setHost("all");
              setSelectedIds([]);
              setConfirmBatchDelete(false);
            }}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              view === "active"
                ? "bg-white dark:bg-zinc-950 text-zinc-950 dark:text-white shadow-sm"
                : "text-zinc-500"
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
            }}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition flex items-center gap-1.5 ${
              view === "trash"
                ? "bg-white dark:bg-zinc-950 text-zinc-950 dark:text-white shadow-sm"
                : "text-zinc-500"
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
                onClick={() => handleExportClick("csv")}
                className="flex items-center gap-1 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300"
              >
                <Download className="w-3 h-3" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportClick("json")}
                className="flex items-center gap-1 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300"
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
              className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300"
            >
              Clear {hasActiveFilters ? "Filtered" : "All"}
            </button>
          )}
          {view === "trash" && (
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={purgeDays}
                onChange={(e) => onChangePurgeDays(Number(e.target.value) as TrashPurgeDays)}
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
                    className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400"
                  >
                    Restore All
                  </button>
                  {!confirmEmptyTrash ? (
                    <button
                      type="button"
                      onClick={() => setConfirmEmptyTrash(true)}
                      className="rounded-xl bg-red-500/15 text-red-500 px-3 py-1.5 text-xs font-semibold"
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
                        Logs Only
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void onEmptyTrash(true);
                          setConfirmEmptyTrash(false);
                        }}
                        className="rounded-xl bg-red-600 text-white px-2.5 py-1.5 text-[11px] font-semibold"
                      >
                        Logs + Files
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

      {/* Multi-Select Action Bar */}
      {selectMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold">
              {selectedIds.length} selected {selectedBytes > 0 ? `(${formatBytes(selectedBytes)})` : ""}
            </span>
            <button
              type="button"
              onClick={() => setSelectedIds(filtered.map((t) => t.id))}
              className="text-zinc-500 underline"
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
                className="text-zinc-500 underline"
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
                  Remove ({selectedIds.length})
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
                      Hard Delete ({selectedIds.length})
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
                        Logs Only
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
                        Logs + Files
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

      {/* Summary Metadata Cards */}
      {transfers.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Shown</div>
            <div className="text-sm font-semibold mt-0.5">
              {stats.totalCount} file{stats.totalCount === 1 ? "" : "s"}
            </div>
          </div>
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Total Data</div>
            <div className="text-sm font-semibold mt-0.5">{formatBytes(stats.totalBytes)}</div>
          </div>
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Sent / Recv</div>
            <div className="text-xs font-semibold mt-1 truncate">
              {formatBytes(stats.sentBytes)} / {formatBytes(stats.receivedBytes)}
            </div>
          </div>
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Avg Speed</div>
            <div className="text-sm font-semibold mt-0.5 text-emerald-500">
              {stats.avgSpeedBps > 0 ? formatSpeed(stats.avgSpeedBps) : "—"}
            </div>
          </div>
        </div>
      )}

      {/* Search + Sort + Group + Filter Toggle */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[160px]">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search filename or host..."
              className="w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 pl-8 pr-7 py-2 text-xs outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as HistorySortBy)}
            className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 py-2 text-xs font-medium outline-none"
          >
            <option value="newest">Latest</option>
            <option value="oldest">Oldest</option>
            <option value="largest">Largest</option>
            <option value="smallest">Smallest</option>
            <option value="fastest">Fastest</option>
            <option value="name">Name A-Z</option>
          </select>

          <select
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value as HistoryGroupBy)}
            className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 py-2 text-xs font-medium outline-none"
          >
            <option value="none">Flat List</option>
            <option value="host">By Host</option>
            <option value="date">By Date</option>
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
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-zinc-500 w-12">Date</span>
              {(
                [
                  ["all", "All"],
                  ["today", "Today"],
                  ["week", "Last Week"],
                  ["month", "30d"],
                  ["older", "Older"],
                ] as [HistoryDateFilter, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setDateRange(id)}
                  className={`rounded-xl px-2.5 py-1 text-[11px] font-semibold ${
                    dateRange === id
                      ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-zinc-500 w-12">Flow</span>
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
                  className={`rounded-xl px-2.5 py-1 text-[11px] font-semibold ${
                    direction === id
                      ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
                  }`}
                >
                  {label}
                </button>
              ))}

              <span className="text-[11px] font-medium text-zinc-500 ml-1">Status</span>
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
                  className={`rounded-xl px-2.5 py-1 text-[11px] font-semibold ${
                    status === id
                      ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-zinc-500 w-12">Type</span>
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
                  className={`rounded-xl px-2.5 py-1 text-[11px] font-semibold ${
                    category === id
                      ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-zinc-200 dark:border-zinc-800">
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
                  className="text-[11px] font-semibold text-amber-500"
                >
                  Reset
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Empty State or Grouped List */}
      {filtered.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center space-y-2">
          <div className="text-xs font-medium text-zinc-500">
            {view === "trash"
              ? "Removed items appear here for restore or permanent deletion."
              : hasActiveFilters
                ? "No transfers match your current filters."
                : "Incoming movies, videos, PDFs & photos save to Downloads/Beam."}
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
        <div className="space-y-4">
          {groups.map((grp) => (
            <div key={grp.key} className="space-y-2">
              {groupBy !== "none" && (
                <div className="flex items-center justify-between px-1 pt-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                    {groupBy === "host" && <HostKindIcon kind={grp.kind} />}
                    <span>{grp.label}</span>
                    <span className="text-[11px] font-normal text-zinc-500">
                      ({grp.count} &bull; {formatBytes(grp.totalBytes)})
                    </span>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                {grp.items.map((t) => {
                  const pct =
                    t.fileSize > 0
                      ? Math.min(100, Math.round((t.bytesTransferred / t.fileSize) * 100))
                      : 0;
                  const isExpanded = expandedId === t.id;
                  const isSelected = selectedSet.has(t.id);
                  const isActiveStream = t.status === "transferring" || t.status === "pending-accept";
                  const extLabel = getFileExtensionLabel(t.fileName);
                  const dur = formatDuration(t.durationMs);
                  const spd = t.avgSpeedBps || t.speedBps || 0;
                  const canOpenOrDeleteFile = Boolean(
                    (t.localUri || t.savedPath) && t.direction === "receive" && t.status === "completed"
                  );
                  const canRetry = Boolean(
                    t.direction === "send" && t.sourceUri && !isActiveStream && view === "active"
                  );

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
                      } ${selectMode ? "cursor-pointer" : ""}`}
                    >
                      <div className="flex items-start justify-between gap-2">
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
                          <AndroidThumb item={t} cache={thumbCache} requestThumb={requestThumb} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-sm font-medium truncate">{t.fileName}</span>
                              <span className="px-1.5 py-0.2 rounded bg-zinc-100 dark:bg-zinc-800 text-[9px] font-bold text-zinc-500 shrink-0">
                                {extLabel}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-zinc-500 mt-0.5">
                              <span className="inline-flex items-center gap-1 font-medium text-zinc-700 dark:text-zinc-300">
                                {t.direction === "send" ? (
                                  <ArrowUpRight className="w-3 h-3 text-amber-500" />
                                ) : (
                                  <ArrowDownLeft className="w-3 h-3 text-emerald-500" />
                                )}
                                {t.direction === "send" ? "To" : "From"} {t.peerName}
                              </span>
                              <span>&bull;</span>
                              <span>{formatBytes(t.fileSize || t.bytesTransferred)}</span>
                              <span>&bull;</span>
                              <span>{formatTimestamp(t.createdAt)}</span>
                              {t.status === "completed" && (dur || spd > 0) && (
                                <>
                                  <span>&bull;</span>
                                  <span className="text-emerald-500 font-medium">
                                    {[dur, spd > 0 ? formatSpeed(spd) : ""].filter(Boolean).join(" • ")}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <div
                          className="flex items-center gap-0.5 shrink-0"
                          onClick={(e) => {
                            if (selectMode) e.stopPropagation();
                          }}
                        >
                          {canRetry && (
                            <button
                              type="button"
                              onClick={() => onRetryTransfer(t)}
                              className="p-1.5 rounded-lg text-amber-500"
                              title="Re-send / Retry"
                            >
                              <RotateCw className="w-4 h-4" />
                            </button>
                          )}

                          {canOpenOrDeleteFile && view === "active" && (
                            <button
                              type="button"
                              onClick={() => onOpenFile(t)}
                              className="p-1.5 rounded-lg text-emerald-500"
                              title="Open Saved File"
                            >
                              <ExternalLink className="w-4 h-4" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : t.id)}
                            className="p-1.5 rounded-lg text-zinc-400"
                            title="Details & Metadata"
                          >
                            {isExpanded ? <ChevronUp className="w-4 h-4" /> : <Info className="w-4 h-4" />}
                          </button>

                          {view === "active" ? (
                            <button
                              type="button"
                              onClick={() => onSoftDelete(t.id)}
                              className="p-1.5 rounded-lg text-zinc-400"
                              title="Move to Removed"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => onRestore(t.id)}
                                className="p-1.5 rounded-lg text-emerald-500"
                                title="Restore"
                              >
                                <RotateCcw className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmHardId(confirmHardId === t.id ? null : t.id)}
                                className="p-1.5 rounded-lg text-red-500"
                                title="Hard Delete"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span
                          className={`font-semibold ${
                            t.status === "completed"
                              ? "text-emerald-500"
                              : t.status === "failed" || t.status === "declined"
                                ? "text-red-500"
                                : "text-amber-500"
                          }`}
                        >
                          {t.status === "transferring"
                            ? `${pct}% (${formatSpeed(t.speedBps)})`
                            : t.status === "completed"
                              ? "Saved"
                              : t.status === "pending-accept"
                                ? "Waiting for PC"
                                : "Failed"}
                        </span>
                        {isActiveStream && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onCancelTransfer(t.id);
                            }}
                            className="px-2 py-0.5 rounded-lg bg-red-500/15 text-red-500 font-semibold text-[10px]"
                          >
                            Cancel
                          </button>
                        )}
                      </div>

                      {(isActiveStream || t.status === "failed") && (
                        <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                          <div
                            className={`h-full ${
                              t.status === "failed"
                                ? "bg-red-500"
                                : t.status === "pending-accept"
                                  ? "bg-amber-500 animate-pulse"
                                  : "bg-emerald-500"
                            }`}
                            style={{ width: `${t.status === "failed" ? 100 : t.status === "pending-accept" ? 35 : pct}%` }}
                          />
                        </div>
                      )}

                      {t.error && (
                        <div
                          className={`text-[11px] break-words ${
                            t.status === "failed" ? "text-red-500 dark:text-red-400" : "text-amber-500"
                          }`}
                        >
                          {t.error}
                        </div>
                      )}

                      {confirmHardId === t.id && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-red-500/10 border border-red-500/25 px-3 py-2 text-xs">
                          <span className="text-red-500 font-medium">Hard delete this item?</span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                void onHardDelete(t.id, false);
                                setConfirmHardId(null);
                              }}
                              className="rounded-lg bg-zinc-800 text-white px-2.5 py-1 text-[11px] font-semibold"
                            >
                              Log Only
                            </button>
                            {canOpenOrDeleteFile && (
                              <button
                                type="button"
                                onClick={() => {
                                  void onHardDelete(t.id, true);
                                  setConfirmHardId(null);
                                }}
                                className="rounded-lg bg-red-600 text-white px-2.5 py-1 text-[11px] font-semibold"
                              >
                                Log + File
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setConfirmHardId(null)}
                              className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-2 py-1 text-[11px]"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      {isExpanded && (
                        <div className="rounded-xl bg-zinc-50 dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800/80 p-3 grid grid-cols-2 gap-2.5 text-[11px]">
                          <div>
                            <div className="text-zinc-500">Exact Time</div>
                            <div className="font-medium mt-0.5">{new Date(t.createdAt).toLocaleString()}</div>
                          </div>
                          <div>
                            <div className="text-zinc-500">Transport</div>
                            <div className="font-medium mt-0.5 uppercase">{t.transport}</div>
                          </div>
                          <div>
                            <div className="text-zinc-500">Transferred</div>
                            <div className="font-medium mt-0.5">
                              {formatBytes(t.bytesTransferred || t.fileSize)} / {formatBytes(t.fileSize)}
                            </div>
                          </div>
                          <div>
                            <div className="text-zinc-500">Duration &amp; Speed</div>
                            <div className="font-medium mt-0.5">
                              {dur || "—"} {spd > 0 ? `(${formatSpeed(spd)})` : ""}
                            </div>
                          </div>
                          {t.savedPath && (
                            <div className="col-span-2 flex items-center gap-1.5 text-zinc-500 pt-1 border-t border-zinc-200 dark:border-zinc-800">
                              <HardDrive className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate font-mono text-[10px]">{t.savedPath}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
