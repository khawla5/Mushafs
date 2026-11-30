/**
 * The demo's in-browser database and workflow engine.
 * Everything a tester does is kept in this browser only (localStorage) — nothing is sent anywhere.
 * The workflow functions mirror backend/src/services/workflow.service.ts so the demo behaves like the real system.
 */
import { buildSeed, TEMPLATE_ROUNDS } from './seed';
import { hizbs, templates } from './data';

export class DemoError extends Error {
  constructor(public status: number, public code: string, public details?: unknown) { super(code); }
}
export const fail = (status: number, code: string, details?: unknown): never => { throw new DemoError(status, code, details); };

type Row = Record<string, any>;
export interface DB {
  v: number; seq: number;
  users: Row[]; noteTypes: Row[]; settings: Row;
  projects: Row[]; members: Row[]; sessions: Row[]; versions: Row[]; rounds: Row[]; notes: Row[]; corrections: Row[];
  events: Row[]; timers: Row[]; quality: Row[]; finalAssignments: Row[]; distributions: Row[]; generalNotes: Row[];
  excuses: Row[]; sittings: Row[]; notifications: Row[]; audit: Row[]; ratings: Row[]; privateData: Record<number, Row>;
}

// ------------------------------------------------------------------ persistence (this browser only)
const KEY = 'mushafs.demo.state';
const VERSION = 1;

function load(): DB {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DB;
      if (parsed?.v === VERSION) return parsed;
    }
  } catch { /* private mode / corrupted: start fresh */ }
  return buildSeed(VERSION);
}

export const db: DB = load();

let saveTimer: ReturnType<typeof setTimeout> | null = null;
export function save() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* quota: keep working in memory */ }
  }, 50);
}

/** Back to the starting data (the demo bar's "Reset" button). */
export function resetDemo() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

// ------------------------------------------------------------------ small helpers
export const now = () => new Date().toISOString();
export const nextId = () => ++db.seq;
export const userById = (id: number | null | undefined) => db.users.find((u) => u.id === id);
export const nameOf = (id: number | null | undefined) => (id ? userById(id)?.full_name ?? '—' : null);
export const projectById = (id: number) => db.projects.find((p) => p.id === id);
export const sessionById = (id: number) => db.sessions.find((s) => s.id === id);
export const roundById = (id: number | null | undefined) => (id ? db.rounds.find((r) => r.id === id) : undefined);
export const usersWithRoles = (roles: string[]) => db.users.filter((u) => u.is_active && u.roles.some((r: string) => roles.includes(r))).map((u) => u.id);

export function currentTeam(projectId: number) {
  const team: Record<string, any> = { final_reviewer: [] as number[] };
  for (const m of db.members) {
    if (m.project_id !== projectId || m.removed_at) continue;
    if (m.team_role === 'final_reviewer') team.final_reviewer.push(m.user_id);
    else team[m.team_role] = m.user_id;
  }
  return team as { mujiz?: number; technician?: number; reviewer1?: number; reviewer2?: number; mixing_lead?: number; final_reviewer: number[] };
}
export const teamRolesOf = (projectId: number, userId: number) =>
  db.members.filter((m) => m.project_id === projectId && m.user_id === userId && !m.removed_at).map((m) => m.team_role as string);
export function mixingLeadsFor(projectId: number) {
  const t = currentTeam(projectId);
  return t.mixing_lead ? [t.mixing_lead] : usersWithRoles(['mixing_lead']);
}

export function notify(userIds: (number | null | undefined)[], kind: string, params: Row, link: string | null, projectId: number | null = null) {
  const ids = [...new Set(userIds.filter((x): x is number => typeof x === 'number'))];
  for (const user_id of ids) {
    db.notifications.push({ id: nextId(), user_id, kind, params, link, project_id: projectId, read_at: null, created_at: now() });
  }
}

export function audit(userId: number | null, action: string, entity: string, entityId: string | number | null, details: Row | null = null) {
  db.audit.push({ id: nextId(), action, entity, entity_id: entityId === null ? null : String(entityId), user_id: userId, details, ip: 'متصفحك', created_at: now() });
}

// ------------------------------------------------------------------ timers (TMR-01..04)
const HOURS: Record<string, string> = {
  editing: 'editing_hours', review: 'review_hours', decision: 'decision_hours', corrections: 'corrections_hours',
  quality_rating: 'quality_rating_hours', mixing: 'mixing_hours',
};
const plusHours = (iso: string, h: number) => new Date(new Date(iso).getTime() + h * 3_600_000).toISOString();

