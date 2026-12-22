// Team → Add member (PRD TEAM-1, TEAM-6): send an invite link by email, or create the member
// with a temporary password the admin hands over (for people without email, or to skip the
// invite step). A temporary password has to be changed at first login.
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Segment, SegmentedControl } from '../../components/ui/SegmentedControl';
import { SelectField } from '../../components/ui/SelectField';
import { TextField } from '../../components/ui/TextField';
import { toApiError } from '../../lib/api/errors';
import { applyServerFieldErrors } from '../../lib/forms';
import { formatPhone } from '../../lib/format';
import { phoneField } from '../../lib/phone';
import { useAuth } from '../auth/authContext';
import { NewPasswordField } from '../auth/NewPasswordFields';
import { emailField, newPasswordField } from '../auth/schemas';
import { useCreateMember, useInviteMember } from './api';
import { generateTemporaryPassword } from './tempPassword';

type Mode = 'invite' | 'password';

const nameField = z
  .string()
  .trim()
  .min(1, 'Enter their name')
  .max(100, 'Use at most 100 characters');
const roleField = z.enum(['agent', 'admin']);

const inviteSchema = z.object({ name: nameField, email: emailField, role: roleField });
type InviteValues = z.input<typeof inviteSchema>;

const optionalEmail = z
  .string()
  .trim()
  .toLowerCase()
  .refine((v) => v === '' || emailField.safeParse(v).success, {
    error: 'Enter a valid email address',
  });
const memberSchema = (country: string) =>
  z.object({
    name: nameField,
    phone: phoneField(country),
    email: optionalEmail,
    role: roleField,
    temporaryPassword: newPasswordField,
  });
type PasswordValues = z.input<ReturnType<typeof memberSchema>>;

/** Mounted only while open, so closing it drops everything typed, temporary password included. */
export function AddMemberDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <OpenAddMemberDialog onClose={onClose} /> : null;
}

function OpenAddMemberDialog({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<Mode>('invite');
  const [done, setDone] = useState(false);
  const invite = useInviteMember();
  const create = useCreateMember();
  const formId = mode === 'invite' ? 'invite-form' : 'temp-password-form';

  return (
    <Dialog
      open
      onClose={onClose}
      title="Add a team member"
      description={
        mode === 'invite'
          ? 'They get an email link to set their own password.'
          : 'They log in with their mobile number and a password you give them, then choose their own.'
      }
      footer={
        <FooterButtons
          formId={formId}
          done={done}
          saving={invite.isPending || create.isPending}
          submitLabel={mode === 'invite' ? 'Send invite' : 'Add member'}
          onClose={onClose}
        />
      }
    >
      <div className="space-y-4">
        <SegmentedControl label="How to add them">
          <Segment
            pressed={mode === 'invite'}
            onClick={() => {
              setMode('invite');
              setDone(false);
            }}
          >
            Invite by email
          </Segment>
          <Segment
            pressed={mode === 'password'}
            onClick={() => {
              setMode('password');
              setDone(false);
            }}
          >
            Temporary password
          </Segment>
        </SegmentedControl>
        {mode === 'invite' ? (
          <InviteForm
            invite={invite}
            onDone={() => {
              setDone(true);
            }}
          />
        ) : (
          <TemporaryPasswordForm
            create={create}
            onDone={() => {
              setDone(true);
            }}
          />
        )}
      </div>
    </Dialog>
  );
}

function FooterButtons({
  formId,
  done,
  saving,
  submitLabel,
  onClose,
}: {
  formId: string;
  done: boolean;
  saving: boolean;
  submitLabel: string;
  onClose: () => void;
}) {
  return (
    <>
      <Button variant="secondary" onClick={onClose}>
        {done ? 'Done' : 'Cancel'}
      </Button>
      <Button type="submit" form={formId} loading={saving}>
        {submitLabel}
      </Button>
    </>
  );
}

function InviteForm({
  invite,
  onDone,
}: {
  invite: ReturnType<typeof useInviteMember>;
  onDone: () => void;
}) {
  const [result, setResult] = useState<{ tone: 'success' | 'warning'; text: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<InviteValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { name: '', email: '', role: 'agent' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const data = await invite.mutateAsync({
        name: values.name.trim(),
        email: values.email.trim(),
        role: values.role,
      });
      const email = data.member.email ?? values.email.trim();
      setResult(
        data.inviteEmailSent
          ? {
              tone: 'success',
              text: `${data.resent ? 'Invite sent again' : 'Invite sent'} to ${email}. The link works for 72 hours.`,
            }
          : {
              tone: 'warning',
              text: `${email} was added, but the invite email could not be sent. Try again later.`,
            },
      );
      reset();
      onDone();
    } catch (error) {
      const apiError = toApiError(error);
      if (apiError.code === 'CONFLICT') {
        setError('email', { type: 'server', message: 'This email already has a Scoop account' });
        return;
      }
      if (!applyServerFieldErrors(apiError.fields, setError, ['name', 'email', 'role'])) {
        setFormError(apiError.message);
      }
    }
  });

  return (
    <form id="invite-form" onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-4">
      {result && <Alert tone={result.tone}>{result.text}</Alert>}
      {formError && <Alert tone="error">{formError}</Alert>}
      <TextField
        label="Name"
        autoComplete="off"
        error={errors.name?.message}
        {...register('name')}
      />
      <TextField
        label="Email"
        type="email"
        inputMode="email"
        autoComplete="off"
        error={errors.email?.message}
        {...register('email')}
      />
      <RoleField error={errors.role?.message} {...register('role')} />
    </form>
  );
}

