import crypto from "node:crypto";
import dgram from "node:dgram";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  shell,
  Tray,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from "electron";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const preloadPath = path.join(__dirname, "preload.cjs");
const rendererUrl = process.env.VITE_DEV_SERVER_URL;
const rendererHtml = path.join(__dirname, "../dist/index.html");

const UDP_DISCOVERY_PORT = 48481;
const HTTP_BASE_PORT = 4848;

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;

let lanServerPort = HTTP_BASE_PORT;
const lanToken = crypto.randomBytes(12).toString("hex");
let myIdentity = {
  deviceId: "",
  name: "Windows PC",
  roomCode: "",
  autoAcceptPaired: true,
  trustedIds: [] as string[],
};

const hostedFiles = new Map<string, { filePath: string; fileName: string; fileSize: number }>();
const pendingPrompts = new Map<string, (accepted: boolean) => void>();
const activePullIds = new Set<string>();
const activeTransfers = new Map<string, () => void>();
const lanPeers = new Map<
  string,
  {
    deviceId: string;
    name: string;
    kind: "desktop" | "android" | "tablet" | "web";
    roomCode: string;
    lanUrl: string;
    lanToken: string;
    lastSeenAt: number;
  }
>();

function getBeamDownloadsDir(): string {
  const dir = path.join(app.getPath("downloads"), "Beam");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const VIRTUAL_ADAPTER_RE = /(wsl|hyper-v|vethernet|vmware|virtualbox|vbox|tailscale|zerotier|loopback|tap|tun)/i;

function computeBroadcastIp(ip: string, netmask: string): string | null {
  const ipParts = ip.split(".").map(Number);
  const maskParts = netmask.split(".").map(Number);
  if (ipParts.length !== 4 || maskParts.length !== 4) return null;
  const out = ipParts.map((oct, i) => (oct | (~maskParts[i] & 255)) & 255);
  return out.join(".");
}

function getRealLanEntries(): { name: string; address: string; netmask: string }[] {
  const ifaces = os.networkInterfaces();
  const preferred: { name: string; address: string; netmask: string }[] = [];
  const fallback: { name: string; address: string; netmask: string }[] = [];

  for (const [ifName, list] of Object.entries(ifaces)) {
    if (!list) continue;
    const isVirtual = VIRTUAL_ADAPTER_RE.test(ifName);
    for (const addr of list) {
      if (addr.family !== "IPv4" || addr.internal || addr.address.startsWith("169.254.")) continue;
      const entry = { name: ifName, address: addr.address, netmask: addr.netmask };
      if (!isVirtual) {
        if (/wi-?fi|wlan|hotspot/i.test(ifName)) preferred.unshift(entry);
        else preferred.push(entry);
      } else {
        fallback.push(entry);
      }
    }
  }
  return preferred.length > 0 ? preferred : fallback;
}

function getLocalLanIp(): string {
  const entries = getRealLanEntries();
  return entries[0]?.address ?? "127.0.0.1";
}

function getBroadcastTargets(): string[] {
  const targets = new Set<string>(["255.255.255.255"]);
  for (const entry of getRealLanEntries()) {
    const bcast = computeBroadcastIp(entry.address, entry.netmask);
    if (bcast) targets.add(bcast);
  }
  return Array.from(targets);
}

function getLanUrl(): string {
  return `http://${getLocalLanIp()}:${lanServerPort}`;
}

function sanitizeFileName(raw: string): string {
  const base = path.basename(decodeURIComponent(raw || "beam-file")).trim();
  const clean = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") || "beam-file";
  return clean.slice(0, 180);
}

function uniqueDestPath(dir: string, fileName: string): string {
  const ext = path.extname(fileName);
  const stem = path.basename(fileName, ext);
  let candidate = path.join(dir, fileName);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${stem} (${counter})${ext}`);
    counter += 1;
  }
  return candidate;
}

function createTrayIcon() {
  const svg = `<svg width="32" height="32" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg">
    <rect width="32" height="32" rx="8" fill="#09090b"/>
    <path d="M9 21.5L22.5 9.5M22.5 9.5H14M22.5 9.5V18" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    <circle cx="9.5" cy="21" r="2.3" fill="#ffffff"/>
  </svg>`;
  return nativeImage.createFromDataURL(
    `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`
  );
}

function isKnownSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents);
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 920,
    height: 640,
    minWidth: 680,
    minHeight: 500,
    frame: false,
    backgroundColor: "#09090b",
    show: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (rendererUrl) {
    void mainWindow.loadURL(rendererUrl);
  } else {
    void mainWindow.loadFile(rendererHtml);
  }

  mainWindow.on("close", (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });
}

function buildGuestDropHtml(token: string, deviceName: string): string {
  const safeName = deviceName.replace(/[<>&"']/g, "");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Beam Drop &rarr; ${safeName}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:radial-gradient(circle at top right,rgba(16,185,129,.14),transparent 45%),#070709;color:#f4f4f5;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:18px}
  .card{width:100%;max-width:440px;border:1px solid rgba(255,255,255,.1);background:rgba(17,17,20,.88);backdrop-filter:blur(18px);border-radius:28px;padding:24px;box-shadow:0 24px 60px rgba(0,0,0,.55)}
  .badge{display:inline-flex;align-items:center;gap:6px;background:rgba(16,185,129,.14);color:#34d399;font-size:11px;font-weight:700;padding:4px 10px;border-radius:99px;margin-bottom:10px}
  .dot{width:6px;height:6px;border-radius:50%;background:#10b981}
  h1{font-size:20px;margin:0 0 4px;letter-spacing:-.02em}
  p{color:#a1a1aa;font-size:12.5px;margin:0 0 18px;line-height:1.5}
  .dz{display:block;border:1.5px dashed rgba(255,255,255,.16);background:rgba(255,255,255,.03);border-radius:20px;padding:26px 16px;text-align:center;cursor:pointer;transition:.2s}
  .dz.over,.dz:hover{border-color:#10b981;background:rgba(16,185,129,.08)}
  .btn{display:inline-block;background:#fff;color:#09090b;font-weight:700;font-size:13px;padding:10px 18px;border-radius:14px;margin-bottom:8px}
  .sub{font-size:11px;color:#71717a;display:block}
  input{display:none}
  .q{margin-top:14px;display:flex;flex-direction:column;gap:8px;max-height:220px;overflow:auto}
  .row{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);border-radius:14px;padding:10px 12px;font-size:12px}
  .top{display:flex;justify-content:space-between;gap:8px;margin-bottom:6px}
  .fn{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .pct{color:#34d399;font-weight:600;flex-shrink:0}
  .bar{height:5px;background:#27272a;border-radius:99px;overflow:hidden}
  .fill{height:100%;width:0%;background:#10b981;transition:width .08s}
</style>
</head>
<body>
  <div class="card">
    <div class="badge"><span class="dot"></span>Beam Wi-Fi Drop</div>
    <h1>Send to ${safeName}</h1>
    <p>Drop photos, PDFs, or multi-GB movies directly into <strong>Downloads\\Beam</strong> with zero cable.</p>
    <label id="dz" class="dz">
      <span class="btn">Choose Files</span>
      <span class="sub">or drag &amp; drop here</span>
      <input id="f" type="file" multiple />
    </label>
    <div id="q" class="q"></div>
  </div>
  <script>
    const token=${JSON.stringify(token)},input=document.getElementById("f"),dz=document.getElementById("dz"),q=document.getElementById("q");
    const fmt=b=>b<1048576?(b/1024).toFixed(0)+" KB":b<1073741824?(b/1048576).toFixed(1)+" MB":(b/1073741824).toFixed(2)+" GB";
    async function sendBatch(list){
      const files=Array.from(list||[]);
      for(const file of files){
        const row=document.createElement("div");
        row.className="row";
        row.innerHTML='<div class="top"><span class="fn"></span><span class="pct">0%</span></div><div class="bar"><div class="fill"></div></div>';
        row.querySelector(".fn").textContent=file.name+" ("+fmt(file.size)+")";
        q.prepend(row);
        const pct=row.querySelector(".pct"),fill=row.querySelector(".fill");
        await new Promise(resolve=>{
          const xhr=new XMLHttpRequest(),t0=Date.now();
          xhr.open("POST","/beam-upload");
          xhr.setRequestHeader("X-Beam-Token",token);
          xhr.setRequestHeader("X-Beam-File-Name",encodeURIComponent(file.name));
          xhr.setRequestHeader("X-Beam-File-Size",String(file.size));
          xhr.setRequestHeader("X-Beam-Sender-Name",encodeURIComponent("Wi-Fi Guest"));
          xhr.setRequestHeader("X-Beam-Paired","0");
          xhr.upload.onprogress=e=>{
            if(!e.lengthComputable)return;
            const p=Math.round((e.loaded/e.total)*100),sec=Math.max(.1,(Date.now()-t0)/1000),spd=fmt(e.loaded/sec)+"/s";
            fill.style.width=p+"%";
            pct.textContent=p+"% • "+spd;
          };
          xhr.onload=()=>{
            if(xhr.status<300){fill.style.width="100%";pct.textContent="Sent";}
            else{pct.style.color="#f87171";pct.textContent="Declined";}
            resolve();
          };
          xhr.onerror=()=>{pct.style.color="#f87171";pct.textContent="Failed";resolve();};
          xhr.send(file);
        });
      }
      input.value="";
    }
    input.addEventListener("change",()=>sendBatch(input.files));
    dz.addEventListener("dragover",e=>{e.preventDefault();dz.classList.add("over");});
    dz.addEventListener("dragleave",()=>dz.classList.remove("over"));
    dz.addEventListener("drop",e=>{e.preventDefault();dz.classList.remove("over");sendBatch(e.dataTransfer?.files);});
  </script>
</body>
</html>`;
}

function askIncomingConfirmation(transferId: string, fromName: string, fileName: string, fileSize: number, paired: boolean): Promise<boolean> {
  if (paired && myIdentity.autoAcceptPaired) {
    return Promise.resolve(true);
  }
  showMainWindow();
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      pendingPrompts.delete(transferId);
      resolve(false);
    }, 60000);

    pendingPrompts.set(transferId, (accepted) => {
      clearTimeout(timeout);
      pendingPrompts.delete(transferId);
      resolve(accepted);
    });

    mainWindow?.webContents.send("desktop:incoming-prompt", {
      transferId,
      fromName,
      fileName,
      fileSize,
      paired,
    });
  });
}

