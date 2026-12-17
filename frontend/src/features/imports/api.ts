import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { client } from '../../lib/api/client';
import type { ApiSuccess, Paginated } from '../../lib/api/types';
import { isLiveConnected } from '../../lib/realtime/socket';
import type { ImportJob, ImportMapping } from './types';

const key = ['imports'] as const;
const running = (job: ImportJob | undefined) =>
  job?.status === 'queued' || job?.status === 'processing';

export function useImports(page: number) {
  return useQuery({
    queryKey: [...key, 'list', page],
    queryFn: async () =>
      (await client.get<Paginated<ImportJob>>('/imports', { params: { page, limit: 10 } })).data,
    placeholderData: keepPreviousData,
    // Keep the history fresh while one of them is running.
    refetchInterval: (query) => (query.state.data?.data.some(running) ? 2_000 : false),
  });
}

/** One import; polls every second while it is queued or processing (IMP-6). */
export function useImportJob(id: string | null) {
  return useQuery({
    queryKey: [...key, id],
    queryFn: async () =>
      (await client.get<ApiSuccess<ImportJob>>(`/imports/${encodeURIComponent(id ?? '')}`)).data
        .data,
    enabled: id !== null,
    // Live progress events refresh it; polling stays as a (slower) safety net.
    refetchInterval: (query) =>
      running(query.state.data) ? (isLiveConnected() ? 5_000 : 1_000) : false,
  });
}

export function useUploadImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      file,
      onProgress,
    }: {
      file: File;
      onProgress?: (fraction: number) => void;
    }) => {
      const form = new FormData();
      form.append('file', file);
      const res = await client.post<ApiSuccess<ImportJob>>('/imports', form, {
        onUploadProgress: (e) => {
          if (e.total) onProgress?.(e.loaded / e.total);
        },
      });
      return res.data.data;
    },
    onSuccess: async (job) => {
      queryClient.setQueryData([...key, job.id], job);
      await queryClient.invalidateQueries({ queryKey: [...key, 'list'] });
    },
  });
}

export interface ConfirmInput {
  mapping: ImportMapping;
  keepExtra: boolean;
  duplicatePolicy: 'skip' | 'update';
  distribution: string;
}

export function useConfirmImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...input }: ConfirmInput & { id: string }) =>
      (
        await client.post<ApiSuccess<ImportJob>>(
          `/imports/${encodeURIComponent(id)}/confirm`,
          input,
        )
      ).data.data,
    onSuccess: async (job) => {
      queryClient.setQueryData([...key, job.id], job);
      await queryClient.invalidateQueries({ queryKey: [...key, 'list'] });
    },
  });
}

/** Downloads the failed-rows CSV (needs the auth header, so it goes through axios). */
export async function downloadErrorsCsv(job: Pick<ImportJob, 'id' | 'fileName'>): Promise<void> {
  const res = await client.get<Blob>(`/imports/${encodeURIComponent(job.id)}/errors.csv`, {
    responseType: 'blob',
  });
  const url = URL.createObjectURL(res.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${job.fileName.replace(/\.csv$/i, '')}-failed-rows.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1_000);
}
