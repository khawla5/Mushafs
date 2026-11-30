/**
 * In-browser API for the static demo. Answers the same JSON shapes as the real backend for every
 * screen, and carries out every action (uploads, notes, rulings, corrections, mixing, final review,
 * distribution, ratings…) against the demo store, which is saved in this browser only.
 */
import { personas, surahs, templates } from './data';
import {
  addExtraRound, advance as _advance, afterUpload, alertOf, approveProject, approvedVersion, audit, currentTeam, db, decideNote, DemoError, fail,
  forwardFinalNotes, markSessionsRecorded, mixingLeadsFor, nameOf, nextId, notify, now, openTimers, passSession, projectById, registerVersion,
  roundById, save, sessionById, startFinalReview, startProject, startTimer, completeTimers, submitRound, teamRolesOf, uploadReason, userById, usersWithRoles,
} from './store';
import { avg, criteriaGroup, RATING_CRITERIA } from './seed';
import { demoAudio } from './mode';

export { DemoError };
void _advance;

// ------------------------------------------------------------------ persona (who is "signed in")
const PERSONA_KEY = 'mushafs.demo.persona';
export function currentPersona() {
  let key = 'production_manager';
  try { key = localStorage.getItem(PERSONA_KEY) || key; } catch { /* ignore */ }
  return personas.find((p) => p.key === key) ?? personas[0];
}
export function setPersona(key: string) {
  try { localStorage.setItem(PERSONA_KEY, key); } catch { /* ignore */ }
}
const me = () => userById(currentPersona().userId)!;
const MGMT = ['admin', 'supervisor', 'production_manager'];
const isMgmt = () => me().roles.some((r: string) => MGMT.includes(r));
const has = (...roles: string[]) => me().roles.some((r: string) => roles.includes(r));
const need = (ok: boolean, code = 'forbidden') => { if (!ok) fail(403, code); };

// ------------------------------------------------------------------ view helpers
const surah = (n: number | null) => (n ? surahs[n - 1] : null);
const template = (id: number) => templates.find((t) => t.id === id)!;
const sessionsOf = (projectId: number) => db.sessions.filter((s) => s.project_id === projectId).sort((a, b) => a.number - b.number);
const noteTypeOf = (id: number) => db.noteTypes.find((t) => t.id === id)!;

function canView(p: any) {
  if (isMgmt()) return true;
  if (p.status === 'pending_approval') return false;
  return p.reader_id === me().id || teamRolesOf(p.id, me().id).length > 0;
}
function viewProject(id: number) {
  const p = projectById(id) ?? fail(404, 'project_not_found');
  if (!canView(p)) fail(403, 'not_project_member');
  return p;
}

const sessionTimers = (sid: number) => openTimers((t) => t.session_id === sid);
const sessionAlert = (sid: number) => Math.max(0, ...sessionTimers(sid).map(alertOf));

function sessionRow(s: any) {
  const a = surah(s.start_surah), b = surah(s.end_surah);
  const rr = roundById(s.current_round_id);
  const timers = sessionTimers(s.id);
  return {
    id: s.id, number: s.number, title: s.title, start_surah: s.start_surah, start_ayah: s.start_ayah, end_surah: s.end_surah, end_ayah: s.end_ayah,
    stage: s.stage, stage_entered_at: s.stage_entered_at, recorded_at: s.recorded_at, ready_for_mixing_at: s.ready_for_mixing_at, mixed_at: s.mixed_at, done_at: s.done_at,
    start_surah_ar: a?.name_ar, start_surah_en: a?.name_en, end_surah_ar: b?.name_ar, end_surah_en: b?.name_en,
    current_round_type: rr?.round_type ?? null, current_reviewer_id: rr?.reviewer_id ?? null, current_reviewer_name: nameOf(rr?.reviewer_id),
    unread: !!rr && rr.status === 'open' && !rr.first_opened_at,
    alert_level: Math.max(0, ...timers.map(alertOf)), due_at: timers.map((t) => t.due_at).sort()[0] ?? null,
    notes_count: db.notes.filter((n) => n.session_id === s.id).length,
    open_corrections: db.corrections.filter((c) => c.session_id === s.id && c.status === 'open').length,
    raw_version: approvedVersion(s.id, 'raw')?.version_no ?? null,
    mixed_version: approvedVersion(s.id, 'mixed')?.version_no ?? null,
  };
}

function projectStats(pid: number) {
  const ss = sessionsOf(pid);
  const c = (...st: string[]) => ss.filter((s) => st.includes(s.stage)).length;
  return { total: ss.length, recorded: ss.length - c('pending'), ready: c('ready_for_mixing', 'mixed', 'done'), mixed: c('mixed', 'done'), done: c('done') };
}

function projectRow(p: any) {
  const st = projectStats(p.id);
  return {
    ...p, template_code: template(p.template_id).code, uses_hizb_ranges: template(p.template_id).uses_hizb_ranges, reader_name: nameOf(p.reader_id),
    recorded_count: st.recorded, ready_count: st.ready, done_count: st.done,
    alert_level: Math.max(0, ...openTimers((t) => t.project_id === p.id).map(alertOf)),
  };
}

const versionOut = (v: any) => ({ ...v, uploaded_by_name: nameOf(v.uploaded_by) });
function noteOut(n: any) {
  const t = noteTypeOf(n.note_type_id);
  const r = roundById(n.round_id);
  const su = surah(n.surah);
  return {
    ...n, type_code: t.code, type_ar: t.name_ar, type_en: t.name_en, is_technical: t.is_technical, is_clear_error: t.is_clear_error,
    author_name: nameOf(n.author_id), surah_ar: su?.name_ar, surah_en: su?.name_en, round_type: r?.round_type, round_no: r?.round_no,
    decisions: (n.decisions ?? []).map((d: any) => ({ ...d, by: nameOf(d.by) })),
  };
}

function sessionDetail(id: number) {
  const s = sessionById(id) ?? fail(404, 'session_not_found');
  const p = viewProject(s.project_id);
  const uid = me().id;
  const round = roundById(s.current_round_id);
  if (round && round.status === 'open' && round.reviewer_id === uid && !round.first_opened_at) {
    round.first_opened_at = now();
    save();
  }
  const a = surah(s.start_surah), b = surah(s.end_surah);
  const roles = teamRolesOf(p.id, uid);
  const finalPhase = round?.round_type === 'final';
  const versions = db.versions.filter((v) => v.session_id === id).sort((x, y) => x.kind.localeCompare(y.kind) || y.version_no - x.version_no);
  const rounds = db.rounds.filter((r) => r.session_id === id).sort((x, y) => x.round_no - y.round_no).map((r) => {
    const v = db.versions.find((x) => x.id === r.version_id);
    return { ...r, reviewer_name: nameOf(r.reviewer_id), version_kind: v?.kind, version_no: v?.version_no, notes_count: db.notes.filter((n) => n.round_id === r.id).length };
  });
  const notes = db.notes.filter((n) => n.session_id === id).map(noteOut)
    .sort((x, y) => (x.round_no ?? 0) - (y.round_no ?? 0) || x.timestamp_sec - y.timestamp_sec);
  const corrections = db.corrections.filter((c) => c.session_id === id).map((c) => {
    const n = db.notes.find((x) => x.id === c.note_id);
    return { ...c, note_body: n?.body, timestamp_sec: n?.timestamp_sec, round_id: n?.round_id, done_by_name: nameOf(c.done_by), verified_by_name: nameOf(c.verified_by) };
  });
  return {
    session: {
      ...s, start_surah_ar: a?.name_ar, start_surah_en: a?.name_en, end_surah_ar: b?.name_ar, end_surah_en: b?.name_en,
      project_title: p.title, project_status: p.status, session_count: p.session_count, riwayah: p.riwayah, reader_name: nameOf(p.reader_id),
    },
    versions: versions.map(versionOut),
    rounds,
    notes,
    corrections,
    events: db.events.filter((e) => e.session_id === id).sort((x, y) => x.created_at.localeCompare(y.created_at) || x.id - y.id).map((e) => ({ ...e, actor_name: nameOf(e.actor_id) })),
    quality: db.quality.filter((q) => q.session_id === id).map((q) => ({ ...q, rated_by_name: nameOf(q.rated_by) })),
    timers: sessionTimers(id).map((t) => ({ stage: t.stage, started_at: t.started_at, due_at: t.due_at, red_at: t.red_at, pm_red_at: t.pm_red_at, alert_level: alertOf(t), allowed_hours: t.allowed_hours, assignee_name: nameOf(t.assignee_id) })),
    current_round: round ?? null,
    can: {
      upload_raw: roles.includes('technician') && (s.stage === 'editing' || (s.stage === 'in_corrections' && !finalPhase)),
      upload_mixed: (roles.includes('mixing_lead') && p.status === 'mixing' && ['ready_for_mixing', 'mixed'].includes(s.stage))
        || ((roles.includes('mixing_lead') || roles.includes('technician')) && s.stage === 'in_corrections' && finalPhase),
      review: !!round && round.status === 'open' && round.reviewer_id === uid && s.stage === 'in_review',
      decide: roles.includes('mujiz') && s.stage === 'in_decision',
      pass: s.stage === 'awaiting_pass' && (roles.includes('technician') || isMgmt()),
      forward: s.stage === 'pm_forward' && has('production_manager', 'admin'),
      extra_round: isMgmt() && (s.stage === 'awaiting_pass' || (s.stage === 'ready_for_mixing' && p.status === 'recording')),
      edit_corrections: roles.includes('technician') || (finalPhase && roles.includes('mixing_lead')),
      verify_corrections: roles.includes('mujiz'),
      rate_quality: roles.includes('mixing_lead'),
    },
  };
}