function startLanHttpServer() {
  const server = http.createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "X-Beam-Token, X-Beam-File-Name, X-Beam-File-Size, X-Beam-Sender-Name, X-Beam-Paired, Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const parsed = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (req.method === "GET" && parsed.pathname === "/ping") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, name: myIdentity.name }));
      return;
    }

    if (req.method === "POST" && parsed.pathname === "/beam-hello") {
      const chunks: Buffer[] = [];
      let total = 0;
      req.on("data", (c: Buffer) => {
        total += c.length;
        if (total < 16384) chunks.push(c);
      });
      req.on("end", () => {
        try {
          const data = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            magic?: string;
            deviceId?: string;
            name?: string;
            kind?: "desktop" | "android" | "tablet" | "web";
            roomCode?: string;
            lanUrl?: string;
            lanToken?: string;
          };
          if (data.magic === "BEAM_V1" && data.deviceId && data.deviceId !== myIdentity.deviceId) {
            lanPeers.set(data.deviceId, {
              deviceId: data.deviceId,
              name: data.name || "Nearby Device",
              kind: data.kind || "android",
              roomCode: data.roomCode || "",
              lanUrl: data.lanUrl || "",
              lanToken: data.lanToken || "",
              lastSeenAt: Date.now(),
            });
            mainWindow?.webContents.send("desktop:lan-peers", Array.from(lanPeers.values()));
          }
        } catch {}
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      });
      return;
    }

    if (req.method === "GET" && parsed.pathname === "/") {
      if (parsed.searchParams.get("token") !== lanToken) {
        res.writeHead(403, { "Content-Type": "text/plain" });
        res.end("Invalid or expired Beam QR link.");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(buildGuestDropHtml(lanToken, myIdentity.name));
      return;
    }

    if (req.method === "GET" && parsed.pathname.startsWith("/beam-file/")) {
      const token = parsed.searchParams.get("token") || req.headers["x-beam-token"];
      if (token !== lanToken) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      const fileId = parsed.pathname.replace("/beam-file/", "");
      const meta = hostedFiles.get(fileId);
      if (!meta || !fs.existsSync(meta.filePath)) {
        res.writeHead(404);
        res.end("File not found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(meta.fileSize),
        "Content-Disposition": `attachment; filename="${encodeURIComponent(meta.fileName)}"`,
      });
      fs.createReadStream(meta.filePath).pipe(res);
      return;
    }

    if (req.method === "POST" && parsed.pathname === "/beam-upload") {
      const incomingToken = String(req.headers["x-beam-token"] || "");
      const senderId = String(req.headers["x-beam-sender-id"] || "");
      const senderRoom = String(req.headers["x-beam-room"] || "").trim().toUpperCase();
      if (incomingToken !== lanToken) {
        res.writeHead(403);
        res.end("Unauthorized token");
        return;
      }

      const rawName = String(req.headers["x-beam-file-name"] || "beam-file");
      const fileName = sanitizeFileName(rawName);
      const fileSize = Math.max(0, Number(req.headers["x-beam-file-size"] || req.headers["content-length"] || 0));
      const senderName = decodeURIComponent(String(req.headers["x-beam-sender-Name"] || req.headers["x-beam-sender-name"] || "Peer Device"));
      const isSameRoom = Boolean(myIdentity.roomCode && senderRoom && senderRoom === myIdentity.roomCode);
      const isTrusted = isSameRoom || (Boolean(senderId) && myIdentity.trustedIds.includes(senderId));
      const transferId = crypto.randomUUID();
      const startedAt = Date.now();

      req.pause();
      const approved = await askIncomingConfirmation(transferId, senderName, fileName, fileSize, isTrusted);
      if (!approved) {
        res.writeHead(403);
        res.end("Declined");
        req.destroy();
        return;
      }

      const downloadsDir = getBeamDownloadsDir();
      const destPath = uniqueDestPath(downloadsDir, fileName);
      const writer = fs.createWriteStream(destPath);
      let bytesReceived = 0;
      let lastReport = 0;
      let cancelled = false;

      activeTransfers.set(transferId, () => {
        if (cancelled) return;
        cancelled = true;
        activeTransfers.delete(transferId);
        try { req.destroy(); } catch {}
        try { writer.destroy(); } catch {}
        try { fs.unlinkSync(destPath); } catch {}
        mainWindow?.webContents.send("desktop:transfer-progress", {
          id: transferId,
          fileName,
          fileSize: fileSize || bytesReceived,
          mimeType: "application/octet-stream",
          peerId: senderId || "lan-peer",
          peerName: senderName,
          direction: "receive",
          transport: "lan-http",
          status: "failed",
          bytesTransferred: bytesReceived,
          speedBps: 0,
          error: "Cancelled by user",
          createdAt: startedAt,
        });
      });

      req.on("data", (chunk: Buffer) => {
        if (cancelled) return;
        bytesReceived += chunk.length;
        const now = Date.now();
        if (now - lastReport > 140) {
          lastReport = now;
          const elapsed = Math.max(0.1, (now - startedAt) / 1000);
          mainWindow?.webContents.send("desktop:transfer-progress", {
            id: transferId,
            fileName,
            fileSize: fileSize || bytesReceived,
            mimeType: "application/octet-stream",
            peerId: senderId || "lan-peer",
            peerName: senderName,
            direction: "receive",
            transport: "lan-http",
            status: "transferring",
            bytesTransferred: bytesReceived,
            speedBps: bytesReceived / elapsed,
            createdAt: startedAt,
          });
        }
      });

      writer.on("finish", () => {
        activeTransfers.delete(transferId);
        if (cancelled) return;
        mainWindow?.webContents.send("desktop:transfer-progress", {
          id: transferId,
          fileName,
          fileSize: fileSize || bytesReceived,
          mimeType: "application/octet-stream",
          peerId: senderId || "lan-peer",
          peerName: senderName,
          direction: "receive",
          transport: "lan-http",
          status: "completed",
          bytesTransferred: bytesReceived,
          speedBps: 0,
          savedPath: destPath,
          createdAt: startedAt,
        });
        new Notification({
          title: `Received ${fileName}`,
          body: `Saved to Downloads\\Beam (${senderName})`,
        }).show();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, savedPath: destPath }));
      });

      writer.on("error", () => {
        activeTransfers.delete(transferId);
        if (cancelled) return;
        res.writeHead(500);
        res.end("Disk write failed");
      });

      req.pipe(writer);
      req.resume();
      return;
    }

    res.writeHead(404);
    res.end("Not found");
  });

  server.on("error", () => {
    lanServerPort += 1;
    if (lanServerPort < HTTP_BASE_PORT + 20) {
      server.listen(lanServerPort, "0.0.0.0");
    }
  });

  server.listen(lanServerPort, "0.0.0.0");
}

