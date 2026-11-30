import { useI18n } from '../i18n';
import { DEMO } from '../demo/mode';
import { currentPersona, setPersona } from '../demo/api';
import { nameOf, resetDemo } from '../demo/store';

const userName = (id: number) => nameOf(id) ?? '';
import { personas } from '../demo/data';
import { Icon } from './Icon';

/** Static demo only: data is fictional and saved in this browser; switch roles to walk the whole workflow, or reset. */
export function DemoBar() {
  const { t } = useI18n();
  if (!DEMO) return null;
  const persona = currentPersona();
  return (
    <div className="demo-bar" role="note">
      <span className="demo-tag"><Icon name="flag" size={15} /> {t('demo.title')}</span>
      <span className="demo-text">{t('demo.text')}</span>
      <label className="demo-switch">
        {t('demo.view_as')}
        <select
          value={persona.key}
          onChange={(e) => {
            setPersona(e.target.value);
            window.location.assign(`${import.meta.env.BASE_URL}`);
          }}
        >
          {personas.map((p) => <option key={p.key} value={p.key}>{t(p.label)} — {userName(p.userId)}</option>)}
        </select>
      </label>
      <button
        type="button"
        className="demo-reset"
        onClick={() => {
          if (!window.confirm(t('demo.reset_confirm'))) return;
          resetDemo();
          window.location.assign(`${import.meta.env.BASE_URL}`);
        }}
      >
        {t('demo.reset')}
      </button>
    </div>
  );
}
