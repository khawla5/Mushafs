import type { Request, Response } from 'express';
import { many, one, query } from '../config/db.js';
import { hasRole, isManagement } from '../middleware/auth.js';
import { assertProjectView } from '../services/access.service.js';
import { audit } from '../services/audit.service.js';
import { notify } from '../services/notifications.service.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/http.js';

/**
 * Staff performance ratings. Center management, the general supervisor and the production manager rate
 * each person on their work in a project, 1–5 stars per criterion. Criteria depend on the person's role.
 * The rated person sees their own ratings (without the rater's name).
 */
export const PROJECT_ROLES = ['reader', 'mujiz', 'technician', 'reviewer1', 'reviewer2', 'final_reviewer', 'mixing_lead'] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

export const CRITERIA: Record<string, string[]> = {
  reader: ['timeliness', 'recitation_accuracy', 'voice_performance', 'corrections_response'],
  mujiz: ['decision_speed', 'decision_accuracy', 'timeliness', 'cooperation'],
  technician: ['timeliness', 'editing_quality', 'corrections_speed', 'recording_quality'],
  reviewer: ['note_accuracy', 'timeliness', 'note_clarity', 'cooperation'],
  mixing_lead: ['mixing_quality', 'quality_checks', 'timeliness', 'cooperation'],
};

/** reviewer1 / reviewer2 / final_reviewer share the reviewer criteria. */
export const criteriaGroup = (role: string) => (role.startsWith('reviewer') || role === 'final_reviewer' ? 'reviewer' : role);

const average = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null);

/** Every criterion in display order (JSONB does not keep key order). */
const CRITERION_ORDER = [...new Set(Object.values(CRITERIA).flat())];
const byOrder = (a: string, b: string) => CRITERION_ORDER.indexOf(a) - CRITERION_ORDER.indexOf(b);

/** Scores in the role's criteria order. */
function ordered<T extends { scores: Record<string, number>; project_role: string }>(row: T): T {
  const keys = CRITERIA[criteriaGroup(row.project_role)];
  return { ...row, scores: Object.fromEntries(keys.filter((k) => k in row.scores).map((k) => [k, row.scores[k]])) };
}

/** Per-criterion averages over a list of ratings. */
function criterionAverages(rows: { scores: Record<string, number> }[]) {
  const acc: Record<string, number[]> = {};
  for (const r of rows) for (const [k, v] of Object.entries(r.scores)) (acc[k] ??= []).push(v);
  return Object.fromEntries(Object.keys(acc).sort(byOrder).map((k) => [k, average(acc[k])]));
}

export async function listCriteria(_req: Request, res: Response) {
  res.json({ criteria: CRITERIA });
}

/** Everyone who worked on the project (reader + current and former team members) with their ratings. */
async function projectPeople(projectId: number) {
  return many<{ user_id: number; full_name: string; project_role: string; current: boolean }>(
    `SELECT p.reader_id AS user_id, u.full_name, 'reader' AS project_role, true AS current
       FROM projects p JOIN users u ON u.id = p.reader_id WHERE p.id = $1
     UNION ALL
     SELECT m.user_id, u.full_name, m.team_role::text, bool_or(m.removed_at IS NULL)
       FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = $1
       GROUP BY m.user_id, u.full_name, m.team_role`,
    [projectId],
  );
}

const ROLE_ORDER = ['reader', 'mujiz', 'technician', 'reviewer1', 'reviewer2', 'final_reviewer', 'mixing_lead'];

export async function projectRatings(req: Request, res: Response) {
  const projectId = Number(req.params.id);
  await assertProjectView(req.user!, projectId);
  if (!isManagement(req.user)) throw forbidden();
  const people = await projectPeople(projectId);
  const ratings = await many(
    `SELECT r.id, r.user_id, r.project_role, r.rated_by, u.full_name AS rated_by_name, r.scores, r.overall::float AS overall,
            r.comment, r.updated_at
       FROM staff_ratings r JOIN users u ON u.id = r.rated_by
      WHERE r.project_id = $1 ORDER BY r.updated_at DESC`,
    [projectId],
  );
  const members = people
    .sort((a, b) => ROLE_ORDER.indexOf(a.project_role) - ROLE_ORDER.indexOf(b.project_role) || a.full_name.localeCompare(b.full_name))
    .map((p) => {
      const mine = ratings.filter((r) => r.user_id === p.user_id && r.project_role === p.project_role);
      return {
        ...p,
        criteria: CRITERIA[criteriaGroup(p.project_role)],
        average: average(mine.map((r) => r.overall)),
        ratings: mine.map((r) => ordered({ ...r, mine: r.rated_by === req.user!.id })),
      };
    });
  res.json({ members });
}

