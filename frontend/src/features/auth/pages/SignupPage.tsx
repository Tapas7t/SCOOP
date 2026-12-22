// Public business signup (PRD AUTH-10). The business starts pending; the owner confirms their
// email, then (in approval mode) waits for Scoop to approve it.
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { type ComponentType, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Link, Navigate } from 'react-router';
import {
  BriefcaseIcon,
  EducationIcon,
  FinanceIcon,
  type IconProps,
  InsuranceIcon,
  MailCheckIcon,
  RealEstateIcon,
} from '../../../components/icons';
import { Alert } from '../../../components/ui/Alert';
import { BackLink } from '../../../components/ui/BackLink';
import { Button } from '../../../components/ui/Button';
import { FullPageSpinner } from '../../../components/ui/Spinner';
import { TextField } from '../../../components/ui/TextField';
import { toApiError } from '../../../lib/api/errors';
import { applyServerFieldErrors } from '../../../lib/forms';
import { fetchSignupOptions, resendVerification, signup, type SignupOptions } from '../api';
import { AuthCard } from '../AuthCard';
import { useAuth } from '../authContext';
import { resendErrorMessage } from '../messages';
import { ConfirmPasswordField, NewPasswordField } from '../NewPasswordFields';
import { type SignupValues, signupSchema } from '../signupSchema';
import { homePathFor, type Industry } from '../types';

const INDUSTRY_ICONS: Record<Industry, ComponentType<IconProps>> = {
  real_estate: RealEstateIcon,
  education: EducationIcon,
  insurance: InsuranceIcon,
  finance: FinanceIcon,
  other: BriefcaseIcon,
};

/** Shown until the options load, and if they can't: the same list the API serves. */
const FALLBACK_INDUSTRIES: SignupOptions['industries'] = [
  { value: 'real_estate', label: 'Real estate', dealValueLabel: 'Deal value' },
  { value: 'education', label: 'Education', dealValueLabel: 'Course fee' },
  { value: 'insurance', label: 'Insurance', dealValueLabel: 'Premium' },
  { value: 'finance', label: 'Finance', dealValueLabel: 'Loan amount' },
  { value: 'other', label: 'Other', dealValueLabel: 'Deal value' },
];

export function SignupPage() {
  const { state } = useAuth();
  const options = useQuery({
    queryKey: ['signup-options'],
    queryFn: fetchSignupOptions,
    staleTime: 60_000,
  });
  const [sentTo, setSentTo] = useState<string | null>(null);

  if (state.status === 'loading') return <FullPageSpinner label="Loading your session" />;
  if (state.status === 'authenticated')
    return <Navigate to={homePathFor(state.user.role)} replace />;

  if (sentTo !== null) {
    return <CheckEmail email={sentTo} needsApproval={options.data?.needsApproval ?? true} />;
  }
  if (options.data?.open === false) {
    return (
      <AuthCard title="Sign-ups are closed">
        <p className="text-sm text-gray-600">
          We aren't taking new businesses right now. If your business already uses Scoop, ask your
          admin to add you.
        </p>
        <div className="mt-6">
          <BackLink to="/login" label="Back to log in" />
        </div>
      </AuthCard>
    );
  }
  return (
    <SignupForm
      industries={options.data?.industries ?? FALLBACK_INDUSTRIES}
      needsApproval={options.data?.needsApproval ?? true}
      onDone={setSentTo}
    />
  );
}

