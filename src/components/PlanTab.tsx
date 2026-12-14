import { useRef, useState } from 'react';
import { allBuckets, computeMonth, type MonthResult } from '../lib/calc';
import { fmt, monthLabel, monthOf, todayISO } from '../lib/format';
import { changePlan, newId } from '../lib/plan';
import { exportFile, normalize } from '../lib/storage';
import type { Bucket, Data, Kind } from '../lib/types';
import type { Account } from '../App';
import { newEntryId, useDispatch } from '../state/store';
import { Money, NumberField, TextField } from './ui';

const GROUPS: { kind: Kind; title: string; help: string; add: string; newName: string; lockable: boolean }[] = [
  { kind: 'fixed', title: 'Fixed costs', help: 'Bills you pay every month. If one is different this month, change it below under “This month only”.', add: 'Add a bill', newName: 'New bill', lockable: false },
  { kind: 'invest', title: 'Investments', help: 'Set aside and gone, like it was never there. Always locked — never spendable.', add: 'Add an investment', newName: 'New investment', lockable: false },
  { kind: 'fund', title: 'Savings funds', help: 'Get a fixed amount every month. With a target, they stop when full and ask where the money goes next.', add: 'Add a savings fund', newName: 'New fund', lockable: true },
  { kind: 'allowance', title: 'Allowances', help: 'Monthly budgets for regular spending. What you don’t use carries over to next month.', add: 'Add an allowance', newName: 'New allowance', lockable: true },
];

function Row({ b, from, data }: { b: Bucket; from: string; data: Data }) {
  const dispatch = useDispatch();
  const [confirm, setConfirm] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const backupName = b.backup ? allBuckets(data).get(b.backup)?.name : undefined;
  const update = (patch: Partial<Bucket>) => dispatch({ type: 'plan', from, op: { type: 'update', id: b.id, patch } });
  const lockable = b.kind === 'fund' || b.kind === 'allowance';
  return (
    <div className={`prow ${b.kind === 'fund' ? 'prow-fund' : ''}`}>
      <TextField className="pname" aria-label="Name" value={b.name} onValue={(name) => update({ name })} />
      <label className="money-in">
        <span className="small mute">{b.kind === 'fund' ? 'Monthly' : 'Amount'}</span>
        <span className="rupee">
          ₹<NumberField aria-label={`${b.name} amount`} value={b.amount} onValue={(n) => update({ amount: n ?? 0 })} />
        </span>
      </label>
      {b.kind === 'fund' && (
        <>
          <label className="money-in">
            <span className="small mute">Stop at</span>
            <span className="rupee">
              ₹<NumberField aria-label={`${b.name} target`} placeholder="no limit" nullable value={b.target ?? null} onValue={(n) => update({ target: n ?? undefined, targetAck: false })} />
            </span>
          </label>
          <label className="money-in">
            <span className="small mute">Already have</span>
            <span className="rupee">
              ₹<NumberField aria-label={`${b.name} already saved`} value={data.opening[b.id] ?? 0} onValue={(n) => dispatch({ type: 'opening', id: b.id, value: n ?? 0 })} />
            </span>
          </label>
        </>
      )}
      <div className="pactions">
        {lockable ? (
          <button
            type="button"
            className={`pill lockbtn ${b.locked ? 'on' : ''}`}
            aria-pressed={!!b.locked}
            title={b.locked ? 'Locked: never used to cover other shortfalls. Click to unlock.' : 'Unlocked: can cover other shortfalls. Click to lock.'}
            onClick={() => update({ locked: !b.locked })}
          >
            {b.locked ? '🔒 Locked' : 'Unlocked'}
          </button>
        ) : (
          b.kind === 'invest' && <span className="pill lockbtn on static" title="Investments are always locked">🔒 Locked</span>
        )}
        {confirm ? (
          <>
            <button type="button" className="danger small" onClick={() => dispatch({ type: 'plan', from, op: { type: 'remove', id: b.id } })}>
              Remove
            </button>
            <button type="button" className="small" onClick={() => setConfirm(false)}>
              Keep
            </button>
          </>
        ) : (
          <button type="button" className="icon" aria-label={`Remove ${b.name}`} onClick={() => setConfirm(true)}>
            ✕
          </button>
        )}
      </div>
      {b.kind === 'fund' && !b.group && !splitting && (
        <p className="prow-note small">
          <button type="button" className="link" title="Split into two parts, e.g. Perma and Temp" onClick={() => setSplitting(true)}>
            Split into two parts…
          </button>
        </p>
      )}
      {b.group && (
        <p className="prow-note small mute">
          Part of {b.group}
          {backupName && ` · when empty, takes from ${backupName} automatically`}
        </p>
      )}
      {splitting && <SplitFund b={b} from={from} data={data} onDone={() => setSplitting(false)} />}
    </div>
  );
}

