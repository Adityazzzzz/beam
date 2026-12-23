export type DeviceKind = "desktop" | "android" | "tablet" | "web";

export interface PeerDevice {
  deviceId: string;
  name: string;
  kind: DeviceKind;
  paired: boolean;
  online: boolean;
  via: "lan" | "cloud" | "both";
  lanUrl?: string;
  lanToken?: string;
  lastSeenAt: number;
}

export type ClipboardKind = "text" | "link" | "otp";

export interface ClipboardEntry {
  id: string;
  senderDeviceId: string;
  senderName: string;
  senderKind: DeviceKind;
  kind: ClipboardKind;
  content: string;
  createdAt: string;
  expiresAt: string;
}

export type TransferDirection = "send" | "receive";
export type TransferTransport = "lan-http" | "webrtc";
export type TransferStatus =
  | "pending-accept"
  | "transferring"
  | "completed"
  | "declined"
  | "failed";

export interface TransferItem {
  id: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  peerId: string;
  peerName: string;
  peerKind?: DeviceKind;
  direction: TransferDirection;
  transport: TransferTransport;
  status: TransferStatus;
  bytesTransferred: number;
  speedBps: number;
  avgSpeedBps?: number;
  durationMs?: number;
  savedPath?: string;
  sourcePath?: string;
  localUri?: string;
  sourceUri?: string;
  thumbDataUrl?: string;
  downloadUrl?: string;
  error?: string;
  createdAt: number;
  completedAt?: number;
  deletedAt?: number;
}

export interface PendingIncomingOffer {
  transferId: string;
  fromDeviceId: string;
  fromName: string;
  fromKind: DeviceKind;
  paired: boolean;
  fileName: string;
  fileSize: number;
  mimeType: string;
  transport: TransferTransport;
  lanDownloadUrl?: string;
}

export interface LocalDeviceProfile {
  deviceId: string;
  name: string;
  kind: DeviceKind;
  roomCode: string;
  pairedRoomCodes: string[];
}

export type SignalPayload =
  | {
      type: "rtc-offer";
      transferId: string;
      fromDeviceId: string;
      toDeviceId: string;
      sdp: RTCSessionDescriptionInit;
      fileName: string;
      fileSize: number;
      mimeType: string;
      paired: boolean;
      fromName: string;
      fromKind: DeviceKind;
    }
  | {
      type: "rtc-answer";
      transferId: string;
      fromDeviceId: string;
      toDeviceId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: "rtc-ice";
      transferId: string;
      fromDeviceId: string;
      toDeviceId: string;
      candidate: RTCIceCandidateInit;
    }
  | {
      type: "transfer-accept" | "transfer-decline";
      transferId: string;
      fromDeviceId: string;
      toDeviceId: string;
    }
  | {
      type: "lan-offer";
      transferId: string;
      fromDeviceId: string;
      toDeviceId: string;
      fromName: string;
      fromKind: DeviceKind;
      paired: boolean;
      fileName: string;
      fileSize: number;
      mimeType: string;
      lanDownloadUrl: string;
    };
