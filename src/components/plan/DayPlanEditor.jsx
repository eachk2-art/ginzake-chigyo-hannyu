import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useMasters } from '../../context/MasterContext';
import { getPlanTree, createPlans, editPlanCore, undoPlanEdit, restorePlan, cancelPlan, stopPlan, resumePlan } from '../../lib/api';
import { formatJP } from '../../lib/dateUtils';
import { ErrorMsg, LoadingMsg, StatusBadge } from '../UI';
import BusyButton from '../BusyButton';
import TimeField from '../TimeField';
import { Field, StopPanel, WitnessSelect, inputStyle, smallBtnStyle } from '../FormParts';
import { ikebaName, suisanName, deliveryDestName, pondNameOnly, vehicleWithCarrier, originIkebaName } from '../../lib/masterLookup';
import { num, kgText, pointsOfKaimen, originOptions, witnessOptions, ikebaOrderIndex, isInactiveStatus } from '../../lib/planUtils';

/**
 * その日・その生産者の予定の編集（★2026-11-29、管理者のみ）
 * ギンザケ搬入予定表（浜個別予定）・全体予定・納品先の画面から開く。予定の変更・新規・中止・取消・復活をこの画面だけで行う。
 *   ・積込日・池場（内水面業者）・浜を変えたら、車輌の割当は外れる（保存の前に確認を出す）
 *   ・数量だけ変えたときは「車輌を外す／そのまま」を選ぶ。割当の合計が数量より多くなるときは外す
 *   ・変えた先に同じ予定があれば「まとめますか」
 *   ・保存したあとは「元に戻す」ができる（そのあとに別の変更があれば戻せない）
 * onChanged(result)：何か変えたら呼ぶ。result にまとめ先（搬入予定ID）が入ることがある
 */
export default function DayPlanEditor({ date: initDate, kaimenId, focusPlanId, onClose, onChanged }) {
  const { auth } = useAuth();
  const { masters } = useMasters();
  const [date, setDate] = useState(initDate || '');
  const [plans, setPlans] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(focusPlanId || (initDate ? '' : 'new'));
  const [undo, setUndo] = useState(null); // { token, text }
  const [msg, setMsg] = useState('');
  const kaimen = (masters?.海面業者 || []).find((k) => k['海面業者ID'] === kaimenId);

  const load = useCallback(async () => {
    setError('');
    if (!date) {
      setPlans([]);
      return;
    }
    setPlans(null);
    try {
      const tree = await getPlanTree(auth, { dateFrom: date, dateTo: date, kaimenId });
      const day = (tree || []).find((d) => d['日付'] === date);
      const list = (day?.['池場'] || []).flatMap((ik) => ik['親'] || []);
      const idx = ikebaOrderIndex(masters);
      setPlans(list.sort((a, b) => idx(a['池場ID']) - idx(b['池場ID'])));
    } catch (e) {
      setError(e.message);
    }
  }, [auth, date, kaimenId, masters]);
  useEffect(() => {
    load();
  }, [load]);

  async function changed(result, text) {
    setMsg(text || '');
    setEditing('');
    await load();
    if (onChanged) onChanged(result || {});
  }

  return (
    <div className="no-print" style={overlay} onClick={onClose}>
      <div style={panel} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 8 }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 700 }}>{kaimen ? kaimen['氏名'] : kaimenId} の予定</div>
            <div style={{ fontSize: 14, color: 'var(--c-text-2)' }}>{date ? formatJP(date) : '日付を選んでください'}</div>
          </div>
          <button style={smallBtnStyle} onClick={onClose}>
            閉じる
          </button>
        </div>
        <Field label="日付（ほかの日を見るときは変えてください）">
          <input
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setEditing('');
              setMsg('');
            }}
            style={{ ...inputStyle, maxWidth: 220 }}
          />
        </Field>

        {undo && (
          <div style={okBox}>
            <div>{undo.text}</div>
            <div style={{ marginTop: 6 }}>
              <BusyButton
                variant="ghost"
                onClick={async () => {
                  try {
                    await undoPlanEdit(auth, undo.token);
                    setUndo(null);
                    await changed({}, '変更を元に戻しました。');
                  } catch (e) {
                    setMsg(e.message);
                    setUndo(null);
                  }
                }}
              >
                元に戻す
              </BusyButton>
            </div>
          </div>
        )}
        {msg && !undo && <div style={{ fontSize: 14, color: 'var(--c-text-2)', margin: '6px 0' }}>{msg}</div>}
        {error && <ErrorMsg message={`読み込みに失敗しました：${error}`} onRetry={load} />}
        {date && plans === null && !error && <LoadingMsg>読み込んでいます…</LoadingMsg>}

        {plans && date && plans.length === 0 && editing !== 'new' && (
          <div style={{ fontSize: 14, color: 'var(--c-text-3)', margin: '8px 0' }}>この日の予定はありません。</div>
        )}
        {(plans || []).map((p) =>
          editing === p['搬入予定ID'] ? (
            <PlanForm
              key={p['搬入予定ID']}
              plan={p}
              date={date}
              kaimenId={kaimenId}
              onCancel={() => setEditing('')}
              onSaved={async (res, text, token) => {
                setUndo(token ? { token, text } : null);
                await changed({ ...res, 元の搬入予定ID: p['搬入予定ID'] }, token ? '' : text);
              }}
            />
          ) : (
            <PlanCard key={p['搬入予定ID']} plan={p} onEdit={() => setEditing(p['搬入予定ID'])} onDone={(text) => { setUndo(null); changed({}, text); }} />
          )
        )}

        {date && editing === 'new' && (
          <PlanForm
            plan={null}
            date={date}
            kaimenId={kaimenId}
            onCancel={() => setEditing('')}
            onSaved={async (res, text) => {
              setUndo(null);
              await changed(res, text);
            }}
          />
        )}
        {date && editing !== 'new' && (
          <button style={{ ...smallBtnStyle, marginTop: 6 }} onClick={() => setEditing('new')}>
            ＋ この日に新しい予定を入れる
          </button>
        )}
        {!date && <div style={{ fontSize: 14, color: 'var(--c-text-3)' }}>上で日付を選ぶと、その日の予定の確認・新規登録ができます。</div>}
      </div>
    </div>
  );
}

