const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

function findRcedit(cacheDir) {
  if (!fs.existsSync(cacheDir)) return null;
  for (const entry of fs.readdirSync(cacheDir, { withFileTypes: true })) {
    const full = path.join(cacheDir, entry.name);
    if (entry.isDirectory()) {
      const hit = findRcedit(full);
      if (hit) return hit;
    } else if (entry.name.toLowerCase() === "rcedit-x64.exe") {
      return full;
    }
  }
  return null;
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "win32") return;
  const exePath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const icoPath = path.join(__dirname, "build", "icon.ico");
  if (!fs.existsSync(exePath) || !fs.existsSync(icoPath)) return;

  const localAppData = process.env.LOCALAPPDATA || "";
  const rcedit = findRcedit(path.join(localAppData, "electron-builder", "Cache", "winCodeSign"));
  if (!rcedit) return;

  execFileSync(rcedit, [
    exePath,
    "--set-icon",
    icoPath,
    "--set-version-string",
    "ProductName",
    "Beam",
    "--set-version-string",
    "FileDescription",
    "Beam — Cross-Device Wi-Fi Drop",
  ]);
};