// ------------------------------------------------------------------ recording day (ATT-01..07)
const SEAT_ORDER = ['reader', 'mujiz', 'technician'];
function mySeats(p: any) {
  const team = currentTeam(p.id);
  const seats: string[] = [];
  if (p.reader_id === me().id) seats.push('reader');
  if (team.mujiz === me().id) seats.push('mujiz');
  if (team.technician === me().id) seats.push('technician');
  return seats;
}
const openSitting = (pid: number) => db.sittings.find((x) => x.project_id === pid && !x.closed_at);
const brief = (s: any) => {
  if (!s) return null;
  const a = surah(s.start_surah), b = surah(s.end_surah);
  return { id: s.id, number: s.number, title: s.title, stage: s.stage, start_surah: s.start_surah, start_ayah: s.start_ayah, end_surah: s.end_surah, end_ayah: s.end_ayah, recorded_at: s.recorded_at, start_surah_ar: a?.name_ar, start_surah_en: a?.name_en, end_surah_ar: b?.name_ar, end_surah_en: b?.name_en };
};
const todayDate = () => new Date().toISOString().slice(0, 10);

function today(p: any) {
  const ss = sessionsOf(p.id);
  const pending = ss.filter((s) => s.stage === 'pending');
  const previous = ss.filter((s) => s.stage !== 'pending').pop();
  const sitting = openSitting(p.id);
  const done = new Set((sitting?.checkins ?? []).map((c: any) => c.role));
  const seats = mySeats(p);
  const lastTech = db.sittings.filter((x) => x.project_id === p.id).flatMap((x) => x.checkins).filter((c: any) => c.role === 'technician').map((c: any) => c.checked_in_at).sort().pop() ?? null;
  return {
    project: { id: p.id, title: p.title, status: p.status, recording_weekdays: p.recording_weekdays, sessions_per_day: p.sessions_per_day },
    today: todayDate(),
    is_recording_day: p.recording_weekdays.includes(new Date().getDay()),
    previous: brief(previous), next: brief(pending[0]), upcoming: pending.slice(1, 6).map(brief),
    sitting: sitting ? { id: sitting.id, date: sitting.sitting_date, opened_at: sitting.opened_at, checkins: sitting.checkins.map((c: any) => ({ ...c, full_name: nameOf(c.user_id) })) } : null,
    my_seats: seats,
    can_check_in: Object.fromEntries(SEAT_ORDER.map((role, i) => [role, p.status === 'recording' && seats.includes(role) && !done.has(role) && SEAT_ORDER.slice(0, i).every((r) => done.has(r))])),
    excuse_window: { opens_at: lastTech, cutoff_next_day: new Date(new Date(todayDate()).getTime() + 24 * 3_600_000).toISOString() },
  };
}

function checkIn(pid: number, b: any) {
  const p = projectById(pid) ?? fail(400, 'project_not_found');
  if (p.status !== 'recording') fail(409, 'project_not_recording');
  const role = b.role as string;
  need(mySeats(p).includes(role), 'not_your_seat');
  let sitting = openSitting(pid);
  if (role === 'reader') {
    if (sitting) fail(409, 'sitting_already_open');
    sitting = { id: nextId(), project_id: pid, sitting_date: todayDate(), outcome: null, outcome_note: null, opened_at: now(), closed_at: null, session_ids: [], checkins: [] };
    db.sittings.push(sitting);
  }
  if (!sitting) return fail(409, 'reader_must_check_in_first');
  const doneRoles = sitting.checkins.map((c: any) => c.role);
  if (doneRoles.includes(role)) fail(409, 'already_checked_in');
  const missing = SEAT_ORDER.slice(0, SEAT_ORDER.indexOf(role)).filter((r) => !doneRoles.includes(r));
  if (missing.length) fail(409, `${missing[0]}_must_check_in_first`);
  sitting.checkins.push({ role, user_id: me().id, checked_in_at: now() });
  let recorded: number[] = [];
  if (role === 'technician') {
    if (!b.outcome) fail(400, 'outcome_required');
    const count = b.outcome === 'full' ? 1 : b.outcome === 'two_sessions' ? 2 : 0;
    if (count) {
      const pending = sessionsOf(pid).filter((s) => s.stage === 'pending').slice(0, count);
      if (pending.length < count) fail(409, 'not_enough_pending_sessions');
      recorded = pending.map((s) => s.id);
      sitting.session_ids = recorded;
      markSessionsRecorded(pid, recorded, me().id);
    }
    Object.assign(sitting, { outcome: b.outcome, outcome_note: b.outcome_note ?? null, closed_at: now() });
  }
  audit(me().id, 'check_in', 'project', pid, { role, outcome: b.outcome ?? null, sitting_id: sitting.id, sessions: recorded });
  const team = currentTeam(pid);
  const nextSeat = role === 'reader' ? team.mujiz : role === 'mujiz' ? team.technician : null;
  if (nextSeat) notify([nextSeat], 'checkin_your_turn', { project: p.title }, `/projects/${pid}`, pid);
  return { sitting_id: sitting.id, recorded_sessions: recorded };
}

function attendance(projectId: number | null, userId: number | null) {
  const sittings = db.sittings
    .filter((s) => (!projectId || s.project_id === projectId) && (!userId || s.checkins.some((c: any) => c.user_id === userId)))
    .sort((a, b) => b.opened_at.localeCompare(a.opened_at))
    .map((s) => ({
      ...s, project_title: projectById(s.project_id)?.title,
      session_numbers: s.session_ids.length ? s.session_ids.map((id: number) => sessionById(id)?.number) : null,
      checkins: s.checkins.map((c: any) => ({ ...c, full_name: nameOf(c.user_id) })),
    }));
  const excuses = db.excuses
    .filter((e) => (!projectId || e.project_id === projectId) && (!userId || e.user_id === userId))
    .sort((a, b) => b.date_from.localeCompare(a.date_from))
    .map((e) => ({ ...e, project_title: projectById(e.project_id)?.title, full_name: nameOf(e.user_id) }));
  return { sittings, excuses };
}

// ------------------------------------------------------------------ home ("my work")
function timerCols(sessionId: number) {
  const ts = sessionTimers(sessionId);
  return { alert_level: Math.max(0, ...ts.map(alertOf)), due_at: ts.map((t) => t.due_at).sort()[0] ?? null };
}
const pTitle = (pid: number) => projectById(pid)?.title;
const isMember = (pid: number, role: string) => teamRolesOf(pid, me().id).includes(role);
const leadOf = (pid: number) => mixingLeadsFor(pid).includes(me().id);

