/**
 * Builds the demo's starting state from the fixed dataset in data.ts: every session's versions,
 * review rounds, notes, rulings, corrections, history and timers, so the demo opens mid-production.
 * After that, the store (store.ts) owns the data and the workflow changes it.
 */
import {
  ago, ahead, auditEntries, dateAgo, noteTypes, notificationsFor, projects, reviewerFor, sessions, settings, surahs, users,
  type DemoProject, type DemoSession,
} from './data';
import type { DB } from './store';

const ROUND_ORDER = ['first', 'second', 'technical', 'final'] as const;
const TEMPLATE_ROUNDS = ['first', 'second', 'technical'];
const NOTE_TEXTS: [number, string][] = [
  [1, 'لحن في ضبط حركة الكلمة'], [2, 'الإخفاء غير واضح'], [3, 'وقف قبيح يغيّر المعنى'], [4, 'تفاوت في سرعة الأداء'],
  [5, 'ضجيج خفيف في الخلفية'], [2, 'مد منفصل أقصر من المعتاد'], [1, 'إبدال حرف في الكلمة'],
];

const surah = (n: number | null) => (n ? surahs[n - 1] : null);

function ayahAt(s: DemoSession, k: number) {
  if (!s.start_surah) return { surah: 1 + ((s.number + k) % 113), ayah: 1 + k };
  const su = surah(s.start_surah)!;
  const last = s.start_surah === s.end_surah ? s.end_ayah! : su.ayah_count;
  return { surah: s.start_surah, ayah: Math.min(s.start_ayah! + 2 + k * 3, last) };
}

const hoursBack = (iso: string, h: number) => new Date(new Date(iso).getTime() + h * 3_600_000).toISOString();

