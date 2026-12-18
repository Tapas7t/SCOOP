// The industries a business can pick (PRD SET-5); same list as backend tenants/industries.ts.
import type { Industry } from './types';

export const INDUSTRY_LABELS: Record<Industry, string> = {
  real_estate: 'Real estate',
  education: 'Education',
  insurance: 'Insurance',
  finance: 'Finance',
  other: 'Other',
};

export const INDUSTRIES = Object.keys(INDUSTRY_LABELS) as Industry[];
