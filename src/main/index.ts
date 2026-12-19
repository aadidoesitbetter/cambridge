import fs from 'node:fs';
import { CameraHost } from './camera-host';
import { hostname } from 'node:os';
import { shell, app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, dialog, IpcMainEvent, IpcMainInvokeEvent, powerMonitor } from 'electron';
import path from 'path';
import { pathToFileURL } from 'url';
import { CONFIG } from '../shared/config';
import { CAManager } from './ca';
import { NetworkWatcher } from './network';
import { PairingManager } from './pairing';
import { CamBridgeServer } from './server';

// Optional CPU decode avoids GPU readback on some Windows drivers.
const performanceLaunch = process.argv.includes('--performance');
if (performanceLaunch || process.argv.includes('--software-decode')) app.commandLine.appendSwitch('disable-accelerated-video-decode');

// Chromium switches to defend against occlusion and background throttling (Section 11)
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,WebRtcHideLocalIpsWithMdns');

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
const prefsPath = path.join(app.getPath('userData'), 'preferences.json');
const prefs = { reconnect: true, closeToTray: true, minimizeToTray: false };
try {
  const saved = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
  for (const key of Object.keys(prefs) as (keyof typeof prefs)[]) {
    if (typeof saved[key] === 'boolean') prefs[key] = saved[key];
  }
} catch { /* New installation or unreadable settings use defaults. */ }

const caManager = new CAManager(app.getPath('userData'));
const pairingManager = new PairingManager();
const networkWatcher = new NetworkWatcher(CONFIG.networkPollMs);

const staticPhoneDir = path.join(__dirname, '../phone');
const server = new CamBridgeServer({
  httpPort: CONFIG.httpPort,
  httpsPort: CONFIG.httpsPort,
  caManager,
  pairingManager,
  deviceFile: path.join(app.getPath('userData'), 'devices.json'),
  staticPhoneDir
});

function trustedRenderer(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const contents = mainWindow?.webContents;
  return !!contents && !contents.isDestroyed() && event.sender === contents
    && event.senderFrame === contents.mainFrame
    && event.senderFrame.url === pathToFileURL(path.join(__dirname, '../renderer/index.html')).href;
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    show: !process.argv.includes('--hidden'),
    width: 1100,
    height: 800,
    minWidth: 780,
    minHeight: 580,
    title: 'Cambridge',
    backgroundColor: '#0a0a0c',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false // Crucial: never throttle receiver when minimized/occluded
    }
  });

  win.loadFile(path.join(__dirname, '../renderer/index.html'));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  win.on('minimize', () => { if (prefs.minimizeToTray) win.hide(); });
  win.on('close', (event) => {
    if (!isQuitting && !prefs.closeToTray) { isQuitting = true; app.quit(); return; }
    if (!isQuitting) {
      event.preventDefault();
      win.hide(); // Minimize to tray
    }
  });

  return win;
}

function createTray(): Tray {
  // Premultiplied BGRA on Windows.
  const pixels = Buffer.alloc(32 * 32 * 4);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    if (Math.hypot(x - 15.5, y - 15.5) > 15.5) continue;
    const camera = (x >= 6 && x <= 19 && y >= 10 && y <= 21) ||
      (x >= 21 && x <= 25 && Math.abs(y - 15.5) < x - 18);
    pixels.writeUInt32LE(camera ? 0xffffffff : 0xff0059b5, 4 * (y * 32 + x));
  }
  const icon = nativeImage.createFromBitmap(pixels, { width: 32, height: 32 });
  const t = new Tray(icon);
  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Show Cambridge',
      click: () => {
        if (mainWindow) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Quit Cambridge',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);

  t.setToolTip('Cambridge - iPhone Virtual Webcam');
  t.setContextMenu(contextMenu);
  t.on('double-click', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
      mainWindow.focus();
    }
  });

  return t;
}

