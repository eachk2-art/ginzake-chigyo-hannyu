import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useMasters } from '../context/MasterContext';
import { getSchedules, markKaimenPrinted } from '../lib/api';
import { isAdmin, isTaikyo } from '../lib/roles';
import DayPlanEditor from '../components/plan/DayPlanEditor';
import { formatJP, formatSlashJP, formatDateTimeJP, seasonRangeFromTargets, printWithTitle, fileDateStamp } from '../lib/dateUtils';
import { representativeStatus, isInactive } from '../lib/statusUtils';
import { ErrorMsg, LoadingMsg, EmptyMsg } from '../components/UI';
import { ikebaWithOrigin } from '../lib/masterLookup';

// 印刷したときにA4縦1枚の体裁になるよう、表は最低この行数で組む
const MIN_PRINT_ROWS = 15;

export default function KaimenScheduleScreen({ kaimenId, onClose }) {
  const { auth } = useAuth();
  const { masters } = useMasters();

  // ★2026-11-13：初期の期間は、マスタ_搬入目標の開始日〜終了日（未登録なら今年の11/1〜12/31）
  const [dateFrom, setDateFrom] = useState(() => seasonRangeFromTargets(masters?.搬入目標, [kaimenId]).from);
  const [dateTo, setDateTo] = useState(() => seasonRangeFromTargets(masters?.搬入目標, [kaimenId]).to);
  // マスタの読み込みが画面より後になった場合は、届いたときに1回だけ期間を合わせ直す
  const rangeInitDone = useRef(!!masters);
  useEffect(() => {
    if (rangeInitDone.current || !masters) return;
    rangeInitDone.current = true;
    const r = seasonRangeFromTargets(masters.搬入目標, [kaimenId]);
    setDateFrom(r.from);
    setDateTo(r.to);
  }, [masters]);
  // ★2026-11-29 管理者は、この画面から予定を直す・足す・取り消す（行を押すと、その日の予定の編集が開く）
  const admin = isAdmin(auth.role);
  const [editDate, setEditDate] = useState(null); // null＝閉じている、''＝日付を選んで新規、'YYYY-MM-DD'＝その日
  const [allSchedules, setAllSchedules] = useState(null); // 期間指定なし＝全期間（最終更新日の算出にも使う）
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setAllSchedules(null);
    setError('');
    getSchedules(auth, { kaimenId })
      .then(setAllSchedules)
      .catch((e) => setError(e.message));
  }, [auth, kaimenId]);

  useEffect(() => {
    load();
  }, [load]);
  const refresh = useCallback(() => {
    getSchedules(auth, { kaimenId })
      .then(setAllSchedules)
      .catch((e) => setError(e.message));
  }, [auth, kaimenId]);

  const kaimen = (masters?.海面業者 || []).find((k) => k['海面業者ID'] === kaimenId);

  // ★2026-09-24：表示期間に重なるシーズンの搬入目標（マスタ_搬入目標）を拾う。
  // 複数ある場合は開始日が新しいものを使う。
  const target = useMemo(() => {
    const list = (masters?.搬入目標 || [])
      .filter((g) => g['海面業者ID'] === kaimenId)
      .filter((g) => (!g['開始日'] || g['開始日'] <= dateTo) && (!g['終了日'] || g['終了日'] >= dateFrom))
      .sort((a, b) => (String(a['開始日']) < String(b['開始日']) ? 1 : -1));
    return list[0] || null;
  }, [masters, kaimenId, dateFrom, dateTo]);
  const targetKg = target ? Number(target['目標数量kg']) || 0 : 0;

  // PDFとして保存するときのファイル名は、ブラウザがページのタイトルを使う。
  // 印刷の間だけタイトルを差し替える（★2026-09-24）
  function handlePrint() {
    const name = kaimen ? kaimen['氏名'] : kaimenId;
    printWithTitle(`${fileDateStamp(lastUpdated)}更新_${name}_ギンザケ搬入予定表`);
    // ★2026-11-29 太協・管理者が印刷したら記録する（このあとに予定が変わると、生産者を選ぶ画面に「変更あり」と出る）
    if (isTaikyo(auth.role)) markKaimenPrinted(auth, kaimenId, lastUpdated || '').catch(() => {});
  }

  const lastUpdated = useMemo(() => {
    if (!allSchedules || allSchedules.length === 0) return null;
    const times = allSchedules.map((s) => s['更新日時']).filter(Boolean);
    if (times.length === 0) return null;
    return times.sort()[times.length - 1];
  }, [allSchedules]);

  // 表示期間内・日付ごとにまとめる（1日＝1行）。全車輌が取消・中止の日は表示しない。
  const rows = useMemo(() => {
    if (!allSchedules) return [];
    const inRange = allSchedules.filter((s) => s['積込日'] >= dateFrom && s['積込日'] <= dateTo);
    const byDate = new Map();
    inRange.forEach((s) => {
      if (!byDate.has(s['積込日'])) byDate.set(s['積込日'], []);
      byDate.get(s['積込日']).push(s);
    });
    return Array.from(byDate.entries())
      .map(([date, items]) => {
        const status = representativeStatus(items);
        const active = items.filter((s) => !isInactive(s['ステータス']));
        const totalKg = active.reduce((sum, s) => sum + (Number(s['予定数量kg']) || 0), 0);
        // ★2026-09-24：内水面業者名ではなく池場名を表示する
        // ★2026-11-13：元の池（由来）があれば「玉山（大沢）」のように添える
        const ikebaNames = Array.from(new Set(active.map((s) => ikebaWithOrigin(masters, s)))).filter(
          Boolean
        );
        // ★2026-09-24：数量は実績ではなく、あくまで予定数量の合計で表示・集計する
        return {
          date,
          status,
          totalKg,
          suisan: ikebaNames.join('、'),
          note: status === '納品完了' ? '終了' : '',
        };
      })
      .filter((r) => !isInactive(r.status) && r.totalKg > 0)
      .sort((a, b) => (a.date < b.date ? -1 : 1));
  }, [allSchedules, dateFrom, dateTo, masters]);

  // 備考に記入がある行が1つでもあるか（列幅の配分に使う）★2026-09-24
  const hasNote = rows.some((r) => r.note);

  // 搬入済み＝納品完了した日の予定数量の合計
  const deliveredKg = rows.filter((r) => r.status === '納品完了').reduce((sum, r) => sum + r.totalKg, 0);
  // 残数量＝搬入目標 − 搬入済み（目標を超えればマイナスになる）
  const remainingKg = targetKg - deliveredKg;

  return (
    <div style={{ minHeight: '100vh', background: 'var(--c-bg)', color: 'var(--c-text)', padding: '20px 16px 60px' }}>
      <div className="no-print" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
        <h2 style={{ fontSize: 19, fontWeight: 700, margin: 0 }}>ギンザケ搬入予定表</h2>
        <div style={{ display: 'flex', gap: 8 }}>
          {admin && (
            <button onClick={() => setEditDate('')} style={btnStyle}>
              ＋ 新しい予定
            </button>
          )}
          <button onClick={handlePrint} style={btnStyle}>
            印刷する
          </button>
          <button onClick={onClose} style={btnStyle}>
            閉じる
          </button>
        </div>
      </div>

      <div className="no-print" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
        <label style={{ fontSize: 13, color: 'var(--c-text-3)' }}>
          期間
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} style={dateInputStyle} />
        </label>
        <span style={{ color: 'var(--c-text-3)' }}>〜</span>
        <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} style={dateInputStyle} />
      </div>

      {admin && (
        <div className="no-print" style={{ fontSize: 13, color: 'var(--c-text-3)', marginBottom: 10 }}>
          表の行を押すと、その日の予定を直す・取り消す・足すことができます。
        </div>
      )}
      {error && <ErrorMsg message={`取得に失敗しました：${error}`} onRetry={load} />}
      {!error && allSchedules === null && <LoadingMsg>読み込んでいます…</LoadingMsg>}

      {!error && allSchedules && (
        <div className="print-area">
          {/* ★2026-11-28 そのまま印刷して配布するので、表の題名を入れる */}
          <div style={{ fontSize: 24, fontWeight: 700, marginBottom: 10 }}>ギンザケ搬入予定表</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>{kaimen ? kaimen['氏名'] : kaimenId} 様</div>
          {/* ★2026-11-28 予定の期間は、もう少し大きく太く */}
          <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--c-text)', marginBottom: 14 }}>
            {formatJP(dateFrom)} 〜 {formatJP(dateTo)}
          </div>
          <div
            style={{
              background: 'var(--c-bg-2)',
              border: '1px solid var(--c-border)',
              borderRadius: 12,
              padding: '10px 16px',
              marginBottom: 18,
              display: 'inline-block',
            }}
          >
            <div style={{ fontSize: 12, color: 'var(--c-text-3)' }}>最終更新</div>
            <div style={{ fontSize: 20, fontWeight: 700, marginTop: 2 }}>
              {lastUpdated ? formatDateTimeJP(lastUpdated) : '更新履歴はまだありません'}
            </div>
          </div>

          {rows.length === 0 && <EmptyMsg>この期間の予定はありません</EmptyMsg>}

          {rows.length > 0 && (
            <>
              <table style={tableStyle}>
                {/* ★2026-09-24：備考に記入がある場合だけ備考欄を広くとり、
                    無い場合は池場の列を広げる（池場名＋事業者名で長くなるため） */}
                {/* ★2026-11-27 到着予定の列は出さない（予定時刻が載っていると混乱を招くため）。空いた14%は備考に回す */}
                <colgroup>
                  <col style={{ width: '18%' }} />
                  <col style={{ width: hasNote ? '28%' : '44%' }} />
                  <col style={{ width: '18%' }} />
                  <col style={{ width: hasNote ? '36%' : '20%' }} />
                </colgroup>
                <thead>
                  <tr>
                    <th style={thStyle}>日付</th>
                    <th style={thStyle}>池場</th>
                    <th style={{ ...thStyle, textAlign: 'center' }}>数量（kg）</th>
                    <th style={thStyle}>備考</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.date}
                      onClick={admin ? () => setEditDate(r.date) : undefined}
                      className={admin ? 'row-clickable' : undefined}
                      style={{ cursor: admin ? 'pointer' : 'default' }}
                    >
                      <td style={tdStyle}>{formatSlashJP(r.date)}</td>
                      <td style={tdStyle}>{r.suisan}</td>
                      <td style={{ ...tdStyle, textAlign: 'center' }}>{r.totalKg.toLocaleString()}</td>
                      <td style={tdStyle}>{r.note}</td>
                    </tr>
                  ))}
                  {/* 用紙に収まる形を保つため、15行になるまで空行を足す（★2026-09-24） */}
                  {Array.from({ length: Math.max(0, MIN_PRINT_ROWS - rows.length) }).map((_, i) => (
                    <tr key={`blank-${i}`}>
                      <td style={tdStyle}>&nbsp;</td>
                      <td style={tdStyle} />
                      <td style={tdStyle} />
                      <td style={tdStyle} />
                    </tr>
                  ))}
                  <tr>
                    <td style={{ ...tdStyle, fontWeight: 700 }} colSpan={2}>
                      合計
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'center', fontWeight: 700 }}>
                      {rows.reduce((sum, r) => sum + r.totalKg, 0).toLocaleString()}
                    </td>
                    <td style={tdStyle} />
                  </tr>
                </tbody>
              </table>

              {/* ★2026-09-24：搬入目標・搬入済み・残数量を大きく表示する */}
              <div
                style={{
                  marginTop: 16,
                  display: 'flex',
                  gap: 22,
                  flexWrap: 'wrap',
                  fontSize: 15,
                  fontWeight: 700,
                }}
              >
                <span>搬入目標数量 {targetKg > 0 ? `${targetKg.toLocaleString()}kg` : '未設定'}</span>
                <span>搬入済み数量 {deliveredKg.toLocaleString()}kg</span>
                <span>残数量 {targetKg > 0 ? `${remainingKg.toLocaleString()}kg` : '―'}</span>
              </div>
            </>
          )}
        </div>
      )}
      {editDate !== null && (
        <DayPlanEditor
          date={editDate}
          kaimenId={kaimenId}
          onClose={() => setEditDate(null)}
          onChanged={() => refresh()}
        />
      )}
    </div>
  );
}

const btnStyle = {
  minHeight: 42,
  padding: '6px 14px',
  borderRadius: 8,
  border: '1px solid var(--c-border-2)',
  background: 'transparent',
  color: 'var(--c-text-2)',
  cursor: 'pointer',
};

const dateInputStyle = {
  marginLeft: 8,
  padding: '8px 10px',
  fontSize: 14,
  borderRadius: 8,
  border: '1px solid var(--c-border-2)',
  background: 'var(--c-bg-2)',
  color: 'var(--c-text)',
};

const tableStyle = {
  width: '100%',
  tableLayout: 'fixed',
  borderCollapse: 'collapse',
  fontSize: 16,
};

// ★2026-09-24：印刷したときに読みやすいよう、見出し・本文とも濃く・太くする
const thStyle = {
  textAlign: 'left',
  padding: '8px 10px',
  borderBottom: '2px solid var(--c-border-2)',
  color: 'var(--c-text)',
  fontSize: 14,
  fontWeight: 700,
};

const tdStyle = {
  padding: '8px 10px',
  borderBottom: '1px solid var(--c-border)',
  color: 'var(--c-text)',
  fontWeight: 600,
};
