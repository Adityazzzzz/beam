import { app, desktopCapturer, shell } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface DeckMacroTile {
  id: string;
  label: string;
  kind: "app" | "script" | "hotkey";
  command: string;
  color?: string;
}

const DEFAULT_MACROS: DeckMacroTile[] = [
  { id: "m-browser", label: "Browser", kind: "app", command: "https://www.google.com", color: "emerald" },
  { id: "m-youtube", label: "YouTube", kind: "app", command: "https://www.youtube.com", color: "rose" },
  { id: "m-spotify", label: "Spotify", kind: "app", command: "spotify:", color: "green" },
  { id: "m-terminal", label: "Terminal", kind: "script", command: "Start-Process powershell", color: "sky" },
  { id: "m-taskmgr", label: "Task Manager", kind: "hotkey", command: "Ctrl+Shift+Esc", color: "violet" },
  { id: "m-minimize", label: "Show Desktop", kind: "hotkey", command: "Win+D", color: "zinc" },
];

const WORKER_PS1 = `$ErrorActionPreference = 'SilentlyContinue'
$code = @"
using System;
using System.Runtime.InteropServices;

public static class BeamWin32 {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct INPUT_UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUT_UNION u; }

  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  [DllImport("user32.dll")] public static extern bool LockWorkStation();

  public static void MoveBy(int dx, int dy) {
    POINT p;
    if (GetCursorPos(out p)) {
      SetCursorPos(p.X + dx, p.Y + dy);
    }
  }

  public static void Click(string btn) {
    if (btn == "left") {
      mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
      mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
    } else if (btn == "right") {
      mouse_event(0x0008, 0, 0, 0, UIntPtr.Zero);
      mouse_event(0x0010, 0, 0, 0, UIntPtr.Zero);
    } else if (btn == "middle") {
      mouse_event(0x0020, 0, 0, 0, UIntPtr.Zero);
      mouse_event(0x0040, 0, 0, 0, UIntPtr.Zero);
    } else if (btn == "dbl") {
      mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
      mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
      mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
      mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
    }
  }

  public static void MouseState(string btn, bool down) {
    if (btn == "right") mouse_event(down ? 0x0008u : 0x0010u, 0, 0, 0, UIntPtr.Zero);
    else mouse_event(down ? 0x0002u : 0x0004u, 0, 0, 0, UIntPtr.Zero);
  }

  public static void Scroll(int dx, int dy) {
    if (dy != 0) mouse_event(0x0800, 0, 0, dy, UIntPtr.Zero);
    if (dx != 0) mouse_event(0x01000, 0, 0, dx, UIntPtr.Zero);
  }

  public static void Zoom(int delta) {
    keybd_event(0x11, 0, 0, UIntPtr.Zero);
    mouse_event(0x0800, 0, 0, delta, UIntPtr.Zero);
    keybd_event(0x11, 0, 0x0002, UIntPtr.Zero);
  }

  public static void TapVk(byte vk) {
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 0x0002, UIntPtr.Zero);
  }

  public static void Chord(byte[] vks) {
    for (int i = 0; i < vks.Length; i++) keybd_event(vks[i], 0, 0, UIntPtr.Zero);
    for (int i = vks.Length - 1; i >= 0; i--) keybd_event(vks[i], 0, 0x0002, UIntPtr.Zero);
  }

  public static void TypeText(string txt) {
    if (string.IsNullOrEmpty(txt)) return;
    int sz = Marshal.SizeOf(typeof(INPUT));
    var list = new INPUT[txt.Length * 2];
    int idx = 0;
    foreach (char ch in txt) {
      if (ch == '\\n') {
        TapVk(0x0D);
        continue;
      }
      var down = new INPUT { type = 1 };
      down.u.ki = new KEYBDINPUT { wVk = 0, wScan = (ushort)ch, dwFlags = 0x0004 };
      var up = new INPUT { type = 1 };
      up.u.ki = new KEYBDINPUT { wVk = 0, wScan = (ushort)ch, dwFlags = 0x0004 | 0x0002 };
      list[idx++] = down;
      list[idx++] = up;
    }
    if (idx > 0) SendInput((uint)idx, list, sz);
  }
}
"@
Add-Type -TypeDefinition $code

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ($line.Length -eq 0) { continue }
  $parts = $line.Split(' ')
  $cmd = $parts[0]
  try {
    switch ($cmd) {
      'M' { [BeamWin32]::MoveBy([int]$parts[1], [int]$parts[2]) }
      'C' { [BeamWin32]::Click($parts[1]) }
      'MD' { [BeamWin32]::MouseState($parts[1], $true) }
      'MU' { [BeamWin32]::MouseState($parts[1], $false) }
      'W' { [BeamWin32]::Scroll([int]$parts[1], [int]$parts[2]) }
      'Z' { [BeamWin32]::Zoom([int]$parts[1]) }
      'K' { [BeamWin32]::TapVk([byte][int]$parts[1]) }
      'H' {
        $bytes = New-Object byte[] ($parts.Length - 1)
        for ($i = 1; $i -lt $parts.Length; $i++) { $bytes[$i - 1] = [byte][int]$parts[$i] }
        [BeamWin32]::Chord($bytes)
      }
      'T' {
        $raw = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($parts[1]))
        [BeamWin32]::TypeText($raw)
      }
      'LOCK' { [BeamWin32]::LockWorkStation() | Out-Null }
    }
  } catch {}
}
`;

