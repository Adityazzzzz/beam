import { Capacitor, registerPlugin } from "@capacitor/core";
const BeamNative = registerPlugin("BeamNative");
export async function startLanServices(options) {
    if (!Capacitor.isNativePlatform())
        return null;
    try {
        return await BeamNative.startLanServices(options);
    }
    catch {
        return null;
    }
}
export async function updateLanIdentity(options) {
    if (!Capacitor.isNativePlatform())
        return;
    try {
        await BeamNative.updateIdentity(options);
    }
    catch { }
}
export async function consumePendingShare() {
    if (!Capacitor.isNativePlatform())
        return null;
    try {
        const res = await BeamNative.consumePendingShare();
        return res?.share ?? null;
    }
    catch {
        return null;
    }
}
export async function pickNativeFiles() {
    if (!Capacitor.isNativePlatform())
        return [];
    try {
        const res = await BeamNative.pickFiles();
        return Array.isArray(res?.files) ? res.files : [];
    }
    catch {
        return [];
    }
}
export async function streamUriToLan(options) {
    if (!Capacitor.isNativePlatform())
        return { ok: false, error: "Not native Android" };
    return BeamNative.streamUriToLan(options);
}
export async function downloadUrlToBeam(options) {
    if (!Capacitor.isNativePlatform())
        return { ok: false, error: "Not native Android" };
    return BeamNative.downloadUrlToBeam(options);
}
export async function readNativeClipboard() {
    if (Capacitor.isNativePlatform()) {
        try {
            const res = await BeamNative.readClipboard();
            return res?.text ?? "";
        }
        catch {
            return "";
        }
    }
    try {
        return await navigator.clipboard.readText();
    }
    catch {
        return "";
    }
}
export async function writeNativeClipboard(text) {
    if (Capacitor.isNativePlatform()) {
        try {
            await BeamNative.writeClipboard({ text });
            return;
        }
        catch { }
    }
    try {
        await navigator.clipboard.writeText(text);
    }
    catch { }
}
export function onBeamShare(cb) {
    if (!Capacitor.isNativePlatform())
        return () => { };
    const p = BeamNative.addListener("beamShare", cb);
    return () => void p.then((h) => h.remove());
}
export function onBeamLanPeers(cb) {
    if (!Capacitor.isNativePlatform())
        return () => { };
    const p = BeamNative.addListener("beamLanPeers", ({ peers }) => cb(peers || []));
    return () => void p.then((h) => h.remove());
}
export function onBeamProgress(cb) {
    if (!Capacitor.isNativePlatform())
        return () => { };
    const p = BeamNative.addListener("beamProgress", cb);
    return () => void p.then((h) => h.remove());
}
