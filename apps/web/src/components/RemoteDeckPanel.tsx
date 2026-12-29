import { useEffect, useRef } from "react";
import gsap from "gsap";
import { Gamepad2, Laptop, Lock, Monitor, Smartphone } from "lucide-react";
import type { PeerDevice } from "@beam/core";

interface RemoteDeckPanelProps {
  peers: PeerDevice[];
}

export function RemoteDeckPanel({ peers }: RemoteDeckPanelProps) {
  const lanCount = peers.filter((p) => Boolean(p.lanUrl)).length;
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const cards = el.querySelectorAll(".beam-stagger-card");
    if (cards.length > 0) {
      gsap.fromTo(
        cards,
        { y: 12, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.36, stagger: 0.04, ease: "power3.out", clearProps: "transform,opacity" }
      );
    }
  }, []);

  return (
    <div ref={panelRef} className="space-y-4">
      <div className="beam-surface-glow beam-stagger-card rounded-3xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-500">
            <Gamepad2 className="w-3 h-3" />
            <span>Beam Remote Deck</span>
          </div>
          <h2 className="text-lg font-bold tracking-tight">
            Wireless Trackpad, Media &amp; PC Macro Pad
          </h2>
          <p className="text-xs text-zinc-500 max-w-xl leading-relaxed">
            Use the <strong>Beam Android</strong> or <strong>Tablet</strong> app on the same Wi-Fi as your Windows Desktop app for a ~5 ms UDP trackpad, pinch-zoom, Spotify/VLC media keys, PPT clicker, Lock/Sleep, Screenshot to Phone, and custom app/script shortcut tiles.
          </p>
        </div>

        <div className="inline-flex items-center gap-2 rounded-2xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950/70 px-3.5 py-2 text-xs font-semibold">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span>{lanCount > 0 ? `${lanCount} LAN device(s) online` : "Desktop & Android LAN Ready"}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {[
          {
            Icon: Smartphone,
            title: "Precision Trackpad + Keyboard",
            desc: "Glide cursor, two-finger scroll, pinch-to-zoom, and beam typed text directly over UDP 48481.",
          },
          {
            Icon: Monitor,
            title: "Media Deck & PPT Clicker",
            desc: "Play/pause Spotify or YouTube from bed, or control classroom/work PowerPoint slides.",
          },
          {
            Icon: Lock,
            title: "Shortcuts, Screenshot & Power",
            desc: "Capture desktop screenshots straight to phone, Lock/Sleep PC, and launch custom app/script tiles.",
          },
        ].map(({ Icon, title, desc }) => (
          <div
            key={title}
            className="beam-surface beam-stagger-card rounded-3xl p-4 space-y-2 hover:-translate-y-0.5 transition duration-300"
          >
            <div className="w-9 h-9 rounded-2xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
              <Icon className="w-4 h-4" />
            </div>
            <div className="text-xs font-bold">{title}</div>
            <p className="text-[11px] text-zinc-500 leading-relaxed">{desc}</p>
          </div>
        ))}
      </div>

      <div className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-800 p-6 flex items-center gap-3 text-xs text-zinc-500">
        <Laptop className="w-5 h-5 shrink-0 text-zinc-400" />
        <span>
          Browser tabs cannot synthesize OS mouse/keyboard events for security reasons — open the native <strong>Beam Desktop</strong> and <strong>Beam Android</strong> apps to pair &amp; control directly.
        </span>
      </div>
    </div>
  );
}