export function startTimer(t: { projectId: number; sessionId?: number | null; roundId?: number | null; qualityRatingId?: number | null; stage: string; assigneeId: number | null | undefined }) {
  const s = db.settings;
  const allowed = Number(s[HOURS[t.stage]] ?? 48);
  const started = now();
  const due = plusHours(started, allowed);
  db.timers.push({
    id: nextId(), project_id: t.projectId, session_id: t.sessionId ?? null, round_id: t.roundId ?? null, quality_rating_id: t.qualityRatingId ?? null,
    stage: t.stage, assignee_id: t.assigneeId ?? null, allowed_hours: allowed, started_at: started, due_at: due,
    red_at: plusHours(due, s.orange_grace_hours), pm_red_at: plusHours(due, s.orange_grace_hours + s.pm_grace_hours), alert_level: 0, completed_at: null,
  });
}

export function completeTimers(f: { stage: string; sessionId?: number; roundId?: number; qualityRatingId?: number; projectId?: number }) {
  for (const t of db.timers) {
    if (t.completed_at || t.stage !== f.stage) continue;
    if (f.sessionId && t.session_id !== f.sessionId) continue;
    if (f.roundId && t.round_id !== f.roundId) continue;
    if (f.qualityRatingId && t.quality_rating_id !== f.qualityRatingId) continue;
    if (f.projectId && t.project_id !== f.projectId) continue;
    t.completed_at = now();
  }
}

/** Alert level right now (stored level for the starting data, or computed from the due times). */
export function alertOf(t: Row) {
  const n = Date.now();
  const computed = n >= Date.parse(t.pm_red_at) ? 3 : n >= Date.parse(t.red_at) ? 2 : n >= Date.parse(t.due_at) ? 1 : 0;
  return Math.max(t.alert_level ?? 0, computed);
}
export const openTimers = (f: (t: Row) => boolean = () => true) => db.timers.filter((t) => !t.completed_at && f(t));

// ------------------------------------------------------------------ workflow (mirrors workflow.service.ts)
export function setStage(s: Row, to: string, action: string, actorId: number | null, details: Row | null = null) {
  db.events.push({ id: nextId(), session_id: s.id, from_stage: s.stage, to_stage: to, action, actor_id: actorId, details, created_at: now() });
  s.stage = to;
  s.stage_entered_at = now();
}

const templateRounds = (projectId: number) => {
  const p = projectById(projectId)!;
  return (templates.find((t) => t.id === p.template_id)?.review_rounds ?? TEMPLATE_ROUNDS) as string[];
};
export const approvedVersion = (sessionId: number, kind: 'raw' | 'mixed') => db.versions.find((v) => v.session_id === sessionId && v.kind === kind && v.is_approved);

export function approveProject(projectId: number, actorId: number) {
  const p = projectById(projectId) ?? fail(404, 'project_not_found');
  if (p.status !== 'pending_approval') fail(409, 'project_already_approved');
  const usesHizb = p.project_type === 'mushaf';
  for (let n = 1; n <= p.session_count; n++) {
    const h = usesHizb ? hizbs[n - 1] : null;
    db.sessions.push({
      id: nextId(), project_id: p.id, number: n, title: null, start_surah: h?.start_surah ?? null, start_ayah: h?.start_ayah ?? null,
      end_surah: h?.end_surah ?? null, end_ayah: h?.end_ayah ?? null, stage: 'pending', stage_entered_at: now(), recorded_at: null,
      current_round_id: null, next_round_index: 0, ready_for_mixing_at: null, mixed_at: null, done_at: null,
    });
  }
  Object.assign(p, { status: 'approved', approved_by: actorId, approved_at: now(), updated_at: now() });
  const team = currentTeam(projectId);
  notify([...usersWithRoles(['production_manager']), p.reader_id, team.mujiz, team.technician, team.reviewer1, team.reviewer2, team.mixing_lead], 'project_approved', { project: p.title }, `/projects/${projectId}`, projectId);
}

