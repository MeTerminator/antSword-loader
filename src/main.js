'use strict';

const electron = require('electron');
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = electron;
const fs = require('fs');
const path = require('path');

const { installAntSwordCompat } = require('./compat-main');
const {
  readPackageJson,
  resolveAntSwordWorkdir,
  downloadAndInstallAntSword
} = require('./installer');

const LOADER_VERSION = '4.0.4';
const LOADER_NAME = 'AntSword-Loader';
const DOC_URL = 'https://doc.u0u.us/zh-hans/getting_started/get_antsword.html';
const SOURCE_URL = 'https://github.com/AntSwordProject/AntSword';

// Config lives in loader-specific directory and is independent of the app name
// that gets set when AntSword itself is launched.
const CONFIG_DIR = path.join(app.getPath('appData'), LOADER_NAME);
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

let setupWindow = null;
let relaunchScheduled = false;

function loadConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function saveConfig(config) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
}

function parseWorkdirArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--workdir' || arg === '--load') {
      return argv[i + 1] || null;
    }
    if (arg.startsWith('--workdir=')) return arg.slice('--workdir='.length);
    if (arg.startsWith('--load=')) return arg.slice('--load='.length);
  }
  return null;
}

function hasSetupFlag(argv) {
  return argv.includes('--setup') || argv.includes('--reset');
}

function relaunchArgs() {
  const src = process.argv.slice(1);
  const out = [];
  for (let i = 0; i < src.length; i++) {
    const arg = src[i];
    if (arg === '--workdir' || arg === '--load') {
      i++;
      continue;
    }
    if (
      arg.startsWith('--workdir=') ||
      arg.startsWith('--load=') ||
      arg === '--setup' ||
      arg === '--reset'
    ) {
      continue;
    }
    out.push(arg);
  }
  return out;
}

function scheduleRelaunch() {
  if (relaunchScheduled) return;
  relaunchScheduled = true;
  setTimeout(() => {
    app.relaunch({ args: relaunchArgs() });
    app.exit(0);
  }, 1200);
}

function startAntSword(workdir) {
  process.env.AS_WORKDIR = workdir;
  process.env.AS_LOADER_VER = LOADER_VERSION;

  const pkg = readPackageJson(workdir) || {};
  app.setVersion(pkg.version || '2.1.16');
  app.setName(pkg.productName || pkg.name || 'antsword');
  app.setPath('userData', path.join(app.getPath('appData'), app.getName()));
  app.setPath('userCache', path.join(app.getPath('cache'), app.getName()));
  app.setAppPath(workdir);

  installAntSwordCompat({
    electron,
    workdir,
    preloadPath: path.join(__dirname, 'preload-antsword.js')
  });

  try {
    require(path.join(workdir, 'app.js'));
  } catch (err) {
    console.error('[antSword-loader] failed to start AntSword:', err);
    const showError = () => {
      dialog.showErrorBox(
        'AntSword 启动失败 / Failed to start AntSword',
        `工作目录: ${workdir}\n\n${err && err.stack ? err.stack : String(err)}`
      );
      app.exit(1);
    };
    if (app.isReady()) showError();
    else app.whenReady().then(showError);
  }
}

