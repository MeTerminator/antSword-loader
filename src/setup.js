'use strict';

(() => {
  const api = window.loaderSetup;
  const $ = (id) => document.getElementById(id);

  const chooseBtn = $('choose');
  const installBtn = $('install');
  const docsBtn = $('docs');
  const quitBtn = $('quit');
  const launchBtn = $('launch-existing');
  const statusEl = $('status');
  const progressEl = $('progress');
  const progressBar = $('progress-bar');
  const existingEl = $('existing');
  const existingPath = $('existing-path');

  let busy = false;

  function setBusy(value) {
    busy = value;
    for (const btn of [chooseBtn, installBtn, launchBtn]) {
      if (btn) btn.disabled = value;
    }
  }

  function setStatus(message, type = '') {
    statusEl.textContent = message || '';
    statusEl.className = `status ${type}`.trim();
  }

  function setProgress(percent) {
    if (percent === null || percent === undefined) {
      progressEl.classList.remove('hidden');
      progressBar.style.width = '100%';
      progressBar.style.opacity = '0.5';
      return;
    }
    progressEl.classList.remove('hidden');
    progressBar.style.opacity = '1';
    progressBar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  }

  api.onProgress((payload) => {
    if (!payload) return;
    if (payload.phase === 'warn') {
      setStatus(payload.message || '', 'warn');
      return;
    }
    if (payload.message) {
      setStatus(payload.message);
    }
    if (payload.phase === 'download' || payload.phase === 'extract') {
      setProgress(payload.percent);
    }
    if (payload.phase === 'done') {
      setProgress(100);
    }
  });

  function handleResult(result) {
    if (!result) return;
    if (result.canceled) {
      setBusy(false);
      return;
    }
    if (!result.ok) {
      setBusy(false);
      setStatus(`操作失败: ${result.error || '未知错误'}`, 'err');
      return;
    }
    setProgress(100);
    setStatus(`设置成功，正在重新启动以加载 AntSword...\n${result.workdir}`, 'ok');
    // Main process relaunches itself shortly; keep controls disabled.
  }

  chooseBtn.addEventListener('click', async () => {
    if (busy) return;
    setBusy(true);
    setStatus('请选择 AntSword 源码/工作目录...');
    try {
      const result = await api.chooseWorkdir();
      handleResult(result);
    } catch (err) {
      setBusy(false);
      setStatus(`操作失败: ${err.message || err}`, 'err');
    }
  });

  installBtn.addEventListener('click', async () => {
    if (busy) return;
    setBusy(true);
    setStatus('请选择安装目录...');
    try {
      const result = await api.autoInstall();
      handleResult(result);
    } catch (err) {
      setBusy(false);
      setStatus(`操作失败: ${err.message || err}`, 'err');
    }
  });

  launchBtn.addEventListener('click', async () => {
    if (busy) return;
    setBusy(true);
    setStatus('正在启动 AntSword...');
    try {
      const result = await api.launchConfigured();
      handleResult(result);
    } catch (err) {
      setBusy(false);
      setStatus(`操作失败: ${err.message || err}`, 'err');
    }
  });

  docsBtn.addEventListener('click', () => api.openDocs());
  quitBtn.addEventListener('click', () => api.quit());
  $('github-link').addEventListener('click', (event) => {
    event.preventDefault();
    api.openDocs();
  });

  (async () => {
    try {
      const state = await api.getState();
      $('arch').textContent = `${state.platform} · ${state.arch} · Electron ${state.electron}`;
      $('version-info').textContent = `AntSword-Loader v${state.loaderVersion}`;
      if (state.configuredWorkdir) {
        existingEl.classList.remove('hidden');
        existingPath.textContent = state.configuredWorkdir;
        if (!state.configuredValid) {
          launchBtn.disabled = true;
          setStatus('已保存的工作目录不可用，请重新选择或下载源码。', 'warn');
        }
      }
    } catch (err) {
      setStatus(`初始化失败: ${err.message || err}`, 'err');
    }
  })();
})();