/** Split one savings fund into two parts (e.g. Perma and Temp travel) shown together, dividing what it already holds. */
function SplitFund({ b, from, data, onDone }: { b: Bucket; from: string; data: Data; onDone: () => void }) {
  const dispatch = useDispatch();
  const base = b.name.replace(/\s*fund$/i, '').trim() || b.name;
  const [group, setGroup] = useState(base);
  const [name1, setName1] = useState(`Perma ${base.toLowerCase()}`);
  const [name2, setName2] = useState(`Temp ${base.toLowerCase()}`);
  const [amt1, setAmt1] = useState(Math.round(b.amount / 2));
  const [amt2, setAmt2] = useState(b.amount - Math.round(b.amount / 2));
  const [backup, setBackup] = useState(true);
  const balance = computeMonth(data, from).funds.find((f) => f.id === b.id)?.balance ?? 0;
  const total = amt1 + amt2;
  const share2 = total > 0 ? Math.round((balance * amt2) / total) : 0;
  const ok = group.trim() && name1.trim() && name2.trim() && total > 0;

  const split = () => {
    if (!ok) return;
    const id2 = newId('fund');
    const ops = [
      { type: 'update' as const, id: b.id, patch: { name: name1.trim(), amount: amt1, group: group.trim() } },
      { type: 'add' as const, bucket: { id: id2, kind: 'fund' as const, name: name2.trim(), amount: amt2, group: group.trim(), locked: b.locked, backup: backup ? b.id : undefined } },
    ];
    // After the split both parts get this month's contribution; move enough to end up at the chosen ratio.
    let after = data;
    for (const op of ops) after = changePlan(after, from, op);
    const r = computeMonth(after, from);
    const bal1 = r.funds.find((f) => f.id === b.id)?.balance ?? 0;
    const bal2 = r.funds.find((f) => f.id === id2)?.balance ?? 0;
    const want2 = total > 0 ? Math.round(((bal1 + bal2) * amt2) / total) : 0;
    const diff = want2 - bal2;
    const today = todayISO();
    const date = monthOf(today) === from ? today : `${from}-01`;
    const entries = diff === 0 ? [] : [{ id: newEntryId(), date, amt: Math.abs(diff), from: diff > 0 ? b.id : id2, to: diff > 0 ? id2 : b.id, note: `${b.name} split` }];
    dispatch({
      type: 'batch',
      label: `split ${b.name} into ${name1.trim()} and ${name2.trim()}`,
      actions: [...ops.map((op) => ({ type: 'plan' as const, from, op })), ...(entries.length ? [{ type: 'addEntries' as const, entries }] : [])],
    });
    onDone();
  };

  return (
    <div className="splitbox">
      <p className="small">
        Split <strong>{b.name}</strong> into two parts from {monthLabel(from)} on. Each part keeps its own leftover; they show together as one card.
      </p>
      <label className="field-label">
        Shown together as
        <input className="field" type="text" value={group} onChange={(e) => setGroup(e.target.value)} />
      </label>
      <div className="splitparts">
        <label className="field-label">
          Part 1
          <input className="field" type="text" value={name1} onChange={(e) => setName1(e.target.value)} />
          <span className="rupee">
            ₹<NumberField aria-label="Part 1 monthly amount" value={amt1} onValue={(n) => setAmt1(n ?? 0)} /> a month
          </span>
        </label>
        <label className="field-label">
          Part 2
          <input className="field" type="text" value={name2} onChange={(e) => setName2(e.target.value)} />
          <span className="rupee">
            ₹<NumberField aria-label="Part 2 monthly amount" value={amt2} onValue={(n) => setAmt2(n ?? 0)} /> a month
          </span>
        </label>
      </div>
      {total !== b.amount && (
        <p className="small mute">
          Together {fmt(total)} a month (was {fmt(b.amount)}) — free spending changes by {fmt(b.amount - total)}.
        </p>
      )}
      <label className="toggle">
        <input type="checkbox" checked={backup} onChange={(e) => setBackup(e.target.checked)} />
        <span>When {name2.trim() || 'part 2'} runs out, take the rest from {name1.trim() || 'part 1'} automatically (you’ll see a note)</span>
      </label>
      {balance > 0 && (
        <p className="small mute">
          It holds {fmt(balance)} now, divided the same way: about {fmt(balance - share2)} to {name1.trim() || 'part 1'} and {fmt(share2)} to {name2.trim() || 'part 2'}. This shows in History as a move.
        </p>
      )}
      <div className="btnrow">
        <button type="button" className="primary" disabled={!ok} onClick={split}>
          Split
        </button>
        <button type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function PlanTab({ data, r, account }: { data: Data; r: MonthResult; account?: Account }) {
  const dispatch = useDispatch();
  const from = r.month;
  const plan = r.plan;
  const free = r.free.al;
  return (
    <>
      <p className="notice">
        Your monthly plan from <strong>{monthLabel(from)}</strong> onward. Changes don’t touch earlier months. 🔒 = locked: never used to cover a shortfall somewhere else.
      </p>

      <section className="card waterfall">
        <div className="wrow wtop">
          <span className="wlabel">Salary</span>
          <span className="rupee big-in">
            ₹<NumberField aria-label="Salary" value={plan.salary} onValue={(n) => dispatch({ type: 'plan', from, op: { type: 'salary', value: n ?? 0 } })} />
          </span>
        </div>
      </section>

      {GROUPS.map((g) => {
        const list = plan.buckets.filter((b) => b.kind === g.kind);
        const total = list.reduce((s, b) => s + b.amount, 0);
        return (
          <section key={g.kind} className={`card pgroup pg-${g.kind}`}>
            <div className="pghead">
              <h3>{g.title}</h3>
              <span className="pgtotal">−{fmt(total)}</span>
            </div>
            <p className="small mute">{g.help}</p>
            {list.map((b) => (
              <Row key={b.id} b={b} from={from} data={data} />
            ))}
            <button
              type="button"
              className="addrow"
              onClick={() => dispatch({ type: 'plan', from, op: { type: 'add', bucket: { id: newId(g.kind), kind: g.kind, name: g.newName, amount: 0, locked: g.kind === 'invest' || undefined } } })}
            >
              ＋ {g.add}
            </button>
          </section>
        );
      })}

      <section className={`card result ${free < 0 ? 'result-neg' : ''}`}>
        <div className="wrow">
          <span className="wlabel">= Free spending</span>
          <Money n={free} className="resultamt" />
        </div>
        <p className="small mute">
          {free < 0 ? 'Your plan uses more than your salary. Lower something above.' : 'Whatever is left goes here: food, shopping, fun — your money to spend without guilt. Goals are filled from here (Goals tab).'}
        </p>
      </section>

      <ThisMonth r={r} />
      <Settings data={data} account={account} />
    </>
  );
}

function ThisMonth({ r }: { r: MonthResult }) {
  const dispatch = useDispatch();
  const row = (key: string, label: string, value: number, def: number, overridden: boolean) => (
    <div className="wrow" key={key}>
      <span>
        {label}
        <span className="small mute block">usually {fmt(def)}</span>
      </span>
      <span className="ovctl">
        <span className="rupee">
          ₹<NumberField aria-label={`${label} in ${monthLabel(r.month)}`} nullable placeholder={String(def)} value={overridden ? value : null} onValue={(n) => dispatch({ type: 'override', month: r.month, key, value: n })} />
        </span>
        {overridden && (
          <button type="button" className="small" onClick={() => dispatch({ type: 'override', month: r.month, key, value: null })}>
            Reset
          </button>
        )}
      </span>
    </div>
  );
  return (
    <section className="card">
      <h3>This month only · {monthLabel(r.month)}</h3>
      <p className="small mute">Salary or a bill different just this month? Type it here. Leave empty to use the usual amount.</p>
      {row('salary', 'Salary', r.salary, r.plan.salary, r.salaryOverridden)}
      {r.fixed.map((f) => row(f.id, f.name, f.amount, f.def, f.overridden))}
    </section>
  );
}

function Settings({ data, account }: { data: Data; account?: Account }) {
  const dispatch = useDispatch();
  const [confirmOut, setConfirmOut] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  return (
    <section className="card">
      <h3>Settings & backup</h3>
      {account && (
        <div className="wrow">
          <span>
            Signed in
            <span className="small mute block">{account.email} · syncs across your devices</span>
          </span>
          {confirmOut ? (
            <span className="btnrow">
              <button type="button" className="danger" onClick={() => void account.signOut()}>
                Sign out
              </button>
              <button type="button" onClick={() => setConfirmOut(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <button type="button" onClick={() => (account.unsynced ? setConfirmOut(true) : void account.signOut())}>
              Sign out
            </button>
          )}
        </div>
      )}
      {account && confirmOut && <p className="small neg">Some changes haven’t synced yet. Signing out now removes them from this device.</p>}
      <label className="wrow">
        <span>
          Tracking starts
          <span className="small mute block">carry-over and savings count from here</span>
        </span>
        <input type="month" className="auto" value={data.start} onChange={(e) => e.target.value && dispatch({ type: 'start', month: e.target.value })} />
      </label>
      <div className="wrow">
        <span>
          Backup
          <span className="small mute block">{account ? 'a copy you keep yourself, just in case' : 'your data lives in this browser — keep a copy'}</span>
        </span>
        <span className="btnrow">
          <button type="button" onClick={() => exportFile(data, todayISO())}>
            Export
          </button>
          <button type="button" onClick={() => file.current?.click()}>
            Import
          </button>
        </span>
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              setErr('');
              setPending(normalize(JSON.parse(await f.text())));
            } catch (x) {
              setErr(x instanceof Error ? x.message : 'Could not read that file');
            }
          }}
        />
      </div>
      {err && <p className="small neg">{err}</p>}
      {pending && (
        <div className="warn">
          <p>
            This backup has {pending.entries.length} entries starting {monthLabel(pending.start)}. Replace everything in the app with it?
          </p>
          <div className="btnrow">
            <button type="button" className="danger" onClick={() => { dispatch({ type: 'replace', data: pending, view: todayISO().slice(0, 7), label: 'imported a backup' }); setPending(null); }}>
              Replace my data
            </button>
            <button type="button" onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
