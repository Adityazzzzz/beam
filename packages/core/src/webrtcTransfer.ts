import type { PendingIncomingOffer, SignalPayload, TransferItem } from "./types";

const CHUNK_SIZE = 128 * 1024; // 128 KB chunks — safe for multi-GB streaming without RAM bloat
const HIGH_WATER_MARK = 4 * 1024 * 1024;

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

export interface WebRTCHooks {
  sendSignal: (signal: SignalPayload) => Promise<void>;
  onIncomingOffer: (offer: PendingIncomingOffer) => void;
  onTransferProgress: (item: TransferItem) => void;
  onFileReceived: (transferId: string, fileName: string, blob: Blob) => void;
  isAutoAcceptPaired: () => boolean;
}

interface ActiveSender {
  transferId: string;
  file: File;
  peerId: string;
  peerName: string;
  pc: RTCPeerConnection;
  dc: RTCDataChannel;
  startedAt: number;
  accepted: boolean;
}

interface ActiveReceiver {
  transferId: string;
  peerId: string;
  peerName: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  pc: RTCPeerConnection;
  chunks: BlobPart[];
  bytesReceived: number;
  startedAt: number;
  pendingOfferSdp: RTCSessionDescriptionInit;
  queuedIce: RTCIceCandidateInit[];
  accepted: boolean;
}

export class WebRTCTransferManager {
  private myDeviceId: string;
  private myName: string;
  private myKind: PendingIncomingOffer["fromKind"];
  private hooks: WebRTCHooks;
  private senders = new Map<string, ActiveSender>();
  private receivers = new Map<string, ActiveReceiver>();

  constructor(
    myDeviceId: string,
    myName: string,
    myKind: PendingIncomingOffer["fromKind"],
    hooks: WebRTCHooks
  ) {
    this.myDeviceId = myDeviceId;
    this.myName = myName;
    this.myKind = myKind;
    this.hooks = hooks;
  }

  updateIdentity(deviceId: string, name: string, kind: PendingIncomingOffer["fromKind"]): void {
    this.myDeviceId = deviceId;
    this.myName = name;
    this.myKind = kind;
  }