function myWork() {
  const uid = me().id;
  const recording = db.projects
    .filter((p) => p.status === 'recording' && (p.reader_id === uid || isMember(p.id, 'mujiz') || isMember(p.id, 'technician')))
    .map((p) => ({ id: p.id, title: p.title, status: p.status, seat: p.reader_id === uid ? 'reader' : isMember(p.id, 'mujiz') ? 'mujiz' : 'technician' }));
  const reviews = db.rounds.filter((r) => r.reviewer_id === uid && r.status === 'open').map((r) => {
    const s = sessionById(r.session_id)!;
    return { round_id: r.id, round_type: r.round_type, assigned_at: r.assigned_at, unread: !r.first_opened_at, session_id: s.id, number: s.number, project_id: s.project_id, project_title: pTitle(s.project_id), ...timerCols(s.id) };
  }).sort((a, b) => Number(b.unread) - Number(a.unread) || a.assigned_at.localeCompare(b.assigned_at));
  const decisions = db.sessions.filter((s) => s.stage === 'in_decision' && isMember(s.project_id, 'mujiz')).map((s) => ({
    session_id: s.id, number: s.number, project_id: s.project_id, project_title: pTitle(s.project_id),
    pending_notes: db.notes.filter((n) => n.round_id === s.current_round_id && (!n.current_decision || n.current_decision === 'studio')).length, ...timerCols(s.id),
  }));
  const technician = db.sessions.filter((s) => ['editing', 'in_corrections', 'awaiting_pass'].includes(s.stage) && isMember(s.project_id, 'technician')).map((s) => ({
    session_id: s.id, number: s.number, stage: s.stage, project_id: s.project_id, project_title: pTitle(s.project_id),
    open_corrections: db.corrections.filter((c) => c.session_id === s.id && c.status === 'open').length, ...timerCols(s.id),
  })).sort((a, b) => a.stage.localeCompare(b.stage) || a.number - b.number);
  const quality = has('mixing_lead') ? db.quality.filter((q) => !q.verdict && leadOf(q.project_id)).map((q) => {
    const s = q.session_id ? sessionById(q.session_id) : null;
    return { id: q.id, kind: q.kind, requested_at: q.requested_at, session_id: s?.id ?? null, number: s?.number ?? null, project_id: q.project_id, project_title: pTitle(q.project_id) };
  }) : [];
  const mixing = has('mixing_lead') ? db.projects.filter((p) => ['mixing', 'final_review'].includes(p.status) && leadOf(p.id)).map((p) => {
    const ss = sessionsOf(p.id);
    return { project_id: p.id, project_title: p.title, status: p.status, to_mix: ss.filter((s) => s.stage === 'ready_for_mixing').length, mixed: ss.filter((s) => s.stage === 'mixed').length, final_corrections: ss.filter((s) => s.stage === 'in_corrections').length };
  }) : [];
  const finalForward = has('production_manager', 'admin') ? db.sessions.filter((s) => s.stage === 'pm_forward').map((s) => ({
    session_id: s.id, number: s.number, project_id: s.project_id, project_title: pTitle(s.project_id), notes: db.notes.filter((n) => n.round_id === s.current_round_id).length,
  })) : [];
  const management = isMgmt() ? {
    awaitingApproval: db.projects.filter((p) => p.status === 'pending_approval').map((p) => ({ id: p.id, title: p.title, created_at: p.created_at })),
    awaitingStart: db.projects.filter((p) => p.status === 'approved').map((p) => ({ id: p.id, title: p.title })),
    awaitingFinalSplit: db.projects.filter((p) => p.status === 'mixing' && sessionsOf(p.id).every((s) => s.stage === 'mixed')).map((p) => ({ id: p.id, title: p.title })),
    inDistribution: db.projects.filter((p) => p.status === 'distribution').map((p) => ({ id: p.id, title: p.title })),
    alerts: openTimers((t) => alertOf(t) >= 1).map((t) => {
      const s = t.session_id ? sessionById(t.session_id) : null;
      return { id: t.id, stage: t.stage, alert_level: alertOf(t), due_at: t.due_at, session_id: t.session_id, number: s?.number ?? null, project_id: t.project_id, project_title: pTitle(t.project_id), assignee: nameOf(t.assignee_id) };
    }).sort((a, b) => b.alert_level - a.alert_level || a.due_at.localeCompare(b.due_at)).slice(0, 50),
  } : null;
  return { recording, reviews, decisions, technician, quality, mixing, finalForward, management };
}

// ------------------------------------------------------------------ dashboard & reports
function dashboard(view: string) {
  const detailed = view === 'detailed' && isMgmt();
  const live = db.projects.filter((p) => !['pending_approval', 'cancelled'].includes(p.status));
  const items = live.map((p) => {
    const st = projectStats(p.id);
    const progress = { total: st.total, recorded: st.recorded, reviewed: st.ready, mixed: st.mixed, done: st.done };
    const dist = db.distributions.filter((d) => d.project_id === p.id);
    const reach = { recipients: new Set(dist.map((d) => d.recipient)).size, countries: new Set(dist.map((d) => d.country)).size, deliveries: dist.length };
    if (!detailed) return { id: p.id, title: p.title, type: p.project_type, riwayah: p.riwayah, status: p.status, progress, distribution: reach };
    const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 100);
    const ring = p.id === 1
      ? { recording: { recorded: st.recorded, expected: 36, pct: Math.min(100, pct(st.recorded, 36)), status: 'on_plan' }, editing: { on_time: 30, late: 2, pct: 94 }, reviews: { on_time: 52, late: 9, pct: 85 }, quality: { accepted: 41, missed: 3, pct: 93 } }
      : p.id === 2
        ? { recording: { recorded: 60, expected: 60, pct: 100, status: 'on_plan' }, editing: { on_time: 58, late: 2, pct: 97 }, reviews: { on_time: 160, late: 14, pct: 92 }, quality: { accepted: 77, missed: 2, pct: 97 } }
        : { recording: { recorded: st.recorded, expected: st.recorded || 1, pct: st.recorded ? 100 : 0, status: 'on_plan' }, editing: { on_time: st.recorded, late: 0, pct: 100 }, reviews: { on_time: st.ready, late: 0, pct: 100 }, quality: { accepted: 0, missed: 0, pct: 100 } };
    const timers = openTimers((t) => t.project_id === p.id);
    const alerts = { orange: timers.filter((t) => alertOf(t) === 1).length, red: timers.filter((t) => alertOf(t) >= 2).length };
    const health = alerts.red ? { color: 'red', reason: 'red_alerts', value: alerts.red } : alerts.orange ? { color: 'blue', reason: 'orange_alerts', value: alerts.orange } : { color: 'green', reason: null, value: null };
    const stalls = sessionsOf(p.id).filter((s) => sessionAlert(s.id) > 0).map((s) => ({ id: s.id, number: s.number, stage: s.stage, stage_entered_at: s.stage_entered_at, alert_level: sessionAlert(s.id), assignee: nameOf(sessionTimers(s.id)[0]?.assignee_id) }));
    return { id: p.id, title: p.title, type: p.project_type, riwayah: p.riwayah, status: p.status, reader_name: nameOf(p.reader_id), progress, rings: ring, distribution: reach, alerts, stalls, health };
  });
  const recipients = new Set(db.distributions.map((d) => d.recipient)).size;
  const countries = new Set(db.distributions.map((d) => d.country));
  if (!detailed) return { view: 'general', projects: items, reach: { recipients, countries: countries.size } };
  const health = { green: 0, blue: 0, red: 0 } as Record<string, number>;
  for (const it of items as any[]) health[it.health.color]++;
  return { view: 'detailed', projects: items, center_health: health, reach: [...countries].map((c) => ({ country: c, recipients: new Set(db.distributions.filter((d) => d.country === c).map((d) => d.recipient)).size })) };
}

