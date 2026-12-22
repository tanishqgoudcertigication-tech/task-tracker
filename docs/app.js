(() => {
  const REPO = 'tanishqgoudcertigication-tech/task-tracker';
  const ALLOWED_PREFIX = `https://github.com/${REPO}/releases/`;

  const state = {
    format: 'exe',
    version: 'v0.1.1',
    exe: {
      url: `${ALLOWED_PREFIX}download/v0.1.1/Task.Tracker_0.1.1_x64-setup.exe`,
      name: 'Task.Tracker_0.1.1_x64-setup.exe',
      size: '5.73 MiB',
      note: 'Recommended for most users',
      sha: 'dac027f44a28d18d23a34d821692242973a11f7314d4019a6002f829944d644a',
    },
    msi: {
      url: `${ALLOWED_PREFIX}download/v0.1.1/Task.Tracker_0.1.1_x64_en-US.msi`,
      name: 'Task.Tracker_0.1.1_x64_en-US.msi',
      size: '7.63 MiB',
      note: 'Managed IT / Group Policy',
      sha: 'f8eadb4cff489277e516c228482588aa7a83085fdbc421b4700ede0699e73365',
    },
  };

  function formatMiB(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  }

  function renderInstaller() {
    const entry = state[state.format];
    const btn = document.getElementById('primaryDownloadBtn');
    const label = document.getElementById('downloadBtnLabel');
    const size = document.getElementById('installerSize');
    const note = document.getElementById('installerNote');
    const tabsWrap = document.querySelector('.installer-tabs');
    const verifyCmd = document.getElementById('psVerifyCmd');

    if (tabsWrap) tabsWrap.dataset.active = state.format;
    if (btn && entry.url.startsWith(ALLOWED_PREFIX)) btn.href = entry.url;
    if (label) {
      label.textContent =
        state.format === 'exe'
          ? 'Download for Windows (.exe)'
          : 'Download for Windows (.msi)';
    }
    if (size) size.textContent = entry.size;
    if (note) note.textContent = entry.note;
    if (verifyCmd) {
      verifyCmd.textContent = `Get-FileHash "${entry.name}" -Algorithm SHA256`;
    }
  }

  // Installer format tabs
  document.querySelectorAll('.installer-tabs .tab-btn').forEach((tab) => {
    tab.addEventListener('click', () => {
      const fmt = tab.dataset.format;
      if (fmt !== 'exe' && fmt !== 'msi') return;
      state.format = fmt;
      document.querySelectorAll('.installer-tabs .tab-btn').forEach((el) => {
        const active = el === tab;
        el.classList.toggle('active', active);
        el.setAttribute('aria-selected', String(active));
      });
      renderInstaller();
    });
  });

  // Preview window tabs
  document.querySelectorAll('.preview-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const view = tab.dataset.view;
      document.querySelectorAll('.preview-tab').forEach((el) => {
        const active = el === tab;
        el.classList.toggle('active', active);
        el.setAttribute('aria-selected', String(active));
      });
      document.querySelectorAll('.preview-pane').forEach((pane) => {
        pane.classList.toggle('active', pane.dataset.pane === view);
      });
    });
  });

  // FAQ accordion
  document.querySelectorAll('.faq-trigger').forEach((trigger) => {
    trigger.addEventListener('click', () => {
      const item = trigger.closest('.faq-item');
      if (!item) return;
      const open = item.classList.toggle('open');
      trigger.setAttribute('aria-expanded', String(open));
    });
  });

  // Copy buttons
  document.querySelectorAll('.copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const targetId = btn.dataset.copyTarget;
      const el = targetId ? document.getElementById(targetId) : null;
      if (!el) return;
      const original = btn.textContent;
      try {
        await navigator.clipboard.writeText(el.textContent.trim());
        btn.textContent = 'Copied';
      } catch {
        btn.textContent = 'Select & copy';
      }
      setTimeout(() => {
        btn.textContent = original;
      }, 1600);
    });
  });

  // Theme toggle (dark default, respects saved preference)
  const root = document.documentElement;
  try {
    const saved = localStorage.getItem('tt-pages-theme');
    if (saved === 'light' || saved === 'dark') {
      root.dataset.theme = saved;
    } else if (window.matchMedia('(prefers-color-scheme: light)').matches) {
      root.dataset.theme = 'light';
    }
  } catch {
    // Ignore storage errors
  }

  const themeBtn = document.getElementById('themeToggle');
  themeBtn?.addEventListener('click', () => {
    const next = root.dataset.theme === 'light' ? 'dark' : 'light';
    root.dataset.theme = next;
    try {
      localStorage.setItem('tt-pages-theme', next);
    } catch {
      // Ignore storage errors
    }
  });

  // Scroll-reveal observer
  const reveals = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('in-view');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.14 }
    );
    reveals.forEach((el) => io.observe(el));
  } else {
    reveals.forEach((el) => el.classList.add('in-view'));
  }

  // Hydrate latest release metadata from GitHub Releases API (safe fallback if offline/rate-limited)
  async function loadLatestRelease() {
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!res.ok) return;
      const data = await res.json();
      if (typeof data.tag_name !== 'string') return;

      const versionBadge = document.getElementById('releaseVersionBadge');
      const releaseDateText = document.getElementById('releaseDateText');
      const releasePageLink = document.getElementById('releasePageLink');

      if (versionBadge) versionBadge.textContent = data.tag_name;
      if (releasePageLink && typeof data.html_url === 'string' && data.html_url.startsWith(ALLOWED_PREFIX)) {
        releasePageLink.href = data.html_url;
      }
      if (releaseDateText && data.published_at) {
        const dt = new Date(data.published_at);
        if (!Number.isNaN(dt.getTime())) {
          releaseDateText.textContent = `Released ${dt.toLocaleDateString(undefined, {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          })}`;
        }
      }

      const assets = Array.isArray(data.assets) ? data.assets : [];
      const exeAsset = assets.find((a) => typeof a.name === 'string' && a.name.endsWith('.exe'));
      const msiAsset = assets.find((a) => typeof a.name === 'string' && a.name.endsWith('.msi'));

      if (exeAsset && typeof exeAsset.browser_download_url === 'string' && exeAsset.browser_download_url.startsWith(ALLOWED_PREFIX)) {
        state.exe.url = exeAsset.browser_download_url;
        state.exe.name = exeAsset.name;
        state.exe.size = formatMiB(exeAsset.size) || state.exe.size;
        if (typeof exeAsset.digest === 'string' && exeAsset.digest.startsWith('sha256:')) {
          const sha = exeAsset.digest.slice(7);
          state.exe.sha = sha;
          const el = document.getElementById('shaExe');
          if (el) el.textContent = sha;
        }
      }

      if (msiAsset && typeof msiAsset.browser_download_url === 'string' && msiAsset.browser_download_url.startsWith(ALLOWED_PREFIX)) {
        state.msi.url = msiAsset.browser_download_url;
        state.msi.name = msiAsset.name;
        state.msi.size = formatMiB(msiAsset.size) || state.msi.size;
        if (typeof msiAsset.digest === 'string' && msiAsset.digest.startsWith('sha256:')) {
          const sha = msiAsset.digest.slice(7);
          state.msi.sha = sha;
          const el = document.getElementById('shaMsi');
          if (el) el.textContent = sha;
        }
      }

      renderInstaller();
    } catch {
      // Keep verified v0.1.1 fallback links
    }
  }

  renderInstaller();
  void loadLatestRelease();
})();