  async sendFile(
    transferId: string,
    peerId: string,
    peerName: string,
    file: File,
    paired = true
  ): Promise<void> {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const dc = pc.createDataChannel("beam-file", { ordered: true });
    dc.binaryType = "arraybuffer";

    const sender: ActiveSender = {
      transferId,
      file,
      peerId,
      peerName,
      pc,
      dc,
      startedAt: Date.now(),
      accepted: paired,
    };
    this.senders.set(transferId, sender);

    this.hooks.onTransferProgress({
      id: transferId,
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type || "application/octet-stream",
      peerId,
      peerName,
      direction: "send",
      transport: "webrtc",
      status: "pending-accept",
      bytesTransferred: 0,
      speedBps: 0,
      createdAt: sender.startedAt,
    });

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        void this.hooks.sendSignal({
          type: "rtc-ice",
          transferId,
          fromDeviceId: this.myDeviceId,
          toDeviceId: peerId,
          candidate: e.candidate.toJSON(),
        });
      }
    };

    dc.onopen = () => {
      if (sender.accepted) {
        void this.streamFileChunks(sender);
      }
    };

    dc.onerror = () => {
      this.failSender(sender, "Connection interrupted");
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    await this.hooks.sendSignal({
      type: "rtc-offer",
      transferId,
      fromDeviceId: this.myDeviceId,
      toDeviceId: peerId,
      sdp: offer,
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type || "application/octet-stream",
      paired,
      fromName: this.myName,
      fromKind: this.myKind,
    });
  }

  async handleSignal(signal: SignalPayload): Promise<void> {
    if (signal.type === "rtc-offer") {
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      const receiver: ActiveReceiver = {
        transferId: signal.transferId,
        peerId: signal.fromDeviceId,
        peerName: signal.fromName,
        fileName: signal.fileName,
        fileSize: signal.fileSize,
        mimeType: signal.mimeType,
        pc,
        chunks: [],
        bytesReceived: 0,
        startedAt: Date.now(),
        pendingOfferSdp: signal.sdp,
        queuedIce: [],
        accepted: false,
      };
      this.receivers.set(signal.transferId, receiver);

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          void this.hooks.sendSignal({
            type: "rtc-ice",
            transferId: signal.transferId,
            fromDeviceId: this.myDeviceId,
            toDeviceId: signal.fromDeviceId,
            candidate: e.candidate.toJSON(),
          });
        }
      };

      pc.ondatachannel = (event) => {
        const dc = event.channel;
        dc.binaryType = "arraybuffer";
        dc.onmessage = (msg) => {
          if (typeof msg.data === "string") {
            if (msg.data === "__BEAM_EOF__") {
              const blob = new Blob(receiver.chunks, { type: receiver.mimeType });
              receiver.chunks = [];
              this.hooks.onFileReceived(receiver.transferId, receiver.fileName, blob);
              this.hooks.onTransferProgress({
                id: receiver.transferId,
                fileName: receiver.fileName,
                fileSize: receiver.fileSize,
                mimeType: receiver.mimeType,
                peerId: receiver.peerId,
                peerName: receiver.peerName,
                direction: "receive",
                transport: "webrtc",
                status: "completed",
                bytesTransferred: receiver.fileSize,
                speedBps: 0,
                createdAt: receiver.startedAt,
              });
              pc.close();
              this.receivers.delete(receiver.transferId);
            }
            return;
          }
          const chunk = msg.data as ArrayBuffer;
          receiver.chunks.push(chunk);
          receiver.bytesReceived += chunk.byteLength;
          const elapsed = Math.max(0.1, (Date.now() - receiver.startedAt) / 1000);
          this.hooks.onTransferProgress({
            id: receiver.transferId,
            fileName: receiver.fileName,
            fileSize: receiver.fileSize,
            mimeType: receiver.mimeType,
            peerId: receiver.peerId,
            peerName: receiver.peerName,
            direction: "receive",
            transport: "webrtc",
            status: "transferring",
            bytesTransferred: receiver.bytesReceived,
            speedBps: receiver.bytesReceived / elapsed,
            createdAt: receiver.startedAt,
          });
        };
      };

      if (signal.paired && this.hooks.isAutoAcceptPaired()) {
        await this.acceptIncoming(signal.transferId);
      } else {
        this.hooks.onIncomingOffer({
          transferId: signal.transferId,
          fromDeviceId: signal.fromDeviceId,
          fromName: signal.fromName,
          fromKind: signal.fromKind,
          paired: signal.paired,
          fileName: signal.fileName,
          fileSize: signal.fileSize,
          mimeType: signal.mimeType,
          transport: "webrtc",
        });
      }
      return;
    }

    if (signal.type === "rtc-answer") {
      const sender = this.senders.get(signal.transferId);
      if (!sender) return;
      await sender.pc.setRemoteDescription(signal.sdp);
      return;
    }

    if (signal.type === "rtc-ice") {
      const sender = this.senders.get(signal.transferId);
      if (sender) {
        await sender.pc.addIceCandidate(signal.candidate).catch(() => {});
        return;
      }
      const receiver = this.receivers.get(signal.transferId);
      if (receiver) {
        if (receiver.accepted && receiver.pc.remoteDescription) {
          await receiver.pc.addIceCandidate(signal.candidate).catch(() => {});
        } else {
          receiver.queuedIce.push(signal.candidate);
        }
      }
      return;
    }

    if (signal.type === "transfer-accept") {
      const sender = this.senders.get(signal.transferId);
      if (!sender) return;
      sender.accepted = true;
      if (sender.dc.readyState === "open") {
        void this.streamFileChunks(sender);
      }
      return;
    }

    if (signal.type === "transfer-decline") {
      const sender = this.senders.get(signal.transferId);
      if (!sender) return;
      sender.pc.close();
      this.senders.delete(signal.transferId);
      this.hooks.onTransferProgress({
        id: sender.transferId,
        fileName: sender.file.name,
        fileSize: sender.file.size,
        mimeType: sender.file.type || "application/octet-stream",
        peerId: sender.peerId,
        peerName: sender.peerName,
        direction: "send",
        transport: "webrtc",
        status: "declined",
        bytesTransferred: 0,
        speedBps: 0,
        createdAt: sender.startedAt,
      });
    }
  }

  async acceptIncoming(transferId: string): Promise<void> {
    const receiver = this.receivers.get(transferId);
    if (!receiver || receiver.accepted) return;
    receiver.accepted = true;
    receiver.startedAt = Date.now();

    await receiver.pc.setRemoteDescription(receiver.pendingOfferSdp);
    for (const c of receiver.queuedIce) {
      await receiver.pc.addIceCandidate(c).catch(() => {});
    }
    receiver.queuedIce = [];

    const answer = await receiver.pc.createAnswer();
    await receiver.pc.setLocalDescription(answer);

    await this.hooks.sendSignal({
      type: "rtc-answer",
      transferId,
      fromDeviceId: this.myDeviceId,
      toDeviceId: receiver.peerId,
      sdp: answer,
    });

    await this.hooks.sendSignal({
      type: "transfer-accept",
      transferId,
      fromDeviceId: this.myDeviceId,
      toDeviceId: receiver.peerId,
    });
  }

  async declineIncoming(transferId: string): Promise<void> {
    const receiver = this.receivers.get(transferId);
    if (!receiver) return;
    receiver.pc.close();
    this.receivers.delete(transferId);
    await this.hooks.sendSignal({
      type: "transfer-decline",
      transferId,
      fromDeviceId: this.myDeviceId,
      toDeviceId: receiver.peerId,
    });
  }

  cancelTransfer(transferId: string): boolean {
    const sender = this.senders.get(transferId);
    if (sender) {
      this.failSender(sender, "Cancelled by user");
      return true;
    }
    const receiver = this.receivers.get(transferId);
    if (receiver) {
      try {
        receiver.pc.close();
      } catch {}
      receiver.chunks = [];
      this.receivers.delete(transferId);
      this.hooks.onTransferProgress({
        id: receiver.transferId,
        fileName: receiver.fileName,
        fileSize: receiver.fileSize,
        mimeType: receiver.mimeType,
        peerId: receiver.peerId,
        peerName: receiver.peerName,
        direction: "receive",
        transport: "webrtc",
        status: "failed",
        bytesTransferred: receiver.bytesReceived,
        speedBps: 0,
        error: "Cancelled by user",
        createdAt: receiver.startedAt,
      });
      return true;
    }
    return false;
  }

  private async streamFileChunks(sender: ActiveSender): Promise<void> {
    const { dc, file, transferId, peerId, peerName } = sender;
    sender.startedAt = Date.now();
    dc.bufferedAmountLowThreshold = 512 * 1024;

    const waitBufferDrain = () =>
      new Promise<void>((resolve) => {
        const handler = () => {
          dc.removeEventListener("bufferedamountlow", handler);
          resolve();
        };
        dc.addEventListener("bufferedamountlow", handler);
      });

    try {
      let offset = 0;
      let lastReport = 0;
      while (offset < file.size) {
        if (!this.senders.has(transferId) || dc.readyState !== "open") {
          throw new Error("Transfer channel closed");
        }
        if (dc.bufferedAmount > HIGH_WATER_MARK) {
          await waitBufferDrain();
        }
        const slice = file.slice(offset, offset + CHUNK_SIZE);
        const buf = await slice.arrayBuffer();
        dc.send(buf);
        offset += buf.byteLength;

        const now = Date.now();
        if (now - lastReport > 120 || offset >= file.size) {
          lastReport = now;
          const elapsed = Math.max(0.1, (now - sender.startedAt) / 1000);
          this.hooks.onTransferProgress({
            id: transferId,
            fileName: file.name,
            fileSize: file.size,
            mimeType: file.type || "application/octet-stream",
            peerId,
            peerName,
            direction: "send",
            transport: "webrtc",
            status: "transferring",
            bytesTransferred: offset,
            speedBps: offset / elapsed,
            createdAt: sender.startedAt,
          });
        }
      }

      dc.send("__BEAM_EOF__");
      this.hooks.onTransferProgress({
        id: transferId,
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type || "application/octet-stream",
        peerId,
        peerName,
        direction: "send",
        transport: "webrtc",
        status: "completed",
        bytesTransferred: file.size,
        speedBps: 0,
        createdAt: sender.startedAt,
      });
      setTimeout(() => {
        sender.pc.close();
        this.senders.delete(transferId);
      }, 1000);
    } catch (err) {
      this.failSender(sender, err instanceof Error ? err.message : "Transfer failed");
    }
  }

  private failSender(sender: ActiveSender, message: string): void {
    try {
      sender.pc.close();
    } catch {}
    this.senders.delete(sender.transferId);
    this.hooks.onTransferProgress({
      id: sender.transferId,
      fileName: sender.file.name,
      fileSize: sender.file.size,
      mimeType: sender.file.type || "application/octet-stream",
      peerId: sender.peerId,
      peerName: sender.peerName,
      direction: "send",
      transport: "webrtc",
      status: "failed",
      bytesTransferred: 0,
      speedBps: 0,
      error: message,
      createdAt: sender.startedAt,
    });
  }
}