export async function rateMember(req: Request, res: Response) {
  const projectId = Number(req.params.id);
  const access = await assertProjectView(req.user!, projectId);
  if (!isManagement(req.user)) throw forbidden();
  if (['pending_approval', 'cancelled'].includes(access.project.status)) throw conflict('project_not_ratable');
  const b = req.body as { user_id: number; project_role: ProjectRole; scores: Record<string, number>; comment: string | null };
  if (b.user_id === req.user!.id) throw badRequest('cannot_rate_self');

  const worked = (await projectPeople(projectId)).some((p) => p.user_id === b.user_id && p.project_role === b.project_role);
  if (!worked) throw badRequest('not_in_project_role');

  const expected = CRITERIA[criteriaGroup(b.project_role)];
  const keys = Object.keys(b.scores);
  if (keys.length !== expected.length || !expected.every((k) => Number.isInteger(b.scores[k]) && b.scores[k] >= 1 && b.scores[k] <= 5)) {
    throw badRequest('invalid_scores');
  }
  const scores = Object.fromEntries(expected.map((k) => [k, b.scores[k]]));
  const overall = average(Object.values(scores))!;

  const row = await one(
    `INSERT INTO staff_ratings (project_id, user_id, project_role, rated_by, scores, overall, comment)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (project_id, user_id, project_role, rated_by)
     DO UPDATE SET scores = EXCLUDED.scores, overall = EXCLUDED.overall, comment = EXCLUDED.comment, updated_at = now()
     RETURNING id, (xmax = 0) AS created`,
    [projectId, b.user_id, b.project_role, req.user!.id, scores, overall, b.comment],
  );
  await audit(req.user!.id, row!.created ? 'staff_rated' : 'staff_rating_updated', 'project', projectId,
    { rating_id: row!.id, user_id: b.user_id, project_role: b.project_role, overall }, undefined, req);
  if (row!.created) {
    await notify([b.user_id], { kind: 'rating_received', params: { project: access.project.title }, link: '/profile#ratings', projectId });
  }
  res.status(row!.created ? 201 : 200).json({ id: row!.id, overall });
}

export async function deleteRating(req: Request, res: Response) {
  const id = Number(req.params.id);
  const r = await one('SELECT * FROM staff_ratings WHERE id = $1', [id]);
  if (!r) throw notFound('rating_not_found');
  if (r.rated_by !== req.user!.id && !hasRole(req.user, 'admin')) throw forbidden();
  await query('DELETE FROM staff_ratings WHERE id = $1', [id]);
  await audit(req.user!.id, 'staff_rating_deleted', 'project', r.project_id, { rating_id: id, user_id: r.user_id, project_role: r.project_role }, undefined, req);
  res.json({ ok: true });
}

/** Management overview: every rated role holder with their overall average. */
export async function staffOverview(_req: Request, res: Response) {
  const rows = await many(
    `SELECT u.id, u.full_name, u.roles::text[] AS roles, u.is_active,
            count(r.id)::int AS count, round(avg(r.overall), 2)::float AS average,
            count(DISTINCT r.project_id)::int AS projects, max(r.updated_at) AS last_rated_at
       FROM users u LEFT JOIN staff_ratings r ON r.user_id = u.id
      WHERE u.roles && ARRAY['reader','mujiz','technician','reviewer','mixing_lead']::user_role[]
      GROUP BY u.id ORDER BY u.full_name`,
  );
  res.json({ staff: rows });
}

async function personRatings(userId: number, withRater: boolean) {
  const rows = await many(
    `SELECT r.id, r.project_id, p.title AS project_title, r.project_role, r.scores, r.overall::float AS overall, r.comment, r.updated_at
            ${withRater ? ', r.rated_by, u.full_name AS rated_by_name' : ''}
       FROM staff_ratings r JOIN projects p ON p.id = r.project_id JOIN users u ON u.id = r.rated_by
      WHERE r.user_id = $1 ORDER BY r.updated_at DESC`,
    [userId],
  );
  return { average: average(rows.map((r) => r.overall)), criteria: criterionAverages(rows), ratings: rows.map(ordered) };
}

export async function userRatings(req: Request, res: Response) {
  const userId = Number(req.params.id);
  const user = await one('SELECT id, full_name, roles::text[] AS roles FROM users WHERE id = $1', [userId]);
  if (!user) throw notFound('user_not_found');
  res.json({ user, ...(await personRatings(userId, true)) });
}

export async function myRatings(req: Request, res: Response) {
  res.json(await personRatings(req.user!.id, false));
}