export function startProject(projectId: number, actorId: number) {
  const p = projectById(projectId) ?? fail(404, 'project_not_found');
  if (p.status !== 'approved') fail(409, 'project_not_in_approved_state');
  const team = currentTeam(projectId);
  const missing = (['mujiz', 'technician', 'reviewer1', 'reviewer2'] as const).filter((r) => !team[r]);
  if (missing.length) fail(400, 'team_incomplete', { missing });
  if (!p.recording_weekdays?.length) fail(400, 'recording_days_required');
  Object.assign(p, { status: 'recording', started_at: now(), updated_at: now() });
  db.quality.push({ id: nextId(), project_id: projectId, session_id: null, version_id: null, kind: 'first', verdict: null, notes: null, requested_at: now(), requested_by: actorId, rated_at: null, rated_by: null });
  notify(mixingLeadsFor(projectId), 'project_started_quality', { project: p.title }, `/projects/${projectId}`, projectId);
  notify([p.reader_id, team.mujiz, team.technician, team.reviewer1, team.reviewer2], 'project_started', { project: p.title }, `/projects/${projectId}`, projectId);
}

export function markSessionsRecorded(projectId: number, sessionIds: number[], actorId: number) {
  const team = currentTeam(projectId);
  for (const id of sessionIds) {
    const s = sessionById(id)!;
    if (s.stage !== 'pending') continue;
    s.recorded_at = now();
    setStage(s, 'editing', 'recorded', actorId);
    startTimer({ projectId, sessionId: id, stage: 'editing', assigneeId: team.technician });
  }
  const p = projectById(projectId)!;
  if (!db.sessions.some((s) => s.project_id === projectId && s.stage === 'pending')) p.recording_completed_at ??= now();
}

export function uploadReason(s: Row, project: Row, kind: 'raw' | 'mixed') {
  const finalPhase = roundById(s.current_round_id)?.round_type === 'final';
  if (kind === 'raw') {
    if (s.stage === 'editing') return 'initial';
    if (s.stage === 'in_corrections' && !finalPhase) return 'corrections';
    return fail(409, 'raw_upload_not_allowed_in_stage');
  }
  if (s.stage === 'ready_for_mixing' && project.status === 'mixing') return 'mixed';
  if (s.stage === 'mixed' && project.status === 'mixing') return 'remix';
  if (s.stage === 'in_corrections' && finalPhase) return 'final_corrections';
  return fail(409, 'mixed_upload_not_allowed_in_stage');
}

export function registerVersion(sessionId: number, kind: 'raw' | 'mixed', file: { name: string; type: string; size: number }, reason: string, actorId: number) {
  const no = Math.max(0, ...db.versions.filter((v) => v.session_id === sessionId && v.kind === kind).map((v) => v.version_no)) + 1;
  for (const v of db.versions) if (v.session_id === sessionId && v.kind === kind) v.is_approved = false;
  const v = {
    id: nextId(), session_id: sessionId, kind, version_no: no, original_name: file.name, mime_type: file.type || 'audio/wav', size_bytes: file.size,
    duration_sec: null, light_status: 'ready', is_approved: true, upload_reason: reason, uploaded_at: now(), uploaded_by: actorId,
  };
  db.versions.push(v);
  return v;
}

export function afterUpload(sessionId: number, version: Row, reason: string, actorId: number) {
  const s = sessionById(sessionId)!;
  const project = projectById(s.project_id)!;
  if (reason === 'initial') {
    completeTimers({ sessionId: s.id, stage: 'editing' });
    attachFirstQualitySample(s, version);
    startNextRound(s, actorId);
  } else if (reason === 'corrections' || reason === 'final_corrections') {
    for (const c of db.corrections) {
      if (c.session_id === s.id && c.status === 'open') Object.assign(c, { status: 'done', done_by: actorId, done_at: now(), done_version_id: version.id });
    }
    completeTimers({ sessionId: s.id, stage: 'corrections' });
    if (reason === 'final_corrections') {
      s.mixed_at = now();
      s.done_at = now();
      setStage(s, 'done', 'final_corrections_uploaded', actorId, { version_id: version.id });
      checkProjectDone(project);
    } else {
      setStage(s, s.stage, 'corrections_uploaded', actorId, { version_id: version.id });
      advance(s, actorId);
    }
  } else {
    s.mixed_at = now();
    if (s.stage !== 'mixed') setStage(s, 'mixed', 'mixed_uploaded', actorId, { version_id: version.id });
    checkAllMixed(project);
  }
}