app.whenReady().then(async () => {
  const login = { name: 'Cambridge', path: process.execPath, args: app.isPackaged ? [] : [app.getAppPath()] };
  if (server.radar) server.radar.reconnect = prefs.reconnect;
  ipcMain.handle('preferences', (event, key, value) => {
    if (!trustedRenderer(event)) throw new Error('Untrusted renderer');
    if (key !== undefined) {
      if (typeof value !== 'boolean') throw new Error('Invalid preference');
      if (key === 'startup') {
        app.setLoginItemSettings({ ...login, openAtLogin: value });
      } else if (key === 'reconnect' || key === 'closeToTray' || key === 'minimizeToTray') {
        const updated = { ...prefs, [key]: value };
        fs.writeFileSync(prefsPath + '.tmp', JSON.stringify(updated));
        fs.renameSync(prefsPath + '.tmp', prefsPath);
        Object.assign(prefs, updated);
        if (server.radar) server.radar.reconnect = prefs.reconnect;
      } else throw new Error('Invalid preference');
    }
    return { ...prefs, startup: app.getLoginItemSettings(login).openAtLogin };
  });
  const initialIps = networkWatcher.getAllExternalIps();
  server.linkFor = address => networkWatcher.getInterfaces().find(i => i.address === address)?.mode;
  await server.start(initialIps);
  ipcMain.handle('open-hotspot', async event => {
    if (!trustedRenderer(event) || process.platform !== 'win32') throw new Error('Unavailable');
    await shell.openExternal('ms-settings:network-mobilehotspot');
  });

  mainWindow = createMainWindow();
  tray = createTray();

  // Register direct IPC signaling bridge between server and receiver window
  server.setReceiverIpcSender((msg) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('signaling-from-server', msg);
    }
  });

  ipcMain.on('signaling-to-server', (_event, msg) => {
    if (!trustedRenderer(_event)) return;
    server.handleReceiverIpcMessage(msg);
  });

  const refreshAdapters = () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('network-change', {
      interfaces: networkWatcher.getInterfaces(), best: networkWatcher.getBestInterface(), token: pairingManager.getToken()
    });
  };
  networkWatcher.on('identified', refreshAdapters);
  void networkWatcher.identify().then(refreshAdapters);

  networkWatcher.on('change', ({ interfaces, best, ips }) => {
    server.updateCertificates(ips);
    // The peer handles ICE failure. An unrelated adapter change should leave live capture running.
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('network-change', {
        interfaces,
        best,
        token: pairingManager.getToken()
      });
    }
  });

  server.on('sender-state', (data) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('sender-state', data);
    }
  });

  server.on('phone-telemetry', (data) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('phone-telemetry', data);
    }
  });

  let metricsAt = 0;
  let metrics = { cpuPercent: 0, workingSetMiB: 0 };
  ipcMain.handle('get-system-metrics', event => {
    if (!trustedRenderer(event)) throw new Error('Untrusted IPC sender');
    if (Date.now() - metricsAt >= 2000) {
      const processes = app.getAppMetrics();
      metrics = {
        cpuPercent: processes.reduce((sum, process) => sum + process.cpu.percentCPUUsage, 0),
        workingSetMiB: processes.reduce((sum, process) => sum + process.memory.workingSetSize, 0) / 1024
      };
      metricsAt = Date.now();
    }
    return metrics;
  });
  // IPC Handlers
  const camera = new CameraHost();
  app.on('before-quit', () => camera.stop());
  ipcMain.on('stop-camera', (event, id) => {
    if (trustedRenderer(event) && Number.isInteger(id)) camera.stop(id);
  });
  ipcMain.handle('camera-frame', (event, id, bytes) => {
    if (!trustedRenderer(event)) throw new Error('Untrusted renderer');
    return camera.frame(id, bytes);
  });
  mainWindow.webContents.on('render-process-gone', () => camera.stop());
  mainWindow.webContents.on('did-start-navigation', (_event, _url, inPlace, isMainFrame) => {
    if (isMainFrame && !inPlace) camera.stop();
  });
  ipcMain.handle('start-camera', event => {
    if (!trustedRenderer(event)) throw new Error('Untrusted renderer');
    return camera.start(path.join(__dirname, '../../artifacts/mf/CambridgeCamera.exe'),
      !!process.env.CAMBRIDGE_SMOKE_DIRECTORY && !process.env.CAMBRIDGE_SYSTEM_TEST && process.argv.includes('--hidden'));
  });
  ipcMain.handle('radar', (event, action, id) => {
    if (!trustedRenderer(event) || !server.radar) throw new Error('Unavailable');
    if (action !== 'list') server.radar.action(action, id);
    return { ...server.radar.list(), host: hostname().toLowerCase() + '.local' };
  });
  ipcMain.handle('get-initial-state', event => {
    if (!trustedRenderer(event)) throw new Error('Untrusted IPC sender');
    return {
      token: pairingManager.getToken(),
      interfaces: networkWatcher.getInterfaces(),
      best: networkWatcher.getBestInterface(),
      performanceLaunch,
      ports: { http: CONFIG.httpPort, https: CONFIG.httpsPort }
    };
  });

  ipcMain.handle('regenerate-token', event => {
    if (!trustedRenderer(event)) throw new Error('Untrusted IPC sender');
    const newToken = pairingManager.regenerateToken();
    return { token: newToken };
  });

  powerMonitor.on('resume', () => server.resume());
  networkWatcher.start(initialIps);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow();
    } else if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
    }
  });
}).catch(error => {
  dialog.showErrorBox('Cambridge could not start', error instanceof Error ? error.message : 'Unexpected startup failure.');
  app.quit();
});

server.on('server-error', (error: Error) => {
  dialog.showErrorBox('Cambridge network error', error.message);
  app.quit();
});

app.on('before-quit', () => {
  isQuitting = true;
  networkWatcher.stop();
  void server.stop();
});

app.on('window-all-closed', () => {
  // Stay open in system tray on Windows
});

