import { Router } from 'express';
import * as ctrl from '../controllers/hq.controller.js';
import { auth, staff } from '../middleware/auth.js';

// Arcella HQ, the company's own workspace (docs/ARCELLA_API_ARCHITECTURE.md). Everything after /me needs two-factor sign-in.
const router = Router();

router.use(auth);
router.get('/me', staff(false), ctrl.me);
router.use(staff());
router.get('/departments', ctrl.departments);

export default router;