const VK_MAP: Record<string, number> = {
  play_pause: 0xb3,
  next_track: 0xb0,
  prev_track: 0xb1,
  vol_up: 0xaf,
  vol_down: 0xae,
  vol_mute: 0xad,
  space: 0x20,
  enter: 0x0d,
  backspace: 0x08,
  tab: 0x09,
  esc: 0x1b,
  left: 0x25,
  up: 0x26,
  right: 0x27,
  down: 0x28,
  pgup: 0x21,
  pgdn: 0x22,
  f5: 0x74,
  f11: 0x7a,
  f: 0x46,
  b: 0x42,
  m: 0x4d,
  ctrl: 0x11,
  shift: 0x10,
  alt: 0x12,
  win: 0x5b,
};

function parseComboToVks(combo: string): number[] {
  const parts = combo
    .split("+")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const vks: number[] = [];
  for (const p of parts) {
    if (p in VK_MAP) {
      vks.push(VK_MAP[p]);
    } else if (p === "control") {
      vks.push(0x11);
    } else if (p.length === 1) {
      const code = p.toUpperCase().charCodeAt(0);
      if ((code >= 65 && code <= 90) || (code >= 48 && code <= 57)) {
        vks.push(code);
      }
    } else if (/^f(\d{1,2})$/.test(p)) {
      const n = Number(p.slice(1));
      if (n >= 1 && n <= 12) vks.push(0x6f + n);
    }
  }
  return vks;
}

class BeamDeckController {
  private worker: ChildProcess | null = null;
  private enabled = true;
  private macrosCache: DeckMacroTile[] | null = null;
  private fracX = 0;
  private fracY = 0;
  private lastActionLabel = "";
  private onActivityCb: ((label: string) => void) | null = null;

  public setOnActivity(cb: (label: string) => void) {
    this.onActivityCb = cb;
  }

  private noteActivity(label: string) {
    this.lastActionLabel = label;
    this.onActivityCb?.(label);
  }

  public getStatus() {
    return { enabled: this.enabled, lastAction: this.lastActionLabel };
  }

  public setEnabled(next: boolean) {
    this.enabled = next;
    this.noteActivity(next ? "Remote control active" : "Remote control paused");
  }

