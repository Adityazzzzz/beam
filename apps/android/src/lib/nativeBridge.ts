import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { DeviceKind, TransferItem } from "./beamCore";

export interface NativeSharedFile {
  uri: string;
  name: string;
  size: number;
  mimeType: string;
}

export interface NativeShareBundle {
  text?: string;
  files?: NativeSharedFile[];
}

export interface NativeCastMediaItem {
  id: string;
  title: string;
  size: number;
  mimeType: string;
  kind: "video" | "image";
  uri: string;
  mediaUrl: string;
}

export interface LanPeerEvent {
  deviceId: string;
  name: string;
  kind: DeviceKind;
  roomCode: string;
  lanUrl: string;
  lanToken: string;
  lastSeenAt: number;
}

interface BeamNativePluginInterface {
  startLanServices(options: {
    deviceId: string;
    name: string;
    kind: DeviceKind;
    roomCode: string;
    autoAcceptPaired: boolean;
  }): Promise<{ lanUrl: string; loopbackUrl?: string; lanToken: string }>;
  updateIdentity(options: {
    deviceId: string;
    name: string;
    kind: DeviceKind;
    roomCode: string;
    autoAcceptPaired: boolean;
  }): Promise<void>;
  consumePendingShare(): Promise<{ share?: NativeShareBundle }>;
  pickFiles(): Promise<{ files: NativeSharedFile[] }>;
  pickCastMedia(): Promise<{ items: NativeCastMediaItem[] }>;
  registerCastUris(options: { uris: string[] }): Promise<{ items: NativeCastMediaItem[] }>;
  openRemoteMediaStream(options: { url: string; title: string; mimeType?: string }): Promise<{ ok: boolean; error?: string }>;
  streamUriToLan(options: {
    transferId: string;
    uri: string;
    fileName: string;
    fileSize: number;
    targetLanUrl: string;
    targetToken: string;
    senderName: string;
    peerId: string;
    peerName: string;
  }): Promise<{ ok: boolean; error?: string }>;
  downloadUrlToBeam(options: {
    transferId: string;
    url: string;
    token: string;
    fileName: string;
    fileSize: number;
    peerId: string;
    peerName: string;
  }): Promise<{ ok: boolean; savedPath?: string; error?: string }>;
  openSavedFile(options: { savedPath?: string; localUri?: string }): Promise<{ ok: boolean; error?: string }>;
  deleteSavedFile(options: { savedPath?: string; localUri?: string }): Promise<{ ok: boolean; error?: string }>;
  cancelTransfer(options: { transferId: string }): Promise<{ ok: boolean }>;
  getMediaThumbnail(options: { uri: string }): Promise<{ dataUrl: string | null }>;
  saveExportToDownloads(options: {
    fileName: string;
    mimeType: string;
    content: string;
  }): Promise<{ ok: boolean; savedPath?: string; error?: string }>;
  saveBase64FileToDownloads(options: {
    fileName: string;
    mimeType: string;
    base64: string;
  }): Promise<{ ok: boolean; savedPath?: string; error?: string }>;
  sendDeckUdp(options: { host: string; payload: string }): Promise<void>;
  ensureCameraPermission(): Promise<{ granted: boolean }>;
  captureDocumentPhoto(): Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
  pickScanImages(): Promise<{ images: string[] }>;
  addListener(
    eventName: "beamShare",
    cb: (data: NativeShareBundle) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "beamLanPeers",
    cb: (data: { peers: LanPeerEvent[] }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "beamProgress",
    cb: (data: TransferItem) => void
  ): Promise<PluginListenerHandle>;
}

const BeamNative = registerPlugin<BeamNativePluginInterface>("BeamNative");

export async function startLanServices(options: {
  deviceId: string;
  name: string;
  kind: DeviceKind;
  roomCode: string;
  autoAcceptPaired: boolean;
}): Promise<{ lanUrl: string; loopbackUrl?: string; lanToken: string } | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    return await BeamNative.startLanServices(options);
  } catch {
    return null;
  }
}

export async function updateLanIdentity(options: {
  deviceId: string;
  name: string;
  kind: DeviceKind;
  roomCode: string;
  autoAcceptPaired: boolean;
}): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await BeamNative.updateIdentity(options);
  } catch {}
}

export async function consumePendingShare(): Promise<NativeShareBundle | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const res = await BeamNative.consumePendingShare();
    return res?.share ?? null;
  } catch {
    return null;
  }
}

export async function pickNativeFiles(): Promise<NativeSharedFile[]> {
  if (!Capacitor.isNativePlatform()) return [];
  try {
    const res = await BeamNative.pickFiles();
    return Array.isArray(res?.files) ? res.files : [];
  } catch {
    return [];
  }
}

export async function pickNativeCastMedia(): Promise<NativeCastMediaItem[]> {
  if (!Capacitor.isNativePlatform()) return [];
  try {
    const res = await BeamNative.pickCastMedia();
    return Array.isArray(res?.items) ? res.items : [];
  } catch {
    return [];
  }
}

