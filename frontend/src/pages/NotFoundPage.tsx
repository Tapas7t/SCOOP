import { Link } from 'react-router';
import { Logo } from '../components/Logo';

export function NotFoundPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <Logo variant="mark" height={48} className="mb-2" />
      <p className="text-sm font-semibold text-brand-700 tabular-nums">404</p>
      <h1 className="text-2xl font-bold tracking-tight text-gray-900">Page not found</h1>
      <p className="max-w-sm text-sm text-gray-600">
        The page you're looking for doesn't exist or has moved.
      </p>
      <Link
        to="/"
        className="mt-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
      >
        Go home
      </Link>
    </main>
  );
}
