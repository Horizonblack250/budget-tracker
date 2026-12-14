import { useMemo, useRef, useState } from 'react';
import { computeMonth, coverOptions, planDraw, sources, type Draw, type MonthResult, type Source } from '../lib/calc';
import { fmt, monthOf, num } from '../lib/format';
import { newId } from '../lib/plan';
import { FREE, type Data, type Entry } from '../lib/types';
import { newEntryId, useDispatch } from '../state/store';
import { useUI } from '../state/ui';
import { PotPicker, Sheet } from './Sheet';

export const MIN_GOAL = 2000;

function defaultDate(view: string, today: string) {
  return monthOf(today) === view ? today : `${view}-01`;
}

function groupSources(list: Source[]): [string, Source[]][] {
  return [
    ['Spending money', list.filter((s) => s.kind === 'free' || s.kind === 'allowance')],
    ['Savings & goals', list.filter((s) => s.kind === 'fund' || s.kind === 'goal')],
  ];
}

/** "Cab (Temp travel ran out)", or just "Temp travel ran out" without a note. */
const withReason = (note: string, reason: string) => (note ? `${note} (${reason})` : reason[0].toUpperCase() + reason.slice(1));

type Shortfall = { from: Source; amt: number; draws: Draw[]; have: number; short: number; options: Source[] };

/** "Temp travel ran out — ₹1,200 taken from Perma travel" */
function autoDrawMsg(draws: Draw[]): string {
  const [first, ...rest] = draws;
  return `${first.source.name} ${first.amt > 0 ? 'ran out' : 'was empty'} — ${rest.map((d) => `${fmt(d.amt)} taken from ${d.source.name}`).join(', ')}`;
}

