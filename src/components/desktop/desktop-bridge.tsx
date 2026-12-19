'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import {
  checkForDesktopUpdates,
  isSafeInternalRoute,
  isTauriDesktop,
  openExternalUrl,
  relaunchDesktopApp,
  type DesktopUpdateHandle,
} from '@/lib/desktop';

type UpdateDialogState =
  | { phase: 'idle' }
  | { phase: 'checking' }
  | { phase: 'up-to-date' }
  | { phase: 'available'; update: DesktopUpdateHandle }
  | { phase: 'downloading'; update: DesktopUpdateHandle; percent: number | null }
  | { phase: 'ready'; version: string }
  | { phase: 'error'; message: string };

/**
 * Headless Tauri 2 desktop integration mounted in RootLayout.
 * Renders nothing on standard web browsers and during SSR.
 */
export function DesktopBridge() {
  const router = useRouter();
  const [updateState, setUpdateState] = useState<UpdateDialogState>({
    phase: 'idle',
  });

  useEffect(() => {
    if (!isTauriDesktop()) return;

    const unlisteners: Array<() => void> = [];
    let active = true;

    async function runUpdateCheck(manual: boolean) {
      if (manual) setUpdateState({ phase: 'checking' });
      const { update, error } = await checkForDesktopUpdates();
      if (!active) return;

      if (error) {
        if (manual) {
          setUpdateState({ phase: 'error', message: error });
        }
        return;
      }

      if (update) {
        setUpdateState({ phase: 'available', update });
      } else if (manual) {
        setUpdateState({ phase: 'up-to-date' });
      }
    }

    async function wireEvents() {
      const { listen } = await import('@tauri-apps/api/event');

      const unNav = await listen<string>('desktop://navigate', (event) => {
        if (typeof event.payload === 'string' && isSafeInternalRoute(event.payload)) {
          router.push(event.payload);
        }
      });
      unlisteners.push(unNav);

      const unCheck = await listen('desktop://check-updates', () => {
        void runUpdateCheck(true);
      });
      unlisteners.push(unCheck);
    }

    const handleManualTrigger = () => {
      void runUpdateCheck(true);
    };

    // Route external target="_blank" anchor clicks through the OS browser cleanly
    const handleDocumentClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute('href') || '';
      if (!/^https?:\/\//i.test(href)) return;
      try {
        const parsed = new URL(href);
        if (parsed.origin !== window.location.origin || anchor.target === '_blank') {
          e.preventDefault();
          void openExternalUrl(parsed.toString());
        }
      } catch {
        // Ignore malformed URLs
      }
    };

    window.addEventListener('tt-desktop-check-updates', handleManualTrigger);
    document.addEventListener('click', handleDocumentClick, true);
    void wireEvents();

    return () => {
      active = false;
      window.removeEventListener('tt-desktop-check-updates', handleManualTrigger);
      document.removeEventListener('click', handleDocumentClick, true);
      for (const unlisten of unlisteners) {
        try {
          unlisten();
        } catch {
          // Ignore teardown errors
        }
      }
    };
  }, [router]);

  const handleInstallUpdate = async () => {
    if (updateState.phase !== 'available') return;
    const { update } = updateState;
    setUpdateState({ phase: 'downloading', update, percent: 0 });
    try {
      await update.downloadAndInstall((downloaded, total) => {
        const percent =
          total && total > 0
            ? Math.min(100, Math.round((downloaded / total) * 100))
            : null;
        setUpdateState({ phase: 'downloading', update, percent });
      });
      setUpdateState({ phase: 'ready', version: update.version });
    } catch (err: unknown) {
      setUpdateState({
        phase: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Update download or installation failed.',
      });
    }
  };

  if (updateState.phase === 'idle') return null;

  return (
    <Modal
      isOpen
      onClose={() => {
        if (updateState.phase !== 'downloading') {
          setUpdateState({ phase: 'idle' });
        }
      }}
      eyebrow="DESKTOP UPDATES"
      title={
        updateState.phase === 'available'
          ? `Update v${updateState.update.version} available`
          : updateState.phase === 'downloading'
            ? 'Downloading update…'
            : updateState.phase === 'ready'
              ? 'Update installed'
              : updateState.phase === 'up-to-date'
                ? 'You are up to date'
                : updateState.phase === 'error'
                  ? 'Update check failed'
                  : 'Checking for updates…'
      }
      maxWidth="max-w-md"
    >
      <div className="space-y-4">
        {updateState.phase === 'checking' && (
          <p className="text-xs text-[var(--tt-text-muted)]">
            Contacting the Task Tracker update server…
          </p>
        )}

        {updateState.phase === 'up-to-date' && (
          <>
            <p className="text-xs text-[var(--tt-text-muted)]">
              Task Tracker Desktop is running the latest signed release.
            </p>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setUpdateState({ phase: 'idle' })}
              >
                Close
              </Button>
            </div>
          </>
        )}

        {updateState.phase === 'available' && (
          <>
            <p className="text-xs text-[var(--tt-text-muted)]">
              Installed version: {updateState.update.currentVersion} → New
              version: {updateState.update.version}
            </p>
            {updateState.update.body && (
              <p className="text-xs text-[var(--tt-text)] bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] rounded-xl p-3 whitespace-pre-wrap max-h-40 overflow-y-auto">
                {updateState.update.body}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setUpdateState({ phase: 'idle' })}
              >
                Later
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => void handleInstallUpdate()}
              >
                Download &amp; Install
              </Button>
            </div>
          </>
        )}

        {updateState.phase === 'downloading' && (
          <div className="space-y-2.5">
            <p className="text-xs text-[var(--tt-text-muted)]">
              Downloading signed update v{updateState.update.version}
              {updateState.percent !== null ? ` (${updateState.percent}%)` : '…'}
            </p>
            <div className="h-2 w-full rounded-full bg-[var(--tt-surface)] overflow-hidden border border-[var(--tt-border-subtle)]">
              <div
                className="h-full bg-[var(--tt-accent)] transition-all duration-150"
                style={{ width: `${updateState.percent ?? 35}%` }}
              />
            </div>
          </div>
        )}

        {updateState.phase === 'ready' && (
          <>
            <p className="text-xs text-[var(--tt-text-muted)]">
              Version {updateState.version} has been installed. Restart Task
              Tracker to finish applying the update.
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setUpdateState({ phase: 'idle' })}
              >
                Later
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => void relaunchDesktopApp()}
              >
                Restart Now
              </Button>
            </div>
          </>
        )}

        {updateState.phase === 'error' && (
          <>
            <p className="text-xs text-[var(--tt-accent)] break-words">
              {updateState.message}
            </p>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setUpdateState({ phase: 'idle' })}
              >
                Close
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
