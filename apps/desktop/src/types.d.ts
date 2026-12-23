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
  onLanPeers: (cb: (peers: LanPeerBeacon[]) => void) => () => void;
  onTransferProgress: (cb: (item: DesktopTransferEvent) => void) => () => void;
  onIncomingPrompt: (cb: (prompt: DesktopIncomingPrompt) => void) => () => void;
}

declare global {
  interface Window {
    beamDesktop?: BeamDesktopAPI;
  }
}