export function ExpenseSheet({ data, view, today, initialFrom, onClose }: { data: Data; view: string; today: string; initialFrom?: string; onClose: () => void }) {
  const dispatch = useDispatch();
  const [amt, setAmt] = useState('');
  const [from, setFrom] = useState(initialFrom ?? FREE);
  const [note, setNote] = useState('');
  const [date, setDate] = useState(defaultDate(view, today));
  const [warn, setWarn] = useState<Shortfall | null>(null);
  const amtRef = useRef<HTMLInputElement>(null);

  const at = useMemo(() => computeMonth(data, monthOf(date)), [data, date]);
  const list = sources(at).filter((s) => s.kind === 'free' || s.kind === 'allowance' || s.available > 0 || s.id === from || !!s.backup);
  const src = list.find((s) => s.id === from) ?? list[0];
  const a = num(amt);
  const preview = a > 0 ? planDraw(at, src.id, a) : null;
  const autoDraws = preview && preview.draws.length > 1 ? preview.draws : null;

  const save = (entries: Entry[], msg?: string) => {
    dispatch({ type: 'addEntries', entries, msg });
    onClose();
  };

  /** One entry per pot that pays; the ones after the first say what they cover. */
  const entriesFor = (draws: Draw[], n: string): Entry[] =>
    draws
      .map((d, i) => ({ id: newEntryId() + i, date, amt: d.amt, from: d.source.id, note: i ? withReason(n, `${draws[0].source.name} ran out`) : n }))
      .filter((e) => e.amt > 0);

  const submit = () => {
    setWarn(null);
    if (a <= 0) return amtRef.current?.focus();
    const n = note.trim();
    const { draws, short } = planDraw(at, src.id, a);
    if (short <= 0) return save(entriesFor(draws, n), draws.length > 1 ? autoDrawMsg(draws) : undefined);
    const have = a - short;
    setWarn({ from: src, amt: a, draws, have, short, options: coverOptions(at, draws.map((d) => d.source.id), short) });
  };

  const cover = (w: Shortfall, by: Source) => {
    const n = note.trim();
    const entries = entriesFor(w.draws, n);
    entries.push({ id: newEntryId() + entries.length, date, amt: w.short, from: by.id, note: withReason(n, `covers ${w.from.name}`) });
    save(entries, w.draws.length > 1 ? autoDrawMsg(w.draws) : undefined);
  };

  const drawnFrom = (w: Shortfall) => w.draws.filter((d) => d.amt > 0).map((d) => `${fmt(d.amt)} from ${d.source.name}`).join(' and ');

  return (
    <Sheet title="Add expense" onClose={onClose}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="bigamount">
          <span>₹</span>
          <input ref={amtRef} autoFocus type="number" inputMode="decimal" min={0} step="any" placeholder="0" aria-label="Amount in rupees" value={amt} onChange={(e) => { setAmt(e.target.value); setWarn(null); }} />
        </label>
        <input className="field" type="text" placeholder="What for? (lunch, Zomato, Myntra…)" aria-label="What for" value={note} onChange={(e) => setNote(e.target.value)} />
        <PotPicker label="Pay from" groups={groupSources(list)} value={src.id} onChange={(id) => { setFrom(id); setWarn(null); }} />
        <label className="field-row">
          <span className="mute">Date</span>
          <input type="date" min={`${data.start}-01`} value={date} onChange={(e) => { if (e.target.value) { setDate(e.target.value); setWarn(null); } }} />
        </label>

        {warn ? (
          <div className="warn" aria-live="polite">
            <p>
              {warn.draws.length > 1 ? (
                <>
                  <strong>{warn.from.name}</strong> and its backup don’t have enough. {drawnFrom(warn) ? `${drawnFrom(warn)} goes towards it.` : ''} Where should the other {fmt(warn.short)} come from?
                </>
              ) : (
                <>
                  <strong>{warn.from.name}</strong> only has {fmt(warn.have)} left.
                  {warn.have > 0 ? ` That ${fmt(warn.have)} comes from it, and the other ${fmt(warn.short)}…` : ` Where should the ${fmt(warn.short)} come from?`}
                </>
              )}
            </p>
            <div className="choices">
              {warn.options.map((o) => (
                <button key={o.id} type="button" className={o.id === FREE ? 'choice primary' : o.emergency ? 'choice choice-emergency' : 'choice'} onClick={() => cover(warn, o)}>
                  <span>
                    from {o.name}
                    {o.id === FREE && <span className="small block">recommended</span>}
                    {o.emergency && <span className="small block">only for emergencies</span>}
                  </span>
                  <span className="small">{fmt(o.available)} left</span>
                </button>
              ))}
              {!warn.options.length && <p className="small mute">Nothing unlocked has enough to cover it.</p>}
              <button type="button" className="choice" onClick={() => save([{ id: newEntryId(), date, amt: warn.amt, from: warn.from.id, note: note.trim() }])}>
                <span>Keep all in {warn.from.name}</span>
                <span className="small">it goes negative and carries over</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {autoDraws && preview && preview.short <= 0 && (
              <p className="small notice-inline" aria-live="polite">
                {autoDraws[0].amt > 0 ? `${src.name} only has ${fmt(autoDraws[0].amt)} left` : `${src.name} is empty`}, so {autoDraws.slice(1).map((d) => `${fmt(d.amt)} will come from ${d.source.name}`).join(' and ')} automatically.
              </p>
            )}
            <button type="submit" className="primary wide">
              Add {a > 0 ? fmt(a) : 'expense'}
            </button>
          </>
        )}
      </form>
    </Sheet>
  );
}