/** Materialises one session's history (same story the read-only demo told). */
function materialise(db: DB, p: DemoProject, s: DemoSession) {
  const t0 = s.enteredHoursAgo + 24 * 6;
  const ev = (to_stage: string, actor: number, h: number, action = 'seed') =>
    db.events.push({ id: ++db.seq, session_id: s.id, from_stage: null, to_stage, action, actor_id: actor, created_at: ago(h) });

  const session = db.sessions.find((x) => x.id === s.id)!;
  if (s.stage === 'pending') return;
  session.recorded_at = ago(s.enteredHoursAgo + 30);
  ev('editing', 5, t0, 'recorded');
  if (s.stage === 'editing') {
    timer(db, { project_id: p.id, session_id: s.id, stage: 'editing', assignee_id: 5, allowed_hours: settings.editing_hours, due_at: ahead(44), alert_level: 0 });
    return;
  }

  const addVersion = (kind: 'raw' | 'mixed', no: number, h: number, reason: string, by: number) => {
    db.versions.forEach((v) => { if (v.session_id === s.id && v.kind === kind) v.is_approved = false; });
    const v = {
      id: ++db.seq, session_id: s.id, kind, version_no: no, original_name: `${p.title} - S${String(s.number).padStart(2, '0')} - ${kind}.wav`,
      mime_type: 'audio/wav', size_bytes: 312_000_000 + s.number * 1_234_567, duration_sec: 1795 - s.number * 3, light_status: 'ready',
      is_approved: true, upload_reason: reason, uploaded_at: ago(h), uploaded_by: by,
    };
    db.versions.push(v);
    return v;
  };

  let roundNo = 0;
  const addRound = (type: string, version: any, h: number, status: 'open' | 'submitted', noteCount: number, decided: boolean) => {
    const reviewer = reviewerFor(p, s, type);
    const r: any = {
      id: ++db.seq, session_id: s.id, round_type: type, round_no: ++roundNo, reviewer_id: reviewer, status,
      result: status === 'submitted' ? (noteCount ? 'notes' : 'no_notes') : null, assigned_at: ago(h),
      first_opened_at: s.unread && status === 'open' ? null : ago(h - 1), submitted_at: status === 'submitted' ? ago(h - 20) : null,
      version_id: version.id, final_assignment_id: type === 'final' ? (s.number <= 30 ? 1 : 2) : null,
    };
    db.rounds.push(r);
    ev('in_review', 5, h, `round_started_${type}`);
    for (let k = 0; k < noteCount; k++) {
      const [typeId, body] = NOTE_TEXTS[(s.number + roundNo + k) % NOTE_TEXTS.length];
      const nt = noteTypes[typeId - 1];
      const pos = ayahAt(s, k + roundNo);
      const routed = nt.is_technical;
      const decision = routed ? 'technician' : decided ? (k % 3 === 2 ? 'reject' : 'accept') : k === 1 ? 'studio' : null;
      const n = {
        id: ++db.seq, session_id: s.id, round_id: r.id, version_id: version.id, author_id: reviewer, note_type_id: nt.id,
        surah: pos.surah, ayah: pos.ayah, timestamp_sec: 12 + k * 21 + (s.number % 7), body, routed_to_technician: routed,
        current_decision: decision, created_at: ago(h - 2), forwarded_at: null as string | null,
        decisions: decision && !routed ? [{ decision, comment: decision === 'reject' ? 'الأداء صحيح' : null, decided_at: ago(h - 26), by: 4 }] : [],
      };
      db.notes.push(n);
      if (decision === 'accept' || decision === 'technician') {
        const done = decided && status === 'submitted' && s.stage !== 'in_corrections';
        db.corrections.push({
          id: ++db.seq, note_id: n.id, session_id: s.id, status: done ? 'verified' : 'open', is_rerecord: done && k === 0,
          surah: n.surah, ayah_from: n.ayah, ayah_to: n.ayah, created_at: ago(h - 26),
          done_at: done ? ago(h - 40) : null, done_by: done ? 5 : null, verified_at: done ? ago(h - 44) : null, verified_by: done ? 4 : null,
        });
      }
    }
    return r;
  };

  let raw = addVersion('raw', 1, t0 - 2, 'initial', 5);
  let current: any = null;
  const later = ['in_review', 'in_decision', 'in_corrections', 'awaiting_pass', 'ready_for_mixing', 'mixed', 'pm_forward', 'done'];
  const roundIdx = s.round ? ROUND_ORDER.indexOf(s.round) : -1;

  if (s.stage === 'in_review' && roundIdx === 0) {
    current = addRound('first', raw, s.enteredHoursAgo, 'open', 0, false);
  } else if (['in_decision', 'in_corrections', 'awaiting_pass'].includes(s.stage)) {
    const count = s.stage === 'awaiting_pass' ? 0 : s.stage === 'in_decision' ? 3 : 2;
    current = addRound('first', raw, s.enteredHoursAgo + 48, 'submitted', count, s.stage === 'in_corrections');
    ev(s.stage, s.stage === 'in_corrections' ? 4 : 7, s.enteredHoursAgo);
  } else if (later.includes(s.stage)) {
    addRound('first', raw, t0 - 10, 'submitted', 2, true);
    raw = addVersion('raw', 2, t0 - 70, 'corrections', 5);
    if (s.stage === 'in_review' && roundIdx === 1) current = addRound('second', raw, s.enteredHoursAgo, 'open', 0, false);
    else {
      addRound('second', raw, t0 - 80, 'submitted', s.number % 4 === 0 ? 1 : 0, true);
      if (s.stage === 'in_review' && roundIdx === 2) current = addRound('technical', raw, s.enteredHoursAgo, 'open', 0, false);
      else {
        addRound('technical', raw, t0 - 100, 'submitted', 0, true);
        ev('ready_for_mixing', 5, t0 - 110, 'raw_ready');
        session.ready_for_mixing_at = ago(t0 - 110);
        if (['mixed', 'pm_forward', 'done'].includes(s.stage) || (s.stage === 'in_review' && roundIdx === 3) || (s.stage === 'in_corrections' && p.id === 2)) {
          const mixed = addVersion('mixed', 1, t0 - 130, 'mixed', 10);
          ev('mixed', 10, t0 - 130, 'mixed_uploaded');
          session.mixed_at = ago(t0 - 130);
          if (s.stage === 'in_review') current = addRound('final', mixed, s.enteredHoursAgo, 'open', 0, false);
          else if (s.stage === 'pm_forward') { current = addRound('final', mixed, s.enteredHoursAgo + 30, 'submitted', 1, false); ev('pm_forward', 9, s.enteredHoursAgo); }
          else if (s.stage === 'in_corrections') { current = addRound('final', mixed, s.enteredHoursAgo + 40, 'submitted', 1, true); ev('in_corrections', 4, s.enteredHoursAgo); }
          else { addRound('final', mixed, t0 - 150, 'submitted', 0, true); ev('done', 9, t0 - 160, 'final_review_passed'); session.done_at = ago(t0 - 160); }
        }
      }
    }
  }
  session.current_round_id = current?.id ?? null;
  session.next_round_index = db.rounds.filter((r) => r.session_id === s.id && TEMPLATE_ROUNDS.includes(r.round_type)).length;
  if (session.next_round_index > 3) session.next_round_index = 3;

  const due = (h: number) => ahead(h - s.enteredHoursAgo);
  if (s.stage === 'in_review') timer(db, { project_id: p.id, session_id: s.id, round_id: current?.id, stage: 'review', assignee_id: current?.reviewer_id, allowed_hours: settings.review_hours, due_at: due(48), alert_level: s.alert });
  if (s.stage === 'in_decision') timer(db, { project_id: p.id, session_id: s.id, stage: 'decision', assignee_id: 4, allowed_hours: settings.decision_hours, due_at: due(24), alert_level: s.alert });
  if (s.stage === 'in_corrections') timer(db, { project_id: p.id, session_id: s.id, stage: 'corrections', assignee_id: p.id === 2 ? 10 : 5, allowed_hours: settings.corrections_hours, due_at: due(48), alert_level: s.alert });
}

