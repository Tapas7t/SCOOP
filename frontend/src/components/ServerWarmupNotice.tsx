// Shown while the cold-start gate (lib/api/warmup.ts) waits for a sleeping demo API, and when it
// gave up. Nothing renders while the API is awake. The retry reloads the page: no request was
// sent while waiting, so starting over is safe and leaves no half-signed-in state.
import { useSyncExternalStore } from 'react';
import { getWarmupState, subscribeWarmup } from '../lib/api/warmup';
import { Button } from './ui/Button';
import { Spinner } from './ui/Spinner';

export function ServerWarmupNotice() {
  const state = useSyncExternalStore(subscribeWarmup, getWarmupState);
  if (state === 'idle') return null;

  return (
    <div className="fixed inset-x-0 top-0 z-50 flex justify-center p-3">
      {state === 'waiting' ? (
        <div
          role="status"
          className="flex max-w-xl items-start gap-3 rounded-lg border border-brand-100 bg-white px-4 py-3 text-sm text-gray-700 shadow-md"
        >
          <Spinner className="mt-0.5 size-4 shrink-0 text-brand-600" />
          <p>
            <span className="font-semibold text-gray-900">Starting the demo server…</span> Free
            hosting puts it to sleep when nobody is using it. Waking it takes about a minute.
          </p>
        </div>
      ) : (
        <div
          role="alert"
          className="flex max-w-xl flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-white px-4 py-3 text-sm text-gray-700 shadow-md"
        >
          <p className="flex-1">
            <span className="font-semibold text-gray-900">The demo server didn’t start.</span> Try
            again in a moment.
          </p>
          <Button
            size="sm"
            onClick={() => {
              window.location.reload();
            }}
          >
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}