/** Move leftover money out of an allowance (or free spending) into any other pot. */
export function TransferSheet({ data, view, today, initialFrom, onClose }: { data: Data; view: string; today: string; initialFrom?: string; onClose: () => void }) {
  const dispatch = useDispatch();
  const [date, setDate] = useState(defaultDate(view, today));
  const at = useMemo(() => computeMonth(data, monthOf(date)), [data, date]);
  const all = sources(at);
  const fromList = all.filter((s) => s.kind === 'allowance' || s.kind === 'free');
  const firstWithMoney = fromList.find((s) => s.kind === 'allowance' && s.available > 0) ?? fromList[0];
  const [from, setFrom] = useState(initialFrom ?? firstWithMoney?.id ?? FREE);
  const src = fromList.find((s) => s.id === from) ?? fromList[0];
  const toList = all.filter((s) => s.id !== src.id && (s.kind === 'free' || s.kind === 'allowance' || s.kind === 'goal' || (s.kind === 'fund' && at.funds.some((f) => f.id === s.id && f.active))));
  const [to, setTo] = useState(src.id === FREE ? '' : FREE);
  const dst = toList.find((s) => s.id === to) ?? toList[0];
  const [amt, setAmt] = useState('');
  const [confirm, setConfirm] = useState(false);
  const a = num(amt);
  const left = Math.max(0, src.available);

  const submit = () => {
    if (a <= 0 || !dst) return;
    if (src.available < a && !confirm) return setConfirm(true);
    dispatch({ type: 'addEntries', entries: [{ id: newEntryId(), date, amt: a, from: src.id, to: dst.id, note: '' }], msg: `Moved ${fmt(a)} to ${dst.name}` });
    onClose();
  };

  return (
    <Sheet title="Move money" onClose={onClose}>
      <form noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="mute small">Have more left in an allowance than you need? Move it somewhere else instead of spending it.</p>
        <PotPicker
          label="Move from"
          groups={[['Spending money', fromList]]}
          value={src.id}
          onChange={(id) => { setFrom(id); setConfirm(false); if (id === to) setTo(id === FREE ? '' : FREE); }}
        />
        <label className="bigamount">
          <span>₹</span>
          <input autoFocus type="number" inputMode="decimal" min={0} step="any" placeholder="0" aria-label="Amount in rupees" value={amt} onChange={(e) => { setAmt(e.target.value); setConfirm(false); }} />
        </label>
        {left > 0 && (
          <div className="quick">
            <button type="button" className="pill" onClick={() => { setAmt(String(Math.round(left))); setConfirm(false); }}>
              All {fmt(left)} left
            </button>
          </div>
        )}
        <PotPicker label="Move to" groups={groupSources(toList)} value={dst?.id ?? ''} onChange={(id) => { setTo(id); setConfirm(false); }} />
        <label className="field-row">
          <span className="mute">Date</span>
          <input type="date" min={`${data.start}-01`} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </label>
        {confirm && (
          <p className="warn small" aria-live="polite">
            {src.name} only has {fmt(src.available)}. Moving {fmt(a)} takes it negative — press again to do it anyway.
          </p>
        )}
        <button type="submit" className="primary wide" disabled={a <= 0 || !dst}>
          {confirm ? 'Move anyway' : `Move ${a > 0 ? fmt(a) : 'money'}${dst ? ` to ${dst.name}` : ''}`}
        </button>
      </form>
    </Sheet>
  );
}