function timer(db: DB, t: { project_id: number; session_id?: number | null; round_id?: number | null; quality_rating_id?: number | null; stage: string; assignee_id?: number | null; allowed_hours: number; due_at: string; alert_level: number }) {
  db.timers.push({
    id: ++db.seq, project_id: t.project_id, session_id: t.session_id ?? null, round_id: t.round_id ?? null, quality_rating_id: t.quality_rating_id ?? null,
    stage: t.stage, assignee_id: t.assignee_id ?? null, allowed_hours: t.allowed_hours, started_at: hoursBack(t.due_at, -t.allowed_hours),
    due_at: t.due_at, red_at: hoursBack(t.due_at, settings.orange_grace_hours), pm_red_at: hoursBack(t.due_at, settings.orange_grace_hours + settings.pm_grace_hours),
    alert_level: t.alert_level, completed_at: null,
  });
}

// [project, person, role, rater, stars per criterion, general notes, days ago]
const RATING_SEED: [number, number, string, number, number[], string | null, number][] = [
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
export const RATING_CRITERIA: Record<string, string[]> = {
  reader: ['timeliness', 'recitation_accuracy', 'voice_performance', 'corrections_response'],
  mujiz: ['decision_speed', 'decision_accuracy', 'timeliness', 'cooperation'],
  technician: ['timeliness', 'editing_quality', 'corrections_speed', 'recording_quality'],
  reviewer: ['note_accuracy', 'timeliness', 'note_clarity', 'cooperation'],
  mixing_lead: ['mixing_quality', 'quality_checks', 'timeliness', 'cooperation'],
};
export const criteriaGroup = (role: string) => (role.startsWith('reviewer') || role === 'final_reviewer' ? 'reviewer' : role);
export const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null);

