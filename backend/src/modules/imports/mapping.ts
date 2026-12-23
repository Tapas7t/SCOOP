// Guesses which column holds which lead field (PRD IMP-2). A guess is applied only when the
// header is a well-known name for the field; anything less certain is offered separately and
// is mapped only when the admin says so.
import { type ImportMapping, MAPPING_TARGETS, type MappingTarget } from './import.model.js';

const KNOWN: Record<MappingTarget, string[]> = {
  name: ['name', 'fullname', 'leadname', 'customername', 'contactname', 'clientname'],
  firstName: ['firstname', 'fname', 'givenname', 'forename'],
  lastName: ['lastname', 'lname', 'surname', 'familyname'],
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
  ],
  email: ['email', 'emailaddress', 'emailid', 'mail', 'email1'],
  city: ['city', 'location', 'town'],
  source: ['source', 'leadsource', 'campaign', 'channel', 'utmsource'],
  notes: ['notes', 'note', 'remarks', 'remark', 'comments', 'comment', 'message', 'requirement'],
};

/** Headers that often, but not always, mean the field ("Area" can be a size in sq ft). */
const MAYBE: Partial<Record<MappingTarget, string[]>> = {
  name: ['customer', 'client'],
  phone: ['number'],
  city: ['area'],
  source: ['platform'],
};

const normalise = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface MappingSuggestion {
  /** Safe to apply as they are. */
  mapping: ImportMapping;
  /** Possible columns for fields left unmapped above; each needs the admin's confirmation. */
  uncertain: ImportMapping;
}

const empty = () => Object.fromEntries(MAPPING_TARGETS.map((t) => [t, null])) as ImportMapping;

export function suggestMapping(headers: string[]): MappingSuggestion {
  const mapping = empty();
  const uncertain = empty();
  const used = new Set<string>();
  /** A lead has one name: a full name column, or first and last name, never both. */
  const nameTaken = (target: MappingTarget) => {
    const has = (t: MappingTarget) => (mapping[t] ?? uncertain[t]) !== null;
    if (target === 'name') return has('firstName') || has('lastName');
    if (target === 'firstName' || target === 'lastName') return has('name');
    return false;
  };
  const pick = (
    into: ImportMapping,
    matches: (target: MappingTarget, normalised: string) => boolean,
  ) => {
    for (const target of MAPPING_TARGETS) {
      if (mapping[target] !== null || uncertain[target] !== null || nameTaken(target)) continue;
      const found = headers.find((h) => !used.has(h) && matches(target, normalise(h)));
      if (found === undefined) continue;
      into[target] = found;
      used.add(found);
    }
  };
  pick(mapping, (target, n) => KNOWN[target].includes(n));
  pick(uncertain, (target, n) => MAYBE[target]?.includes(n) === true);
  pick(uncertain, (target, n) => KNOWN[target].some((s) => s.length >= 4 && n.includes(s)));
  return { mapping, uncertain };
}