function SignupForm({
  industries,
  needsApproval,
  onDone,
}: {
  industries: SignupOptions['industries'];
  needsApproval: boolean;
  onDone: (email: string) => void;
}) {
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors, isSubmitting },
  } = useForm<SignupValues>({
    resolver: zodResolver(signupSchema),
    mode: 'onTouched',
    defaultValues: {
      businessName: '',
      name: '',
      email: '',
      phone: '',
      password: '',
      confirmPassword: '',
      website: '',
    },
  });
  const [industry, password, confirmPassword] = useWatch({
    control,
    name: ['industry', 'password', 'confirmPassword'],
  });
  const picked = industries.find((i) => i.value === industry);

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await signup({
        businessName: values.businessName.trim(),
        industry: values.industry,
        name: values.name.trim(),
        email: values.email.trim(),
        phone: values.phone.trim(),
        password: values.password,
        website: values.website,
      });
      onDone(values.email.trim());
    } catch (error) {
      const apiError = toApiError(error);
      if (
        !applyServerFieldErrors(apiError.fields, setError, [
          'businessName',
          'industry',
          'name',
          'email',
          'phone',
          'password',
        ])
      ) {
        setFormError(
          apiError.code === 'RATE_LIMIT_EXCEEDED'
            ? 'Too many sign-ups from this network. Try again in an hour.'
            : apiError.message,
        );
      }
    }
  });

  return (
    <AuthCard
      wide
      title="Create your business account"
      subtitle={
        needsApproval
          ? 'Set up Scoop for your team. We review every new business before it goes live.'
          : 'Set up Scoop for your team.'
      }
      footer={
        <p>
          Already use Scoop?{' '}
          <Link to="/login" className="font-semibold text-brand-600 hover:text-brand-700">
            Log in
          </Link>
        </p>
      }
    >
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-8">
        {formError && <Alert tone="error">{formError}</Alert>}

        <fieldset className="space-y-4">
          <legend className="text-sm font-semibold text-gray-900">Your business</legend>
          <TextField
            label="Business name"
            autoComplete="organization"
            error={errors.businessName?.message}
            {...register('businessName')}
          />
          <div>
            <p id="industry-label" className="mb-2 text-sm font-medium text-gray-700">
              Industry
            </p>
            <div
              role="radiogroup"
              aria-labelledby="industry-label"
              aria-describedby={errors.industry ? 'industry-error' : 'industry-hint'}
              className="grid grid-cols-2 gap-2 sm:grid-cols-3"
            >
              {industries.map((option) => {
                const Icon = INDUSTRY_ICONS[option.value];
                const selected = industry === option.value;
                return (
                  <label
                    key={option.value}
                    className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-500 has-[:focus-visible]:ring-offset-1 ${
                      selected
                        ? 'border-brand-600 bg-brand-50 text-brand-800'
                        : 'border-gray-200 text-gray-700 hover:border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    <input
                      type="radio"
                      value={option.value}
                      className="sr-only"
                      {...register('industry')}
                    />
                    <Icon
                      className={`size-5 shrink-0 ${selected ? 'text-brand-600' : 'text-gray-400'}`}
                    />
                    {option.label}
                  </label>
                );
              })}
            </div>
            {errors.industry ? (
              <p id="industry-error" className="mt-1 text-xs text-red-600">
                {errors.industry.message}
              </p>
            ) : (
              <p id="industry-hint" className="mt-2 text-xs text-gray-500" aria-live="polite">
                {picked
                  ? `We'll set up lead sources and lost reasons for ${picked.label.toLowerCase()}, and call the amount on won leads "${picked.dealValueLabel}". You can change all of it later.`
                  : 'We use it to set up your lead sources, lost reasons and how won amounts are named.'}
              </p>
            )}
          </div>
        </fieldset>

        <fieldset className="space-y-4">
          <legend className="text-sm font-semibold text-gray-900">You</legend>
          <p className="-mt-2 text-xs text-gray-500">
            You'll be the first admin. Add your team after you log in.
          </p>
          <TextField
            label="Your name"
            autoComplete="name"
            error={errors.name?.message}
            {...register('name')}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Work email"
              type="email"
              inputMode="email"
              autoComplete="email"
              error={errors.email?.message}
              {...register('email')}
            />
            <TextField
              label="Mobile number"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              hint="You can log in with it too."
              error={errors.phone?.message}
              {...register('phone')}
            />
          </div>
          <NewPasswordField
            label="Password"
            typed={password}
            error={errors.password?.message}
            {...register('password')}
          />
          {/* Checked here only: the API gets just the password. */}
          <ConfirmPasswordField
            label="Confirm password"
            password={password}
            typed={confirmPassword}
            error={errors.confirmPassword?.message}
            {...register('confirmPassword')}
          />
          {/* Honeypot: hidden from people and screen readers; bots fill it in. */}
          <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
            <label>
              Website
              <input type="text" tabIndex={-1} autoComplete="off" {...register('website')} />
            </label>
          </div>
        </fieldset>

        <div className="space-y-3">
          <Button type="submit" fullWidth loading={isSubmitting}>
            Create account
          </Button>
          <p className="text-center text-xs text-gray-500">
            We'll email you a link to confirm your address.
          </p>
        </div>
      </form>
    </AuthCard>
  );
}

function CheckEmail({ email, needsApproval }: { email: string; needsApproval: boolean }) {
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const resend = async () => {
    setSending(true);
    setResult(null);
    try {
      setResult({ tone: 'info', text: await resendVerification(email) });
    } catch (error) {
      setResult({ tone: 'error', text: resendErrorMessage(toApiError(error)) });
    } finally {
      setSending(false);
    }
  };
  return (
    <AuthCard title="Check your email">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-600">
          <MailCheckIcon />
        </span>
        <div className="space-y-2 text-sm text-gray-600">
          <p>
            We sent a link to <span className="font-semibold text-gray-900">{email}</span>. Open it
            within 24 hours to confirm your address.
          </p>
          <p>
            {needsApproval
              ? "Then we'll review your business and email you as soon as it's approved."
              : 'Then you can log in and add your team.'}
          </p>
        </div>
      </div>
      {result && (
        <div className="mt-4">
          <Alert tone={result.tone}>{result.text}</Alert>
        </div>
      )}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <BackLink to="/login" label="Back to log in" />
        <Button variant="ghost" size="sm" loading={sending} onClick={() => void resend()}>
          Send the link again
        </Button>
      </div>
    </AuthCard>
  );
}