/** 予定1件（見るだけの形）と、中止・取消・復活のボタン */
function PlanCard({ plan, onEdit, onDone }) {
  const { auth } = useAuth();
  const { masters } = useMasters();
  const [panel, setPanel] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const st = plan['予定状態'];
  const confirmed = plan['完了確認'] === 'あり';
  const allocs = (plan['割当'] || []).filter((a) => !isInactiveStatus(a['ステータス']));
  const origin = originIkebaName(masters, plan);

  async function run(fn) {
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <div style={{ ...card, opacity: st === '取消' ? 0.75 : 1 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
        <div style={{ fontSize: 15, lineHeight: 1.7 }}>
          <b>{ikebaName(masters, plan['池場ID'])}</b>
          {origin && `（元の池：${origin}）`} → 浜：{deliveryDestName(masters, plan['配送先ID'])}
          <br />
          {kgText(plan['予定数量kg'])}kg
          {plan['到着予定時刻'] && `　到着予定 ${plan['到着予定時刻']}`}
          <span style={{ color: 'var(--c-text-3)' }}>
            　{allocs.length ? `車輌 ${allocs.length}台（${allocs.map((a) => vehicleWithCarrier(masters, a['車輌ID'])).join('・')}）` : '車輌未定'}
          </span>
          {st === '中止' && plan['中止理由'] && <div style={{ color: '#b39ddb' }}>中止理由：{plan['中止理由']}{plan['中止理由メモ'] ? `／${plan['中止理由メモ']}` : ''}</div>}
          {st === '取消' && plan['備考'] && <div style={{ color: 'var(--c-text-3)' }}>取消：{plan['備考']}</div>}
        </div>
        <StatusBadge status={plan['ステータス']} />
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        {st !== '取消' && (
          <button style={editBtn} onClick={onEdit}>
            直す
          </button>
        )}
        {st === '通常' && !confirmed && (
          <button style={{ ...smallBtnStyle, color: '#b39ddb', borderColor: '#9575cd' }} onClick={() => setPanel(panel === 'stop' ? '' : 'stop')}>
            中止
          </button>
        )}
        {st === '中止' && (
          <BusyButton
            variant="ghost"
            onClick={() =>
              run(async () => {
                if (!window.confirm('中止を取り消して、通常の予定に戻しますか？（車輌の中止も戻ります。待機料は消えます）')) return;
                await resumePlan(auth, plan['搬入予定ID']);
                onDone('中止を取り消しました。');
              })
            }
          >
            中止を取り消す
          </BusyButton>
        )}
        {st !== '取消' && !confirmed && (
          <button style={{ ...smallBtnStyle, color: 'var(--c-danger)' }} onClick={() => setPanel(panel === 'cancel' ? '' : 'cancel')}>
            取消
          </button>
        )}
        {st === '取消' && (
          <BusyButton
            variant="ghost"
            onClick={() =>
              run(async () => {
                if (!window.confirm('この予定を復活させますか？\n\n車輌は付かずに（車輌未定で）戻ります。')) return;
                await restorePlan(auth, plan['搬入予定ID']);
                onDone('予定を復活させました（車輌未定）。');
              })
            }
          >
            復活させる
          </BusyButton>
        )}
      </div>
      {panel === 'stop' && (
        <div style={{ marginTop: 8 }}>
          <StopPanel
            description="天候・海況などで実行できなかったときに使います。付いている車輌も中止になります（解除すれば戻ります）。"
            onSubmit={async (r, note) => {
              await stopPlan(auth, plan['搬入予定ID'], r, note);
              onDone('中止にしました。');
            }}
          />
        </div>
      )}
      {panel === 'cancel' && (
        <div style={{ marginTop: 8, padding: 12, border: '1px solid var(--c-danger)', borderRadius: 10 }}>
          <div style={{ fontSize: 13, color: 'var(--c-danger)', marginBottom: 8 }}>
            予定が無くなったときに使います。車輌の割当は外れます。あとで「復活させる」で戻せます（車輌未定で戻ります）。
          </div>
          <input type="text" placeholder="取消の理由（任意）" value={reason} onChange={(e) => setReason(e.target.value)} style={{ ...inputStyle, marginBottom: 8 }} />
          <BusyButton
            variant="danger"
            onClick={() =>
              run(async () => {
                await cancelPlan(auth, plan['搬入予定ID'], reason);
                onDone('取消にしました。');
              })
            }
          >
            取消を確定する
          </BusyButton>
        </div>
      )}
      <ErrorMsg message={error} />
    </div>
  );
}

/** 変更・新規の入力 */
function PlanForm({ plan, date, kaimenId, onCancel, onSaved }) {
  const { auth } = useAuth();
  const { masters } = useMasters();
  const isNew = !plan;
  const points = pointsOfKaimen(masters, kaimenId);
  const [f, setF] = useState(() => ({
    積込日: plan ? plan['積込日'] : date,
    池場ID: plan ? plan['池場ID'] : '',
    由来池場ID: plan ? plan['由来池場ID'] || '' : '',
    配送先ID: plan ? plan['配送先ID'] : points.length === 1 ? points[0]['配送先ID'] : '',
    予定数量kg: plan ? String(num(plan['予定数量kg']) || '') : '',
    予定入れ目率: plan ? plan['予定入れ目率'] ?? '' : '5',
    到着予定時刻: plan ? plan['到着予定時刻'] || '' : '',
    予定海面立会者ID1: plan ? plan['予定海面立会者ID1'] || '' : '',
    予定海面立会者ID2: plan ? plan['予定海面立会者ID2'] || '' : '',
    備考: plan ? plan['備考'] || '' : '',
  }));
  const [vehicleMode, setVehicleMode] = useState('keep');
  const [error, setError] = useState('');
  const set = (k, v) =>
    setF((x) => {
      const n = { ...x, [k]: v };
      if (k === '池場ID' && !originOptions(masters, v).some((o) => o['池場ID'] === n.由来池場ID)) n.由来池場ID = '';
      return n;
    });

  // 池場は内水面業者ごとにまとめて並べる（池場を選べば内水面業者は決まる）
  const idx = ikebaOrderIndex(masters);
  const ponds = [...(masters?.池場 || [])].sort((a, b) => idx(a['池場ID']) - idx(b['池場ID']));
  const groups = [];
  ponds.forEach((p) => {
    const g = groups.find((x) => x.id === p['内水面業者ID']);
    if (g) g.list.push(p);
    else groups.push({ id: p['内水面業者ID'], list: [p] });
  });
  const allocs = plan ? (plan['割当'] || []).filter((a) => !isInactiveStatus(a['ステータス'])) : [];
  const allocSum = allocs.reduce((s, a) => s + num(a['予定数量kg']), 0);
  const moved = plan && (f.積込日 !== plan['積込日'] || f.池場ID !== plan['池場ID'] || f.配送先ID !== plan['配送先ID']);
  const qtyChanged = plan && Math.abs(num(f.予定数量kg) - num(plan['予定数量kg'])) > 0.05;
  const over = allocSum > num(f.予定数量kg) + 0.05;
  const willUnassign = allocs.length > 0 && (moved || (qtyChanged && (vehicleMode === 'unassign' || over)));
  const vehicleText = allocs.map((a) => `${vehicleWithCarrier(masters, a['車輌ID'])} ${kgText(a['予定数量kg'])}kg`).join('、');

  async function save() {
    setError('');
    if (!f.積込日 || !f.池場ID || !f.配送先ID) return setError('積込日・池場・浜を選んでください');
    if (!(num(f.予定数量kg) > 0)) return setError('予定数量を入れてください');
    const data = { ...f, 予定数量kg: String(num(f.予定数量kg)), 予定入れ目率: f.予定入れ目率 === '' ? '' : String(num(f.予定入れ目率)) };
    try {
      if (isNew) {
        await createPlans(auth, [{ ...data, 海面業者ID: kaimenId }]);
        await onSaved({}, `新しい予定を入れました（${formatJP(f.積込日)}・${ikebaName(masters, f.池場ID)}・${kgText(f.予定数量kg)}kg）。`);
        return;
      }
      if (willUnassign && !window.confirm(`保存すると、次の車輌の割当が外れます（車輌未定になります）。\n\n${vehicleText}\n\nよろしいですか？`)) return;
      const mode = willUnassign ? 'unassign' : 'keep';
      let res;
      try {
        res = await editPlanCore(auth, plan['搬入予定ID'], data, mode, false);
      } catch (e) {
        if (e.code !== 'MERGE_CONFIRM') throw e;
        if (!window.confirm(`${e.message}\n\n「OK」で、この予定の数量を相手の予定に足して1つにまとめます（この予定は無くなります。まとめたあとは元に戻せません）。`)) return;
        res = await editPlanCore(auth, plan['搬入予定ID'], data, mode, true);
      }
      const removed = res?.['外した車輌'] || [];
      const text = `保存しました。${res?.['まとめ先'] ? '同じ予定にまとめました。' : ''}${removed.length ? `車輌${removed.length}台の割当を外しました（配車し直してください）。` : ''}`;
      await onSaved(res || {}, text, res?.['元に戻す'] || null);
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <div style={{ ...card, borderColor: 'var(--c-accent)' }}>
      <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>{isNew ? '新しい予定' : '予定を直す'}</div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Field label="積込日" style={{ minWidth: 160 }}>
          <input type="date" value={f.積込日} onChange={(e) => set('積込日', e.target.value)} style={inputStyle} />
        </Field>
        <Field label="池場（内水面業者）" style={{ flex: 1, minWidth: 200 }}>
          <select value={f.池場ID} onChange={(e) => set('池場ID', e.target.value)} style={inputStyle}>
            <option value="">選んでください</option>
            {groups.map((g) => (
              <optgroup key={g.id} label={suisanName(masters, g.id)}>
                {g.list.map((p) => (
                  <option key={p['池場ID']} value={p['池場ID']}>
                    {ikebaName(masters, p['池場ID'])}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </Field>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Field label="元の池（魚の由来）" style={{ flex: 1, minWidth: 180 }}>
          <select value={f.由来池場ID} onChange={(e) => set('由来池場ID', e.target.value)} style={inputStyle}>
            <option value="">なし（この池で育った稚魚）</option>
            {originOptions(masters, f.池場ID).map((p) => (
              <option key={p['池場ID']} value={p['池場ID']}>
                {pondNameOnly(p['池場名'])}
              </option>
            ))}
          </select>
        </Field>
        <Field label="浜" style={{ flex: 1, minWidth: 160 }}>
          <select value={f.配送先ID} onChange={(e) => set('配送先ID', e.target.value)} style={inputStyle}>
            <option value="">選んでください</option>
            {points.map((d) => (
              <option key={d['配送先ID']} value={d['配送先ID']}>
                {d['配送先名']}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Field label="予定数量（kg）" style={{ width: 150 }}>
          <input type="number" inputMode="numeric" value={f.予定数量kg} onChange={(e) => set('予定数量kg', e.target.value)} style={inputStyle} />
        </Field>
        <Field label="入れ目率（％）" style={{ width: 130 }}>
          <input type="number" inputMode="decimal" value={f.予定入れ目率} onChange={(e) => set('予定入れ目率', e.target.value)} style={inputStyle} />
        </Field>
        <div style={{ width: 160 }}>
          <TimeField label="到着予定時刻" value={f.到着予定時刻} onChange={(v) => set('到着予定時刻', v)} />
        </div>
      </div>
      <details style={{ marginBottom: 8 }}>
        <summary style={{ cursor: 'pointer', fontSize: 14, color: 'var(--c-text-2)' }}>海面立会者（予定）・備考</summary>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <WitnessSelect label="海面立会者（予定）1" value={f.予定海面立会者ID1} onChange={(v) => set('予定海面立会者ID1', v)} options={witnessOptions(masters)} />
          </div>
          <div style={{ flex: 1, minWidth: 200 }}>
            <WitnessSelect label="海面立会者（予定）2" value={f.予定海面立会者ID2} onChange={(v) => set('予定海面立会者ID2', v)} options={witnessOptions(masters)} />
          </div>
        </div>
        <Field label="備考">
          <textarea value={f.備考} onChange={(e) => set('備考', e.target.value)} rows={2} style={{ ...inputStyle, resize: 'vertical' }} />
        </Field>
      </details>

      {allocs.length > 0 && (moved || qtyChanged) && (
        <div style={warnBox}>
          <div style={{ marginBottom: 4 }}>今の車輌：{vehicleText}（合計 {kgText(allocSum)}kg）</div>
          {moved ? (
            <div>積込日・池場・浜を変えるので、車輌の割当は外れます（車輌未定になります）。</div>
          ) : over ? (
            <div>割当の合計が予定数量より多くなるので、車輌の割当は外れます。</div>
          ) : (
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              <label>
                <input type="radio" checked={vehicleMode === 'keep'} onChange={() => setVehicleMode('keep')} /> 車輌はそのまま（あとで配車で直す）
              </label>
              <label>
                <input type="radio" checked={vehicleMode === 'unassign'} onChange={() => setVehicleMode('unassign')} /> 車輌を外す
              </label>
            </div>
          )}
        </div>
      )}

      <ErrorMsg message={error} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <BusyButton onClick={save}>{isNew ? '登録する' : '保存する'}</BusyButton>
        <BusyButton variant="ghost" onClick={onCancel}>
          やめる
        </BusyButton>
      </div>
    </div>
  );
}

const overlay = { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 50, overflowY: 'auto', padding: '20px 10px 60px' };
const panel = { maxWidth: 720, margin: '0 auto', background: 'var(--c-bg)', border: '1px solid var(--c-border)', borderRadius: 14, padding: '16px 14px 20px', color: 'var(--c-text)' };
const card = { border: '1px solid var(--c-border)', borderRadius: 12, background: 'var(--c-bg-2)', padding: '12px 14px', margin: '8px 0' };
const okBox = { background: 'var(--c-ok-bg)', border: '1px solid var(--c-ok)', color: 'var(--c-ok)', borderRadius: 10, padding: '10px 12px', fontSize: 14, margin: '8px 0' };
const warnBox = { background: 'var(--c-warn-bg)', border: '1px solid var(--c-warn)', color: 'var(--c-warn)', borderRadius: 10, padding: '10px 12px', fontSize: 14, margin: '6px 0 10px', lineHeight: 1.7 };
const editBtn = { ...smallBtnStyle, color: 'var(--c-accent)', borderColor: 'var(--c-accent)' };
