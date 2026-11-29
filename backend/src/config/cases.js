/**
 * Arcella HQ's workflow types. Each lists its department, its statuses (a case starts at the first; `done` ones are
 * finished), the moves people may make in HQ, the permission needed to work on it, and how many hours it may stay
 * open before it's escalated. Moves not listed happen only when the work is done in the tool that owns it (the report
 * queue, the support queue, the verification queue, firm moderation), so a decision is never recorded in two places.
 */
export const CASE_TYPES = {
  support: {
    label: 'Support request',
    department: 'support',
    permission: 'support:answer',
    statuses: ['new', 'assigned', 'in_progress', 'waiting', 'resolved', 'closed'],
    done: ['resolved', 'closed'],
    moves: { new: ['assigned', 'in_progress'], assigned: ['in_progress'], in_progress: ['waiting', 'resolved'], waiting: ['in_progress', 'resolved'], resolved: ['in_progress'] },
    hours: 24,
  },
  moderation: {
    label: 'Moderation',
    department: 'trust',
    permission: 'reports:resolve',
    statuses: ['new', 'investigating', 'actioned', 'dismissed'],
    done: ['actioned', 'dismissed'],
    moves: { new: ['investigating'] },
    hours: 24,
  },
  appeal: {
    label: 'Appeal',
    department: 'trust',
    permission: 'reports:resolve',
    statuses: ['new', 'reviewing', 'upheld', 'overturned'],
    done: ['upheld', 'overturned'],
    moves: { new: ['reviewing', 'upheld', 'overturned'], reviewing: ['upheld', 'overturned'] },
    hours: 72,
    // Decided by someone other than the moderator who made the decision being appealed.
    independent: true,
  },
  verification: {
    label: 'College verification',
    department: 'community',
    permission: 'users:verify',
    statuses: ['new', 'reviewing', 'approved', 'rejected'],
    done: ['approved', 'rejected'],
    moves: { new: ['reviewing'] },
    hours: 72,
  },
  firm_verification: {
    label: 'Firm verification',
    department: 'partnerships',
    permission: 'firms:moderate',
    statuses: ['new', 'reviewing', 'verified', 'declined'],
    done: ['verified', 'declined'],
    moves: { new: ['reviewing'], reviewing: ['declined'] },
    hours: 7 * 24,
  },
};

export const CASE_KEYS = Object.keys(CASE_TYPES);
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