const P1 = 'مصحف الشيخ عبدالرحمن السالم', P2 = 'مصحف الشيخ يوسف البلوشي', P3 = 'الأربعون النووية';
const STATIC_REPORTS: Record<string, unknown> = {
  'stage-times': [
    { stage: 'editing', year: 2026, person: 'م. ياسر الدوسري', items: 74, avg_hours: 21.4, on_time_pct: 96 },
    { stage: 'review', year: 2026, person: 'أ. عمر الشمري', items: 72, avg_hours: 38.2, on_time_pct: 81 },
    { stage: 'review', year: 2026, person: 'أ. ماجد الزهراني', items: 96, avg_hours: 30.5, on_time_pct: 90 },
    { stage: 'review', year: 2026, person: 'أ. نايف العنزي', items: 38, avg_hours: 26.1, on_time_pct: 95 },
    { stage: 'decision', year: 2026, person: 'الشيخ محمد الأنصاري', items: 61, avg_hours: 14.8, on_time_pct: 92 },
    { stage: 'corrections', year: 2026, person: 'م. ياسر الدوسري', items: 44, avg_hours: 29.7, on_time_pct: 89 },
    { stage: 'mixing', year: 2026, person: 'م. سعد المطيري', items: 1, avg_hours: 610, on_time_pct: 0 },
  ],
  'recording-commitment': {
    projects: [{ project: P1, agreed_days: 38, recorded_days: 32, excused_days: 4, unexplained_days: 2, extra_days: 1 }],
    excuses: [{ person: 'الشيخ عبدالرحمن السالم', reason: 'موعد طبي', count: 1, late: 0, days: 1 }, { person: 'الشيخ محمد الأنصاري', reason: 'سفر', count: 1, late: 1, days: 4 }],
  },
  'clear-errors': {
    byProject: [
      { title: P1, clear_errors: 14, recorded_sessions: 32, caught_first: 9, caught_second: 4, caught_technical: 0, caught_extra: 0, caught_final: 1 },
      { title: P2, clear_errors: 19, recorded_sessions: 60, caught_first: 12, caught_second: 5, caught_technical: 0, caught_extra: 1, caught_final: 1 },
    ],
    byMujiz: [{ mujiz: 'الشيخ محمد الأنصاري', clear_errors: 33, recorded_sessions: 134, per_session: 0.25 }],
  },
  'reader-quality': [
    { title: P1, reader: 'الشيخ عبدالرحمن السالم', recorded_sessions: 32, accepted_notes: 41, notes_per_session: 1.28, by_type: { lahn_jali: 14, tajweed: 15, waqf_ibtida: 8, technical: 4 }, rerecorded_sessions: 6 },
    { title: P2, reader: 'الشيخ يوسف البلوشي', recorded_sessions: 60, accepted_notes: 77, notes_per_session: 1.28, by_type: { lahn_jali: 19, tajweed: 31, waqf_ibtida: 17, technical: 10 }, rerecorded_sessions: 11 },
  ],
  'review-quality': [
    { reviewer: 'أ. عمر الشمري', rounds: 92, no_notes_rounds: 31, notes: 118, caught: 92, rejected: 26, rejected_pct: 22, missed: 7, missed_clear: 2 },
    { reviewer: 'أ. ماجد الزهراني', rounds: 104, no_notes_rounds: 58, notes: 61, caught: 49, rejected: 12, rejected_pct: 20, missed: 3, missed_clear: 1 },
    { reviewer: 'أ. نايف العنزي', rounds: 38, no_notes_rounds: 33, notes: 6, caught: 5, rejected: 1, rejected_pct: 17, missed: 0, missed_clear: 0 },
  ],
  'speed-vs-quality': [
    { title: P2, recording_weeks: 17.1, recorded_sessions: 60, accepted_notes: 77, notes_per_session: 1.28 },
    { title: P1, recording_weeks: 9.4, recorded_sessions: 32, accepted_notes: 41, notes_per_session: 1.28 },
  ],
  'annual-output': [{ year: 2026, project_type: 'hadith', completed: 1, in_distribution: 0 }],
};

function report(name: string) {
  switch (name) {
    case 'production-status':
      return db.projects.filter((p) => !['pending_approval', 'cancelled'].includes(p.status)).map((p) => {
        const ss = sessionsOf(p.id);
        const c = (...st: string[]) => ss.filter((s) => st.includes(s.stage)).length;
        const counts = { pending: c('pending'), editing: c('editing'), in_review: c('in_review'), in_decision: c('in_decision', 'pm_forward'), in_corrections: c('in_corrections', 'awaiting_pass'), ready_for_mixing: c('ready_for_mixing'), mixed: c('mixed'), done: c('done') };
        const busy = Object.entries(counts).filter(([k]) => !['pending', 'done', 'ready_for_mixing', 'mixed'].includes(k)).sort((a, b) => b[1] - a[1])[0];
        return { title: p.title, status: p.status, session_count: p.session_count, ...counts, bottleneck: busy && busy[1] > 0 ? busy[0] : null };
      });
    case 'recording-quality':
      return {
        ratings: db.quality.filter((q) => q.verdict).map((q) => ({ title: pTitle(q.project_id), kind: q.kind, session: sessionById(q.session_id)?.number, verdict: q.verdict, notes: q.notes, rated_at: q.rated_at, rated_by: nameOf(q.rated_by) })),
        technical: [{ title: P1, technical_notes: 6, confirmed: 4 }, { title: P2, technical_notes: 13, confirmed: 10 }],
      };
    case 'workload': {
      const rows = new Map<string, any>();
      for (const t of openTimers((x) => !!x.assignee_id)) {
        const key = `${t.assignee_id}|${t.stage}`;
        const r = rows.get(key) ?? { person: nameOf(t.assignee_id), stage: t.stage, items: 0, worst_alert: 0 };
        r.items++;
        r.worst_alert = Math.max(r.worst_alert, alertOf(t));
        rows.set(key, r);
      }
      return [...rows.values()].sort((a, b) => b.items - a.items);
    }
    case 'distribution-reach':
      return db.projects.filter((p) => db.distributions.some((d) => d.project_id === p.id)).map((p) => {
        const ds = db.distributions.filter((d) => d.project_id === p.id);
        return { title: p.title, deliveries: ds.length, recipients: new Set(ds.map((d) => d.recipient)).size, countries: new Set(ds.map((d) => d.country)).size, channels: [...new Set(ds.map((d) => d.channel))] };
      });
    default:
      return STATIC_REPORTS[name] ?? [];
  }
}
const REPORT_NAMES = ['production-status', 'stage-times', 'recording-commitment', 'clear-errors', 'reader-quality', 'review-quality', 'recording-quality', 'speed-vs-quality', 'workload', 'annual-output', 'distribution-reach'];
void P3;

// ------------------------------------------------------------------ staff ratings
const ROLE_ORDER = ['reader', 'mujiz', 'technician', 'reviewer1', 'reviewer2', 'final_reviewer', 'mixing_lead'];
const ORDER = [...new Set(Object.values(RATING_CRITERIA).flat())];
const orderedScores = (role: string, scores: Record<string, number>) =>
  Object.fromEntries(RATING_CRITERIA[criteriaGroup(role)].filter((k) => k in scores).map((k) => [k, scores[k]]));

function projectPeople(pid: number) {
  const p = projectById(pid)!;
  const seen = new Map<string, any>();
  seen.set(`${p.reader_id}|reader`, { user_id: p.reader_id, project_role: 'reader', current: true });
  for (const m of db.members.filter((x) => x.project_id === pid)) {
    const key = `${m.user_id}|${m.team_role}`;
    const prev = seen.get(key);
    seen.set(key, { user_id: m.user_id, project_role: m.team_role, current: (prev?.current ?? false) || !m.removed_at });
  }
  return [...seen.values()].map((x) => ({ ...x, full_name: nameOf(x.user_id) }));
}

function projectRatings(pid: number) {
  need(isMgmt());
  const members = projectPeople(pid)
    .sort((a, b) => ROLE_ORDER.indexOf(a.project_role) - ROLE_ORDER.indexOf(b.project_role) || String(a.full_name).localeCompare(String(b.full_name)))
    .map((m) => {
      const mine = db.ratings.filter((r) => r.project_id === pid && r.user_id === m.user_id && r.project_role === m.project_role).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      return {
        ...m, criteria: RATING_CRITERIA[criteriaGroup(m.project_role)], average: avg(mine.map((r) => r.overall)),
        ratings: mine.map((r) => ({ ...r, scores: orderedScores(r.project_role, r.scores), rated_by_name: nameOf(r.rated_by), mine: r.rated_by === me().id })),
      };
    });
  return { members };
}

function personRatings(userId: number, withRater: boolean) {
  const rows = db.ratings.filter((r) => r.user_id === userId).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map((r) => ({
    id: r.id, project_id: r.project_id, project_title: pTitle(r.project_id), project_role: r.project_role, scores: orderedScores(r.project_role, r.scores),
    overall: r.overall, comment: r.comment, updated_at: r.updated_at, ...(withRater ? { rated_by: r.rated_by, rated_by_name: nameOf(r.rated_by) } : {}),
  }));
  const acc: Record<string, number[]> = {};
  for (const r of rows) for (const [k, v] of Object.entries(r.scores)) (acc[k] ??= []).push(v as number);
  const criteria = Object.fromEntries(Object.keys(acc).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)).map((k) => [k, avg(acc[k])]));
  return { average: avg(rows.map((r) => r.overall)), criteria, ratings: rows };
}

