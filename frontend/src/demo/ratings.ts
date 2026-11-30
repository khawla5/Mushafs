/** Staff ratings for the static demo: same JSON shapes as backend/src/controllers/ratings.controller.ts. */
import { ago, nameOf, projectById, users, type DemoProject } from './data';

const CRITERIA: Record<string, string[]> = {
  reader: ['timeliness', 'recitation_accuracy', 'voice_performance', 'corrections_response'],
  mujiz: ['decision_speed', 'decision_accuracy', 'timeliness', 'cooperation'],
  technician: ['timeliness', 'editing_quality', 'corrections_speed', 'recording_quality'],
  reviewer: ['note_accuracy', 'timeliness', 'note_clarity', 'cooperation'],
  mixing_lead: ['mixing_quality', 'quality_checks', 'timeliness', 'cooperation'],
};
const group = (role: string) => (role.startsWith('reviewer') || role === 'final_reviewer' ? 'reviewer' : role);
const ORDER = [...new Set(Object.values(CRITERIA).flat())];
const ROLE_ORDER = ['reader', 'mujiz', 'technician', 'reviewer1', 'reviewer2', 'final_reviewer', 'mixing_lead'];
const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null);

// [project, person, role, rater, stars per criterion, general notes, days ago]
const SEED: [number, number, string, number, number[], string | null, number][] = [
  [1, 6, 'reader', 3, [5, 4, 5, 4], 'أداء متقن والتزام واضح بالمواعيد.', 6],
  [1, 6, 'reader', 2, [4, 4, 5, 4], null, 4],
  [1, 4, 'mujiz', 3, [3, 5, 4, 5], 'الأحكام دقيقة، ويُرجى تسريع البت في الملاحظات.', 6],
  [1, 5, 'technician', 3, [4, 4, 3, 5], 'تحتاج التصحيحات إلى وقت أقل.', 5],
  [1, 5, 'technician', 1, [4, 5, 4, 4], null, 3],
  [1, 7, 'reviewer1', 3, [5, 3, 4, 4], 'ملاحظات دقيقة، مع تأخر في بعض الجولات.', 5],
  [1, 8, 'reviewer2', 3, [4, 4, 4, 5], null, 5],
  [2, 11, 'reader', 3, [5, 5, 5, 5], 'تلاوة ممتازة من أول جلسة.', 20],
  [2, 10, 'mixing_lead', 3, [5, 4, 4, 5], 'جودة مكساج عالية.', 9],
  [2, 10, 'mixing_lead', 2, [4, 4, 5, 4], null, 8],
  [2, 7, 'reviewer1', 3, [4, 5, 4, 4], null, 30],
  [2, 9, 'final_reviewer', 1, [5, 4, 5, 4], 'مراجعة نهائية دقيقة وفي وقتها.', 2],
  [3, 12, 'reader', 3, [4, 5, 4, 5], null, 40],
  [3, 5, 'technician', 1, [5, 5, 4, 5], 'عمل سريع ومتقن.', 40],
];

const ratings = SEED.map(([project_id, user_id, project_role, rated_by, stars, comment, days], i) => ({
  id: i + 1, project_id, user_id, project_role, rated_by,
  scores: Object.fromEntries(CRITERIA[group(project_role)].map((c, k) => [c, stars[k]])),
  overall: avg(stars)!, comment, updated_at: ago(24 * days),
}));

function averages(rows: { scores: Record<string, number> }[]) {
  const acc: Record<string, number[]> = {};
  for (const r of rows) for (const [k, v] of Object.entries(r.scores)) (acc[k] ??= []).push(v);
  return Object.fromEntries(Object.keys(acc).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)).map((k) => [k, avg(acc[k])]));
}

export function projectRatings(p: DemoProject, meId: number) {
  const people = [{ user_id: p.reader_id, project_role: 'reader' }, ...p.team.map((m) => ({ user_id: m.user_id, project_role: m.team_role }))];
  const members = people
    .sort((a, b) => ROLE_ORDER.indexOf(a.project_role) - ROLE_ORDER.indexOf(b.project_role))
    .map((m) => {
      const mine = ratings.filter((r) => r.project_id === p.id && r.user_id === m.user_id && r.project_role === m.project_role);
      return {
        ...m, full_name: nameOf(m.user_id), current: true, criteria: CRITERIA[group(m.project_role)],
        average: avg(mine.map((r) => r.overall)),
        ratings: mine.map((r) => ({ ...r, rated_by_name: nameOf(r.rated_by), mine: r.rated_by === meId })),
      };
    });
  return { members };
}

function person(userId: number, withRater: boolean) {
  const rows = ratings.filter((r) => r.user_id === userId).map((r) => ({
    id: r.id, project_id: r.project_id, project_title: projectById(r.project_id)?.title, project_role: r.project_role,
    scores: r.scores, overall: r.overall, comment: r.comment, updated_at: r.updated_at,
    ...(withRater ? { rated_by: r.rated_by, rated_by_name: nameOf(r.rated_by) } : {}),
  }));
  return { average: avg(rows.map((r) => r.overall)), criteria: averages(rows), ratings: rows };
}

export const myRatings = (meId: number) => person(meId, false);

export function userRatings(userId: number) {
  const u = users.find((x) => x.id === userId);
  return { user: { id: userId, full_name: u?.full_name ?? '—', roles: u?.roles ?? [] }, ...person(userId, true) };
}

export function staffOverview() {
  const rated = ['reader', 'mujiz', 'technician', 'reviewer', 'mixing_lead'];
  return {
    staff: users
      .filter((u) => u.roles.some((r) => rated.includes(r)))
      .map((u) => {
        const rows = ratings.filter((r) => r.user_id === u.id);
        return {
          id: u.id, full_name: u.full_name, roles: u.roles, is_active: true, count: rows.length,
          average: avg(rows.map((r) => r.overall)), projects: new Set(rows.map((r) => r.project_id)).size,
          last_rated_at: rows.length ? rows.map((r) => r.updated_at).sort().pop() : null,
        };
      })
      .sort((a, b) => a.full_name.localeCompare(b.full_name, 'ar')),
  };
}

export const ratingCriteria = () => ({ criteria: CRITERIA });
