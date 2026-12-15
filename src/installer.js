'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { once } = require('events');
const extract = require('extract-zip');

const ANT_SWORD_ZIP_URL = 'https://github.com/AntSwordProject/AntSword/archive/refs/heads/master.zip';

function readPackageJson(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  } catch (_) {
    return null;
  }
}

function isAntSwordDir(dir) {
  if (!dir) return false;
  const pkg = readPackageJson(dir);
  return Boolean(
    pkg &&
    typeof pkg.name === 'string' &&
    pkg.name.toLowerCase() === 'antsword' &&
    fs.existsSync(path.join(dir, 'app.js'))
  );
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return [];
  }
}

/**
 * Accepts either the AntSword source directory itself, a directory containing
 * the extracted "antSword-master" folder, or a directory with one AntSword
 * child folder.
 */
function resolveAntSwordWorkdir(dir) {
  if (!dir || typeof dir !== 'string') return null;
  const resolved = path.resolve(dir);
  if (isAntSwordDir(resolved)) return resolved;

  const children = safeReaddir(resolved).filter((entry) => entry.isDirectory());
  // Accept the conventional GitHub archive folder or a folder named AntSword.
  for (const entry of children) {
    if (!/^antsword(-master)?$/i.test(entry.name)) continue;
    const candidate = path.join(resolved, entry.name);
    if (isAntSwordDir(candidate)) return candidate;
  }
  return null;
}

async function downloadFile(url, dest, onProgress) {
  const response = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'AntSword-Loader' }
  });
  if (!response.ok || !response.body) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`);
  }
  const total = Number(response.headers.get('content-length')) || 0;
  const reader = response.body.getReader();
  const file = fs.createWriteStream(dest);
  let received = 0;
  let lastPercent = -1;
  let lastReport = 0;

  const report = (percent) => {
    const now = Date.now();
    if (percent !== lastPercent || now - lastReport >= 250) {
      lastPercent = percent;
      lastReport = now;
      if (onProgress) onProgress({ received, total, percent });
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      received += value.length;
      if (!file.write(Buffer.from(value))) {
        await once(file, 'drain');
      }
      const percent = total ? Math.min(100, Math.floor((received / total) * 100)) : null;
      report(percent);
    }
    await new Promise((resolve, reject) => {
      file.end((err) => (err ? reject(err) : resolve()));
    });
  } catch (err) {
    file.destroy();
    fs.rmSync(dest, { force: true });
    throw err;
  }
  if (onProgress) onProgress({ received, total, percent: 100 });
}

async function downloadAndInstallAntSword(targetDir, onProgress) {
  const target = path.resolve(targetDir);
  fs.mkdirSync(target, { recursive: true });

  const existing = resolveAntSwordWorkdir(target);
  if (existing) return existing;

  const notify = (payload) => {
    if (onProgress) onProgress(payload);
  };

  const zipPath = path.join(
    os.tmpdir(),
    `antsword-loader-${process.pid}-${Date.now()}.zip`
  );

  try {
    notify({ phase: 'download', percent: 0, message: '开始下载 AntSword 源码...' });
    await downloadFile(ANT_SWORD_ZIP_URL, zipPath, (info) => {
      notify({
        phase: 'download',
        percent: info.percent === null ? null : info.percent,
        message: `正在下载 AntSword 源码... ${info.received} B`
      });
    });

    notify({ phase: 'extract', percent: 100, message: '下载完成，正在解压...' });
    await extract(zipPath, { dir: target });
  } finally {
    fs.rmSync(zipPath, { force: true });
  }

  const resolved = resolveAntSwordWorkdir(target);
  if (!resolved) {
    throw new Error('解压完成，但未在目标目录中找到 AntSword 源码');
  }
  notify({ phase: 'done', percent: 100, message: '源码安装完成' });
  return resolved;
}

module.exports = {
  ANT_SWORD_ZIP_URL,
  readPackageJson,
  isAntSwordDir,
  resolveAntSwordWorkdir,
  downloadFile,
  downloadAndInstallAntSword
};