export async function registerNativeCastUris(uris: string[]): Promise<NativeCastMediaItem[]> {
  if (!Capacitor.isNativePlatform() || uris.length === 0) return [];
  try {
    const res = await BeamNative.registerCastUris({ uris });
    return Array.isArray(res?.items) ? res.items : [];
  } catch {
    return [];
  }
}

export async function openExternalMediaStream(options: {
  url: string;
  title: string;
  mimeType?: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!Capacitor.isNativePlatform()) return { ok: false, error: "Not native Android" };
  try {
    return await BeamNative.openRemoteMediaStream(options);
  } catch {
    return { ok: false, error: "Failed to open player" };
  }
}

export async function streamUriToLan(options: {
  transferId: string;
  uri: string;
  fileName: string;
  fileSize: number;
  targetLanUrl: string;
  targetToken: string;
  senderName: string;
  peerId: string;
  peerName: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!Capacitor.isNativePlatform()) return { ok: false, error: "Not native Android" };
  return BeamNative.streamUriToLan(options);
}

export async function downloadUrlToBeam(options: {
  transferId: string;
  url: string;
  token: string;
  fileName: string;
  fileSize: number;
  peerId: string;
  peerName: string;
}): Promise<{ ok: boolean; savedPath?: string; error?: string }> {
  if (!Capacitor.isNativePlatform()) return { ok: false, error: "Not native Android" };
  return BeamNative.downloadUrlToBeam(options);
}

export async function openNativeSavedFile(options: {
  savedPath?: string;
  localUri?: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!Capacitor.isNativePlatform()) return { ok: false, error: "Not native Android" };
  try {
    return await BeamNative.openSavedFile(options);
  } catch {
    return { ok: false, error: "Open failed" };
  }
}

export async function deleteNativeSavedFile(options: {
  savedPath?: string;
  localUri?: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!Capacitor.isNativePlatform()) return { ok: false, error: "Not native Android" };
  try {
    return await BeamNative.deleteSavedFile(options);
  } catch {
    return { ok: false, error: "Delete failed" };
  }
}

export async function cancelNativeTransfer(transferId: string): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const res = await BeamNative.cancelTransfer({ transferId });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function getNativeMediaThumbnail(uri: string): Promise<string | null> {
  if (!Capacitor.isNativePlatform() || !uri) return null;
  try {
    const res = await BeamNative.getMediaThumbnail({ uri });
    return res?.dataUrl || null;
  } catch {
    return null;
  }
}

export async function saveNativeExport(options: {
  fileName: string;
  mimeType: string;
  content: string;
}): Promise<{ ok: boolean; savedPath?: string; error?: string }> {
  if (!Capacitor.isNativePlatform()) return { ok: false, error: "Not native Android" };
  try {
    return await BeamNative.saveExportToDownloads(options);
  } catch {
    return { ok: false, error: "Export failed" };
  }
}

export async function saveNativeBase64File(options: {
  fileName: string;
  mimeType: string;
  base64: string;
}): Promise<{ ok: boolean; savedPath?: string; error?: string }> {
  if (!Capacitor.isNativePlatform()) return { ok: false, error: "Not native Android" };
  try {
    return await BeamNative.saveBase64FileToDownloads(options);
  } catch {
    return { ok: false, error: "Save failed" };
  }
}

export function sendNativeDeckUdp(host: string, payloadObj: Record<string, unknown>): void {
  if (!Capacitor.isNativePlatform() || !host) return;
  try {
    void BeamNative.sendDeckUdp({ host, payload: JSON.stringify(payloadObj) });
  } catch {}
}

export async function ensureNativeCameraPermission(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true;
  try {
    const res = await BeamNative.ensureCameraPermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function captureNativeDocumentPhoto(): Promise<{ ok: boolean; dataUrl?: string; error?: string }> {
  if (!Capacitor.isNativePlatform()) return { ok: false, error: "Not Android" };
  try {
    return await BeamNative.captureDocumentPhoto();
  } catch {
    return { ok: false, error: "Capture failed" };
  }
}

export async function pickNativeScanImages(): Promise<string[]> {
  if (!Capacitor.isNativePlatform()) return [];
  try {
    const res = await BeamNative.pickScanImages();
    return Array.isArray(res?.images) ? res.images : [];
  } catch {
    return [];
  }
}

export function onBeamShare(cb: (data: NativeShareBundle) => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  const p = BeamNative.addListener("beamShare", cb);
  return () => void p.then((h) => h.remove());
}

export function onBeamLanPeers(cb: (peers: LanPeerEvent[]) => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  const p = BeamNative.addListener("beamLanPeers", ({ peers }) => cb(peers || []));
  return () => void p.then((h) => h.remove());
}

export function onBeamProgress(cb: (item: TransferItem) => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  const p = BeamNative.addListener("beamProgress", cb);
  return () => void p.then((h) => h.remove());
}
