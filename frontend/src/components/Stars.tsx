import { useI18n } from '../i18n';
import { Icon } from './Icon';

/** Read-only stars (supports fractions, e.g. 3.75) with the number beside them. */
export function Stars({ value, size = 16, showValue = true }: { value: number | null | undefined; size?: number; showValue?: boolean }) {
  const { t } = useI18n();
  if (value == null) return <span className="faint">{t('ratings.not_rated')}</span>;
  return (
    <span className="stars" aria-label={`${value} / 5`}>
      <span className="stars-row" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((n) => {
          const fill = Math.max(0, Math.min(1, value - (n - 1)));
          return (
            <span key={n} className="star" style={{ width: size, height: size }}>
              <Icon name="star" size={size} />
              <span className="star-fill" style={{ width: `${fill * 100}%` }}><Icon name="star" size={size} /></span>
            </span>
          );
        })}
      </span>
      {showValue && <span className="stars-value num">{value.toFixed(value % 1 ? 2 : 0)}</span>}
    </span>
  );
}

/** Clickable 1–5 stars for one criterion. */
export function StarInput({ value, onChange, label }: { value: number | undefined; onChange: (v: number) => void; label: string }) {
  return (
    <div className="star-input" role="radiogroup" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n}`}
          className={`star-btn${value && n <= value ? ' on' : ''}`}
          onClick={() => onChange(n)}
        >
          <Icon name="star" size={22} />
        </button>
      ))}
    </div>
  );
}