function staffOverview() {
  need(isMgmt());
  const rated = ['reader', 'mujiz', 'technician', 'reviewer', 'mixing_lead'];
  return {
    staff: db.users.filter((u) => u.roles.some((r: string) => rated.includes(r))).map((u) => {
      const rows = db.ratings.filter((r) => r.user_id === u.id);
      return {
        id: u.id, full_name: u.full_name, roles: u.roles, is_active: u.is_active, count: rows.length, average: avg(rows.map((r) => r.overall)),
        projects: new Set(rows.map((r) => r.project_id)).size, last_rated_at: rows.map((r) => r.updated_at).sort().pop() ?? null,
      };
    }).sort((a, b) => a.full_name.localeCompare(b.full_name, 'ar')),
  };
}

function rateMember(pid: number, b: any) {
  need(isMgmt());
  const p = viewProject(pid);
  if (['pending_approval', 'cancelled'].includes(p.status)) fail(409, 'project_not_ratable');
  if (b.user_id === me().id) fail(400, 'cannot_rate_self');
  if (!projectPeople(pid).some((x) => x.user_id === b.user_id && x.project_role === b.project_role)) fail(400, 'not_in_project_role');
  const expected = RATING_CRITERIA[criteriaGroup(b.project_role)];
  if (!expected.every((k) => Number.isInteger(b.scores?.[k]) && b.scores[k] >= 1 && b.scores[k] <= 5)) fail(400, 'invalid_scores');
  const scores = Object.fromEntries(expected.map((k) => [k, b.scores[k]]));
  const overall = avg(Object.values(scores))!;
  const existing = db.ratings.find((r) => r.project_id === pid && r.user_id === b.user_id && r.project_role === b.project_role && r.rated_by === me().id);
  if (existing) {
    Object.assign(existing, { scores, overall, comment: b.comment || null, updated_at: now() });
    audit(me().id, 'staff_rating_updated', 'project', pid, { rating_id: existing.id, user_id: b.user_id, project_role: b.project_role, overall });
    return { id: existing.id, overall };
  }
  const row = { id: nextId(), project_id: pid, user_id: b.user_id, project_role: b.project_role, rated_by: me().id, scores, overall, comment: b.comment || null, created_at: now(), updated_at: now() };
  db.ratings.push(row);
  audit(me().id, 'staff_rated', 'project', pid, { rating_id: row.id, user_id: b.user_id, project_role: b.project_role, overall });
  notify([b.user_id], 'rating_received', { project: p.title }, '/profile#ratings', pid);
  return { id: row.id, overall };
}

// ------------------------------------------------------------------ uploads (files stay in this browser)
function uploadVersion(sid: number, form: FormData) {
  const s = sessionById(sid) ?? fail(404, 'session_not_found');
  const p = viewProject(s.project_id);
  const kind = form.get('kind') === 'mixed' ? 'mixed' : 'raw';
  const file = form.get('file');
  if (!(file instanceof File)) return fail(400, 'file_required');
  const ext = (file.name.split('.').pop() ?? '').toLowerCase();
  if (!['wav', 'mp3', 'flac', 'm4a', 'aac'].includes(ext)) fail(400, 'unsupported_audio_format');
  if (kind === 'raw' && ext !== 'wav') fail(400, 'raw_must_be_wav');
  const roles = teamRolesOf(p.id, me().id);
  if (kind === 'raw' && !roles.includes('technician')) fail(403, 'technician_only');
  if (kind === 'mixed') {
    const finalFix = s.stage === 'in_corrections' && roundById(s.current_round_id)?.round_type === 'final';
    if (!(roles.includes('mixing_lead') || (finalFix && roles.includes('technician')))) fail(403, 'mixing_lead_only');
  }
  const reason = uploadReason(s, p, kind);
  const v = registerVersion(s.id, kind, { name: file.name, type: file.type, size: file.size }, reason, me().id);
  try { demoAudio.set(v.id, URL.createObjectURL(file)); } catch { /* no blob URLs: the sample recording plays instead */ }
  afterUpload(s.id, v, reason, me().id);
  audit(me().id, 'version_uploaded', 'session', s.id, { version_id: v.id, kind, version_no: v.version_no, reason });
  return { version: versionOut(v) };
}

// ------------------------------------------------------------------ notes
function assertAyah(s: any, su: number, ayah: number) {
  const x = surah(su);
  if (!x || ayah < 1 || ayah > x.ayah_count) fail(400, 'invalid_ayah');
  if (s.start_surah) {
    const pos = su * 1000 + ayah;
    if (pos < s.start_surah * 1000 + s.start_ayah || pos > s.end_surah * 1000 + s.end_ayah) fail(400, 'ayah_outside_session_range');
  }
}
function openRoundForMe(roundId: number) {
  const r = roundById(roundId) ?? fail(404, 'round_not_found');
  if (r.reviewer_id !== me().id) fail(403, 'not_round_reviewer');
  if (r.status !== 'open') fail(409, 'round_already_submitted');
  return r;
}

// ------------------------------------------------------------------ router
export async function demoRequest(method: string, rawUrl: string, body?: any): Promise<any> {
  await new Promise((r) => setTimeout(r, 90)); // feel like a network call
  const url = new URL(rawUrl, 'http://demo');
  const path = url.pathname;
  const q = url.searchParams;
  const seg = path.split('/').filter(Boolean);
  const num = (i: number) => Number(seg[i]);
  if (method === 'GET') return read(path, seg, num, q);
  const out = write(method, path, seg, num, body ?? {});
  save();
  return out;
}

