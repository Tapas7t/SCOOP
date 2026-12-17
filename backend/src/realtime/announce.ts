// Tells agents about leads just given to them, and every screen of the business that leads
// moved. Runs inside the caller's tenant context.
import type { Types } from 'mongoose';
import { Lead } from '../modules/leads/lead.model.js';
import { emitToUser, leadsChanged } from './hub.js';

/** Above this many leads per agent, send one list refresh instead of one toast per lead. */
const PER_LEAD_LIMIT = 10;

export async function announceAssignments(
  moves: { agentId: Types.ObjectId; leadIds: Types.ObjectId[] }[],
): Promise<void> {
  const all = moves.flatMap((m) => m.leadIds);
  if (all.length === 0) return;
  const small = moves.filter((m) => m.leadIds.length > 0 && m.leadIds.length <= PER_LEAD_LIMIT);
  const names = new Map<string, string>();
  if (small.length > 0) {
    const leads = await Lead.find({ _id: { $in: small.flatMap((m) => m.leadIds) } }).select('name');
    for (const lead of leads) names.set(lead.id, lead.name);
  }
  for (const move of small) {
    for (const id of move.leadIds) {
      const name = names.get(id.toString());
      if (name !== undefined) {
        emitToUser(move.agentId.toString(), 'lead:assigned', { leadId: id.toString(), name });
      }
    }
  }
  leadsChanged(all);
}
