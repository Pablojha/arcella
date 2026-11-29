import { Router } from 'express';
import { COMMUNITY_TOPICS } from '../config/constants.js';
import * as ctrl from '../controllers/communities.controller.js';
import { auth } from '../middleware/auth.js';
import { writeLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { bool, listQuery, required, text, z } from '../utils/zod.js';

const communitySchema = z.object({
  name: required(60, 3),
  about: text(2000).optional(),
  topic: z.enum(COMMUNITY_TOPICS),
  rules: z.array(z.object({ title: required(100, 2), detail: text(500).optional() })).max(10).optional(),
});

const router = Router();

router.use(auth);
router.get('/', validate(listQuery({ topic: z.enum(COMMUNITY_TOPICS).optional(), mine: bool }), 'query'), ctrl.list);
router.post('/', writeLimiter, validate(communitySchema), ctrl.create);
router.get('/:slug', ctrl.get);
router.patch('/:id', writeLimiter, validate(communitySchema.partial()), ctrl.update);
router.delete('/:id', ctrl.remove);
router.post('/:id/join', ctrl.join);
router.get('/:id/members', validate(listQuery({ banned: bool }), 'query'), ctrl.members);
router.put('/:id/moderators/:userId', ctrl.setModerator);
router.delete('/:id/moderators/:userId', ctrl.setModerator);
router.put('/:id/bans/:userId', ctrl.ban);
router.delete('/:id/bans/:userId', ctrl.ban);

export default router;
