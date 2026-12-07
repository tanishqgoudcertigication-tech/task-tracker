'use client';

import React, { useEffect } from 'react';

export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error('Global root error caught:', error);
  }, [error]);

  return (
    <html lang="en">
      <body className="min-h-screen bg-[#14171B] text-[#E6EAF0] flex items-center justify-center p-6 font-sans">
        <div className="max-w-md w-full rounded-2xl bg-[#1C1F24] border border-[#2F353D] p-6 text-center space-y-4">
          <h1 className="text-xl font-semibold">Page failed to load</h1>
          <p className="text-xs text-[#9AA3AE]">
            Reload to recover the latest Task Tracker session.
          </p>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => retry()}
              className="px-4 py-2 rounded-xl bg-[#FF3B30] text-white text-xs font-semibold cursor-pointer"
            >
              Reload
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