/** Put money into a goal or fund from any unlocked pot. */
export function AddMoneySheet({ data, view, today, to, onClose }: { data: Data; view: string; today: string; to: string; onClose: () => void }) {
  const dispatch = useDispatch();
  const [amt, setAmt] = useState('');
  const [from, setFrom] = useState(FREE);
  const [date, setDate] = useState(defaultDate(view, today));
  const [confirm, setConfirm] = useState(false);

  const at = useMemo(() => computeMonth(data, monthOf(date)), [data, date]);
  const target = at.funds.find((f) => f.id === to);
  const list = sources(at).filter((s) => s.id !== to && !s.locked && (s.kind === 'free' || s.kind === 'allowance' || s.available > 0));
  const src = list.find((s) => s.id === from) ?? list[0];
  const a = num(amt);
  const toGo = target && target.target > 0 ? Math.max(0, target.target - target.balance) : 0;

  const submit = () => {
    if (a <= 0 || !src) return;
    if (src.available < a && !confirm) return setConfirm(true);
    dispatch({ type: 'addEntries', entries: [{ id: newEntryId(), date, amt: a, from: src.id, to, note: '' }], msg: `Added to ${target?.name ?? 'goal'}` });
    onClose();
  };

  const quick = [500, 1000, 2000, 5000].filter((q) => !toGo || q <= toGo);

  return (
    <Sheet title={`Add money to ${target?.name ?? 'goal'}`} onClose={onClose}>
      <form noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {target && (
          <p className="mute small">
            Saved {fmt(target.balance)}
            {target.target > 0 && ` of ${fmt(target.target)} · ${fmt(toGo)} to go`}
          </p>
        )}
        <label className="bigamount">
          <span>₹</span>
          <input autoFocus type="number" inputMode="decimal" min={0} step="any" placeholder="0" aria-label="Amount in rupees" value={amt} onChange={(e) => { setAmt(e.target.value); setConfirm(false); }} />
        </label>
        <div className="quick">
          {quick.map((q) => (
            <button key={q} type="button" className="pill" onClick={() => { setAmt(String(q)); setConfirm(false); }}>
              {fmt(q)}
            </button>
          ))}
          {toGo > 0 && (
            <button type="button" className="pill" onClick={() => { setAmt(String(toGo)); setConfirm(false); }}>
              All {fmt(toGo)} to go
            </button>
          )}
        </div>
        <PotPicker label="Take it from" groups={groupSources(list)} value={src?.id ?? ''} onChange={(id) => { setFrom(id); setConfirm(false); }} />
        <p className="small mute">Locked pots and investments aren’t listed: you can’t borrow from them.</p>
        <label className="field-row">
          <span className="mute">Date</span>
          <input type="date" min={`${data.start}-01`} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </label>
        {confirm && src && (
          <p className="warn small" aria-live="polite">
            {src.name} only has {fmt(src.available)}. Adding {fmt(a)} takes it negative — press again to do it anyway.
          </p>
        )}
        <button type="submit" className="primary wide" disabled={a <= 0}>
          {confirm ? 'Add anyway' : `Add ${a > 0 ? fmt(a) : 'money'}`}
        </button>
      </form>
    </Sheet>
  );
}

export function NewGoalSheet({ r, onClose }: { r: MonthResult; onClose: () => void }) {
  const dispatch = useDispatch();
  const { openSheet } = useUI();
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [locked, setLocked] = useState(false);
  const [tried, setTried] = useState(false);
  const t = num(target);
  const nameErr = !name.trim() ? 'Give your goal a name' : '';
  const targetErr = t < MIN_GOAL ? `A goal needs a target of at least ${fmt(MIN_GOAL)}` : '';

  const submit = () => {
    setTried(true);
    if (nameErr || targetErr) return;
    const id = newId('goal');
    dispatch({ type: 'plan', from: r.month, op: { type: 'add', bucket: { id, kind: 'goal', name: name.trim(), amount: 0, target: t, locked } } });
    openSheet({ type: 'addMoney', to: id });
  };

  return (
    <Sheet title="New goal" onClose={onClose}>
      <form noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="mute small">Save up for something at your own pace. There’s no fixed monthly amount — add money whenever you have some spare.</p>
        <label className="field-label">
          What are you saving for?
          <input autoFocus className="field" type="text" placeholder="Mom’s phone, new laptop, Goa trip…" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {tried && nameErr && <p className="small neg">{nameErr}</p>}
        <label className="field-label">
          How much do you need?
          <span className="bigamount small-amt">
            <span>₹</span>
            <input type="number" inputMode="numeric" min={MIN_GOAL} placeholder={String(MIN_GOAL)} value={target} onChange={(e) => setTarget(e.target.value)} />
          </span>
        </label>
        {tried && targetErr && <p className="small neg">{targetErr}</p>}
        <label className="toggle">
          <input type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} />
          <span>
            🔒 Lock it <span className="small mute">— never use this goal’s money to cover other shortfalls</span>
          </span>
        </label>
        <button type="submit" className="primary wide">
          Create goal
        </button>
      </form>
    </Sheet>
  );
}