function attachFirstQualitySample(s: Row, version: Row) {
  const q = db.quality.find((x) => x.project_id === s.project_id && x.kind === 'first' && !x.session_id);
  if (!q) return;
  Object.assign(q, { session_id: s.id, version_id: version.id, requested_at: now() });
  const leads = mixingLeadsFor(s.project_id);
  startTimer({ projectId: s.project_id, sessionId: s.id, qualityRatingId: q.id, stage: 'quality_rating', assigneeId: leads[0] });
  notify(leads, 'quality_sample_ready', { session: s.number }, `/sessions/${s.id}`, s.project_id);
}

const ROUND_SEAT: Record<string, 'reviewer1' | 'reviewer2' | 'technician'> = { first: 'reviewer1', second: 'reviewer2', technical: 'technician' };

export function startRound(s: Row, roundType: string, reviewerId: number, versionId: number, actorId: number | null, finalAssignmentId: number | null = null, notifyReviewer = true) {
  const no = Math.max(0, ...db.rounds.filter((r) => r.session_id === s.id).map((r) => r.round_no)) + 1;
  const round = {
    id: nextId(), session_id: s.id, version_id: versionId, round_type: roundType, round_no: no, reviewer_id: reviewerId, status: 'open', result: null,
    assigned_at: now(), first_opened_at: null, submitted_at: null, final_assignment_id: finalAssignmentId,
  };
  db.rounds.push(round);
  s.current_round_id = round.id;
  setStage(s, 'in_review', `round_started_${roundType}`, actorId, { round_id: round.id, reviewer_id: reviewerId });
  startTimer({ projectId: s.project_id, sessionId: s.id, roundId: round.id, stage: 'review', assigneeId: reviewerId });
  if (notifyReviewer) notify([reviewerId], 'review_assigned', { session: s.number, round: roundType }, `/sessions/${s.id}`, s.project_id);
  return round;
}

function startNextRound(s: Row, actorId: number | null) {
  const rounds = templateRounds(s.project_id);
  const idx = s.next_round_index as number;
  if (idx >= rounds.length) {
    s.ready_for_mixing_at = now();
    s.current_round_id = null;
    setStage(s, 'ready_for_mixing', 'raw_ready', actorId);
    checkAllReady(s.project_id);
    return;
  }
  const type = rounds[idx];
  const reviewer = currentTeam(s.project_id)[ROUND_SEAT[type]];
  if (!reviewer) fail(400, 'team_incomplete');
  const version = approvedVersion(s.id, 'raw') ?? fail(409, 'no_approved_version');
  s.next_round_index = idx + 1;
  startRound(s, type, reviewer!, version.id, actorId);
}

export function advance(s: Row, actorId: number | null) {
  if (roundById(s.current_round_id)?.round_type === 'final') {
    s.done_at = now();
    setStage(s, 'done', 'final_review_passed', actorId);
    checkProjectDone(projectById(s.project_id)!);
    return;
  }
  startNextRound(s, actorId);
}

function nothingToFix(s: Row, actorId: number | null) {
  if (db.settings.auto_pass_no_notes) return advance(s, actorId);
  setStage(s, 'awaiting_pass', 'awaiting_one_click_pass', actorId);
  notify([currentTeam(s.project_id).technician], 'session_awaiting_pass', { session: s.number }, `/sessions/${s.id}`, s.project_id);
}

const noteType = (id: number) => db.noteTypes.find((t) => t.id === id);

export function submitRound(roundId: number, actorId: number) {
  const round = roundById(roundId) ?? fail(400, 'round_not_found');
  if (round.status !== 'open') fail(409, 'round_already_submitted');
  if (round.reviewer_id !== actorId) fail(400, 'not_round_reviewer');
  const s = sessionById(round.session_id)!;
  if (s.current_round_id !== round.id || s.stage !== 'in_review') fail(409, 'round_not_current');
  const notes = db.notes.filter((n) => n.round_id === round.id);
  const result = notes.length ? 'notes' : 'no_notes';
  Object.assign(round, { status: 'submitted', result, submitted_at: now() });
  completeTimers({ roundId: round.id, stage: 'review' });
  db.events.push({ id: nextId(), session_id: s.id, from_stage: s.stage, to_stage: s.stage, action: 'round_submitted', actor_id: actorId, details: { round_id: round.id, result, notes: notes.length }, created_at: now() });
  if (!notes.length) { nothingToFix(s, actorId); return { result }; }
  if (round.round_type === 'final') {
    setStage(s, 'pm_forward', 'final_notes_to_pm', actorId);
    notify(usersWithRoles(['production_manager']), 'final_notes_received', { session: s.number, count: notes.length }, `/sessions/${s.id}`, s.project_id);
    return { result };
  }
  routeNotesToMujiz(s, notes, actorId);
  return { result };
}