  private ensureWorker(): ChildProcess | null {
    if (this.worker && !this.worker.killed && this.worker.exitCode === null) {
      return this.worker;
    }
    try {
      const psPath = path.join(app.getPath("userData"), "beam-deck-worker.ps1");
      fs.writeFileSync(psPath, WORKER_PS1, "utf8");
      const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psPath], {
        windowsHide: true,
        stdio: ["pipe", "ignore", "ignore"],
      });
      child.on("exit", () => {
        if (this.worker === child) this.worker = null;
      });
      this.worker = child;
      return child;
    } catch {
      return null;
    }
  }

  public warmUp() {
    this.ensureWorker();
  }

  private sendCmd(line: string) {
    if (!this.enabled) return;
    const w = this.ensureWorker();
    if (!w || !w.stdin || !w.stdin.writable) return;
    w.stdin.write(`${line}\n`);
  }

  public moveCursor(dxRaw: number, dyRaw: number) {
    if (!this.enabled) return;
    this.fracX += dxRaw;
    this.fracY += dyRaw;
    const dx = Math.trunc(this.fracX);
    const dy = Math.trunc(this.fracY);
    this.fracX -= dx;
    this.fracY -= dy;
    if (dx !== 0 || dy !== 0) {
      this.sendCmd(`M ${dx} ${dy}`);
    }
  }

  public click(btn: "left" | "right" | "middle" | "dbl") {
    this.sendCmd(`C ${btn}`);
    this.noteActivity(`Mouse ${btn} click`);
  }

  public mouseDown(btn: "left" | "right", down: boolean) {
    this.sendCmd(`${down ? "MD" : "MU"} ${btn}`);
  }

  public scroll(dx: number, dy: number) {
    const sx = Math.round(dx);
    const sy = Math.round(dy);
    if (sx !== 0 || sy !== 0) {
      this.sendCmd(`W ${sx} ${sy}`);
    }
  }

  public pinchZoom(delta: number) {
    const d = Math.round(delta);
    if (d !== 0) {
      this.sendCmd(`Z ${d}`);
      this.noteActivity("Pinch zoom");
    }
  }

  public tapKey(keyName: string) {
    const lower = keyName.toLowerCase();
    const vk = VK_MAP[lower];
    if (vk !== undefined) {
      this.sendCmd(`K ${vk}`);
      this.noteActivity(`Key: ${keyName}`);
    }
  }

  public sendHotkey(combo: string) {
    const vks = parseComboToVks(combo);
    if (vks.length > 0) {
      this.sendCmd(`H ${vks.join(" ")}`);
      this.noteActivity(`Hotkey: ${combo}`);
    }
  }

  public typeText(text: string) {
    if (!text) return;
    const b64 = Buffer.from(text, "utf8").toString("base64");
    this.sendCmd(`T ${b64}`);
    this.noteActivity(`Typed ${text.length} char(s)`);
  }

  public lockPc() {
    if (!this.enabled) return;
    this.sendCmd("LOCK");
    this.noteActivity("Locked PC");
  }

  public sleepPc() {
    if (!this.enabled) return;
    this.noteActivity("Sleeping PC...");
    const child = spawn("rundll32.exe", ["powrprof.dll,SetSuspendState", "0,1,0"], {
      detached: true,
      windowsHide: true,
      stdio: "ignore",
    });
    child.unref();
  }

  public async captureScreenshot(): Promise<{ png: Buffer; savedPath: string } | null> {
    if (!this.enabled) return null;
    try {
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 1920, height: 1080 },
      });
      const primary = sources[0];
      if (!primary || primary.thumbnail.isEmpty()) return null;
      const png = primary.thumbnail.toPNG();
      const shotsDir = path.join(app.getPath("downloads"), "Beam", "Screenshots");
      fs.mkdirSync(shotsDir, { recursive: true });
      const fileName = `beam-shot-${new Date().toISOString().replace(/[:.]/g, "-")}.png`;
      const savedPath = path.join(shotsDir, fileName);
      fs.writeFileSync(savedPath, png);
      this.noteActivity("Captured screenshot to Phone");
      return { png, savedPath };
    } catch {
      return null;
    }
  }

  private getMacrosPath(): string {
    return path.join(app.getPath("userData"), "beam-deck-macros.json");
  }

  public loadMacros(): DeckMacroTile[] {
    if (this.macrosCache) return this.macrosCache;
    try {
      const raw = fs.readFileSync(this.getMacrosPath(), "utf8");
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        this.macrosCache = parsed.filter(
          (m): m is DeckMacroTile =>
            Boolean(m && typeof m.id === "string" && typeof m.label === "string" && typeof m.command === "string")
        );
        return this.macrosCache;
      }
    } catch {}
    this.macrosCache = [...DEFAULT_MACROS];
    return this.macrosCache;
  }

  public saveMacros(list: DeckMacroTile[]): DeckMacroTile[] {
    this.macrosCache = list;
    try {
      fs.writeFileSync(this.getMacrosPath(), JSON.stringify(list, null, 2), "utf8");
    } catch {}
    return list;
  }

  public addMacro(input: Omit<DeckMacroTile, "id">): DeckMacroTile[] {
    const current = this.loadMacros();
    const tile: DeckMacroTile = {
      id: `m-${crypto.randomUUID().slice(0, 8)}`,
      label: input.label.trim() || "Shortcut",
      kind: input.kind,
      command: input.command.trim(),
      color: input.color || "emerald",
    };
    return this.saveMacros([...current, tile]);
  }

  public removeMacro(id: string): DeckMacroTile[] {
    return this.saveMacros(this.loadMacros().filter((m) => m.id !== id));
  }

  public runMacro(id: string): boolean {
    if (!this.enabled) return false;
    const tile = this.loadMacros().find((m) => m.id === id);
    if (!tile) return false;
    this.noteActivity(`Macro: ${tile.label}`);

    if (tile.kind === "hotkey") {
      this.sendHotkey(tile.command);
      return true;
    }
    if (tile.kind === "app") {
      if (/^[a-z]+:/i.test(tile.command) && !/^[a-z]:\\/i.test(tile.command)) {
        void shell.openExternal(tile.command);
      } else if (fs.existsSync(tile.command)) {
        void shell.openPath(path.resolve(tile.command));
      } else {
        const child = spawn("cmd.exe", ["/c", "start", "", tile.command], {
          detached: true,
          windowsHide: true,
          stdio: "ignore",
        });
        child.unref();
      }
      return true;
    }
    if (tile.kind === "script") {
      const child = spawn(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", tile.command],
        {
          detached: true,
          windowsHide: true,
          stdio: "ignore",
        }
      );
      child.unref();
      return true;
    }
    return false;
  }

  public dispose() {
    try {
      this.worker?.stdin?.end();
      this.worker?.kill();
    } catch {}
    this.worker = null;
  }
}

export const deckController = new BeamDeckController();
