import { contextBridge, ipcRenderer, webUtils } from "electron";

export interface LanPeerBeacon {
  deviceId: string;
  name: string;
  kind: "desktop" | "android" | "tablet" | "web";
  roomCode: string;
  lanUrl: string;
  lanToken: string;
  lastSeenAt: number;
}

export interface DesktopTransferEvent {
  id: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  peerId: string;
  peerName: string;
  direction: "send" | "receive";
  transport: "lan-http";
  status: "pending-accept" | "transferring" | "completed" | "declined" | "failed";
  bytesTransferred: number;
  speedBps: number;
  savedPath?: string;
  sourcePath?: string;
  error?: string;
  createdAt: number;
}

export interface DesktopIncomingPrompt {
  transferId: string;
  fromName: string;
  fileName: string;
  fileSize: number;
  paired: boolean;
}

contextBridge.exposeInMainWorld("beamDesktop", {
  getLanInfo: () =>
    ipcRenderer.invoke("desktop:get-lan-info") as Promise<{
      lanUrl: string;
      lanToken: string;
      downloadsDir: string;
    }>,
  updateIdentity: (identity: {
    deviceId: string;
    name: string;
    roomCode: string;
    autoAcceptPaired: boolean;
    trustedIds?: string[];
  }) => ipcRenderer.send("desktop:update-identity", identity),
  openSavedFile: (filePath: string) =>
    ipcRenderer.invoke("desktop:open-file", filePath) as Promise<boolean>,
  showInFolder: (filePath: string) =>
    ipcRenderer.send("desktop:show-in-folder", filePath),
  deleteSavedFile: (filePath: string) =>
    ipcRenderer.invoke("desktop:delete-transfer-file", filePath) as Promise<{ ok: boolean; error?: string }>,
  cancelTransfer: (transferId: string) =>
    ipcRenderer.invoke("desktop:cancel-transfer", transferId) as Promise<boolean>,
  getThumbnail: (filePath: string) =>
    ipcRenderer.invoke("desktop:get-thumbnail", filePath) as Promise<string | null>,
  pickFiles: () => ipcRenderer.invoke("desktop:pick-files") as Promise<string[]>,
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return "";
    }
  },
  sendFileToLanUrl: (payload: {
    transferId: string;
    filePath: string;
    targetLanUrl: string;
    targetToken?: string;
    peerId: string;
    peerName: string;
  }) => ipcRenderer.invoke("desktop:send-lan-file", payload) as Promise<{ ok: boolean; error?: string }>,
  hostFileForDownload: (filePath: string) =>
    ipcRenderer.invoke("desktop:host-file", filePath) as Promise<{
      id: string;
      fileName: string;
      fileSize: number;
      lanDownloadUrl: string;
    } | null>,
  openDownloadsDir: () => ipcRenderer.send("desktop:open-downloads"),
  minimizeWindow: () => ipcRenderer.send("desktop:minimize"),
  hideWindow: () => ipcRenderer.send("desktop:hide"),
  resolveIncomingPrompt: (transferId: string, accept: boolean) =>
    ipcRenderer.send("desktop:resolve-prompt", { transferId, accept }),

  cinemaGetLibrary: () => ipcRenderer.invoke("desktop:cinema-get-library"),
  cinemaAddFolder: () => ipcRenderer.invoke("desktop:cinema-add-folder"),
  cinemaRemoveFolder: (folderPath: string) =>
    ipcRenderer.invoke("desktop:cinema-remove-folder", folderPath),
  cinemaGetCastState: () => ipcRenderer.invoke("desktop:cinema-get-cast-state"),
  cinemaUpdateCastState: (patch: Record<string, unknown>) =>
    ipcRenderer.send("desktop:cinema-update-cast-state", patch),

  onCinemaCastSession: (cb: (session: unknown) => void) => {
    const h = (_e: Electron.IpcRendererEvent, s: unknown) => cb(s);
    ipcRenderer.on("desktop:cinema-cast-session", h);
    return () => ipcRenderer.removeListener("desktop:cinema-cast-session", h);
  },
  onCinemaCastCommand: (cb: (cmd: unknown) => void) => {
    const h = (_e: Electron.IpcRendererEvent, c: unknown) => cb(c);
    ipcRenderer.on("desktop:cinema-cast-command", h);
    return () => ipcRenderer.removeListener("desktop:cinema-cast-command", h);
  },

  deckGetState: () => ipcRenderer.invoke("desktop:deck-get-state"),
  deckSetEnabled: (enabled: boolean) => ipcRenderer.invoke("desktop:deck-set-enabled", enabled),
  deckAddMacro: (tile: { label: string; kind: "app" | "script" | "hotkey"; command: string; color?: string }) =>
    ipcRenderer.invoke("desktop:deck-add-macro", tile),
  deckRemoveMacro: (id: string) => ipcRenderer.invoke("desktop:deck-remove-macro", id),
  deckTestMacro: (id: string) => ipcRenderer.invoke("desktop:deck-test-macro", id),
  onDeckActivity: (cb: (state: unknown) => void) => {
    const h = (_e: Electron.IpcRendererEvent, s: unknown) => cb(s);
    ipcRenderer.on("desktop:deck-activity", h);
    return () => ipcRenderer.removeListener("desktop:deck-activity", h);
  },

  lensGetState: () => ipcRenderer.invoke("desktop:lens-get-state"),
  lensSetSaveDesktop: (val: boolean) => ipcRenderer.invoke("desktop:lens-set-save-desktop", val),
  lensOpenPopout: () => ipcRenderer.invoke("desktop:lens-popout"),
  lensSaveSnapshot: () => ipcRenderer.invoke("desktop:lens-save-snapshot"),
  onLensUpdate: (cb: (state: unknown) => void) => {
    const h = (_e: Electron.IpcRendererEvent, s: unknown) => cb(s);
    ipcRenderer.on("desktop:lens-update", h);
    return () => ipcRenderer.removeListener("desktop:lens-update", h);
  },

  onLanPeers: (cb: (peers: LanPeerBeacon[]) => void) => {
    const h = (_e: Electron.IpcRendererEvent, peers: LanPeerBeacon[]) => cb(peers);
    ipcRenderer.on("desktop:lan-peers", h);
    return () => ipcRenderer.removeListener("desktop:lan-peers", h);
  },
  onTransferProgress: (cb: (item: DesktopTransferEvent) => void) => {
    const h = (_e: Electron.IpcRendererEvent, item: DesktopTransferEvent) => cb(item);
    ipcRenderer.on("desktop:transfer-progress", h);
    return () => ipcRenderer.removeListener("desktop:transfer-progress", h);
  },
  onIncomingPrompt: (cb: (prompt: DesktopIncomingPrompt) => void) => {
    const h = (_e: Electron.IpcRendererEvent, p: DesktopIncomingPrompt) => cb(p);
    ipcRenderer.on("desktop:incoming-prompt", h);
    return () => ipcRenderer.removeListener("desktop:incoming-prompt", h);
  },
});