function startUdpDiscovery() {
  const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });

  sock.on("message", (msg) => {
    try {
      const data = JSON.parse(msg.toString("utf8")) as {
        magic?: string;
        deviceId?: string;
        name?: string;
        kind?: "desktop" | "android" | "tablet" | "web";
        roomCode?: string;
        lanUrl?: string;
        lanToken?: string;
      };
      if (data.magic !== "BEAM_V1" || !data.deviceId || data.deviceId === myIdentity.deviceId) return;

      const wasNew = !lanPeers.has(data.deviceId);
      lanPeers.set(data.deviceId, {
        deviceId: data.deviceId,
        name: data.name || "Nearby Device",
        kind: data.kind || "android",
        roomCode: data.roomCode || "",
        lanUrl: data.lanUrl || "",
        lanToken: data.lanToken || "",
        lastSeenAt: Date.now(),
      });
      mainWindow?.webContents.send("desktop:lan-peers", Array.from(lanPeers.values()));

      if (wasNew && data.lanUrl && myIdentity.deviceId) {
        try {
          const target = new URL("/beam-hello", data.lanUrl);
          const body = JSON.stringify({
            magic: "BEAM_V1",
            deviceId: myIdentity.deviceId,
            name: myIdentity.name,
            kind: "desktop",
            roomCode: myIdentity.roomCode,
            lanUrl: getLanUrl(),
            lanToken,
          });
          const helloReq = http.request({
            hostname: target.hostname,
            port: target.port || 80,
            path: target.pathname,
            method: "POST",
            headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
          });
          helloReq.on("error", () => {});
          helloReq.write(body);
          helloReq.end();
        } catch {}
      }
    } catch {
      // Ignore invalid UDP packet
    }
  });

  sock.bind(UDP_DISCOVERY_PORT, () => {
    try {
      sock.setBroadcast(true);
    } catch {}
  });

  setInterval(() => {
    const now = Date.now();
    let pruned = false;
    for (const [id, peer] of lanPeers.entries()) {
      if (now - peer.lastSeenAt > 9000) {
        lanPeers.delete(id);
        pruned = true;
      }
    }
    if (pruned) {
      mainWindow?.webContents.send("desktop:lan-peers", Array.from(lanPeers.values()));
    }

    if (!myIdentity.deviceId) return;
    const beacon = Buffer.from(
      JSON.stringify({
        magic: "BEAM_V1",
        deviceId: myIdentity.deviceId,
        name: myIdentity.name,
        kind: "desktop",
        roomCode: myIdentity.roomCode,
        lanUrl: getLanUrl(),
        lanToken,
      }),
      "utf8"
    );
    for (const targetIp of getBroadcastTargets()) {
      try {
        sock.send(beacon, 0, beacon.length, UDP_DISCOVERY_PORT, targetIp);
      } catch {}
    }
  }, 2500);
}

