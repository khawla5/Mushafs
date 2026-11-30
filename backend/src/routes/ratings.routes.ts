import { Router } from 'express';
import { z } from 'zod';
import * as r from '../controllers/ratings.controller.js';
import { MANAGEMENT, requireRoles } from '../middleware/auth.js';
import { idParam, optionalText, validate } from '../middleware/validate.js';
import { ah } from '../utils/http.js';

/** Staff performance ratings (center management, general supervisor, production manager). */
const router = Router();

router.get('/ratings/criteria', ah(r.listCriteria));
router.get('/ratings/me', ah(r.myRatings));
router.get('/ratings/staff', requireRoles(...MANAGEMENT), ah(r.staffOverview));
router.get('/ratings/users/:id', requireRoles(...MANAGEMENT), validate(idParam, 'params'), ah(r.userRatings));
router.get('/projects/:id/ratings', requireRoles(...MANAGEMENT), validate(idParam, 'params'), ah(r.projectRatings));
router.put(
  '/projects/:id/ratings',
  requireRoles(...MANAGEMENT),
  validate(idParam, 'params'),
  validate(z.object({
    user_id: z.number().int().positive(),
    project_role: z.enum(r.PROJECT_ROLES),
    scores: z.record(z.string().max(40), z.number().int().min(1).max(5)),
    comment: optionalText(2000),
  })),
  ah(r.rateMember),
);
router.delete('/ratings/:id', requireRoles(...MANAGEMENT), validate(idParam, 'params'), ah(r.deleteRating));

export default router;
