// Shown instead of a protected page when the sign-in couldn't be checked (no connection, the
// server had a problem). The session may well be fine, so this is not the login page.
import { Link } from 'react-router';
import { Button } from '../../components/ui/Button';

/** Why a session couldn't be restored, when it was not refused. */
export const UNREACHABLE_NOTICE =
  "We couldn't reach the server to check your sign-in. You may still be signed in.";

export function SessionUnavailable({
  message,
  loginPath,
}: {
  message: string | null;
  loginPath: string;
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div role="alert" className="flex max-w-sm flex-col items-center text-center">
        <img src="/brand/scoop-mark.png" alt="" width={48} height={48} className="size-12" />
        <h1 className="mt-5 text-lg font-semibold text-gray-900">Can't open this page yet</h1>
        <p className="mt-1 text-sm text-gray-600">{message ?? UNREACHABLE_NOTICE}</p>
        <Button
          className="mt-5"
          onClick={() => {
            window.location.reload();
          }}
        >
          Try again
        </Button>
        <Link
          to={loginPath}
          className="mt-3 text-sm font-medium text-brand-600 hover:text-brand-700"
        >
          Go to log in
        </Link>
      </div>
    </main>
  );
}