function TemporaryPasswordForm({
  create,
  onDone,
}: {
  create: ReturnType<typeof useCreateMember>;
  onDone: () => void;
}) {
  const { state } = useAuth();
  const country = state.status === 'authenticated' ? state.user.tenant.country : 'IN';
  const [created, setCreated] = useState<{
    name: string;
    login: string;
    password: string;
  } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    setValue,
    control,
    formState: { errors },
  } = useForm<PasswordValues>({
    resolver: zodResolver(memberSchema(country)),
    defaultValues: { name: '', phone: '', email: '', role: 'agent', temporaryPassword: '' },
  });
  const temporaryPassword = useWatch({ control, name: 'temporaryPassword' });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    setCopied(false);
    try {
      const email = values.email.trim();
      const member = await create.mutateAsync({
        name: values.name.trim(),
        phone: values.phone.trim(),
        ...(email ? { email } : {}),
        role: values.role,
        temporaryPassword: values.temporaryPassword,
      });
      setCreated({
        name: member.name,
        login: member.phone ? formatPhone(member.phone) : (member.email ?? ''),
        password: values.temporaryPassword,
      });
      reset();
      onDone();
    } catch (error) {
      const apiError = toApiError(error);
      if (
        !applyServerFieldErrors(apiError.fields, setError, [
          'name',
          'phone',
          'email',
          'role',
          'temporaryPassword',
        ])
      ) {
        setFormError(apiError.message);
      }
    } finally {
      // The finished request still holds the password it sent.
      create.reset();
    }
  });

  const copy = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.password);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <form
      id="temp-password-form"
      onSubmit={(e) => void onSubmit(e)}
      noValidate
      className="space-y-4"
    >
      {created && (
        <Alert tone="success">
          <p>
            {created.name} is added. They log in with{' '}
            <span className="font-semibold">{created.login}</span> and this temporary password, then
            choose their own:
          </p>
          <p className="mt-2 flex flex-wrap items-center gap-3">
            <code className="rounded bg-white/70 px-2 py-1 font-mono text-sm tracking-wide text-gray-900 ring-1 ring-emerald-200">
              {created.password}
            </code>
            <button
              type="button"
              onClick={() => void copy()}
              className="text-sm font-semibold underline underline-offset-2 hover:no-underline"
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </p>
          <p className="mt-2">Share it in person or by phone, not in a group chat.</p>
        </Alert>
      )}
      {formError && <Alert tone="error">{formError}</Alert>}
      <TextField
        label="Name"
        autoComplete="off"
        error={errors.name?.message}
        {...register('name')}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Mobile number"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          hint="They log in with this."
          error={errors.phone?.message}
          {...register('phone')}
        />
        <TextField
          label="Email (optional)"
          type="email"
          inputMode="email"
          autoComplete="off"
          error={errors.email?.message}
          {...register('email')}
        />
      </div>
      <RoleField error={errors.role?.message} {...register('role')} />
      <div className="space-y-2">
        <NewPasswordField
          label="Temporary password"
          spellCheck={false}
          typed={temporaryPassword}
          error={errors.temporaryPassword?.message}
          {...register('temporaryPassword')}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-gray-500">They must change it when they first log in.</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setValue('temporaryPassword', generateTemporaryPassword(), {
                shouldValidate: true,
              });
            }}
          >
            Generate
          </Button>
        </div>
      </div>
    </form>
  );
}

function RoleField({
  error,
  ...rest
}: { error: string | undefined } & ReturnType<ReturnType<typeof useForm>['register']>) {
  return (
    <SelectField label="Role" error={error} {...rest}>
      <option value="agent">Agent: works their own leads</option>
      <option value="admin">Admin: manages the business</option>
    </SelectField>
  );
}
