// Keeps screens current from live server events (PRD Phase 2): refreshes the affected queries,
// updates the bell, and shows a toast for the things a person should act on. Renders nothing.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useToast } from '../../components/ui/toastContext';
import { connectLive, disconnectLive, type LiveNotification } from '../../lib/realtime/socket';
import type { AppNotification } from '../notifications/api';
import { notificationHref } from '../notifications/target';

/** Alerts that get a toast here; the rest arrive through their own events or only in the bell. */
const TOAST_TYPES = new Set(['lead_overdue', 'lead_stale', 'import_finished', 'no_eligible_agent']);

export function LiveUpdates({ role }: { role: 'admin' | 'agent' }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  useEffect(() => {
    const socket = connectLive();
    const leadHref = (id: string) =>
      role === 'admin' ? `/admin/leads?lead=${id}` : `/agent/leads/${id}`;
    const refreshLeads = (ids: string[]) => {
      void queryClient.invalidateQueries({ queryKey: ['leads'] });
      void queryClient.invalidateQueries({ queryKey: ['follow-ups'] });
      void queryClient.invalidateQueries({ queryKey: ['reports'] });
      void queryClient.invalidateQueries({ queryKey: ['team'] });
      if (ids.length === 0) void queryClient.invalidateQueries({ queryKey: ['lead'] });
      for (const id of ids) void queryClient.invalidateQueries({ queryKey: ['lead', id] });
    };

    socket.on('lead:updated', ({ leadIds }) => {
      refreshLeads(leadIds);
    });
    socket.on('lead:assigned', ({ leadId, name }) => {
      refreshLeads([leadId]);
      toast({ title: `New lead: ${name}`, body: 'Assigned to you.', href: leadHref(leadId) });
    });
    socket.on('followup:due', ({ leadId, title }) => {
      void queryClient.invalidateQueries({ queryKey: ['follow-ups'] });
      toast({ title, body: 'Due now.', href: leadHref(leadId) });
    });
    socket.on('notification:new', (n: LiveNotification) => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      if (TOAST_TYPES.has(n.type)) {
        toast({
          title: n.title,
          body: n.body,
          href: notificationHref(n as AppNotification, role) ?? undefined,
          tone: n.type === 'lead_overdue' || n.type === 'lead_stale' ? 'warning' : 'info',
        });
      }
    });
    socket.on('import:progress', ({ importId, status }) => {
      void queryClient.invalidateQueries({ queryKey: ['imports', importId] });
      if (status === 'completed' || status === 'failed')
        void queryClient.invalidateQueries({ queryKey: ['imports'] });
    });

    return () => {
      disconnectLive(socket);
    };
  }, [queryClient, role, toast]);

  return null;
}
