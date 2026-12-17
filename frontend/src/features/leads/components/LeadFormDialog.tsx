import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { Dialog } from '../../../components/ui/Dialog';
import { SelectField } from '../../../components/ui/SelectField';
import { TextField } from '../../../components/ui/TextField';
import { toApiError } from '../../../lib/api/errors';
import { applyServerFieldErrors } from '../../../lib/forms';
import { useAuth } from '../../auth/authContext';
import { useActiveAgents } from '../../team/api';
import { useCreateLead, useUpdateLead } from '../api';
import type { Lead } from '../types';

const leadSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name').max(120, 'Use at most 120 characters'),
    phone: z.string().trim().max(32, 'Too long'),
    email: z
      .string()
      .trim()
      .max(254)
      .refine((v) => v === '' || z.email().safeParse(v).success, {
        error: 'Enter a valid email address',
      }),
    city: z.string().trim().max(100, 'Use at most 100 characters'),
    source: z.string().trim().max(60, 'Use at most 60 characters'),
    doNotCall: z.boolean(),
    assignedTo: z.string(),
  })
  .refine((v) => v.phone !== '' || v.email !== '', {
    path: ['phone'],
    error: 'Enter a phone number or an email',
  });
type LeadValues = z.input<typeof leadSchema>;
const FIELDS = ['name', 'phone', 'email', 'city', 'source', 'assignedTo'] as const;

const orNull = (value: string) => (value.trim() === '' ? null : value.trim());

/** Create a lead (no `lead`) or edit one's contact details. */
export function LeadFormDialog({
  lead,
  open,
  onClose,
  detailBasePath,
}: {
  lead?: Lead;
  open: boolean;
  onClose: () => void;
  /** Where "Open existing lead" links point, e.g. /admin/leads. */
  detailBasePath: string;
}) {
  const { state } = useAuth();
  const isAdmin = state.status === 'authenticated' && state.user.role === 'admin';
  const sources = state.status === 'authenticated' ? state.user.tenant.leadSources : [];
  const navigate = useNavigate();
  const create = useCreateLead();
  const update = useUpdateLead();
  const agents = useActiveAgents(isAdmin && !lead && open);
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LeadValues>({
    resolver: zodResolver(leadSchema),
    defaultValues: {
      name: lead?.name ?? '',
      phone: lead?.phoneE164 ?? '',
      email: lead?.email ?? '',
      city: lead?.city ?? '',
      source: lead?.source ?? '',
      doNotCall: lead?.doNotCall ?? false,
      assignedTo: '',
    },
  });

  const close = () => {
    if (!lead) reset();
    setFormError(null);
    setDuplicateId(null);
    onClose();
  };

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    setDuplicateId(null);
    const body = {
      name: values.name.trim(),
      phone: orNull(values.phone),
      email: orNull(values.email),
      city: orNull(values.city),
      source: orNull(values.source),
      doNotCall: values.doNotCall,
    };
    try {
      if (lead) {
        await update.mutateAsync({ id: lead.id, ...body });
        close();
      } else {
        const created = await create.mutateAsync({
          ...body,
          ...(isAdmin && values.assignedTo ? { assignedTo: values.assignedTo } : {}),
        });
        close();
        void navigate(`${detailBasePath}/${created.id}`);
      }
    } catch (error) {
      const apiError = toApiError(error);
      if (apiError.code === 'DUPLICATE_LEAD') {
        setFormError('A lead with this phone number or email already exists.');
        const existing = apiError.details?.existingLeadId;
        setDuplicateId(typeof existing === 'string' ? existing : null);
        return;
      }
      if (!applyServerFieldErrors(apiError.fields, setError, FIELDS))
        setFormError(apiError.message);
    }
  });

  return (
    <Dialog
      open={open}
      onClose={close}
      title={lead ? 'Edit contact details' : 'New lead'}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="lead-form" loading={isSubmitting}>
            {lead ? 'Save' : 'Create lead'}
          </Button>
        </>
      }
    >
      <form id="lead-form" onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-4">
        {formError && (
          <Alert tone="error">
            {formError}{' '}
            {duplicateId && (
              <button
                type="button"
                className="font-semibold underline"
                onClick={() => {
                  close();
                  void navigate(`${detailBasePath}/${duplicateId}`);
                }}
              >
                Open it
              </button>
            )}
          </Alert>
        )}
        <TextField label="Name" error={errors.name?.message} {...register('name')} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Phone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            error={errors.phone?.message}
            {...register('phone')}
          />
          <TextField
            label="Email"
            type="email"
            inputMode="email"
            autoComplete="off"
            error={errors.email?.message}
            {...register('email')}
          />
          <TextField label="City" error={errors.city?.message} {...register('city')} />
          <TextField
            label="Source"
            list="lead-sources"
            placeholder="e.g. Website"
            error={errors.source?.message}
            {...register('source')}
          />
          <datalist id="lead-sources">
            {sources.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </div>
        {isAdmin && !lead && (
          <SelectField
            label="Assign to"
            error={errors.assignedTo?.message}
            {...register('assignedTo')}
          >
            <option value="">Leave unassigned</option>
            {(agents.data ?? []).map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </SelectField>
        )}
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-0.5 size-4" {...register('doNotCall')} />
          <span>
            <span className="font-medium text-slate-900">Do not call</span>
            <span className="block text-slate-500">Hides the Call and WhatsApp buttons.</span>
          </span>
        </label>
      </form>
    </Dialog>
  );
}
