import { Link, useNavigate, useParams } from 'react-router-dom';
import { CriterionAverages, RatingCard, type RatingRow } from '../components/RatingParts';
import { Stars } from '../components/Stars';
import { Async, Empty } from '../components/ui';
import { useI18n } from '../i18n';
import { useApi } from '../lib/hooks';

const RATED_ROLES = ['reader', 'mujiz', 'technician', 'reviewer', 'mixing_lead'];

/** Management: every reader, mujiz, technician, reviewer and mixing lead with their overall average. */
export function StaffRatingsPage() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const state = useApi<{ staff: any[] }>('/ratings/staff');
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('ratings.title')}</h1>
          <p className="muted" style={{ margin: 0 }}>{t('ratings.subtitle')}</p>
        </div>
      </div>
      <Async state={state}>
        {(d) => (
          <div className="card" style={{ padding: 0 }}>
            <div className="table-wrap" style={{ border: 0 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>{t('ratings.person')}</th>
                    <th>{t('ratings.role')}</th>
                    <th>{t('ratings.average')}</th>
                    <th>{t('ratings.count')}</th>
                    <th>{t('ratings.projects')}</th>
                    <th>{t('ratings.last')}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.staff.map((s) => (
                    <tr key={s.id} className="clickable" onClick={() => navigate(`/ratings/${s.id}`)}>
                      <td><Link to={`/ratings/${s.id}`} onClick={(e) => e.stopPropagation()}>{s.full_name}</Link>{!s.is_active && <span className="faint"> ·  ✕</span>}</td>
                      <td>{s.roles.filter((r: string) => RATED_ROLES.includes(r)).map((r: string) => t(`roles.${r}`)).join('، ')}</td>
                      <td><Stars value={s.average} size={15} /></td>
                      <td className="num">{s.count}</td>
                      <td className="num">{s.projects}</td>
                      <td className="muted">{s.last_rated_at ? new Date(s.last_rated_at).toLocaleDateString(locale === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB') : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Async>
    </>
  );
}

/** Management: one person's ratings across projects, with rater names. */
export function PersonRatingsPage() {
  const { id } = useParams();
  const { t } = useI18n();
  const state = useApi<{ user: any; average: number | null; criteria: Record<string, number | null>; ratings: RatingRow[] }>(`/ratings/users/${id}`);
  return (
    <Async state={state}>
      {(d) => (
        <>
          <div className="page-head">
            <div>
              <div className="crumbs"><Link to="/ratings">{t('ratings.title')}</Link></div>
              <h1>{d.user.full_name}</h1>
              <Stars value={d.average} size={18} />
            </div>
          </div>
          <RatingSummary data={d} />
        </>
      )}
    </Async>
  );
}

/** Shared by the person page (management) and "My ratings" (the person, without rater names). */
export function RatingSummary({ data }: { data: { average: number | null; criteria: Record<string, number | null>; ratings: RatingRow[] } }) {
  const { t } = useI18n();
  if (!data.ratings.length) return <Empty>{t('ratings.none')}</Empty>;
  return (
    <div className="grid grid-2" style={{ alignItems: 'start' }}>
      <section className="card">
        <div className="card-head"><h2>{t('ratings.per_criterion')}</h2></div>
        <CriterionAverages values={data.criteria} />
      </section>
      <section className="card">
        <div className="card-head"><h2>{t('ratings.history')}</h2></div>
        <div className="stack" style={{ gap: 8 }}>
          {data.ratings.map((r) => <RatingCard key={r.id} r={r} showProject />)}
        </div>
      </section>
    </div>
  );
}