function read(path: string, seg: string[], num: (i: number) => number, q: URLSearchParams): any {
  switch (true) {
    case path === '/auth/me': return { user: me() };
    case path === '/me/work': return myWork();
    case path === '/templates': return { templates };
    case path === '/quran/surahs': return { surahs };
    case path === '/note-types': return { note_types: db.noteTypes.filter((t) => q.get('all') === 'true' || t.is_active).sort((a, b) => a.sort_order - b.sort_order) };
    case path === '/settings': return { settings: db.settings };
    case path === '/dashboard': return dashboard(q.get('view') ?? 'general');
    case path === '/reports': return { reports: REPORT_NAMES };
    case seg[0] === 'reports' && seg.length === 2: need(isMgmt()); return { report: seg[1], data: report(seg[1]) };
    case path === '/notifications': {
      const items = db.notifications.filter((n) => n.user_id === me().id).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 100);
      return { notifications: items, unread: db.notifications.filter((n) => n.user_id === me().id && !n.read_at).length };
    }
    case path === '/users': {
      const role = q.get('role'), active = q.get('active');
      return { users: db.users.filter((u) => (!role || u.roles.includes(role)) && (active === null || u.is_active === (active === 'true'))).sort((a, b) => a.full_name.localeCompare(b.full_name, 'ar')) };
    }
    case path === '/audit': {
      need(has('admin', 'supervisor'));
      const entity = q.get('entity');
      const all = db.audit.filter((e) => !entity || e.entity === entity).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
      const offset = Number(q.get('offset') ?? 0), limit = Number(q.get('limit') ?? 50);
      return { entries: all.slice(offset, offset + limit).map((e) => ({ ...e, user_name: nameOf(e.user_id) })), total: all.length };
    }
    case path === '/attendance': return attendance(q.get('project_id') ? Number(q.get('project_id')) : null, q.get('user_id') ? Number(q.get('user_id')) : null);
    case seg[0] === 'auth' && seg[1] === 'private': {
      const target = seg[2] === 'me' ? me().id : num(2);
      if (target !== me().id && !has('admin')) fail(403, 'personal_data_restricted');
      const d = db.privateData[target] ?? {};
      return { national_id: d.national_id ?? null, iban: d.iban ?? null, has_document: !!d.document_name, document_name: d.document_name ?? null, updated_at: d.updated_at ?? null };
    }
    case path === '/projects': {
      const status = q.get('status');
      return { projects: db.projects.filter(canView).filter((p) => !status || p.status === status).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(projectRow) };
    }
    case seg[0] === 'projects' && seg.length === 2: {
      const p = viewProject(num(1));
      return {
        project: projectRow(p), stats: projectStats(p.id),
        team: db.members.filter((m) => m.project_id === p.id && !m.removed_at).map((m) => ({ id: m.id, team_role: m.team_role, user_id: m.user_id, full_name: nameOf(m.user_id), assigned_at: m.assigned_at })),
        me: { team_roles: teamRolesOf(p.id, me().id), is_reader: p.reader_id === me().id, is_management: isMgmt() },
      };
    }
    case seg[0] === 'projects' && seg[2] === 'team' && seg[3] === 'history': {
      const p = viewProject(num(1));
      return { history: db.members.filter((m) => m.project_id === p.id).sort((a, b) => b.assigned_at.localeCompare(a.assigned_at)).map((m) => ({ ...m, full_name: nameOf(m.user_id), assigned_by_name: nameOf(m.assigned_by), removed_by_name: nameOf(m.removed_by) })) };
    }
    case seg[0] === 'projects' && seg.length === 3: {
      const p = viewProject(num(1));
      switch (seg[2]) {
        case 'sessions': return { sessions: sessionsOf(p.id).map(sessionRow) };
        case 'today': return today(p);
        case 'general-notes': return { notes: db.generalNotes.filter((g) => g.project_id === p.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).map((g) => ({ ...g, author_name: nameOf(g.author_id) })) };
        case 'journey': {
          const rounds = db.rounds.filter((r) => r.round_type !== 'final' && sessionById(r.session_id)?.project_id === p.id);
          const start = rounds.map((r) => r.assigned_at).sort()[0] ?? null;
          const end = rounds.map((r) => r.submitted_at).filter(Boolean).sort().pop() ?? null;
          const first = db.distributions.filter((d) => d.project_id === p.id).sort((a, b) => a.delivered_on.localeCompare(b.delivered_on))[0];
          const months = (a?: string | null, b?: string | null) => (a ? Math.max(0, Math.round(((new Date(b ?? Date.now()).getTime() - new Date(a).getTime()) / (1000 * 60 * 60 * 24 * 30.44)) * 10) / 10) : null);
          return { steps: [
            { key: 'approved', at: p.approved_at }, { key: 'recording', at: p.started_at, end: p.recording_completed_at, months: months(p.started_at, p.recording_completed_at) },
            { key: 'reviews', at: start, end, months: months(start, end) }, { key: 'mixing', at: p.mixing_started_at, end: p.final_review_started_at },
            { key: 'final_review', at: p.final_review_started_at }, { key: 'first_broadcast', at: first?.delivered_on ?? null, detail: first?.recipient ?? null },
            { key: 'published', at: p.completed_at },
          ] };
        }
        case 'quality': return { ratings: db.quality.filter((x) => x.project_id === p.id).sort((a, b) => a.requested_at.localeCompare(b.requested_at)).map((x) => ({
          ...x, session_number: sessionById(x.session_id)?.number ?? null, version_no: db.versions.find((v) => v.id === x.version_id)?.version_no ?? null,
          rated_by_name: nameOf(x.rated_by), requested_by_name: nameOf(x.requested_by),
        })) };
        case 'final-review': return { assignments: db.finalAssignments.filter((a) => a.project_id === p.id).sort((a, b) => a.session_from - b.session_from).map((a) => {
          const rs = db.rounds.filter((r) => r.final_assignment_id === a.id);
          return { ...a, reviewer_name: nameOf(a.reviewer_id), submitted: rs.filter((r) => r.status === 'submitted').length, total: rs.length };
        }) };
        case 'distributions': return { distributions: db.distributions.filter((d) => d.project_id === p.id).sort((a, b) => b.delivered_on.localeCompare(a.delivered_on)).map((d) => ({ ...d, created_by_name: nameOf(d.created_by) })) };
        case 'ratings': return projectRatings(p.id);
        default: break;
      }
      break;
    }
    case seg[0] === 'sessions' && seg.length === 2: return sessionDetail(num(1));
    case path === '/ratings/criteria': return { criteria: RATING_CRITERIA };
    case path === '/ratings/me': return personRatings(me().id, false);
    case path === '/ratings/staff': return staffOverview();
    case seg[0] === 'ratings' && seg[1] === 'users' && seg.length === 3: {
      need(isMgmt());
      const u = userById(num(2)) ?? fail(404, 'user_not_found');
      return { user: { id: u.id, full_name: u.full_name, roles: u.roles }, ...personRatings(u.id, true) };
    }
    default: break;
  }
  return fail(404, 'not_found');
}

