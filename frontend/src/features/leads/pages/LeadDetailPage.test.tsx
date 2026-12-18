import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ok, renderPage } from '../../../test/renderPage';
import { emptyTimeline, makeLead, paginated } from '../testData';
import type { Lead } from '../types';
import { LeadDetailPage } from './LeadDetailPage';

function renderDetail(lead: Lead, role: 'admin' | 'agent' = 'agent') {
  return renderPage({
    ui: <LeadDetailPage listPath="/agent" detailBasePath="/agent/leads" />,
    path: '/agent/leads/:id',
    url: `/agent/leads/${lead.id}`,
    role,
    handler: (call) => {
      if (call.method === 'GET' && call.url === `/leads/${lead.id}`) return ok(lead);
      if (call.url === `/leads/${lead.id}/activities` && call.method === 'GET')
        return emptyTimeline;
      if (call.url === '/team') return paginated([]);
      if (call.method === 'POST') return { status: 201, data: { success: true, data: { lead } } };
      return { status: 404, data: { success: false, error: { code: 'NOT_FOUND', message: 'nf' } } };
    },
  });
}

describe('LeadDetailPage', () => {
  it('offers Call and WhatsApp links and logs the outcome from the quick-log sheet', async () => {
    const { calls, user } = renderDetail(makeLead());
    const call = await screen.findByRole('link', { name: 'Call' });
    expect(call).toHaveAttribute('href', 'tel:+919876543210');
    expect(screen.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute(
      'href',
      'https://wa.me/919876543210',
    );

    call.addEventListener('click', (e) => {
      e.preventDefault(); // jsdom can't open tel: links
    });
    await user.click(call);
    const sheet = await screen.findByRole('dialog', { name: 'How did the call go?' });
    await user.click(within(sheet).getByRole('radio', { name: 'Interested' }));
    await user.type(within(sheet).getByLabelText('Note (optional)'), 'Site visit Saturday');
    await user.click(within(sheet).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(calls.find((c) => c.method === 'POST')).toMatchObject({
        url: '/leads/lead1/activities',
        body: { type: 'call', outcome: 'interested', note: 'Site visit Saturday' },
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('hides Call and WhatsApp when the lead is Do not call', async () => {
    renderDetail(makeLead({ doNotCall: true }));
    expect(await screen.findByText('Do not call')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Call' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'WhatsApp' })).not.toBeInTheDocument();
  });

  it('closes a lead as won with the value in paise', async () => {
    const { calls, user } = renderDetail(makeLead({ status: 'contacted' }));
    await user.click(await screen.findByRole('button', { name: 'Mark won' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark as won' });
    await user.type(within(dialog).getByLabelText('Deal value (INR)'), '25,000.50');
    await user.click(within(dialog).getByRole('button', { name: 'Mark won' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'POST')).toMatchObject({
        url: '/leads/lead1/status',
        body: { status: 'won', wonValue: 2_500_050 },
      });
    });
  });

  it('asks for a lost reason from the business list before closing as lost', async () => {
    const { calls, user } = renderDetail(makeLead({ status: 'qualified' }));
    await user.click(await screen.findByRole('button', { name: 'Mark lost' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark as lost' });
    await user.click(within(dialog).getByRole('button', { name: 'Mark lost' }));
    expect(await within(dialog).findByText('Choose why the lead was lost.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await user.selectOptions(within(dialog).getByLabelText('Lost reason'), 'Price');
    await user.click(within(dialog).getByRole('button', { name: 'Mark lost' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
        status: 'lost',
        lostReason: 'Price',
      });
    });
  });

  it('lets only an admin reopen a closed lead', async () => {
    renderDetail(makeLead({ status: 'won', wonValue: 2_500_000 }), 'agent');
    expect(await screen.findByText('Closed. An admin can reopen it.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reopen' })).not.toBeInTheDocument();
  });

  it('shows a reopen button to admins', async () => {
    renderDetail(makeLead({ status: 'lost', lostReason: 'Price' }), 'admin');
    expect(await screen.findByRole('button', { name: 'Reopen' })).toBeInTheDocument();
    expect(screen.getByText('Lost · Price')).toBeInTheDocument();
  });

  it("says when the lead isn't found or isn't yours", async () => {
    renderPage({
      ui: <LeadDetailPage listPath="/agent" detailBasePath="/agent/leads" />,
      path: '/agent/leads/:id',
      url: '/agent/leads/other',
      role: 'agent',
      handler: () => ({
        status: 404,
        data: { success: false, error: { code: 'NOT_FOUND', message: 'Lead not found' } },
      }),
    });
    expect(await screen.findByText("This lead doesn't exist or isn't yours.")).toBeInTheDocument();
  });
});

describe('editing and deleting notes', () => {
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
  const entry = (id: string, actor: { id: string; name: string }, at: string, payload = {}) => ({
    id,
    type: 'note' as const,
    payload,
    actor,
    fromUser: null,
    toUser: null,
    noteDeletedBy: null,
    createdAt: at,
  });
  const me = { id: 'u1', name: 'Rahul Agent' };
  const priya = { id: 'u2', name: 'Priya Agent' };
  const timeline = [
    entry('n1', me, minutesAgo(2), { note: 'Fresh note' }),
    entry('n2', me, minutesAgo(30), { note: 'Old note' }),
    entry('n3', priya, minutesAgo(1), { note: 'Priya wrote this', noteEditedAt: minutesAgo(1) }),
    {
      ...entry('n4', priya, minutesAgo(90)),
      noteDeletedBy: { id: 'u9', name: 'Asha Admin' },
      payload: { noteDeletedAt: minutesAgo(60) },
    },
  ];

  function renderNotes(role: 'admin' | 'agent') {
    const lead = makeLead();
    return renderPage({
      ui: <LeadDetailPage listPath="/agent" detailBasePath="/agent/leads" />,
      path: '/agent/leads/:id',
      url: `/agent/leads/${lead.id}`,
      role,
      handler: (call) => {
        if (call.method === 'GET' && call.url === '/leads/lead1') return ok(lead);
        if (call.method === 'GET' && call.url === '/leads/lead1/activities')
          return {
            status: 200,
            data: { success: true, data: timeline, pagination: { limit: 20, nextCursor: null } },
          };
        if (call.url === '/team' || call.url === '/follow-ups') return paginated([]);
        if (call.url.endsWith('/note')) return ok({ activity: timeline[0], lead });
        return {
          status: 404,
          data: { success: false, error: { code: 'NOT_FOUND', message: 'nf' } },
        };
      },
    });
  }

  const noteItem = async (text: string) =>
    (await screen.findByText(text)).closest('li') as HTMLElement;

  it('the author edits and deletes their own note in the first 15 minutes only', async () => {
    const { calls, user } = renderNotes('agent');
    const fresh = await noteItem('Fresh note');
    expect(within(await noteItem('Old note')).queryByRole('button')).not.toBeInTheDocument();
    const priyas = await noteItem('Priya wrote this');
    expect(within(priyas).getByText('(edited)')).toBeInTheDocument();
    expect(within(priyas).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText(/Note deleted by Asha Admin/)).toBeInTheDocument();

    await user.click(within(fresh).getByRole('button', { name: 'Edit this note' }));
    const box = within(fresh).getByLabelText('Edit note');
    await user.clear(box);
    await user.type(box, 'Fresh note, fixed');
    await user.click(within(fresh).getByRole('button', { name: 'Save note' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
        url: '/leads/lead1/activities/n1/note',
        body: { note: 'Fresh note, fixed' },
      });
    });

    await user.click(within(fresh).getByRole('button', { name: 'Delete this note' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete this note?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete note' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'DELETE')?.url).toBe('/leads/lead1/activities/n1/note');
    });
  });

  it("admins can delete anyone's note at any time, but not edit it", async () => {
    const { user } = renderNotes('admin');
    const priyas = await noteItem('Priya wrote this');
    expect(
      within(priyas).queryByRole('button', { name: 'Edit this note' }),
    ).not.toBeInTheDocument();
    await user.click(within(priyas).getByRole('button', { name: 'Delete this note' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete this note?' });
    expect(dialog).toHaveTextContent('The note by Priya Agent is removed for good');
    expect(
      within(await noteItem('Old note')).getByRole('button', { name: 'Delete this note' }),
    ).toBeInTheDocument();
  });

  it("uses the business's own name for the amount (SET-6)", async () => {
    const lead = makeLead({ status: 'contacted' });
    const { user } = renderPage({
      ui: <LeadDetailPage listPath="/agent" detailBasePath="/agent/leads" />,
      path: '/agent/leads/:id',
      url: `/agent/leads/${lead.id}`,
      role: 'agent',
      tenant: { dealValue: { enabled: true, label: 'Course fee' } },
      handler: (call) => (call.url === `/leads/${lead.id}/activities` ? emptyTimeline : ok(lead)),
    });
    await user.click(await screen.findByRole('button', { name: 'Mark won' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark as won' });
    expect(within(dialog).getByLabelText('Course fee (INR)')).toBeInTheDocument();
  });

  it('closes as won without an amount when the business turned amounts off', async () => {
    const lead = makeLead({ status: 'contacted' });
    const { calls, user } = renderPage({
      ui: <LeadDetailPage listPath="/agent" detailBasePath="/agent/leads" />,
      path: '/agent/leads/:id',
      url: `/agent/leads/${lead.id}`,
      role: 'agent',
      tenant: { dealValue: { enabled: false, label: 'Deal value' } },
      handler: (call) => {
        if (call.url === `/leads/${lead.id}/activities`) return emptyTimeline;
        if (call.method === 'POST') return ok({ lead });
        return ok(lead);
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Mark won' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark as won' });
    expect(within(dialog).queryByLabelText(/Deal value/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Mark won' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ status: 'won' });
    });
  });
});
