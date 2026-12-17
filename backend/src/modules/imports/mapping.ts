// Guesses which column holds which lead field (PRD IMP-2).
import type { ImportField } from './import.model.js';

const SYNONYMS: Record<ImportField, string[]> = {
  name: ['name', 'fullname', 'leadname', 'customername', 'contactname', 'clientname', 'customer'],
  phone: [
    'phone',
    'mobile',
    'phonenumber',
    'mobilenumber',
    'mobileno',
    'phoneno',
    'contactnumber',
    'contactno',
    'whatsapp',
    'whatsappnumber',
    'cell',
    'telephone',
    'tel',
    'number',
  ],
  email: ['email', 'emailaddress', 'emailid', 'mail', 'email1'],
  city: ['city', 'location', 'town', 'area'],
  source: ['source', 'leadsource', 'campaign', 'channel', 'platform', 'utmsource'],
  notes: ['notes', 'note', 'remarks', 'remark', 'comments', 'comment', 'message', 'requirement'],
};

const normalise = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/g, '');

export function suggestMapping(headers: string[]): Record<ImportField, string | null> {
  const used = new Set<string>();
  const result = {} as Record<ImportField, string | null>;
  const fields = Object.keys(SYNONYMS) as ImportField[];
  // Exact synonym matches first, then "contains" matches, so "Phone" beats "Phone (2)".
  for (const pass of ['exact', 'contains'] as const) {
    for (const field of fields) {
      if (result[field]) continue;
      const match = headers.find((h) => {
        if (used.has(h)) return false;
        const n = normalise(h);
        return SYNONYMS[field].some((s) =>
          pass === 'exact' ? n === s : s.length >= 4 && n.includes(s),
        );
      });
      if (match) {
        result[field] = match;
        used.add(match);
      }
    }
  }
  for (const field of fields) result[field] ??= null;
  return result;
}
