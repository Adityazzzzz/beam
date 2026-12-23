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
  }): Promise<{ lanUrl: string; lanToken: string }>;
  updateIdentity(options: {
    deviceId: string;
    name: string;
    kind: DeviceKind;
    roomCode: string;
    autoAcceptPaired: boolean;
  }): Promise<void>;
  consumePendingShare(): Promise<{ share?: NativeShareBundle }>;
  pickFiles(): Promise<{ files: NativeSharedFile[] }>;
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
}): Promise<{ lanUrl: string; lanToken: string } | null> {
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
