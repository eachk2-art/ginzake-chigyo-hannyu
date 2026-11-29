import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useMasters } from '../context/MasterContext';
import { getPlanTree, shiftDayPlans } from '../lib/api';
import { isAdmin } from '../lib/roles';
import DayPlanEditor from '../components/plan/DayPlanEditor';
import { formatSlashJP, formatJP, seasonRangeFromTargets } from '../lib/dateUtils';
import { ErrorMsg, LoadingMsg } from '../components/UI';
import BusyButton from '../components/BusyButton';
import { buildZentai, targetsInRange, tOf } from '../lib/zentai';
import { dateList } from '../lib/haisha';
import { useSticky } from '../lib/sticky';

/**
 * 全体予定（生産者別）（★2026-11-25、太協・管理者）
 * 担当者のExcel「全体予定」と同じ並び：日付 × 生産者（池場・数量t）、右に計・備考、下に計・目標・差。
 * 搬入予定（親）だけから作るので、車輌が決まる前の予定でも出せる。Excelにも出力できる
 */
export default function ZentaiScreen({ nav }) {
  const { auth } = useAuth();
  const { masters } = useMasters();
  const initRange = () => {
    const ids = (masters?.海面業者 || []).map((k) => k['海面業者ID']);
    return seasonRangeFromTargets(masters?.搬入目標 || [], ids);
  };
  const [from, setFrom] = useSticky('zentai.from', () => initRange().from);
  const [to, setTo] = useSticky('zentai.to', () => initRange().to);
  const [tree, setTree] = useState(null);
  const [error, setError] = useState('');
  const [xError, setXError] = useState('');
  // ★2026-11-29 管理者：セルを押すとその日・その生産者の予定の編集（空欄なら新しい予定）。日付を押すとその日を丸ごとずらす
  const admin = isAdmin(auth.role);
  const [editor, setEditor] = useState(null); // { date, kaimenId }
  const [shift, setShift] = useState(null); // { date, to, error, result }

  const load = useCallback(() => {
    if (!from || !to || from > to) return;
    setTree(null);
    setError('');
    getPlanTree(auth, { dateFrom: from, dateTo: to })
      .then(setTree)
      .catch((e) => setError(e.message));
  }, [auth, from, to]);

  useEffect(() => {
    load();
  }, [load]);
  // 直したあとは、表を消さずに読み直す（スクロールの位置が飛ばないように）
  const refresh = useCallback(() => {
    getPlanTree(auth, { dateFrom: from, dateTo: to })
      .then(setTree)
      .catch((e) => setError(e.message));
  }, [auth, from, to]);

  const z = useMemo(() => (tree && masters ? buildZentai(masters, tree, from, to) : null), [tree, masters, from, to]);
  const targets = useMemo(() => targetsInRange(masters, from, to), [masters, from, to]);

  // その日のその生産者の予定を開く（同じ日に2件あれば1件目）
  const planIdOf = (date, kaimenId) => {
    const day = (tree || []).find((d) => d['日付'] === date);
    for (const ik of day?.['池場'] || []) {
      const p = ik['親'].find((x) => x['海面業者ID'] === kaimenId && x['予定状態'] !== '取消');
      if (p) return p['搬入予定ID'];
    }
    return null;
  };

  async function exportExcel() {
    setXError('');
    if (dateList(from, to).length > 92) {
      setXError('期間は3か月までにしてください');
      return;
    }
    try {
      const { downloadZentaiExcel } = await import('../lib/zentaiExcel');
      await downloadZentaiExcel({ masters, tree, from, to, fileName: `全体予定_${from.replace(/-/g, '')}-${to.replace(/-/g, '')}.xlsx` });
    } catch (e) {
      setXError(`Excelの出力に失敗しました：${e.message}`);
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--c-bg)', color: 'var(--c-text)', padding: '14px 12px 40px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <h2 style={{ fontSize: 19, fontWeight: 700, margin: '0 8px 0 4px' }}>全体予定（生産者別）</h2>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={dateInputStyle} />
        <span style={{ color: 'var(--c-text-3)' }}>〜</span>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={dateInputStyle} />
        <BusyButton variant="ghost" onClick={exportExcel} disabled={!z}>
          Excelをダウンロード
        </BusyButton>
      </div>
      <div style={{ fontSize: 13, color: 'var(--c-text-3)', margin: '0 4px 10px' }}>
        搬入予定（納品先）の予定数量です（単位 t）。車輌が決まっていない予定も入ります。取消は出ません。中止は「中止」と出て、計に入りません。
      </div>
      {admin && (
        <div style={{ fontSize: 13, color: 'var(--c-text-3)', margin: '0 4px 10px' }}>
          セルを押すと、その日・その生産者の予定を直す・取り消す・足すことができます（空欄なら新しい予定）。日付を押すと、その日の予定を丸ごと別の日へずらせます。
        </div>
      )}
      {shift && (
        <div style={{ border: '1px solid var(--c-accent)', borderRadius: 10, padding: 12, margin: '0 0 10px', background: 'var(--c-bg-2)' }}>
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>{formatJP(shift.date)} の予定を丸ごと別の日へ</div>
          <div style={{ fontSize: 13, color: 'var(--c-text-3)', marginBottom: 8, lineHeight: 1.6 }}>
            取消・中止・入力が始まっている予定は動かしません。動かした予定の車輌の割当は外れます（配車し直してください）。移した先に同じ予定があるものは飛ばします。
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input type="date" value={shift.to} onChange={(e) => setShift({ ...shift, to: e.target.value })} style={dateInputStyle} />
            <BusyButton
              onClick={async () => {
                if (!shift.to) return setShift({ ...shift, error: '新しい日を選んでください' });
                if (!window.confirm(`${formatJP(shift.date)} の予定を ${formatJP(shift.to)} へ移します。よろしいですか？`)) return;
                try {
                  const r = await shiftDayPlans(auth, shift.date, shift.to);
                  setShift({ ...shift, error: '', result: r });
                  refresh();
                } catch (e) {
                  setShift({ ...shift, error: e.message });
                }
              }}
            >
              移す
            </BusyButton>
            <BusyButton variant="ghost" onClick={() => setShift(null)}>
              閉じる
            </BusyButton>
          </div>
          <ErrorMsg message={shift.error} />
          {shift.result && (
            <div style={{ fontSize: 14, marginTop: 8 }}>
              {shift.result.done?.length || 0}件を移しました。
              {(shift.result.skipped || []).length > 0 && `　移さなかった予定 ${shift.result.skipped.length}件（${Array.from(new Set(shift.result.skipped.map((x) => x['理由']))).join('・')}）`}
            </div>
          )}
        </div>
      )}
      <ErrorMsg message={xError} />
      {error && <ErrorMsg message={`予定の取得に失敗しました：${error}`} onRetry={load} />}
      {!error && !z && <LoadingMsg>読み込んでいます…</LoadingMsg>}

      {z && (
        <div style={{ overflowX: 'auto', border: '1px solid var(--c-border)', borderRadius: 10 }}>
          <table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr>
                <th rowSpan={2} style={{ ...th, position: 'sticky', left: 0, zIndex: 2 }}>
                  日付
                </th>
                {z.kaimens.map((k) => (
                  <th key={k['海面業者ID']} colSpan={2} style={th}>
                    {k['氏名']}
                  </th>
                ))}
                <th rowSpan={2} style={th}>
                  計
                </th>
                <th rowSpan={2} style={th}>
                  備考
                </th>
              </tr>
              <tr>
                {z.kaimens.map((k) => [
                  <th key={`${k['海面業者ID']}p`} style={th2}>
                    池場
                  </th>,
                  <th key={`${k['海面業者ID']}q`} style={th2}>
                    数量
                  </th>,
                ])}
              </tr>
            </thead>
            <tbody>
              {z.days.map((day) => {
                const sunday = new Date(day.date.replace(/-/g, '/')).getDay() === 0;
                return (
                  <tr key={day.date} style={{ background: sunday ? 'rgba(255, 107, 107, 0.08)' : 'transparent' }}>
                    <td
                      style={{ ...dateTd, color: sunday ? 'var(--c-danger)' : 'var(--c-text)', cursor: admin ? 'pointer' : 'default' }}
                      onClick={admin ? () => setShift({ date: day.date, to: '', error: '', result: null }) : undefined}
                      title={admin ? 'この日の予定を丸ごと別の日へ' : undefined}
                    >
                      {formatSlashJP(day.date)}
                    </td>
                    {z.kaimens.map((k) => {
                      const c = day.cells[k['海面業者ID']];
                      const open = admin
                        ? () => setEditor({ date: day.date, kaimenId: k['海面業者ID'] })
                        : c
                          ? () => {
                              const id = planIdOf(day.date, k['海面業者ID']);
                              if (id) nav.openPlan(id);
                            }
                          : undefined;
                      return [
                        <td key={`${k['海面業者ID']}p`} style={{ ...td, cursor: open ? 'pointer' : 'default' }} onClick={open}>
                          {c?.pond || ''}
                        </td>,
                        <td
                          key={`${k['海面業者ID']}q`}
                          style={{ ...td, fontWeight: 700, color: c?.stopped ? '#b39ddb' : 'var(--c-accent)', cursor: open ? 'pointer' : 'default' }}
                          onClick={open}
                        >
                          {c ? (c.stopped ? '中止' : tOf(c.kg)) : ''}
                        </td>,
                      ];
                    })}
                    <td style={{ ...td, fontWeight: 700 }}>{day.totalKg > 0 ? tOf(day.totalKg) : '0'}</td>
                    <td style={{ ...td, textAlign: 'left', color: 'var(--c-text-2)' }}>{day.note}</td>
                  </tr>
                );
              })}
              {[
                ['計', (id) => tOf(z.totals[id] || 0), tOf(z.grand)],
                ['目標', (id) => (targets[id] ? tOf(targets[id]) : ''), tOf(Object.values(targets).reduce((s, x) => s + x, 0)) || ''],
                ['差（計−目標）', (id) => (targets[id] ? tOf((z.totals[id] || 0) - targets[id]) : ''), ''],
              ].map(([label, fn, total]) => (
                <tr key={label} style={{ background: 'var(--c-bg-3)' }}>
                  <td style={{ ...dateTd, background: 'var(--c-bg-3)' }}>{label}</td>
                  {z.kaimens.map((k) => {
                    const v = fn(k['海面業者ID']);
                    return (
                      <td key={k['海面業者ID']} colSpan={2} style={{ ...td, fontWeight: 700, color: label.startsWith('差') && v !== '' && v < 0 ? 'var(--c-warn)' : 'var(--c-text)' }}>
                        {v}
                      </td>
                    );
                  })}
                  <td style={{ ...td, fontWeight: 700 }}>{total}</td>
                  <td style={td} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editor && (
        <DayPlanEditor date={editor.date} kaimenId={editor.kaimenId} onClose={() => setEditor(null)} onChanged={() => refresh()} />
      )}
    </div>
  );
}

const th = { border: '1px solid var(--c-border-2)', background: 'var(--c-bg-3)', padding: '6px 8px', fontWeight: 700, whiteSpace: 'nowrap' };
const th2 = { ...th, fontSize: 12, padding: '4px 6px' };
const td = { border: '1px solid var(--c-border-2)', padding: '4px 6px', textAlign: 'center', whiteSpace: 'nowrap' };
const dateTd = { ...td, fontWeight: 700, position: 'sticky', left: 0, background: 'var(--c-bg-2)', zIndex: 1 };
const dateInputStyle = {
  padding: '8px 10px',
  fontSize: 14,
  borderRadius: 8,
  border: '1px solid var(--c-border-2)',
  background: 'var(--c-bg-2)',
  color: 'var(--c-text)',
};
