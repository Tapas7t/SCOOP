// The lead populations behind report numbers, shared by the reports and the Leads-list
// drill-downs, so a number and the list it opens are the same leads by construction.
//
// Attribution (Phase 3 contract):
//   - Current owner: assignedTo.
//   - First contact, response time and first-contact SLA: the owner at the first contact
//     (firstContactOwner); who actually made the contact stays in firstContactBy.
//   - Won / Lost: whose lead it was when it closed (closedOwner).
//   Leads from before firstContactOwner / closedOwner existed fall back to assignedTo.
//   - Assignment workload: assignment events in the history ("created" with an agent,
//     "assigned", "reassigned"), never "unassigned".
// Every query here runs inside the request's tenant context (tenantScope plugin).
import { Types } from 'mongoose';
import { Activity } from '../leads/activity.model.js';

/** An agent's id, or null for "Unassigned". */
export type Owner = Types.ObjectId | null;

/** A Mixed payload may hold an id as an ObjectId or as its string. */
const idForms = (id: Types.ObjectId) => [id, id.toString()];

/**
 * Leads credited to `owner` through an attribution field written since Phase 2, with the
 * documented fallback to assignedTo for leads from before it (the field is then missing).
 */
function creditedTo(field: 'firstContactOwner' | 'closedOwner', owner: Owner) {
  return {
    $or: [
      owner === null ? { [field]: { $type: 'null' } } : { [field]: owner },
      { [field]: { $exists: false }, assignedTo: owner },
    ],
  };
}

export const firstContactOwnerIs = (owner: Owner) => creditedTo('firstContactOwner', owner);
export const closedOwnerIs = (owner: Owner) => creditedTo('closedOwner', owner);

/** The same rule inside an aggregate: whose first contact / closed lead it is. */
export const FIRST_CONTACT_OWNER = {
  $cond: [
    { $eq: [{ $type: '$firstContactOwner' }, 'missing'] },
    '$assignedTo',
    '$firstContactOwner',
  ],
};
export const CLOSED_OWNER = {
  $cond: [{ $eq: [{ $type: '$closedOwner' }, 'missing'] }, '$assignedTo', '$closedOwner'],
};

/** Contacted: a recorded first contact, or a status past New (older leads). */
export const CONTACTED_FILTER = {
  $or: [{ firstContactAt: { $ne: null } }, { status: { $in: ['contacted', 'qualified', 'won'] } }],
};
export const CONTACTED_EXPR = {
  $or: [
    { $ne: [{ $ifNull: ['$firstContactAt', null] }, null] },
    { $in: ['$status', ['contacted', 'qualified', 'won']] },
  ],
};

/**
 * Lost leads that reached Qualified before reachedQualifiedAt existed, from their history.
 * Bounded: only changes since `since` (the range start: a lead created in the range can only
 * have been qualified after it). Without a start there is no bound, so none are returned and
 * such older leads don't count as Qualified (documented limitation; new leads carry the date).
 */
export async function legacyQualifiedLeadIds(since: Date | undefined): Promise<Types.ObjectId[]> {
  if (since === undefined) return [];
  const filter: Record<string, unknown> = {
    type: 'status_changed',
    'payload.to': 'qualified',
    createdAt: { $gte: since },
  };
  return Activity.distinct('leadId', filter);
}

/** Reached Qualified: Qualified or Won now, or a recorded / historical visit to Qualified. */
export function qualifiedFilter(legacyIds: Types.ObjectId[]) {
  return {
    $or: [
      { status: { $in: ['qualified', 'won'] } },
      { reachedQualifiedAt: { $ne: null } },
      { status: 'lost', reachedQualifiedAt: { $exists: false }, _id: { $in: legacyIds } },
    ],
  };
}
export function qualifiedExpr(legacyIds: Types.ObjectId[]) {
  return {
    $or: [
      { $in: ['$status', ['qualified', 'won']] },
      { $ne: [{ $ifNull: ['$reachedQualifiedAt', null] }, null] },
      {
        $and: [
          { $eq: ['$status', 'lost'] },
          { $eq: [{ $type: '$reachedQualifiedAt' }, 'missing'] },
          { $in: ['$_id', legacyIds] },
        ],
      },
    ],
  };
}

/** History entries that give a lead to an agent (never "unassigned"). */
export const ASSIGNMENT_EVENT_TYPES = ['created', 'assigned', 'reassigned'] as const;

/** The agent an assignment event gave the lead to (null for a "created" without agent). */
export const ASSIGNMENT_RECIPIENT = {
  $cond: [{ $eq: ['$type', 'created'] }, '$payload.assignedTo', '$payload.to'],
};

/** Leads given to `agentId` by an assignment event inside `bounds` (distinct ids). */
export async function leadsAssignedInRange(
  agentId: Types.ObjectId,
  bounds: { $gte?: Date; $lte?: Date },
): Promise<Types.ObjectId[]> {
  const forms = idForms(agentId);
  return Activity.distinct('leadId', {
    type: { $in: [...ASSIGNMENT_EVENT_TYPES] },
    createdAt: bounds,
    $or: [
      { type: 'created', 'payload.assignedTo': { $in: forms } },
      { type: { $in: ['assigned', 'reassigned'] }, 'payload.to': { $in: forms } },
    ],
  });
}
