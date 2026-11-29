'use client'

import { cx } from '@/components/ui'
import { EMPTY_RULES_FORM, RULE_PRESETS, ROLE_LABEL_PLURAL, ROLE_CODES, type RulesForm } from '@/lib/squadRules'

const box = 'w-full min-w-0 px-3 py-2 bg-slate-800/60 border border-slate-600 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500'

/** The squad-rules form: minimum per role and a cap per real team. All fields optional. */
export default function RulesEditor({ value, onChange, picksEach }: { value: RulesForm; onChange: (next: RulesForm) => void; picksEach: number }) {
  const total = ROLE_CODES.reduce((s, c) => s + (Number(value[c]) || 0), 0)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Rule presets">
        {RULE_PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            title={p.hint}
            onClick={() => onChange({ ...p.form })}
            className={cx('rounded-full border px-3 py-1 text-xs font-semibold', JSON.stringify(value) === JSON.stringify(p.form) ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100' : 'border-white/20 text-slate-300 hover:bg-white/10')}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {ROLE_CODES.map((c) => (
          <label key={c} className="block text-xs text-slate-300">
            At least… {ROLE_LABEL_PLURAL[c]}
            <input type="number" min={0} max={30} inputMode="numeric" value={value[c]} onChange={(e) => onChange({ ...value, [c]: e.target.value })} placeholder="0" className={cx(box, 'mt-1')} />
          </label>
        ))}
      </div>
      <label className="block text-xs text-slate-300 sm:max-w-xs">
        At most this many players from one real team
        <input type="number" min={1} max={30} inputMode="numeric" value={value.maxPerTeam} onChange={(e) => onChange({ ...value, maxPerTeam: e.target.value })} placeholder="no limit" className={cx(box, 'mt-1')} />
      </label>
      <p className={cx('text-xs', total > picksEach ? 'text-red-300' : 'text-slate-400')}>
        {total > 0 ? `Minimums add up to ${total} of ${picksEach} picks. ` : ''}A team can’t make a pick that would leave it unable to reach its minimums. Players with no known role count toward no
        role.
      </p>
    </div>
  )
}

export { EMPTY_RULES_FORM }
