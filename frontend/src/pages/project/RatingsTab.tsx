import { useState } from 'react';
import { RatingCard, RatingForm, type RatingRow } from '../../components/RatingParts';
import { Stars } from '../../components/Stars';
import { Async, ConfirmModal, Empty, useToast } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import type { ProjectCtx } from '../ProjectPage';

interface Member {
  user_id: number;
  full_name: string;
  project_role: string;
  current: boolean;
  criteria: string[];
  average: number | null;
  ratings: RatingRow[];
}

/** Management rates everyone who worked on the project (reader + team), per role, 1–5 stars per criterion. */
export function RatingsTab({ ctx }: { ctx: ProjectCtx }) {
  const { t } = useI18n();
  const toast = useToast();
  const p = ctx.data.project;
  const state = useApi<{ members: Member[] }>(`/projects/${p.id}/ratings`);
  const [editing, setEditing] = useState<Member | null>(null);
  const [removing, setRemoving] = useState<RatingRow | null>(null);
  const [busy, setBusy] = useState(false);
  const ratable = !['pending_approval', 'cancelled'].includes(p.status);

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await api.del(`/ratings/${removing.id}`);
      toast(t('ratings.deleted'));
      setRemoving(null);
      state.reload(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Async state={state}>
      {(d) => (
        <div className="stack">
          <p className="muted" style={{ margin: 0 }}>{t('ratings.project_hint')}</p>
          {!d.members.length && <Empty>{t('ratings.none')}</Empty>}
          <div className="grid grid-2">
            {d.members.map((m) => {
              const mine = m.ratings.find((r) => r.mine);
              return (
                <section key={`${m.user_id}-${m.project_role}`} className="card">
                  <div className="card-head">
                    <div>
                      <div className="meta muted" style={{ fontSize: '0.8rem' }}>
                        {t(`team_roles.${m.project_role}`)}{!m.current && ` · ${t('ratings.former')}`}
                      </div>
                      <h3>{m.full_name}</h3>
                      <Stars value={m.average} />
                      {m.ratings.length > 0 && <span className="muted" style={{ fontSize: '0.8rem', marginInlineStart: 8 }}>({m.ratings.length})</span>}
                    </div>
                    {ratable && (
                      <button className={`btn btn-sm${mine ? '' : ' btn-primary'}`} onClick={() => setEditing(m)}>
                        {mine ? t('ratings.edit') : t('ratings.rate')}
                      </button>
                    )}
                  </div>
                  <div className="stack" style={{ gap: 8 }}>
                    {m.ratings.map((r) => (
                      <RatingCard
                        key={r.id}
                        r={r}
                        actions={r.mine ? <button className="btn btn-sm btn-ghost" onClick={() => setRemoving(r)}>{t('ratings.delete')}</button> : undefined}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
          {editing && (
            <RatingForm
              projectId={p.id}
              member={editing}
              existing={editing.ratings.find((r) => r.mine)}
              onClose={() => setEditing(null)}
              onSaved={() => { setEditing(null); toast(t('ratings.saved')); state.reload(true); }}
            />
          )}
          {removing && <ConfirmModal danger busy={busy} message={t('ratings.confirm_delete')} onClose={() => setRemoving(null)} onConfirm={remove} />}
        </div>
      )}
    </Async>
  );
}
