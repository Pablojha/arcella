import { Router } from 'express';
import * as ctrl from '../controllers/extras.controller.js';
import { auth } from '../middleware/auth.js';
import { writeLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { required, z } from '../utils/zod.js';

// Smaller member features: recommendations, collections of saved posts and the team's announcements.
const router = Router();

router.get('/announcements/current', auth, ctrl.currentAnnouncement);
router.get('/users/:id/recommendations', auth, ctrl.recommendations);
router.post('/users/:id/recommendations', auth, writeLimiter, validate(z.object({ relationship: required(80, 2), text: required(2000, 20) })), ctrl.recommend);
router.patch('/recommendations/:recommendationId', auth, validate(z.object({ status: z.enum(['shown', 'hidden']) })), ctrl.setRecommendation);
router.delete('/recommendations/:recommendationId', auth, ctrl.removeRecommendation);
router.get('/collections', auth, ctrl.collections);
router.post('/collections', auth, writeLimiter, validate(z.object({ name: required(40) })), ctrl.createCollection);
router.delete('/collections/:id', auth, ctrl.removeCollection);
router.put('/collections/:id/posts/:postId', auth, ctrl.toggleInCollection);

export default router;