export function buildSeed(version: number): DB {
  const db: DB = {
    v: version, seq: 100_000, users: users.map((u) => ({ ...u, roles: [...u.roles] })), noteTypes: noteTypes.map((n) => ({ ...n })),
    settings: JSON.parse(JSON.stringify(settings)),
    projects: projects.map(({ team: _team, ...p }) => ({ ...p, recording_weekdays: [...p.recording_weekdays], approved_by: p.approved_at ? 1 : null, created_by: 3, updated_at: p.created_at })),
    members: [], sessions: [], versions: [], rounds: [], notes: [], corrections: [], events: [], timers: [], quality: [],
    finalAssignments: [], distributions: [], generalNotes: [], excuses: [], sittings: [], notifications: [], audit: [], ratings: [], privateData: {},
  };

  for (const p of projects) {
    for (const m of p.team) {
      db.members.push({ id: ++db.seq, project_id: p.id, user_id: m.user_id, team_role: m.team_role, assigned_at: p.approved_at ?? p.created_at, assigned_by: 3, removed_at: null, removed_by: null, change_reason: null });
    }
  }
  for (const s of sessions) {
    db.sessions.push({
      id: s.id, project_id: s.project_id, number: s.number, title: s.title, start_surah: s.start_surah, start_ayah: s.start_ayah, end_surah: s.end_surah, end_ayah: s.end_ayah,
      stage: s.stage, stage_entered_at: ago(s.enteredHoursAgo), recorded_at: null, current_round_id: null, next_round_index: 0,
      ready_for_mixing_at: null, mixed_at: null, done_at: null,
    });
  }
  for (const s of sessions) materialise(db, projects.find((p) => p.id === s.project_id)!, s);

  // Quality samples (MIX-02/03)
  const firstRaw = (sid: number) => db.versions.find((v) => v.session_id === sid && v.kind === 'raw' && v.version_no === 1)?.id ?? null;
  db.quality.push(
    { id: 11, project_id: 1, session_id: 1001, version_id: firstRaw(1001), kind: 'first', verdict: 'approved', notes: null, requested_at: ago(24 * 60), requested_by: 3, rated_at: ago(24 * 59), rated_by: 10 },
    { id: 12, project_id: 1, session_id: 1026, version_id: firstRaw(1026), kind: 'random', verdict: null, notes: null, requested_at: ago(20), requested_by: null, rated_at: null, rated_by: null },
    { id: 13, project_id: 2, session_id: 2001, version_id: firstRaw(2001), kind: 'first', verdict: 'approved', notes: null, requested_at: ago(24 * 170), requested_by: 3, rated_at: ago(24 * 169), rated_by: 10 },
    { id: 14, project_id: 2, session_id: 2023, version_id: firstRaw(2023), kind: 'random', verdict: 'not_suitable', notes: 'صدى خفيف في الغرفة', requested_at: ago(24 * 121), requested_by: null, rated_at: ago(24 * 120), rated_by: 10 },
    { id: 15, project_id: 3, session_id: 3001, version_id: firstRaw(3001), kind: 'first', verdict: 'approved', notes: null, requested_at: ago(24 * 280), requested_by: 3, rated_at: ago(24 * 279), rated_by: 10 },
  );
  timer(db, { project_id: 1, session_id: 1026, quality_rating_id: 12, stage: 'quality_rating', assignee_id: 10, allowed_hours: settings.quality_rating_hours, due_at: ahead(28), alert_level: 0 });

  db.finalAssignments.push(
    { id: 1, project_id: 2, reviewer_id: 9, session_from: 1, session_to: 30, split_label: 'half', created_by: 3, created_at: ago(24 * 12) },
    { id: 2, project_id: 2, reviewer_id: 8, session_from: 31, session_to: 60, split_label: 'half', created_by: 3, created_at: ago(24 * 12) },
  );

  db.distributions.push(
    { id: 1, project_id: 3, recipient: 'إذاعة القرآن الكريم', channel: 'netia', country: 'السعودية', city: 'الرياض', output_version: 'حسب الحديث', delivered_on: dateAgo(140), notes: null, feedback: 'بُث ضمن البرنامج الصباحي', created_by: 3 },
    { id: 2, project_id: 3, recipient: 'قناة القرآن الكريم', channel: 'satellite', country: 'السعودية', city: 'مكة المكرمة', output_version: 'كامل', delivered_on: dateAgo(135), notes: null, feedback: null, created_by: 3 },
    { id: 3, project_id: 3, recipient: 'إذاعة نداء الإسلام', channel: 'direct', country: 'السعودية', city: 'مكة المكرمة', output_version: 'حسب الحديث', delivered_on: dateAgo(120), notes: null, feedback: null, created_by: 3 },
    { id: 4, project_id: 3, recipient: 'شريك إذاعي', channel: 'portal', country: 'إندونيسيا', city: 'جاكرتا', output_version: 'كامل', delivered_on: dateAgo(90), notes: 'نسخة مترجمة العناوين', feedback: null, created_by: 3 },
  );
  db.generalNotes.push({ id: 1, project_id: 1, author_id: 4, body: 'يكثر القارئ من إطالة الغنّة في الإخفاء؛ يُنبَّه على ضبط زمنها.', references_text: 'تحفة الأطفال، باب أحكام النون الساكنة', created_at: ago(24 * 20) });
  db.excuses.push(
    { id: 1, project_id: 1, user_id: 6, date_from: dateAgo(-3), date_to: dateAgo(-3), reason: 'موعد طبي', is_late: false, status: 'accepted', created_at: ago(30) },
    { id: 2, project_id: 1, user_id: 4, date_from: dateAgo(12), date_to: dateAgo(9), reason: 'سفر', is_late: true, status: 'accepted', created_at: ago(24 * 13) },
  );
  for (let i = 0; i < 10; i++) {
    const sess = 32 - i;
    const h = (i * 2 + 1) * 24;
    db.sittings.push({
      id: 900 - i, project_id: 1, sitting_date: dateAgo(i * 2 + 1), outcome: i === 3 ? 'corrections_only' : 'full', outcome_note: null,
      opened_at: ago(h + 1), closed_at: ago(h - 1), session_ids: i === 3 ? [] : [1000 + sess],
      checkins: [{ role: 'reader', user_id: 6, checked_in_at: ago(h + 1) }, { role: 'mujiz', user_id: 4, checked_in_at: ago(h + 0.8) }, { role: 'technician', user_id: 5, checked_in_at: ago(h) }],
    });
  }
  for (const u of users) {
    for (const n of notificationsFor(u.id)) db.notifications.push({ ...n, user_id: u.id });
  }
  db.audit = auditEntries.map((e: any) => ({ id: e.id, action: e.action, entity: e.entity, entity_id: e.entity_id, user_id: e.user_id, details: e.details, ip: 'متصفحك', created_at: e.created_at }));
  RATING_SEED.forEach(([project_id, user_id, project_role, rated_by, stars, comment, days]) => {
    db.ratings.push({
      id: ++db.seq, project_id, user_id, project_role, rated_by,
      scores: Object.fromEntries(RATING_CRITERIA[criteriaGroup(project_role)].map((c, k) => [c, stars[k]])),
      overall: avg(stars)!, comment, created_at: ago(24 * days), updated_at: ago(24 * days),
    });
  });
  return db;
}

export { ROUND_ORDER, TEMPLATE_ROUNDS };
export type { DemoProject };
