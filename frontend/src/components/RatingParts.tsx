import { useState } from 'react';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { ErrorBox, Field, Modal } from './ui';
import { StarInput, Stars } from './Stars';

export interface RatingRow {
  id: number;
  project_id?: number;
  project_title?: string;
  project_role: string;
  scores: Record<string, number>;
  overall: number;
  comment: string | null;
  updated_at: string;
  rated_by_name?: string;
  mine?: boolean;
}

const dateOf = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));

/** One rating: overall stars, each criterion, comment, and who / when (the rater is hidden from the rated person). */
export function RatingCard({ r, showProject, actions }: { r: RatingRow; showProject?: boolean; actions?: React.ReactNode }) {
  const { t, locale } = useI18n();
  return (
    <div className="rating-card">
      <div className="row-between" style={{ alignItems: 'flex-start' }}>
        <div>
          {showProject && r.project_title && <div className="title">{r.project_title} <span className="muted">· {t(`team_roles.${r.project_role}`)}</span></div>}
          <Stars value={r.overall} />
        </div>
        <div className="muted" style={{ fontSize: '0.8rem', textAlign: 'end' }}>
          {r.rated_by_name && <div>{t('ratings.by')}: {r.mine ? t('ratings.you') : r.rated_by_name}</div>}
          <div>{dateOf(r.updated_at, locale)}</div>
        </div>
      </div>
      <ul className="rating-criteria">
        {Object.entries(r.scores).map(([k, v]) => (
          <li key={k}><span>{t(`ratings.criteria.${k}`)}</span><Stars value={v} size={13} showValue={false} /></li>
        ))}
      </ul>
      {r.comment && <div className="rating-comment"><div className="rating-comment-label">{t('ratings.comment')}</div>{r.comment}</div>}
      {actions && <div className="row" style={{ marginTop: 8 }}>{actions}</div>}
    </div>
  );
}

/** Per-criterion averages as a compact list. */
export function CriterionAverages({ values }: { values: Record<string, number | null> }) {
  const { t } = useI18n();
  const entries = Object.entries(values);
  if (!entries.length) return null;
  return (
    <ul className="rating-criteria">
      {entries.map(([k, v]) => (
        <li key={k}><span>{t(`ratings.criteria.${k}`)}</span><Stars value={v} size={14} /></li>
      ))}
    </ul>
  );
}

/** Modal to create or edit my rating of one person in one project role. */
export function RatingForm({
  projectId, member, existing, onClose, onSaved,
}: {
  projectId: number;
  member: { user_id: number; full_name: string; project_role: string; criteria: string[] };
  existing?: RatingRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [scores, setScores] = useState<Record<string, number>>(existing?.scores ?? {});
  const [comment, setComment] = useState(existing?.comment ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const complete = member.criteria.every((c) => scores[c]);

  const save = async () => {
    if (!complete) return setError({ code: 'invalid_scores' });
    setBusy(true);
    setError(null);
    try {
      await api.put(`/projects/${projectId}/ratings`, { user_id: member.user_id, project_role: member.project_role, scores, comment: comment.trim() || null });
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t('ratings.form_title', { name: member.full_name })}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn btn-primary" onClick={save} disabled={busy || !complete}>{busy ? t('common.loading') : t('common.save')}</button>
        </>
      }
    >
      <div className="stack">
        <div className="muted">{t(`team_roles.${member.project_role}`)}</div>
        {member.criteria.map((c) => (
          <div key={c} className="rating-input-row">
            <span>{t(`ratings.criteria.${c}`)}</span>
            <StarInput value={scores[c]} label={t(`ratings.criteria.${c}`)} onChange={(v) => setScores((s) => ({ ...s, [c]: v }))} />
          </div>
        ))}
        {!complete && <div className="faint" style={{ fontSize: '0.85rem' }}>{t('ratings.all_scores_required')}</div>}
        <Field label={t('ratings.comment')}>
          <textarea className="input" rows={5} maxLength={2000} placeholder={t('ratings.comment_placeholder')} value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
        {!!error && <ErrorBox error={error} />}
      </div>
    </Modal>
  );
}