function write(method: string, path: string, seg: string[], num: (i: number) => number, b: any): any {
  const uid = me().id;
  // notifications, profile, sign-out
  if (path === '/notifications/read-all') { for (const n of db.notifications) if (n.user_id === uid && !n.read_at) n.read_at = now(); return { ok: true }; }
  if (/^\/notifications\/\d+\/read$/.test(path)) { const n = db.notifications.find((x) => x.id === num(1) && x.user_id === uid); if (n && !n.read_at) n.read_at = now(); return { ok: true }; }
  if (path === '/auth/logout') return { ok: true };
  if (path === '/auth/me' && method === 'PATCH') {
    const u = me();
    if (b.full_name) u.full_name = b.full_name;
    if (b.phone !== undefined) u.phone = b.phone;
    if (b.locale) u.locale = b.locale;
    return { user: u };
  }
  if (seg[0] === 'auth' && seg[1] === 'private') {
    const target = seg[2] === 'me' ? uid : num(2);
    if (target !== uid && !has('admin')) fail(403, 'personal_data_restricted');
    const d = (db.privateData[target] ??= {});
    const mask = (v: string) => `${'*'.repeat(Math.max(0, v.length - 4))}${v.slice(-4)}`;
    if (b instanceof FormData) { const f = b.get('file'); d.document_name = f instanceof File ? f.name : 'document'; }
    else { if (b.national_id) d.national_id = mask(String(b.national_id)); if (b.iban) d.iban = mask(String(b.iban).replace(/\s+/g, '')); }
    d.updated_at = now();
    return { ok: true };
  }

  // projects
  if (path === '/projects' && method === 'POST') {
    need(has('admin', 'production_manager'));
    const t = templates.find((x) => x.project_type === b.project_type) ?? fail(400, 'template_not_found');
    const count = t.fixed_session_count ?? b.session_count;
    if (!count) fail(400, 'session_count_required');
    if (!userById(b.reader_id)?.roles.includes('reader')) fail(400, 'invalid_reader');
    const p = {
      id: nextId(), title: b.title, project_type: b.project_type, template_id: t.id, riwayah: b.riwayah, reader_id: b.reader_id, status: 'pending_approval',
      session_count: count, recording_weekdays: b.recording_weekdays ?? [], sessions_per_day: b.sessions_per_day ?? 1, description: b.description ?? null,
      created_by: uid, approved_by: null, approved_at: null, started_at: null, recording_completed_at: null, mixing_started_at: null,
      final_review_started_at: null, completed_at: null, created_at: now(), updated_at: now(),
    };
    db.projects.push(p);
    audit(uid, 'project_created', 'project', p.id, { title: p.title, type: p.project_type });
    notify(usersWithRoles(['admin']), 'project_awaiting_approval', { project: p.title }, `/projects/${p.id}`, p.id);
    return { project: p };
  }
  if (seg[0] === 'projects' && seg.length === 2 && method === 'PATCH') {
    need(has('admin', 'production_manager'));
    const p = projectById(num(1)) ?? fail(404, 'project_not_found');
    for (const k of ['title', 'riwayah', 'description', 'recording_weekdays', 'sessions_per_day']) if (b[k] !== undefined) p[k] = b[k];
    p.updated_at = now();
    audit(uid, 'project_updated', 'project', p.id, b);
    return { project: p };
  }
  if (seg[0] === 'projects' && seg.length === 3) {
    const pid = num(1);
    const p = projectById(pid) ?? fail(404, 'project_not_found');
    switch (seg[2]) {
      case 'approve': need(has('admin')); approveProject(pid, uid); audit(uid, 'project_approved', 'project', pid); return { project: p };
      case 'start': need(has('admin', 'production_manager')); startProject(pid, uid); audit(uid, 'project_started', 'project', pid); return { project: p };
      case 'complete':
        need(has('admin', 'production_manager'));
        if (p.status !== 'distribution') fail(409, 'project_not_in_distribution');
        Object.assign(p, { status: 'completed', completed_at: now(), updated_at: now() });
        audit(uid, 'project_completed', 'project', pid);
        return { project: p };
      case 'cancel':
        need(has('admin'));
        if (['completed', 'cancelled'].includes(p.status)) fail(409, 'project_cannot_be_cancelled');
        Object.assign(p, { status: 'cancelled', updated_at: now() });
        for (const t of openTimers((x) => x.project_id === pid)) t.completed_at = now();
        audit(uid, 'project_cancelled', 'project', pid, { reason: b.reason ?? null });
        return { project: p };
      case 'team': {
        need(has('admin', 'production_manager'));
        if (['completed', 'cancelled'].includes(p.status)) fail(409, 'project_closed');
        const req: Record<string, string> = { mujiz: 'mujiz', technician: 'technician', reviewer1: 'reviewer', reviewer2: 'reviewer', final_reviewer: 'reviewer', mixing_lead: 'mixing_lead' };
        if (!userById(b.user_id)?.roles.includes(req[b.team_role])) fail(400, 'user_lacks_required_role');
        if (b.user_id === p.reader_id) fail(400, 'reader_cannot_be_team_member');
        let replaced: any = null;
        if (b.team_role !== 'final_reviewer') {
          replaced = db.members.find((m) => m.project_id === pid && m.team_role === b.team_role && !m.removed_at) ?? null;
          if (replaced?.user_id === b.user_id) fail(409, 'already_assigned');
          if (replaced) Object.assign(replaced, { removed_at: now(), removed_by: uid, change_reason: b.reason ?? null });
        }
        const m = { id: nextId(), project_id: pid, user_id: b.user_id, team_role: b.team_role, assigned_at: now(), assigned_by: uid, removed_at: null, removed_by: null, change_reason: b.reason ?? null };
        db.members.push(m);
        if (replaced) {
          for (const r of db.rounds) if (r.reviewer_id === replaced.user_id && r.status === 'open' && sessionById(r.session_id)?.project_id === pid) r.reviewer_id = b.user_id;
          for (const t of openTimers((x) => x.project_id === pid && x.assignee_id === replaced.user_id)) t.assignee_id = b.user_id;
        }
        audit(uid, replaced ? 'team_member_replaced' : 'team_member_assigned', 'project', pid, { team_role: b.team_role, user_id: b.user_id, replaced: replaced?.user_id ?? null });
        notify([b.user_id], 'team_assigned', { project: p.title, role: b.team_role }, `/projects/${pid}`, pid);
        return { member: m };
      }
      case 'checkin': return checkIn(pid, b);
      case 'excuses': {
        viewProject(pid);
        if (!['recording', 'approved'].includes(p.status)) fail(409, 'project_not_recording');
        if (!mySeats(p).length) fail(403, 'not_your_seat');
        if (b.date_to < b.date_from) fail(400, 'invalid_date_range');
        if (b.date_to < todayDate()) fail(400, 'excuse_in_past');
        const isLate = b.date_from <= todayDate();
        const e = { id: nextId(), project_id: pid, user_id: uid, date_from: b.date_from, date_to: b.date_to, reason: b.reason, is_late: isLate, status: 'accepted', created_at: now() };
        db.excuses.push(e);
        audit(uid, 'excuse_submitted', 'project', pid, { excuse_id: e.id, is_late: isLate });
        const team = currentTeam(pid);
        notify([p.reader_id, team.mujiz, team.technician, ...usersWithRoles(['production_manager'])].filter((x) => x !== uid), isLate ? 'excuse_late' : 'excuse_submitted', { project: p.title, name: me().full_name, from: b.date_from, to: b.date_to }, `/projects/${pid}`, pid);
        return { excuse: e, cutoff: now() };
      }
      case 'general-notes': {
        const roles = teamRolesOf(pid, uid);
        need(isMgmt() || roles.some((r) => ['mujiz', 'reviewer1', 'reviewer2', 'final_reviewer', 'technician'].includes(r)));
        const n = { id: nextId(), project_id: pid, author_id: uid, body: b.body, references_text: b.references_text ?? null, created_at: now() };
        db.generalNotes.push(n);
        audit(uid, 'general_note_added', 'project', pid, { note_id: n.id });
        notify([currentTeam(pid).mujiz].filter((x) => x !== uid), 'general_note_added', { project: p.title }, `/projects/${pid}`, pid);
        return { note: n };
      }
      case 'final-review':
        need(has('admin', 'production_manager'));
        startFinalReview(pid, (b.parts ?? []).map((x: any) => ({ reviewerId: Number(x.reviewer_id), from: x.from, to: x.to })), b.split, uid);
        audit(uid, 'final_review_started', 'project', pid, { split: b.split });
        return { ok: true };
      case 'distributions': {
        need(isMgmt());
        if (!['distribution', 'completed'].includes(p.status)) fail(409, 'project_not_ready_for_distribution');
        const d = { id: nextId(), project_id: pid, recipient: b.recipient, channel: b.channel, country: b.country ?? null, city: b.city ?? null, output_version: b.output_version ?? null, delivered_on: b.delivered_on, notes: b.notes ?? null, feedback: b.feedback ?? null, created_by: uid };
        db.distributions.push(d);
        audit(uid, 'distribution_logged', 'project', pid, { distribution_id: d.id, recipient: d.recipient });
        return { distribution: d };
      }
      case 'quality': break;
      case 'ratings': if (method === 'PUT') return rateMember(pid, b); break;
      default: break;
    }
  }
  if (seg[0] === 'projects' && seg[2] === 'quality' && seg[3] === 'random') {
    const pid = num(1);
    viewProject(pid);
    need(isMgmt() || teamRolesOf(pid, uid).includes('mixing_lead'));
    const used = new Set(db.quality.map((x) => x.session_id));
    const pool = sessionsOf(pid).filter((s) => approvedVersion(s.id, 'raw') && !used.has(s.id));
    if (!pool.length) fail(409, 'no_session_available_for_sample');
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const row = { id: nextId(), project_id: pid, session_id: pick.id, version_id: approvedVersion(pick.id, 'raw')!.id, kind: 'random', verdict: null, notes: null, requested_at: now(), requested_by: uid, rated_at: null, rated_by: null };
    db.quality.push(row);
    const leads = mixingLeadsFor(pid);
    startTimer({ projectId: pid, sessionId: pick.id, qualityRatingId: row.id, stage: 'quality_rating', assigneeId: leads[0] });
    notify(leads, 'quality_sample_ready', { session: pick.number }, `/sessions/${pick.id}`, pid);
    audit(uid, 'quality_sample_requested', 'project', pid, { session_id: pick.id });
    return { rating: row };
  }

  // sessions
  if (seg[0] === 'sessions' && seg.length === 3) {
    const sid = num(1);
    const s = sessionById(sid) ?? fail(404, 'session_not_found');
    const p = viewProject(s.project_id);
    switch (seg[2]) {
      case 'versions': return uploadVersion(sid, b as FormData);
      case 'pass': need(teamRolesOf(p.id, uid).includes('technician') || isMgmt()); passSession(sid, uid); audit(uid, 'session_passed', 'session', sid); return { ok: true };
      case 'extra-round': {
        need(isMgmt());
        const reviewer = userById(Number(b.reviewer_id));
        if (!reviewer?.roles.some((r: string) => ['reviewer', 'mujiz', 'technician'].includes(r))) fail(400, 'invalid_reviewer');
        const round = addExtraRound(sid, reviewer!.id, uid);
        audit(uid, 'extra_round_added', 'session', sid, { reviewer_id: reviewer!.id, round_id: round.id });
        return { round };
      }
      case 'forward-notes': need(has('production_manager', 'admin')); forwardFinalNotes(sid, uid); audit(uid, 'final_notes_forwarded', 'session', sid); return { ok: true };
      default: break;
    }
  }

  // review rounds & notes
  if (seg[0] === 'rounds' && seg[2] === 'notes') {
    const r = openRoundForMe(num(1));
    const s = sessionById(r.session_id)!;
    if (s.current_round_id !== r.id) fail(409, 'round_not_current');
    assertAyah(s, Number(b.surah), Number(b.ayah));
    if (!db.noteTypes.some((t) => t.id === Number(b.note_type_id) && t.is_active)) fail(400, 'invalid_note_type');
    const n = { id: nextId(), session_id: s.id, round_id: r.id, version_id: r.version_id, author_id: uid, note_type_id: Number(b.note_type_id), surah: Number(b.surah), ayah: Number(b.ayah), timestamp_sec: Number(b.timestamp_sec) || 0, body: b.body, routed_to_technician: false, current_decision: null, decisions: [], forwarded_at: null, created_at: now() };
    db.notes.push(n);
    audit(uid, 'note_added', 'session', s.id, { note_id: n.id });
    return { note: n };
  }
  if (seg[0] === 'rounds' && seg[2] === 'submit') {
    const r = submitRound(num(1), uid);
    audit(uid, 'round_submitted', 'round', num(1), r);
    return r;
  }
  if (seg[0] === 'notes' && seg.length === 2) {
    const n = db.notes.find((x) => x.id === num(1)) ?? fail(404, 'note_not_found');
    openRoundForMe(n.round_id);
    if (method === 'DELETE') {
      db.notes = db.notes.filter((x) => x.id !== n.id);
      audit(uid, 'note_deleted', 'session', n.session_id, { note_id: n.id });
      return { ok: true };
    }
    const s = sessionById(n.session_id)!;
    if (b.surah !== undefined || b.ayah !== undefined) assertAyah(s, Number(b.surah ?? n.surah), Number(b.ayah ?? n.ayah));
    for (const k of ['note_type_id', 'surah', 'ayah', 'timestamp_sec']) if (b[k] !== undefined && b[k] !== null) n[k] = Number(b[k]);
    if (b.body) n.body = b.body;
    return { note: n };
  }
  if (seg[0] === 'notes' && seg[2] === 'decision') {
    const n = db.notes.find((x) => x.id === num(1)) ?? fail(404, 'note_not_found');
    need(teamRolesOf(sessionById(n.session_id)!.project_id, uid).includes('mujiz'), 'only_main_mujiz_decides');
    const r = decideNote(n.id, b.decision, b.comment ?? null, uid);
    audit(uid, 'note_decided', 'note', n.id, { decision: b.decision, comment: b.comment ?? null });
    return r;
  }

  // corrections
  if (seg[0] === 'corrections') {
    const c = db.corrections.find((x) => x.id === num(1)) ?? fail(404, 'correction_not_found');
    const roles = teamRolesOf(sessionById(c.session_id)!.project_id, uid);
    if (seg[2] === 'verify') {
      need(roles.includes('mujiz'), 'only_main_mujiz_verifies');
      if (c.status !== 'done') fail(409, 'correction_not_done');
      Object.assign(c, { status: 'verified', verified_by: uid, verified_at: now() });
      audit(uid, 'correction_verified', 'correction', c.id);
      return { correction: c };
    }
    need(roles.includes('technician') || roles.includes('mixing_lead'));
    if (b.ayah_from > b.ayah_to) fail(400, 'invalid_ayah_range');
    if (b.ayah_to > (surah(c.surah)?.ayah_count ?? 0)) fail(400, 'invalid_ayah');
    Object.assign(c, { is_rerecord: !!b.is_rerecord, ayah_from: Number(b.ayah_from), ayah_to: Number(b.ayah_to) });
    audit(uid, 'correction_updated', 'correction', c.id, b);
    return { correction: c };
  }

  // quality samples (MIX-03)
  if (seg[0] === 'quality' && seg[2] === 'rate') {
    const x = db.quality.find((r) => r.id === num(1)) ?? fail(404, 'rating_not_found');
    viewProject(x.project_id);
    need(teamRolesOf(x.project_id, uid).includes('mixing_lead'), 'mixing_lead_only');
    if (!x.session_id) fail(409, 'sample_not_available_yet');
    if (x.verdict) fail(409, 'already_rated');
    if (b.verdict === 'not_suitable' && !b.notes) fail(400, 'notes_required_when_not_suitable');
    Object.assign(x, { verdict: b.verdict, notes: b.notes ?? null, rated_by: uid, rated_at: now() });
    completeTimers({ qualityRatingId: x.id, stage: 'quality_rating' });
    audit(uid, 'quality_rated', 'quality_rating', x.id, { verdict: b.verdict });
    if (b.verdict === 'not_suitable') notify(usersWithRoles(['production_manager']), 'quality_not_suitable', { project: pTitle(x.project_id) }, `/projects/${x.project_id}`, x.project_id);
    return { rating: x };
  }

  // distributions, excuses, ratings
  if (seg[0] === 'distributions') {
    need(isMgmt());
    const d = db.distributions.find((x) => x.id === num(1)) ?? fail(404, 'distribution_not_found');
    if (method === 'DELETE') { db.distributions = db.distributions.filter((x) => x.id !== d.id); audit(uid, 'distribution_deleted', 'project', d.project_id, { distribution_id: d.id }); return { ok: true }; }
    Object.assign(d, b);
    audit(uid, 'distribution_updated', 'project', d.project_id, { distribution_id: d.id });
    return { distribution: d };
  }
  if (seg[0] === 'excuses') {
    need(isMgmt());
    const e = db.excuses.find((x) => x.id === num(1)) ?? fail(400, 'excuse_not_found');
    e.status = b.status;
    audit(uid, 'excuse_status_changed', 'excuse', e.id, { status: b.status });
    notify([e.user_id], 'excuse_status', { status: b.status }, `/projects/${e.project_id}`, e.project_id);
    return { excuse: e };
  }
  if (seg[0] === 'ratings' && method === 'DELETE') {
    const r = db.ratings.find((x) => x.id === num(1)) ?? fail(404, 'rating_not_found');
    if (r.rated_by !== uid && !has('admin')) fail(403, 'forbidden');
    db.ratings = db.ratings.filter((x) => x.id !== r.id);
    audit(uid, 'staff_rating_deleted', 'project', r.project_id, { rating_id: r.id, user_id: r.user_id, project_role: r.project_role });
    return { ok: true };
  }

  // administration
  if (path === '/settings' && method === 'PUT') { need(has('admin')); Object.assign(db.settings, b); audit(uid, 'settings_updated', 'settings', null, b); return { settings: db.settings }; }
  if (path === '/note-types' && method === 'POST') {
    need(has('admin'));
    const t = { id: nextId(), is_active: true, sort_order: db.noteTypes.length + 1, ...b };
    db.noteTypes.push(t);
    audit(uid, 'note_type_created', 'note_type', t.id, { code: t.code });
    return { note_type: t };
  }
  if (seg[0] === 'note-types' && method === 'PATCH') {
    need(has('admin'));
    const t = db.noteTypes.find((x) => x.id === num(1)) ?? fail(404, 'not_found');
    Object.assign(t, b);
    audit(uid, 'note_type_updated', 'note_type', t.id, b);
    return { note_type: t };
  }
  if (path === '/users' && method === 'POST') {
    need(has('admin'));
    if (db.users.some((u) => u.email === String(b.email).toLowerCase())) fail(409, 'email_taken');
    const u = { id: nextId(), email: String(b.email).toLowerCase(), full_name: b.full_name, phone: b.phone ?? null, roles: b.roles, locale: b.locale ?? 'ar', is_active: true, last_login_at: null, created_at: now() };
    db.users.push(u);
    audit(uid, 'user_created', 'user', u.id, { roles: u.roles });
    return { user: u };
  }
  if (seg[0] === 'users' && seg.length === 2 && method === 'PATCH') {
    need(has('admin'));
    const u = userById(num(1)) ?? fail(404, 'user_not_found');
    if (u.id === uid && (b.is_active === false || (b.roles && !b.roles.includes('admin')))) fail(400, 'cannot_demote_self');
    for (const k of ['full_name', 'phone', 'roles', 'is_active', 'locale']) if (b[k] !== undefined) u[k] = b[k];
    audit(uid, 'user_updated', 'user', u.id, b);
    return { user: u };
  }
  if (seg[0] === 'users' && seg[2] === 'reset-password') { need(has('admin')); audit(uid, 'password_reset', 'user', num(1)); return { ok: true }; }

  return fail(404, 'not_found');
}

export { DEMO_AUDIO } from './mode';