interface OutboxOffer {
  transferId: string;
  fileName: string;
  fileSize: number;
  senderId?: string;
  senderName?: string;
}

function sendOutboxAck(baseUrl: string, token: string, transferId: string, declined: boolean) {
  try {
    const req = http.request(
      `${baseUrl}/beam-outbox-ack?id=${encodeURIComponent(transferId)}${declined ? "&declined=1" : ""}`,
      {
        method: "POST",
        headers: { "X-Beam-Token": token, "X-Beam-Transfer-Id": transferId },
        timeout: 3000,
      }
    );
    req.on("error", () => {});
    req.end();
  } catch {}
}

function pullOfferFromPeer(
  peer: { deviceId: string; name: string; roomCode: string; lanUrl: string; lanToken: string },
  offer: OutboxOffer
) {
  const baseUrl = peer.lanUrl.replace(/\/$/, "");
  const transferId = offer.transferId;
  const fileName = sanitizeFileName(offer.fileName || "beam-file");
  const fileSize = Number(offer.fileSize || 0);
  const senderName = sanitizeFileName(offer.senderName || peer.name || "Mobile Device");
  const isPaired =
    Boolean(myIdentity.roomCode && peer.roomCode && myIdentity.roomCode === peer.roomCode) ||
    myIdentity.trustedIds.includes(peer.deviceId);

  void (async () => {
    try {
      const accepted = await askIncomingConfirmation(transferId, senderName, fileName, fileSize, isPaired);
      if (!accepted) {
        sendOutboxAck(baseUrl, peer.lanToken, transferId, true);
        activePullIds.delete(transferId);
        return;
      }

      const downloadsDir = getBeamDownloadsDir();
      const destPath = uniqueDestPath(downloadsDir, fileName);
      const startedAt = Date.now();
      let bytesReceived = 0;
      let lastEmit = 0;

      const req = http.get(
        `${baseUrl}/beam-file/${encodeURIComponent(transferId)}`,
        { headers: { "X-Beam-Token": peer.lanToken } },
        (res) => {
          if (!res.statusCode || res.statusCode >= 300) {
            res.resume();
            activePullIds.delete(transferId);
            return;
          }
          const writer = fs.createWriteStream(destPath);
          let cancelled = false;

          activeTransfers.set(transferId, () => {
            if (cancelled) return;
            cancelled = true;
            activeTransfers.delete(transferId);
            activePullIds.delete(transferId);
            try { req.destroy(); } catch {}
            try { res.destroy(); } catch {}
            try { writer.destroy(); } catch {}
            try { fs.unlinkSync(destPath); } catch {}
            sendOutboxAck(baseUrl, peer.lanToken, transferId, true);
            mainWindow?.webContents.send("desktop:transfer-progress", {
              id: transferId,
              fileName,
              fileSize: fileSize || bytesReceived,
              mimeType: "application/octet-stream",
              peerId: peer.deviceId,
              peerName: senderName,
              direction: "receive",
              transport: "lan-http",
              status: "failed",
              bytesTransferred: bytesReceived,
              speedBps: 0,
              error: "Cancelled by user",
              createdAt: startedAt,
            });
          });

          res.on("data", (chunk: Buffer) => {
            if (cancelled) return;
            bytesReceived += chunk.length;
            const now = Date.now();
            if (now - lastEmit > 160) {
              lastEmit = now;
              const elapsed = Math.max(0.1, (now - startedAt) / 1000);
              mainWindow?.webContents.send("desktop:transfer-progress", {
                id: transferId,
                fileName,
                fileSize: fileSize || bytesReceived,
                mimeType: "application/octet-stream",
                peerId: peer.deviceId,
                peerName: senderName,
                direction: "receive",
                transport: "lan-http",
                status: "transferring",
                bytesTransferred: bytesReceived,
                speedBps: bytesReceived / elapsed,
                createdAt: startedAt,
              });
            }
          });

          writer.on("finish", () => {
            activeTransfers.delete(transferId);
            if (cancelled) return;
            mainWindow?.webContents.send("desktop:transfer-progress", {
              id: transferId,
              fileName,
              fileSize: fileSize || bytesReceived,
              mimeType: "application/octet-stream",
              peerId: peer.deviceId,
              peerName: senderName,
              direction: "receive",
              transport: "lan-http",
              status: "completed",
              bytesTransferred: bytesReceived,
              speedBps: 0,
              savedPath: destPath,
              createdAt: startedAt,
            });
            new Notification({
              title: `Received ${fileName}`,
              body: `Saved to Downloads\\Beam (${senderName})`,
            }).show();
            setTimeout(() => activePullIds.delete(transferId), 10000);
          });

          writer.on("error", () => {
            activeTransfers.delete(transferId);
            if (cancelled) return;
            try { fs.unlinkSync(destPath); } catch {}
            activePullIds.delete(transferId);
          });

          res.on("error", () => {
            activeTransfers.delete(transferId);
            if (cancelled) return;
            writer.destroy();
            try { fs.unlinkSync(destPath); } catch {}
            activePullIds.delete(transferId);
          });

          res.pipe(writer);
        }
      );

      req.on("error", () => {
        activePullIds.delete(transferId);
      });
    } catch {
      activePullIds.delete(transferId);
    }
  })();
}