function setupMenu() {
  const template = [];
  if (process.platform === 'darwin') {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    });
  }
  template.push({
    label: 'Help',
    role: 'help',
    submenu: [
      {
        label: 'Documentation',
        click: () => shell.openExternal(DOC_URL)
      },
      {
        label: 'GitHub',
        click: () => shell.openExternal(SOURCE_URL)
      }
    ]
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function startSetup(invalidConfiguredDir) {
  app.whenReady().then(() => {
    setupMenu();

    setupWindow = new BrowserWindow({
      width: 780,
      height: 520,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      show: false,
      backgroundColor: '#ffffff',
      title: 'AntSword::Loader',
      webPreferences: {
        preload: path.join(__dirname, 'setup-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    setupWindow.once('ready-to-show', () => setupWindow.show());
    setupWindow.on('closed', () => {
      setupWindow = null;
    });
    setupWindow.loadFile(path.join(__dirname, 'setup.html'));

    if (invalidConfiguredDir) {
      setupWindow.webContents.once('did-finish-load', () => {
        if (!setupWindow || setupWindow.isDestroyed()) return;
        setupWindow.webContents.send('setup:progress', {
          phase: 'warn',
          message: `之前保存的工作目录已失效: ${invalidConfiguredDir}`
        });
      });
    }
  });
}

function sendSetupProgress(payload) {
  if (!setupWindow || setupWindow.isDestroyed()) return;
  setupWindow.webContents.send('setup:progress', payload);
}

async function installInto(targetDir) {
  const installed = await downloadAndInstallAntSword(targetDir, (payload) => {
    sendSetupProgress(payload);
  });
  return finishSetup(installed);
}

function finishSetup(workdir) {
  saveConfig({ workdir });
  scheduleRelaunch();
  return { ok: true, workdir };
}

function registerSetupIpc() {
  ipcMain.handle('setup:state', async () => {
    const config = loadConfig();
    const configured = config.workdir || null;
    const resolved = resolveAntSwordWorkdir(configured);
    return {
      configuredWorkdir: configured,
      configuredValid: Boolean(resolved),
      resolvedWorkdir: resolved,
      loaderVersion: LOADER_VERSION,
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron
    };
  });

  ipcMain.handle('setup:choose-workdir', async () => {
    if (!setupWindow) return { canceled: true };
    for (;;) {
      const res = await dialog.showOpenDialog(setupWindow, {
        title: '选择 AntSword 源码/工作目录',
        properties: ['openDirectory', 'createDirectory']
      });
      if (res.canceled || res.filePaths.length === 0) {
        return { canceled: true };
      }
      const selected = res.filePaths[0];
      const valid = resolveAntSwordWorkdir(selected);
      if (valid) {
        return finishSetup(valid);
      }
      const choice = await dialog.showMessageBox(setupWindow, {
        type: 'question',
        buttons: ['下载并安装到此目录', '重新选择', '取消'],
        defaultId: 0,
        cancelId: 2,
        message: '该目录不是 AntSword 源码目录',
        detail: `是否下载最新 AntSword 源码并安装到：\n${selected}`
      });
      if (choice.response === 0) {
        try {
          return await installInto(selected);
        } catch (err) {
          return { ok: false, error: err && err.message ? err.message : String(err) };
        }
      }
      if (choice.response === 2) {
        return { canceled: true };
      }
    }
  });

  ipcMain.handle('setup:auto-install', async () => {
    if (!setupWindow) return { canceled: true };
    const res = await dialog.showOpenDialog(setupWindow, {
      title: '选择安装目录',
      properties: ['openDirectory', 'createDirectory']
    });
    if (res.canceled || res.filePaths.length === 0) {
      return { canceled: true };
    }
    try {
      return await installInto(res.filePaths[0]);
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });

  ipcMain.handle('setup:launch-configured', async () => {
    const config = loadConfig();
    const valid = resolveAntSwordWorkdir(config.workdir);
    if (!valid) {
      return { ok: false, error: '没有可用的已配置目录' };
    }
    saveConfig({ workdir: valid });
    scheduleRelaunch();
    return { ok: true, workdir: valid };
  });

  ipcMain.handle('setup:open-docs', async () => {
    await shell.openExternal(DOC_URL);
    return true;
  });

  ipcMain.handle('setup:quit', async () => {
    app.quit();
    return true;
  });
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------
const argv = process.argv.slice(1);
const cliWorkdir = parseWorkdirArg(argv);
const forceSetup = hasSetupFlag(argv);
const configuredWorkdir = cliWorkdir || process.env.ANTSWORD_WORKDIR || loadConfig().workdir || null;
const resolvedWorkdir = resolveAntSwordWorkdir(configuredWorkdir);

if (resolvedWorkdir && !forceSetup) {
  startAntSword(resolvedWorkdir);
} else if (cliWorkdir && !resolvedWorkdir && !forceSetup) {
  app.whenReady().then(() => {
    dialog.showErrorBox(
      'AntSword 目录无效 / Invalid workdir',
      `不是有效的 AntSword 源码目录（需要包含 package.json 与 app.js）：\n${cliWorkdir}`
    );
    app.exit(1);
  });
} else {
  registerSetupIpc();
  const invalid = configuredWorkdir && !resolvedWorkdir ? configuredWorkdir : null;
  startSetup(invalid);
}
