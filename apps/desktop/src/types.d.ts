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

export interface CinemaSubtitleTrack {
  id: string;
  label: string;
  lang: string;
  subPath: string;
}

export interface CinemaMediaItem {
  id: string;
  name: string;
  folderName: string;
  relPath: string;
  ext: string;
  kind: "video" | "image" | "audio";
  mimeType: string;
  size: number;
  mtimeMs: number;
  filePath?: string;
  streamPath: string;
  thumbPath: string;
  subtitles: CinemaSubtitleTrack[];
}

export interface CinemaLibraryPayload {
  folders: string[];
  items: CinemaMediaItem[];
}

export interface CinemaCastMediaEntry {
  title: string;
  mediaUrl: string;
  kind: "video" | "image";
}

export interface CinemaCastState {
  active: boolean;
  sessionId: string;
  fromName: string;
  mode: "video" | "slideshow";
  title: string;
  items: CinemaCastMediaEntry[];
  index: number;
  playing: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  fullscreen: boolean;
  updatedAt: number;
}

export interface DeckMacroTile {
  id: string;
  label: string;
  kind: "app" | "script" | "hotkey";
  command: string;
  color?: string;
}

export interface DeckStatePayload {
  enabled: boolean;
  lastAction: string;
  macros: DeckMacroTile[];
}

export interface LensScanEntry {
  id: string;
  fileName: string;
  fileSize: number;
  savedPath: string;
  fromName: string;
  createdAt: number;
}

export interface LensStatePayload {
  saveToDesktop: boolean;
  camActive: boolean;
  camFromName: string;
  lastFrameAt: number;
  scans: LensScanEntry[];
}

export interface BeamDesktopAPI {
  getLanInfo: () => Promise<{ lanUrl: string; lanToken: string; downloadsDir: string }>;
  updateIdentity: (identity: {
    deviceId: string;
    name: string;
    roomCode: string;
    autoAcceptPaired: boolean;
    trustedIds?: string[];
  }) => void;
  openSavedFile: (filePath: string) => Promise<boolean>;
  showInFolder: (filePath: string) => void;
  deleteSavedFile: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
  cancelTransfer: (transferId: string) => Promise<boolean>;
  getThumbnail: (filePath: string) => Promise<string | null>;
  pickFiles: () => Promise<string[]>;
  getPathForFile: (file: File) => string;
  sendFileToLanUrl: (payload: {
    transferId: string;
    filePath: string;
    targetLanUrl: string;
    targetToken?: string;
    peerId: string;
    peerName: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  hostFileForDownload: (filePath: string) => Promise<{
    id: string;
    fileName: string;
    fileSize: number;
    lanDownloadUrl: string;
  } | null>;
  openDownloadsDir: () => void;
  minimizeWindow: () => void;
  hideWindow: () => void;
  resolveIncomingPrompt: (transferId: string, accept: boolean) => void;
  cinemaGetLibrary: () => Promise<CinemaLibraryPayload | null>;
  cinemaAddFolder: () => Promise<CinemaLibraryPayload | null>;
  cinemaRemoveFolder: (folderPath: string) => Promise<CinemaLibraryPayload | null>;
  cinemaGetCastState: () => Promise<CinemaCastState | null>;
  cinemaUpdateCastState: (patch: Partial<CinemaCastState>) => void;
  onCinemaCastSession: (cb: (session: CinemaCastState) => void) => () => void;
  onCinemaCastCommand: (
    cb: (cmd: { action: string; value?: number; state: CinemaCastState }) => void
  ) => () => void;
  deckGetState: () => Promise<DeckStatePayload | null>;
  deckSetEnabled: (enabled: boolean) => Promise<DeckStatePayload | null>;
  deckAddMacro: (tile: Omit<DeckMacroTile, "id">) => Promise<DeckMacroTile[] | null>;
  deckRemoveMacro: (id: string) => Promise<DeckMacroTile[] | null>;
  deckTestMacro: (id: string) => Promise<boolean>;
  onDeckActivity: (cb: (state: DeckStatePayload) => void) => () => void;
  lensGetState: () => Promise<LensStatePayload | null>;
  lensSetSaveDesktop: (val: boolean) => Promise<{ saveToDesktop: boolean } | null>;
  lensOpenPopout: () => Promise<boolean>;
  lensSaveSnapshot: () => Promise<{ ok: boolean; savedPath?: string }>;
  onLensUpdate: (cb: (state: LensStatePayload) => void) => () => void;
  onLanPeers: (cb: (peers: LanPeerBeacon[]) => void) => () => void;
  onTransferProgress: (cb: (item: DesktopTransferEvent) => void) => () => void;
  onIncomingPrompt: (cb: (prompt: DesktopIncomingPrompt) => void) => () => void;
}

declare global {
  interface Window {
    beamDesktop?: BeamDesktopAPI;
  }
}
