// AUTH-10: a signed-up business waits here until the platform owner approves it. Reached after
// confirming the email (approval mode) or when the owner tries to log in too early.
import { useLocation } from 'react-router';
import { CheckCircleIcon, ClockIcon } from '../../../components/icons';
import { BackLink } from '../../../components/ui/BackLink';
import { AuthCard } from '../AuthCard';

interface Step {
  label: string;
  detail: string;
  done: boolean;
}

export function WaitingApprovalPage() {
  const { verified = true } = (useLocation().state ?? {}) as { verified?: boolean };
  return <WaitingApproval emailConfirmed={verified} />;
}

export function WaitingApproval({ emailConfirmed }: { emailConfirmed: boolean }) {
  const steps: Step[] = [
    { label: 'Account created', detail: 'Your business and your admin login.', done: true },
    {
      label: 'Email confirmed',
      detail: emailConfirmed ? 'Thanks, your address is confirmed.' : 'Open the link we sent you.',
      done: emailConfirmed,
    },
    {
      label: 'Approval by Scoop',
      detail: "We review every new business. We'll email you as soon as yours is approved.",
      done: false,
    },
  ];
  return (
    <AuthCard
      title="Waiting for approval"
      subtitle="Your business account is set up. It opens once we've approved it."
    >
      <ol className="space-y-0">
        {steps.map((step, i) => {
          const current = !step.done && steps.slice(0, i).every((s) => s.done);
          return (
            <li key={step.label} className="relative flex gap-3 pb-5 last:pb-0">
              {i < steps.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`absolute top-7 bottom-0 left-[0.6875rem] w-px ${step.done ? 'bg-brand-200' : 'bg-gray-200'}`}
                />
              )}
              <span
                className={`relative grid size-6 shrink-0 place-items-center rounded-full ${
                  step.done
                    ? 'bg-brand-600 text-white'
                    : current
                      ? 'bg-accent-50 text-accent-600 ring-2 ring-accent-500'
                      : 'bg-gray-100 text-gray-400'
                }`}
              >
                {step.done ? (
                  <CheckCircleIcon className="size-4" />
                ) : (
                  <ClockIcon className="size-3.5" />
                )}
              </span>
              <div className="-mt-0.5">
                <p
                  className={`text-sm font-semibold ${step.done || current ? 'text-gray-900' : 'text-gray-500'}`}
                >
                  {step.label}
                  <span className="sr-only">
                    {step.done ? ' (done)' : current ? ' (in progress)' : ' (to do)'}
                  </span>
                </p>
                <p className="text-sm text-gray-600">{step.detail}</p>
              </div>
            </li>
          );
        })}
      </ol>
      <p className="mt-6 text-sm text-gray-600">
        After approval, log in with your email or mobile number and the password you chose.
      </p>
      <div className="mt-6">
        <BackLink to="/login" label="Back to log in" />
      </div>
    </AuthCard>
  );
}