function createCorrection(n: Row) {
  if (db.corrections.some((c) => c.note_id === n.id)) return;
  db.corrections.push({
    id: nextId(), note_id: n.id, session_id: n.session_id, status: 'open', is_rerecord: false, surah: n.surah, ayah_from: n.ayah, ayah_to: n.ayah,
    created_at: now(), done_at: null, done_by: null, verified_at: null, verified_by: null,
  });
}

function routeNotesToMujiz(s: Row, notes: Row[], actorId: number | null) {
  const team = currentTeam(s.project_id);
  let pending = 0;
  for (const n of notes) {
    if (db.settings.technical_notes_to_technician && noteType(n.note_type_id)?.is_technical) {
      Object.assign(n, { routed_to_technician: true, current_decision: 'technician', decided_at: now() });
      createCorrection(n);
    } else pending++;
  }
  if (pending > 0) {
    setStage(s, 'in_decision', 'notes_to_mujiz', actorId, { notes: pending });
    startTimer({ projectId: s.project_id, sessionId: s.id, stage: 'decision', assigneeId: team.mujiz });
    notify([team.mujiz], 'notes_awaiting_decision', { session: s.number, count: pending }, `/sessions/${s.id}`, s.project_id);
  } else afterDecisionsComplete(s, actorId);
}

export function forwardFinalNotes(sessionId: number, actorId: number) {
  const s = sessionById(sessionId)!;
  if (s.stage !== 'pm_forward') fail(409, 'nothing_to_forward');
  const notes = db.notes.filter((n) => n.round_id === s.current_round_id);
  for (const n of notes) Object.assign(n, { forwarded_by: actorId, forwarded_at: now() });
  routeNotesToMujiz(s, notes, actorId);
}

export function decideNote(noteId: number, decision: string, comment: string | null, actorId: number) {
  const note = db.notes.find((n) => n.id === noteId) ?? fail(400, 'note_not_found');
  const s = sessionById(note.session_id)!;
  if (s.stage !== 'in_decision') fail(409, 'session_not_awaiting_decisions');
  if (note.round_id !== s.current_round_id) fail(409, 'note_not_in_current_round');
  if (note.routed_to_technician) fail(409, 'note_routed_to_technician');
  note.decisions = [...(note.decisions ?? []), { decision, comment, decided_at: now(), by: actorId }];
  Object.assign(note, { current_decision: decision, decided_at: now() });
  if (decision === 'accept' || decision === 'technician') createCorrection(note);
  else db.corrections = db.corrections.filter((c) => !(c.note_id === noteId && c.status === 'open'));
  const open = db.notes.filter((n) => n.round_id === s.current_round_id && (!n.current_decision || n.current_decision === 'studio')).length;
  if (open === 0) {
    completeTimers({ sessionId: s.id, stage: 'decision' });
    afterDecisionsComplete(s, actorId);
  }
  return { remaining: open };
}

function afterDecisionsComplete(s: Row, actorId: number | null) {
  const open = db.corrections.filter((c) => c.session_id === s.id && c.status === 'open');
  if (!open.length) return nothingToFix(s, actorId);
  const team = currentTeam(s.project_id);
  const finalPhase = roundById(s.current_round_id)?.round_type === 'final';
  const assignee = finalPhase ? mixingLeadsFor(s.project_id)[0] ?? team.technician : team.technician;
  setStage(s, 'in_corrections', 'corrections_required', actorId, { count: open.length });
  startTimer({ projectId: s.project_id, sessionId: s.id, stage: 'corrections', assigneeId: assignee });
  const recipients = finalPhase ? [team.technician, ...mixingLeadsFor(s.project_id)] : [team.technician];
  notify(recipients, 'corrections_required', { session: s.number, count: open.length }, `/sessions/${s.id}`, s.project_id);
}

export function passSession(sessionId: number, actorId: number) {
  const s = sessionById(sessionId)!;
  if (s.stage !== 'awaiting_pass') fail(409, 'session_not_awaiting_pass');
  advance(s, actorId);
}

