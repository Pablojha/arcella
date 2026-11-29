/**
 * Arcella HQ: the company's ten departments. One person may work in several; a department's heads run it. The keys
 * are stored on employee records, so never rename one.
 */
export const DEPARTMENTS = [
  { key: 'executive', name: 'Executive Office', responsibilities: 'Company direction, people, approvals and oversight of every department.' },
  { key: 'product', name: 'Product and Design', responsibilities: 'Roadmap, feature requests, design reviews, experiments and releases.' },
  { key: 'engineering', name: 'Engineering, AI and Infrastructure', responsibilities: 'The platform, its reliability and security, incidents and feature flags.' },
  { key: 'community', name: 'Community and Content Operations', responsibilities: 'Communities, colleges, content quality and moderator teams.' },
  { key: 'trust', name: 'Trust, Safety and Integrity', responsibilities: 'Reports, investigations, enforcement and appeals.' },
  { key: 'growth', name: 'Growth, Marketing and Brand', responsibilities: 'Campaigns, referrals, announcements and the brand.' },
  { key: 'partnerships', name: 'Business Development and Partnerships', responsibilities: 'Colleges, firms and recruiters as partners, from first contact to renewal.' },
  { key: 'support', name: 'Customer Support and Success', responsibilities: 'Member requests, problem reports and the help center.' },
  { key: 'careers', name: 'Careers, Education and Opportunities', responsibilities: 'Employers, job and internship quality, career events and mentorship.' },
  { key: 'finance', name: 'Finance, Legal and Governance', responsibilities: 'Expenses, contracts, compliance and risks.' },
];

export const DEPARTMENT_KEYS = DEPARTMENTS.map(({ key }) => key);

export const LEVELS = ['head', 'lead', 'member', 'intern'];

/** Incidents: SEV-1 is a critical outage, active compromise or data exposure; SEV-4 a minor issue. */
export const SEVERITIES = ['SEV-1', 'SEV-2', 'SEV-3', 'SEV-4'];
export const INCIDENT_CATEGORIES = ['infrastructure', 'application', 'security', 'data', 'community', 'privacy', 'business', 'operations'];
/** The lifecycle, in order. An incident only moves forward, and is reviewed only once its root cause is written down. */
export const INCIDENT_STAGES = ['detected', 'classified', 'assigned', 'contained', 'recovered', 'resolved', 'reviewed'];
