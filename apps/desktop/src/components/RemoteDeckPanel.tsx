import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import {
  Activity,
  Command,
  Gamepad2,
  Laptop,
  Pause,
  Play,
  Plus,
  Power,
  Terminal,
  Trash2,
  Zap,
} from "lucide-react";
import type { DeckMacroTile, DeckStatePayload } from "../types";

export function RemoteDeckPanel() {
  const [state, setState] = useState<DeckStatePayload>({
    enabled: true,
    lastAction: "",
    macros: [],
  });

  const [showAdd, setShowAdd] = useState(false);
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<DeckMacroTile["kind"]>("app");
  const [command, setCommand] = useState("");
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const cards = el.querySelectorAll(".beam-stagger-card");
    if (cards.length === 0) return;
    gsap.fromTo(
      cards,
      { y: 12, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.38, stagger: 0.04, ease: "power3.out", clearProps: "transform,opacity" }
    );
  }, [state.macros.length]);

  useEffect(() => {
    void window.beamDesktop?.deckGetState().then((s) => {
      if (s) setState(s);
    });
    const off = window.beamDesktop?.onDeckActivity((s) => {
      if (s) setState(s);
    });
    return () => {
      off?.();
    };
  }, []);

  const toggleEnabled = async () => {
    const res = await window.beamDesktop?.deckSetEnabled(!state.enabled);
    if (res) setState(res);
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim() || !command.trim()) return;
    const nextMacros = await window.beamDesktop?.deckAddMacro({
      label: label.trim(),
      kind,
      command: command.trim(),
      color: kind === "hotkey" ? "violet" : kind === "script" ? "sky" : "emerald",
    });
    if (nextMacros) setState((prev) => ({ ...prev, macros: nextMacros }));
    setLabel("");
    setCommand("");
    setShowAdd(false);
  };

  const handleRemove = async (id: string) => {
    const nextMacros = await window.beamDesktop?.deckRemoveMacro(id);
    if (nextMacros) setState((prev) => ({ ...prev, macros: nextMacros }));
  };

  return (
    <div ref={panelRef} className="max-w-5xl mx-auto space-y-4">
      {/* Header Receiver Status Card */}
      <div className="beam-surface-glow beam-stagger-card rounded-3xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-500">
            <Gamepad2 className="w-3 h-3" />
            <span>Wi-Fi Trackpad, Media &amp; Macro Receiver</span>
          </div>
          <h2 className="text-lg font-bold tracking-tight">PC Remote Deck</h2>
          <p className="text-xs text-zinc-500 max-w-xl leading-relaxed">
            Control cursor, pinch-zoom, keyboard, Spotify/YouTube/VLC media keys, PPT slides, Lock/Sleep, and screenshots directly from your Phone or Tablet at ~5 ms UDP speed.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void toggleEnabled()}
            className={`inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2 text-xs font-semibold transition ${
              state.enabled
                ? "bg-emerald-500 text-zinc-950"
                : "bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
            }`}
          >
            {state.enabled ? <Play className="w-3.5 h-3.5 fill-zinc-950" /> : <Pause className="w-3.5 h-3.5" />}
            <span>{state.enabled ? "Receiver Active" : "Paused"}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAdd((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded-2xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-3.5 py-2 text-xs font-semibold hover:opacity-90"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Shortcut Tile</span>
          </button>
        </div>
      </div>

      {/* Live Telemetry Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="beam-surface beam-stagger-card rounded-2xl p-3.5 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
            <Laptop className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[10px] text-zinc-500 uppercase font-semibold">Low-Latency Port</div>
            <div className="text-xs font-bold">UDP 48481 &bull; HTTP Fast</div>
          </div>
        </div>
        <div className="beam-surface beam-stagger-card rounded-2xl p-3.5 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-sky-500/15 text-sky-500 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[10px] text-zinc-500 uppercase font-semibold">Last Remote Event</div>
            <div className="text-xs font-bold truncate">{state.lastAction || "Waiting for phone tap"}</div>
          </div>
        </div>
        <div className="beam-surface beam-stagger-card rounded-2xl p-3.5 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-violet-500/15 text-violet-500 flex items-center justify-center shrink-0">
            <Power className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[10px] text-zinc-500 uppercase font-semibold">Built-in Actions</div>
            <div className="text-xs font-bold truncate">Trackpad, Keys, Lock, Shot</div>
          </div>
        </div>
      </div>

      {/* Add Shortcut Form */}
      {showAdd && (
        <form
          onSubmit={(e) => void handleAdd(e)}
          className="rounded-3xl border border-emerald-500/35 bg-white/90 dark:bg-zinc-900/85 backdrop-blur-xl p-5 space-y-3 shadow-lg"
        >
          <div className="text-sm font-bold">New Phone Shortcut Tile</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Label (e.g. VS Code, Netflix)"
              className="rounded-2xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2 text-xs outline-none"
            />
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as DeckMacroTile["kind"])}
              className="rounded-2xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2 text-xs outline-none"
            >
              <option value="app">Launch App / URL / File</option>
              <option value="script">PowerShell Script</option>
              <option value="hotkey">Hotkey Combo (Ctrl+Alt+...)</option>
            </select>
            <input
              type="text"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder={
                kind === "app"
                  ? "code or https://... or C:\\..."
                  : kind === "script"
                    ? "Start-Process calc"
                    : "Ctrl+Shift+M"
              }
              className="rounded-2xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2 text-xs font-mono outline-none"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="rounded-xl border border-zinc-200 dark:border-zinc-700 px-3 py-1.5 text-xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-emerald-500 text-zinc-950 px-4 py-1.5 text-xs font-bold"
            >
              Save Tile
            </button>
          </div>
        </form>
      )}

      {/* Custom Shortcut Tiles Manager */}
      <div className="space-y-2.5">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 px-1">
          Custom Shortcut Tiles Synced to Phone ({state.macros.length})
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {state.macros.map((m) => (
            <div
              key={m.id}
              className="beam-surface beam-stagger-card rounded-3xl p-4 flex items-center justify-between gap-3 hover:-translate-y-0.5 transition duration-300"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center shrink-0 text-emerald-500">
                  {m.kind === "script" ? (
                    <Terminal className="w-4 h-4 text-sky-500" />
                  ) : m.kind === "hotkey" ? (
                    <Command className="w-4 h-4 text-violet-500" />
                  ) : (
                    <Zap className="w-4 h-4 text-emerald-500" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold truncate">{m.label}</div>
                  <div className="text-[10px] font-mono text-zinc-500 truncate">{m.command}</div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => void window.beamDesktop?.deckTestMacro(m.id)}
                  className="rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-emerald-500/15 hover:text-emerald-500 px-2.5 py-1.5 text-[10px] font-semibold"
                >
                  Test
                </button>
                <button
                  type="button"
                  onClick={() => void handleRemove(m.id)}
                  className="p-1.5 rounded-xl text-zinc-400 hover:text-red-500"
                  title="Remove shortcut"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