export function addExtraRound(sessionId: number, reviewerId: number, actorId: number) {
  const s = sessionById(sessionId)!;
  if (!['awaiting_pass', 'ready_for_mixing'].includes(s.stage)) fail(409, 'extra_round_not_allowed_in_stage');
  if (s.stage === 'ready_for_mixing' && projectById(s.project_id)!.status !== 'recording') fail(409, 'project_already_mixing');
  const version = approvedVersion(s.id, 'raw') ?? fail(409, 'no_approved_version');
  return startRound(s, 'extra', reviewerId, version.id, actorId);
}

function checkAllReady(projectId: number) {
  const ss = db.sessions.filter((s) => s.project_id === projectId);
  if (!ss.length || ss.some((s) => s.stage !== 'ready_for_mixing')) return;
  const p = projectById(projectId)!;
  if (p.status !== 'recording') return;
  Object.assign(p, { status: 'mixing', mixing_started_at: now(), updated_at: now() });
  const leads = mixingLeadsFor(projectId);
  startTimer({ projectId, stage: 'mixing', assigneeId: leads[0] });
  notify([...leads, ...usersWithRoles(['production_manager'])], 'project_ready_for_mixing', { project: p.title }, `/projects/${projectId}`, projectId);
}

function checkAllMixed(project: Row) {
  const ss = db.sessions.filter((s) => s.project_id === project.id);
  if (ss.some((s) => s.stage !== 'mixed')) return;
  completeTimers({ projectId: project.id, stage: 'mixing' });
  notify(usersWithRoles(['production_manager']), 'project_mixed', { project: project.title }, `/projects/${project.id}`, project.id);
}

export function startFinalReview(projectId: number, parts: { reviewerId: number; from: number; to: number }[], splitLabel: string, actorId: number) {
  const p = projectById(projectId) ?? fail(400, 'project_not_found');
  if (p.status !== 'mixing') fail(409, 'project_not_in_mixing');
  const ss = db.sessions.filter((s) => s.project_id === projectId);
  if (ss.some((s) => s.stage !== 'mixed')) fail(409, 'not_all_sessions_mixed');
  const sorted = [...parts].sort((a, b) => a.from - b.from);
  let expected = 1;
  for (const part of sorted) {
    if (part.from !== expected || part.to < part.from) fail(400, 'final_split_not_contiguous');
    expected = part.to + 1;
  }
  if (expected !== p.session_count + 1) fail(400, 'final_split_incomplete');
  for (const part of sorted) {
    if (!userById(part.reviewerId)?.roles.includes('reviewer')) fail(400, 'invalid_final_reviewer');
    if (!db.members.some((m) => m.project_id === projectId && m.user_id === part.reviewerId && m.team_role === 'final_reviewer' && !m.removed_at)) {
      db.members.push({ id: nextId(), project_id: projectId, user_id: part.reviewerId, team_role: 'final_reviewer', assigned_at: now(), assigned_by: actorId, removed_at: null, removed_by: null, change_reason: null });
    }
    const a = { id: nextId(), project_id: projectId, reviewer_id: part.reviewerId, session_from: part.from, session_to: part.to, split_label: splitLabel, created_by: actorId, created_at: now() };
    db.finalAssignments.push(a);
    for (const s of ss.filter((x) => x.number >= part.from && x.number <= part.to).sort((x, y) => x.number - y.number)) {
      const mixed = approvedVersion(s.id, 'mixed') ?? fail(409, 'no_mixed_version');
      startRound(s, 'final', part.reviewerId, mixed.id, actorId, a.id, false);
    }
    notify([part.reviewerId], 'final_review_assigned', { project: p.title, from: part.from, to: part.to }, `/projects/${projectId}`, projectId);
  }
  Object.assign(p, { status: 'final_review', final_review_started_at: now(), updated_at: now() });
}

function checkProjectDone(project: Row) {
  const ss = db.sessions.filter((s) => s.project_id === project.id);
  if (ss.some((s) => s.stage !== 'done')) return;
  if (project.status !== 'final_review') return;
  Object.assign(project, { status: 'distribution', updated_at: now() });
  notify([...usersWithRoles(['production_manager', 'admin']), project.reader_id], 'project_ready_for_distribution', { project: project.title }, `/projects/${project.id}`, project.id);
}
