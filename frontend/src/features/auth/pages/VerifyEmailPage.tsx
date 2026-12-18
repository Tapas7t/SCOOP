// Backend link: `${CLIENT_URL}/verify-email#token=...` (24 h, single use). PRD AUTH-10.
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { Alert } from '../../../components/ui/Alert';
import { BackLink } from '../../../components/ui/BackLink';
import { FullPageSpinner } from '../../../components/ui/Spinner';
import { verifyEmail } from '../api';
import { AuthCard } from '../AuthCard';
import { useHashToken } from '../useHashToken';
import { WaitingApproval } from './WaitingApprovalPage';

export function VerifyEmailPage() {
  const token = useHashToken();
  const verify = useMutation({ mutationFn: verifyEmail });
  const sent = useRef(false);
  const { mutate } = verify;

  useEffect(() => {
    // Single use: StrictMode runs effects twice in development, so send it once.
    if (token === null || sent.current) return;
    sent.current = true;
    mutate(token);
  }, [token, mutate]);

  if (token === null || verify.isError) {
    return (
      <AuthCard title="Link not valid">
        <Alert tone="error">
          This link is invalid, was already used, or has expired. Log in to ask for a new one.
        </Alert>
        <div className="mt-4">
          <BackLink to="/login" label="Back to log in" />
        </div>
      </AuthCard>
    );
  }
  if (!verify.isSuccess) return <FullPageSpinner label="Confirming your email" />;
  if (verify.data.status === 'pending') return <WaitingApproval emailConfirmed />;
  return (
    <AuthCard title="Email confirmed" subtitle="Your business account is ready.">
      <p className="text-sm text-gray-600">
        Log in with your email or mobile number, then add your team and import your leads.
      </p>
      <Link
        to="/login"
        className="mt-6 inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:outline-none"
      >
        Log in
      </Link>
    </AuthCard>
  );
}
