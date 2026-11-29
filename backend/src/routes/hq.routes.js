import { Router } from 'express';
import { CASE_KEYS, PRIORITIES } from '../config/cases.js';
import { DEPARTMENT_KEYS, INCIDENT_CATEGORIES, INCIDENT_STAGES, LEVELS, SEVERITIES } from '../config/hq.js';
import { GRANTABLE } from '../config/permissions.js';
import * as cases from '../controllers/cases.controller.js';
import { INCOME_SOURCE_KEYS, MAX_RUPEES, PAYMENT_METHOD_KEYS } from '../config/finance.js';
import * as extras from '../controllers/extras.controller.js';
import * as finance from '../controllers/finance.controller.js';
import * as governance from '../controllers/governance.controller.js';
import * as ctrl from '../controllers/hq.controller.js';
import { auth, can, staff } from '../middleware/auth.js';
import { writeLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { bool, listQuery, optionalId, required, text, z } from '../utils/zod.js';

const placement = z.object({ department: z.enum(DEPARTMENT_KEYS), level: z.enum(LEVELS) });
const inviteSchema = z.object({ email: z.email().max(200), title: required(80, 2), department: z.enum(DEPARTMENT_KEYS), level: z.enum(LEVELS) });
const updateSchema = z.object({
  title: required(80, 2).optional(),
  departments: z.array(placement).min(1).max(DEPARTMENT_KEYS.length).optional(),
  manager: optionalId,
  permissions: z.array(z.enum(GRANTABLE)).max(GRANTABLE.length).optional(),
});
const incidentSchema = z.object({
  title: required(160, 3),
  severity: z.enum(SEVERITIES),
  category: z.enum(INCIDENT_CATEGORIES),
  services: z.array(required(60)).max(10).optional(),
  affected: text(200).optional(),
  detectedAt: z.coerce.date().optional(),
});
const incidentChanges = incidentSchema.pick({ severity: true, services: true, affected: true }).partial().extend({
  status: z.enum(INCIDENT_STAGES).optional(),
  commander: optionalId,
  owner: optionalId,
  rootCause: text(3000).optional(),
  preventive: z.array(required(300)).max(20).optional(),
});
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-04-01')
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), 'Use a real date');
const incomeSchema = z.object({
  // In rupees, up to two decimal places (paise); stored in paise.
  amount: z.coerce
    .number()
    .positive()
    .max(MAX_RUPEES)
    .refine((value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6, 'Use at most two decimal places'),
  source: z.enum(INCOME_SOURCE_KEYS),
  payer: required(120, 2),
  receivedOn: day,
  method: z.enum(PAYMENT_METHOD_KEYS),
  reference: text(80).optional(),
  note: text(300).optional(),
});
const objectiveSchema = z.object({ title: required(120, 2), metric: text(120).optional(), target: text(60).optional(), due: z.coerce.date().optional(), done: z.boolean().optional() });

// Arcella HQ, the company's own workspace (docs/ARCELLA_API_ARCHITECTURE.md). Everything after the invitation needs an
// active employee record and two-factor sign-in.
const router = Router();

router.use(auth);
router.get('/me', ctrl.me);
router.post('/invitation/:answer', validate(z.object({ answer: z.enum(['accept', 'decline']) }), 'params'), ctrl.answerInvitation);
router.use(staff);
router.get('/overview', can('analytics:read'), ctrl.overview);
router.get('/departments', ctrl.departments);
router.get('/departments/:key', ctrl.department);
router.put('/departments/:key/objectives', writeLimiter, validate(z.object({ objectives: z.array(objectiveSchema).max(20) })), ctrl.setObjectives);
router.get('/employees', validate(listQuery({ department: z.enum(DEPARTMENT_KEYS).optional(), status: z.enum(['active', 'invited', 'offboarded']).optional() }), 'query'), ctrl.employees);
router.get('/employees/:id', ctrl.employee);
router.post('/employees/invite', can('employees:manage'), writeLimiter, validate(inviteSchema), ctrl.invite);
router.patch('/employees/:id', can('employees:manage'), writeLimiter, validate(updateSchema), ctrl.updateEmployee);
router.get('/cases', validate(listQuery({ type: z.enum(CASE_KEYS).optional(), mine: bool, done: bool, overdue: bool }), 'query'), cases.list);
router.post('/cases', writeLimiter, validate(z.object({ type: z.enum(CASE_KEYS), title: required(160, 3), priority: z.enum(PRIORITIES).optional(), due: z.coerce.date().optional(), fields: z.record(z.string(), z.unknown()).optional() })), cases.create);
router.get('/cases/:id', cases.get);
router.patch('/cases/:id', writeLimiter, validate(z.object({ assignee: optionalId, priority: z.enum(PRIORITIES).optional(), due: z.coerce.date().optional(), fields: z.record(z.string(), z.unknown()).optional() })), cases.update);
router.post('/cases/:id/transition', writeLimiter, validate(z.object({ to: required(30), note: text(1000).optional() })), cases.transition);
router.post('/cases/:id/notes', writeLimiter, validate(z.object({ text: required(2000) })), cases.addNote);
router.get('/approvals', validate(listQuery({ status: z.enum(['pending', 'approved', 'rejected', 'expired']).optional() }), 'query'), governance.approvals);
router.post('/approvals/:id/decision', writeLimiter, validate(z.object({ approve: z.boolean(), reason: text(500).optional() })), governance.decideApproval);
router.get('/incidents', validate(listQuery({ open: bool }), 'query'), governance.incidents);
router.post('/incidents', can('incidents:manage'), writeLimiter, validate(incidentSchema), governance.openIncident);
router.get('/incidents/:id', governance.incident);
router.patch('/incidents/:id', can('incidents:manage'), writeLimiter, validate(incidentChanges), governance.updateIncident);
router.post('/incidents/:id/timeline', can('incidents:manage'), writeLimiter, validate(z.object({ kind: z.enum(['update', 'action', 'communication']), text: required(2000) })), governance.addTimeline);
router.get('/engineering', can('system:read'), governance.engineering);
router.get('/flags', can('system:read'), governance.flags);
router.put('/flags/:key', can('flags:manage'), validate(z.object({ enabled: z.boolean() })), governance.setFeatureFlag);
router.get('/announcements', can('announcements:send'), validate(listQuery(), 'query'), extras.announcements);
router.post('/announcements', can('announcements:send'), writeLimiter, validate(z.object({ title: required(120, 3), body: text(600).optional(), link: z.string().regex(/^\/[\w\-/?=&.]*$/, 'Use a link inside Arcella, like /communities').max(200).optional(), until: z.coerce.date().refine((date) => date > new Date(), 'Choose an end in the future') })), extras.announce);
router.post('/announcements/:id/end', can('announcements:send'), extras.endAnnouncement);
// Money: income recorded by finance staff, and paid expenses (controllers/finance.controller.js).
router.get('/finance', can('finance:manage'), validate(z.object({ from: day.optional(), to: day.optional() }), 'query'), finance.summary);
router.get('/finance/options', can('finance:manage'), finance.options);
router.get('/finance/income', can('finance:manage'), validate(listQuery({ source: z.enum(INCOME_SOURCE_KEYS).optional() }), 'query'), finance.list);
router.post('/finance/income', can('finance:manage'), writeLimiter, validate(incomeSchema), finance.create);
router.post('/finance/income/:id/void', can('finance:manage'), writeLimiter, validate(z.object({ reason: required(300, 3) })), finance.voidIncome);
router.post('/employees/:id/offboard', can('employees:manage'), validate(z.object({ reason: required(300) })), ctrl.offboard);

export default router;
