import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { client } from '../../lib/api/client';
import type { ApiSuccess, Paginated } from '../../lib/api/types';
import { isLiveConnected } from '../../lib/realtime/socket';
import { isRunning } from './progress';
import { saveBlob } from './template';
import type { ImportCheck, ImportJob, ImportMapping } from './types';

const key = ['imports'] as const;
/** Sending or reading a whole file takes longer than the client's usual 10 seconds. */
const FILE_TIMEOUT_MS = 5 * 60_000;

export function useImports(page: number) {
  return useQuery({
    queryKey: [...key, 'list', page],
    queryFn: async () =>
      (await client.get<Paginated<ImportJob>>('/imports', { params: { page, limit: 10 } })).data,
    placeholderData: keepPreviousData,
    // Keep the history fresh while one of them is running.
    refetchInterval: (query) => (query.state.data?.data.some(isRunning) ? 2_000 : false),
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
      isRunning(query.state.data) ? (isLiveConnected() ? 5_000 : 1_000) : false,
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
        timeout: FILE_TIMEOUT_MS,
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

export interface CheckInput {
  mapping: ImportMapping;
  keepExtra: boolean;
}

/** Checks every row with this mapping (saves nothing). Kept while the mapping stays the same. */
export function useImportCheck(id: string, input: CheckInput, enabled: boolean) {
  return useQuery({
    queryKey: ['import-check', id, input],
    queryFn: async ({ signal }) =>
      (
        await client.post<ApiSuccess<ImportCheck>>(
          `/imports/${encodeURIComponent(id)}/check`,
          input,
          { timeout: FILE_TIMEOUT_MS, signal },
        )
      ).data.data,
    enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

export interface ConfirmInput extends CheckInput {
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

/** Downloads the rows that were not imported, with reasons (needs the auth header, so it goes through axios). */
export async function downloadErrorsCsv(job: Pick<ImportJob, 'id' | 'fileName'>): Promise<void> {
  const res = await client.get<Blob>(`/imports/${encodeURIComponent(job.id)}/errors.csv`, {
    responseType: 'blob',
    timeout: FILE_TIMEOUT_MS,
  });
  saveBlob(res.data, `${job.fileName.replace(/\.csv$/i, '')}-not-imported.csv`);
}