function pollPeerOutboxes() {
  for (const peer of Array.from(lanPeers.values())) {
    if (!peer.lanUrl || !peer.lanToken) continue;
    const baseUrl = peer.lanUrl.replace(/\/$/, "");
    try {
      const req = http.get(
        `${baseUrl}/beam-outbox`,
        {
          headers: {
            "X-Beam-Token": peer.lanToken,
            "X-Beam-Device-Id": myIdentity.deviceId || "",
          },
          timeout: 2200,
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            return;
          }
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            try {
              const offers = JSON.parse(Buffer.concat(chunks).toString("utf8")) as OutboxOffer[];
              if (!Array.isArray(offers)) return;
              for (const offer of offers) {
                if (!offer.transferId || activePullIds.has(offer.transferId)) continue;
                activePullIds.add(offer.transferId);
                pullOfferFromPeer(peer, offer);
              }
            } catch {}
          });
        }
      );
      req.on("error", () => {});
      req.on("timeout", () => req.destroy());
    } catch {}
  }
}

app.whenReady().then(() => {
  startLanHttpServer();
  startUdpDiscovery();
  setInterval(pollPeerOutboxes, 2000);
  createMainWindow();

  tray = new Tray(createTrayIcon());
  tray.setToolTip("Beam — Cross-Device Wi-Fi & Cloud Drop");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open Beam", click: () => showMainWindow() },
      { label: "Open Downloads\\Beam", click: () => void shell.openPath(getBeamDownloadsDir()) },
      { type: "separator" },
      {
        label: "Quit Beam",
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ])
  );
  tray.on("click", () => showMainWindow());

  globalShortcut.register("CommandOrControl+Alt+B", () => {
    if (mainWindow?.isVisible()) {
      mainWindow.hide();
    } else {
      showMainWindow();
    }
  });

  ipcMain.handle("desktop:get-lan-info", (event) => {
    if (!isKnownSender(event)) return null;
    return {
      lanUrl: getLanUrl(),
      lanToken,
      downloadsDir: getBeamDownloadsDir(),
    };
  });

  ipcMain.on("desktop:update-identity", (event, identity) => {
    if (!isKnownSender(event) || !identity) return;
    myIdentity = { ...myIdentity, ...identity };
  });

  ipcMain.handle("desktop:open-file", async (event, filePath: string) => {
    if (!isKnownSender(event) || typeof filePath !== "string" || !fs.existsSync(filePath)) {
      return false;
    }
    const err = await shell.openPath(path.resolve(filePath));
    return err === "";
  });

  ipcMain.on("desktop:show-in-folder", (event, filePath: string) => {
    if (!isKnownSender(event) || typeof filePath !== "string") return;
    const resolved = path.resolve(filePath);
    if (fs.existsSync(resolved)) {
      shell.showItemInFolder(resolved);
    } else {
      void shell.openPath(getBeamDownloadsDir());
    }
  });

  ipcMain.handle("desktop:delete-transfer-file", async (event, filePath: string) => {
    if (!isKnownSender(event) || typeof filePath !== "string" || !filePath.trim()) {
      return { ok: false, error: "Invalid path" };
    }
    const resolved = path.resolve(filePath);
    const downloadsBase = path.resolve(getBeamDownloadsDir());
    if (!resolved.startsWith(downloadsBase + path.sep) && resolved !== downloadsBase) {
      return { ok: false, error: "Protected path outside Downloads\\Beam" };
    }
    if (!fs.existsSync(resolved)) {
      return { ok: true };
    }
    try {
      await shell.trashItem(resolved);
      return { ok: true };
    } catch {
      try {
        fs.unlinkSync(resolved);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Delete failed" };
      }
    }
  });

  ipcMain.handle("desktop:pick-files", async (event) => {
    if (!isKnownSender(event) || !mainWindow) return [];
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ["openFile", "multiSelections"],
    });
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle("desktop:host-file", (event, filePath: string) => {
    if (!isKnownSender(event) || typeof filePath !== "string" || !fs.existsSync(filePath)) {
      return null;
    }
    const stat = fs.statSync(filePath);
    const id = crypto.randomUUID();
    const fileName = path.basename(filePath);
    hostedFiles.set(id, { filePath, fileName, fileSize: stat.size });
    return {
      id,
      fileName,
      fileSize: stat.size,
      lanDownloadUrl: `${getLanUrl()}/beam-file/${id}?token=${lanToken}`,
    };
  });

  ipcMain.handle("desktop:send-lan-file", (event, payload) => {
    if (!isKnownSender(event) || !payload?.filePath || !payload?.targetLanUrl) {
      return { ok: false, error: "Invalid request" };
    }
    const { transferId, filePath, targetLanUrl, targetToken, peerId, peerName } = payload;
    if (!fs.existsSync(filePath)) {
      return { ok: false, error: "File not found" };
    }

    const stat = fs.statSync(filePath);
    const fileName = path.basename(filePath);
    const startedAt = Date.now();
    const target = new URL("/beam-upload", targetLanUrl);

    return new Promise((resolve) => {
      let cancelled = false;
      let sent = 0;

      const req = http.request(
        {
          hostname: target.hostname,
          port: target.port || 80,
          path: target.pathname,
          method: "POST",
          headers: {
            "X-Beam-Token": targetToken || "",
            "X-Beam-File-Name": encodeURIComponent(fileName),
            "X-Beam-File-Size": String(stat.size),
            "X-Beam-Sender-Id": myIdentity.deviceId,
            "X-Beam-Sender-Name": encodeURIComponent(myIdentity.name),
            "X-Beam-Room": myIdentity.roomCode,
            "X-Beam-Paired": "1",
            "Content-Length": String(stat.size),
          },
        },
        (res) => {
          activeTransfers.delete(transferId);
          if (cancelled) {
            resolve({ ok: false, error: "Cancelled by user" });
            return;
          }
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            mainWindow?.webContents.send("desktop:transfer-progress", {
              id: transferId,
              fileName,
              fileSize: stat.size,
              mimeType: "application/octet-stream",
              peerId,
              peerName,
              direction: "send",
              transport: "lan-http",
              status: "completed",
              bytesTransferred: stat.size,
              speedBps: 0,
              sourcePath: filePath,
              createdAt: startedAt,
            });
            resolve({ ok: true });
          } else {
            mainWindow?.webContents.send("desktop:transfer-progress", {
              id: transferId,
              fileName,
              fileSize: stat.size,
              mimeType: "application/octet-stream",
              peerId,
              peerName,
              direction: "send",
              transport: "lan-http",
              status: "failed",
              bytesTransferred: sent,
              speedBps: 0,
              sourcePath: filePath,
              error: `Peer returned ${res.statusCode}`,
              createdAt: startedAt,
            });
            resolve({ ok: false, error: `Peer returned ${res.statusCode}` });
          }
        }
      );

      const reader = fs.createReadStream(filePath);
      activeTransfers.set(transferId, () => {
        if (cancelled) return;
        cancelled = true;
        activeTransfers.delete(transferId);
        try { reader.destroy(); } catch {}
        try { req.destroy(); } catch {}
        mainWindow?.webContents.send("desktop:transfer-progress", {
          id: transferId,
          fileName,
          fileSize: stat.size,
          mimeType: "application/octet-stream",
          peerId,
          peerName,
          direction: "send",
          transport: "lan-http",
          status: "failed",
          bytesTransferred: sent,
          speedBps: 0,
          sourcePath: filePath,
          error: "Cancelled by user",
          createdAt: startedAt,
        });
        resolve({ ok: false, error: "Cancelled by user" });
      });

      req.on("error", (err) => {
        activeTransfers.delete(transferId);
        if (cancelled) return;
        mainWindow?.webContents.send("desktop:transfer-progress", {
          id: transferId,
          fileName,
          fileSize: stat.size,
          mimeType: "application/octet-stream",
          peerId,
          peerName,
          direction: "send",
          transport: "lan-http",
          status: "failed",
          bytesTransferred: sent,
          speedBps: 0,
          sourcePath: filePath,
          error: err.message,
          createdAt: startedAt,
        });
        resolve({ ok: false, error: err.message });
      });

      let lastReport = 0;
      reader.on("data", (chunk: Buffer | string) => {
        if (cancelled) return;
        sent += Buffer.byteLength(chunk);
        const now = Date.now();
        if (now - lastReport > 140) {
          lastReport = now;
          const elapsed = Math.max(0.1, (now - startedAt) / 1000);
          mainWindow?.webContents.send("desktop:transfer-progress", {
            id: transferId,
            fileName,
            fileSize: stat.size,
            mimeType: "application/octet-stream",
            peerId,
            peerName,
            direction: "send",
            transport: "lan-http",
            status: "transferring",
            bytesTransferred: sent,
            speedBps: sent / elapsed,
            sourcePath: filePath,
            createdAt: startedAt,
          });
        }
      });

      reader.pipe(req);
    });
  });

  ipcMain.handle("desktop:cancel-transfer", (event, transferId: string) => {
    if (!isKnownSender(event) || typeof transferId !== "string") return false;
    const cancel = activeTransfers.get(transferId);
    if (!cancel) return false;
    cancel();
    return true;
  });

  ipcMain.handle("desktop:get-thumbnail", async (event, filePath: string) => {
    if (!isKnownSender(event) || typeof filePath !== "string" || !fs.existsSync(filePath)) {
      return null;
    }
    const resolved = path.resolve(filePath);
    try {
      const thumb = await nativeImage.createThumbnailFromPath(resolved, { width: 512, height: 512 });
      if (!thumb.isEmpty()) {
        return thumb.toDataURL();
      }
    } catch {}
    try {
      if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(resolved)) {
        const img = nativeImage.createFromPath(resolved);
        if (!img.isEmpty()) {
          return img.resize({ width: 512 }).toDataURL();
        }
      }
    } catch {}
    return null;
  });

  ipcMain.on("desktop:resolve-prompt", (event, payload: { transferId: string; accept: boolean }) => {
    if (!isKnownSender(event) || !payload?.transferId) return;
    const cb = pendingPrompts.get(payload.transferId);
    if (cb) cb(Boolean(payload.accept));
  });

  ipcMain.on("desktop:open-downloads", (event) => {
    if (!isKnownSender(event)) return;
    void shell.openPath(getBeamDownloadsDir());
  });

  ipcMain.on("desktop:minimize", (event) => {
    if (!isKnownSender(event)) return;
    mainWindow?.minimize();
  });

  ipcMain.on("desktop:hide", (event) => {
    if (!isKnownSender(event)) return;
    mainWindow?.hide();
  });
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
});

app.on("before-quit", () => {
  isQuitting = true;
});
