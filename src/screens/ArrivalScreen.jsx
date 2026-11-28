import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useMasters } from '../context/MasterContext';
import { getArrivalTimes, getArrivalStudies } from '../lib/api';
import { today, addDays, toDateStr, formatSlashJP } from '../lib/dateUtils';
import { ErrorMsg, LoadingMsg, EmptyMsg } from '../components/UI';
import { ikebaBaseName, pondNameOnly, deliveryDestName, kaimenPersonName } from '../lib/masterLookup';
import { useSticky, toggleInSet } from '../lib/sticky';
import { hm, FEW } from '../lib/travel';
import { SNOW_KINDS } from '../lib/loadingTimes';
import { ikebaOrderIndex } from '../lib/planUtils';
import { enrich, lateCounts, LATE_BUCKETS, routeTable, signedMinutes, lateText, orderLabel } from '../lib/arrival';
import { quart } from '../lib/arrivalPlan';
import { computeCorrections, CORR_MIN } from '../lib/arrivalPlan';

/**
 * 到着の振り返り（★2026-11-27、太協・管理者。はじめは「到着の見込み」という名前だった）
 * 実績は納品完了（完了確認済み）の便だけ。
 * 海面業者は人を頼んで、到着予定の1時間ほど前から待っている。いちばん困るのは「当日になって到着が大きく遅れる」こと。
 *   ・到着予定と実際：連絡した到着予定（前日までに決めていた時刻）と実際の浜到着の差を、天候・除雪で分けて数える
 *   ・当日に到着予定を遅らせた便、30分以上遅れた便の一覧
 *   ・★11/28 到着時刻の検討の見込みと実績を、段階ごと（1車目の開始・出発・浜到着）に比べる。遅れがどこで出たかを見る
 *     （「1車目の開始から浜到着まで」の表は、ピンとこないとのことで外した）
 */
const PERIODS = [
  { key: '90', label: '直近90日', days: 90 },
  { key: '365', label: '直近1年', days: 365 },
  { key: '730', label: '直近2年', days: 730 },
];

/** 符号つきの分 → 「＋15分」「−5分」「±0」 */
const diffText = (d) => (d === null || d === undefined ? '—' : d === 0 ? '±0' : `${d > 0 ? '＋' : '−'}${hm(Math.abs(d))}`);

export default function ArrivalScreen() {
  const { auth } = useAuth();
  const { masters } = useMasters();
  const [period, setPeriod] = useSticky('arrival.period', '365');
  const [rows, setRows] = useState(null);
  const [studies, setStudies] = useState([]);
  const [error, setError] = useState('');
  const [open, setOpen] = useSticky('arrival.open', () => new Set());

  const load = useCallback(() => {
    const days = PERIODS.find((p) => p.key === period)?.days || 365;
    setRows(null);
    setError('');
    const from = toDateStr(addDays(today(), -days));
    const to = toDateStr(today());
    Promise.all([getArrivalTimes(auth, from, to), getArrivalStudies(auth, from, to)])
      .then(([a, s]) => {
        setStudies(s || []);
        setRows(a);
      })
      .catch((e) => setError(e.message));
  }, [auth, period]);

  useEffect(() => {
    load();
  }, [load]);

  const list = useMemo(() => enrich(rows || []).sort((a, b) => (a['積込日'] < b['積込日'] ? 1 : a['積込日'] > b['積込日'] ? -1 : 0)), [rows]);
  const routes = useMemo(() => {
    const idx = ikebaOrderIndex(masters);
    return routeTable(list).sort(
      (a, b) => idx(a.ikeba) - idx(b.ikeba) || deliveryDestName(masters, a.point).localeCompare(deliveryDestName(masters, b.point), 'ja')
    );
  }, [list, masters]);
  const corr = useMemo(() => computeCorrections(studies, list), [studies, list]);

  const routeName = (ik, pt) => `${pondNameOnly(ikebaBaseName(masters, ik))} → ${deliveryDestName(masters, pt)}`;

  // ★11/28 検討の見込みと実績（段階ごと）：1車目の積込開始・出発・浜到着
  const stages = useMemo(() => {
    const byPlan = new Map(list.map((r) => [r['搬入予定ID'], r]));
    const out = [];
    studies.forEach((st) => {
      (st['便'] || []).forEach((r) => {
        const a = r['搬入予定ID'] ? byPlan.get(r['搬入予定ID']) : null;
        if (!a) return;
        out.push({
          積込日: st['積込日'],
          池場ID: st['池場ID'],
          配送先ID: r['配送先ID'],
          順番: r['順番'],
          開始: [st['見込みの開始'], a['1車目の積込開始'], signedMinutes(st['見込みの開始'], a['1車目の積込開始'])],
          出発: [r['見込みの出発'], a['出発'], signedMinutes(r['見込みの出発'], a['出発'])],
          到着: [r['見込みの到着'], a['浜到着'], signedMinutes(r['見込みの到着'], a['浜到着'])],
          天候: [a['天候'], a['除雪'] ? '除雪あり' : ''].filter(Boolean).join('・'),
          予定変更: !r['使える'] && r['理由'] !== '完了確認の前' ? r['理由'] : '',
        });
      });
    });
    return out.sort((x, y) => (x.積込日 < y.積込日 ? 1 : -1));
  }, [studies, list]);
  // 遅れの出どころ（中央値）：開始のずれ／積込〜出発で増えた分／移動で増えた分
  const stageSummary = useMemo(() => {
    const ok = stages.filter((x) => x.開始[2] !== null && x.出発[2] !== null && x.到着[2] !== null);
    if (!ok.length) return null;
    return {
      n: ok.length,
      start: quart(ok.map((x) => x.開始[2])),
      load: quart(ok.map((x) => x.出発[2] - x.開始[2])),
      move: quart(ok.map((x) => x.到着[2] - x.出発[2])),
      total: quart(ok.map((x) => x.到着[2])),
    };
  }, [stages]);

  const kindRows = [{ label: '全体', items: list }, ...SNOW_KINDS.map((k) => ({ label: k, items: list.filter((x) => x.kind === k) }))]
    .map((k) => ({ ...k, c: lateCounts(k.items) }))
    .filter((k) => k.label === '全体' || k.c.n > 0);
  const shifted = list.filter((x) => x.dayShift !== null && x.dayShift > 0);
  const late30 = list.filter((x) => x.late !== null && x.late > 30);
  const noEta = list.filter((x) => !x.announced).length;

  return (
    <div style={{ minHeight: '100vh', background: 'var(--c-bg)', color: 'var(--c-text)', padding: '14px 12px 40px' }}>
      <h2 style={{ fontSize: 19, fontWeight: 700, margin: '0 4px 10px' }}>到着の振返り</h2>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
        {PERIODS.map((p) => (
          <button key={p.key} onClick={() => setPeriod(p.key)} style={toggleStyle(period === p.key)}>
            {p.label}
          </button>
        ))}
      </div>
      <div style={{ fontSize: 13, color: 'var(--c-text-3)', margin: '0 4px 12px', lineHeight: 1.6 }}>
        納品完了（完了確認済み）の便だけを、代表の車輌の浜到着時刻で数えます。「連絡した到着予定」は、前日までに入っていた到着予定時刻です
        （当日に作った便は最初に入れた時刻）。{FEW}件より少ないものは参考です。
      </div>

      {error && <ErrorMsg message={`読み込みに失敗しました：${error}`} onRetry={load} />}
      {!error && !rows && <LoadingMsg>読み込んでいます…</LoadingMsg>}
      {rows && list.length === 0 && <EmptyMsg>この期間に、浜到着時刻が入った便がありません</EmptyMsg>}

      {rows && list.length > 0 && (
        <>
          {/* ---- 検討の見込みと実績（段階ごと）★11/28 ---- */}
          <Card title="到着時刻の検討の見込みと実績（段階ごと）">
            <div style={{ fontSize: 13, color: 'var(--c-text-3)', marginBottom: 8, lineHeight: 1.6 }}>
              保存した「到着時刻の検討」の見込みと実績を、1車目の積込開始・内水面の出発・浜到着の3つで比べます。プラスは実績が見込みより遅かった分です。
              どこで遅れたか（開始が遅れたのか、積込・入替に時間がかかったのか、移動に時間がかかったのか）が分かります。
            </div>
            {stages.length === 0 ? (
              <div style={{ fontSize: 14, color: 'var(--c-text-3)' }}>比べられる便はまだありません（検討を保存し、完了確認が済むと出ます）</div>
            ) : (
              <>
                {stageSummary && (
                  <div style={{ fontSize: 14, marginBottom: 8, lineHeight: 1.8 }}>
                    遅れの出どころ（中央値・{stageSummary.n}便）：
                    <b>開始のずれ {diffText(stageSummary.start.median)}</b>
                    ／<b>積込〜出発で {diffText(stageSummary.load.median)}</b>
                    ／<b>移動で {diffText(stageSummary.move.median)}</b>
                    → 浜到着 {diffText(stageSummary.total.median)}
                  </div>
                )}
                <Table
                  head={['日付', 'ルート', '便', '1車目の開始（見込み→実績）', '出発（見込み→実績）', '浜到着（見込み→実績）', '天候', '備考']}
                  rows={stages.map((x) => ({
                    cells: [
                      formatSlashJP(x.積込日),
                      routeName(x.池場ID, x.配送先ID),
                      orderLabel(x.順番),
                      ...[x.開始, x.出発, x.到着].map((v) => `${v[0] || '—'}→${v[1] || '—'}（${diffText(v[2])}）`),
                      x.天候,
                      x.予定変更,
                    ],
                  }))}
                />
              </>
            )}
          </Card>

          {/* ---- 到着予定と実際 ---- */}
          <Card title="連絡した到着予定と、実際の浜到着">
            <Table
              head={['区分', '便数', ...LATE_BUCKETS.map((b) => b.label)]}
              rows={kindRows.map((k) => ({
                cells: [
                  k.label,
                  k.c.n,
                  ...LATE_BUCKETS.map((b) => {
                    const c = k.c.counts[b.key];
                    return c ? `${c}（${Math.round((c * 100) / k.c.n)}%）` : '—';
                  }),
                ],
                warn: true,
              }))}
              warnCols={[5, 6]}
            />
            {noEta > 0 && <div style={{ fontSize: 12, color: 'var(--c-text-3)', marginTop: 4 }}>到着予定時刻が入っていない便 {noEta}件は数えていません。</div>}
          </Card>

          {/* ---- 検討の見込みと実績（補正） ---- */}
          <Card title="到着時刻の検討の見込みと実績">
            <div style={{ fontSize: 13, color: 'var(--c-text-3)', marginBottom: 8, lineHeight: 1.6 }}>
              保存した「到着時刻の検討」の見込みと実績を、1車目の積込開始から着くまでの時間で比べます（除雪などで開始が遅れた分は差に入りません）。
              検討のときと車輌・数量・便の順番が同じ便だけを使います。{CORR_MIN}件以上になったルートは、次の検討でこの差を足して計算します。
            </div>
            {corr.byRoute.size === 0 ? (
              <div style={{ fontSize: 14, color: 'var(--c-text-3)' }}>比べられた便はまだありません</div>
            ) : (
              <Table
                head={['ルート', '比べた便', '差（中央値）', '次の検討']}
                rows={routes
                  .map((r) => ({ r, c: corr.byRoute.get(r.key) }))
                  .concat(
                    Array.from(corr.byRoute.keys())
                      .filter((k) => !routes.find((r) => r.key === k))
                      .map((k) => ({ r: { key: k, ikeba: k.split('|')[0], point: k.split('|')[1] }, c: corr.byRoute.get(k) }))
                  )
                  .filter((x) => x.c)
                  .map(({ r, c }) => ({
                    dim: c.n < CORR_MIN,
                    cells: [
                      routeName(r.ikeba, r.point),
                      `${c.n}件`,
                      c.median === 0 ? '差なし' : c.median > 0 ? `見込みより${hm(c.median)}遅い` : `見込みより${hm(-c.median)}早い`,
                      c.n >= CORR_MIN ? `${c.median >= 0 ? '＋' : '−'}${hm(Math.abs(c.median)) || '0分'} 補正する` : `あと${CORR_MIN - c.n}件で補正`,
                    ],
                  }))}
                firstLeft
              />
            )}
          </Card>
          <ListCard
            id="studyItems"
            open={open.has('studyItems')}
            onToggle={() => toggleInSet(setOpen, 'studyItems')}
            title={`検討と実績の比べ方（1便ずつ）　${corr.items.length}件`}
            note="補正に使わなかった便は、その理由を出します。"
            list={[]}
            masters={masters}
            routeName={routeName}
            custom={
              <Table
                head={['日付', 'ルート', '便', '見込み', '実績', '差', '補正に']}
                rows={[...corr.items]
                  .sort((a, b) => (a.積込日 < b.積込日 ? 1 : -1))
                  .map((x) => ({
                    dim: !x.使う,
                    cells: [
                      formatSlashJP(x.積込日),
                      routeName(x.池場ID, x.配送先ID),
                      orderLabel(x.順番),
                      x.見込み分 != null ? hm(x.見込み分) : '—',
                      x.実績分 != null ? hm(x.実績分) : '—',
                      x.差 == null ? '—' : x.差 === 0 ? '差なし' : x.差 > 0 ? `実績が${hm(x.差)}遅い` : `実績が${hm(-x.差)}早い`,
                      x.使う ? '使う' : `使わない（${x.理由}）`,
                    ],
                  }))}
              />
            }
          />

          <ListCard
            id="shifted"
            open={open.has('shifted')}
            onToggle={() => toggleInSet(setOpen, 'shifted')}
            title={`当日になって到着予定を遅らせた便　${shifted.length}件`}
            note="変更履歴から、積込日の当日に到着予定時刻を後ろへ動かした便です。"
            list={shifted}
            masters={masters}
            routeName={routeName}
            showShift
          />
          <ListCard
            id="late30"
            open={open.has('late30')}
            onToggle={() => toggleInSet(setOpen, 'late30')}
            title={`連絡した到着予定より30分以上遅れた便　${late30.length}件`}
            list={late30}
            masters={masters}
            routeName={routeName}
          />
        </>
      )}
    </div>
  );
}

function ListCard({ open, onToggle, title, note, list, masters, routeName, showShift, custom }) {
  return (
    <div style={{ border: '1px solid var(--c-border)', borderRadius: 12, background: 'var(--c-bg-2)', marginBottom: 12, overflow: 'hidden' }}>
      <button onClick={onToggle} style={headBtn}>
        <span style={{ fontSize: 16, fontWeight: 700 }}>{title}</span>
        <span style={{ color: 'var(--c-text-3)' }}>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div style={{ padding: '0 14px 12px', borderTop: '1px solid var(--c-border)' }}>
          {note && <div style={{ fontSize: 13, color: 'var(--c-text-3)', margin: '8px 0' }}>{note}</div>}
          {custom ? (
            <div style={{ marginTop: 8 }}>{custom}</div>
          ) : list.length === 0 ? (
            <div style={{ fontSize: 14, color: 'var(--c-text-3)', marginTop: 8 }}>ありません</div>
          ) : (
            <div style={{ marginTop: 8 }}>
              <Table
                head={['日付', 'ルート', '生産者', '便', '連絡した予定', ...(showShift ? ['当日の変更'] : []), '浜到着', '差', '1車目の開始', '天候']}
                rows={list.map((x) => ({
                  cells: [
                    formatSlashJP(x['積込日']),
                    routeName(x['池場ID'], x['配送先ID']),
                    kaimenPersonName(masters, x['海面業者ID']),
                    orderLabel(x['便の順番']),
                    x.announced || '—',
                    ...(showShift ? [(x['当日の変更'] || []).map((c) => `${c['時刻']}に→${c['到着予定'] || '空欄'}`).join('、') + `（${lateText(x.dayShift)}）`] : []),
                    x['浜到着'],
                    lateText(x.late),
                    x['1車目の積込開始'] || '—',
                    [x['天候'], x['除雪'] ? '除雪あり' : ''].filter(Boolean).join('・'),
                  ],
                }))}
                firstLeft={false}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Card({ title, children }) {
  return (
    <div style={{ border: '1px solid var(--c-border)', borderRadius: 12, background: 'var(--c-bg-2)', marginBottom: 12, padding: '12px 14px' }}>
      <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>{title}</div>
      {children}
    </div>
  );
}

function Table({ head, rows, firstLeft, warnCols }) {
  return (
    <div style={{ overflowX: 'auto', marginBottom: 4 }}>
      <table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} style={th}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} style={{ color: r.dim ? 'var(--c-text-3)' : 'var(--c-text)' }}>
              {r.cells.map((c, j) => (
                <td
                  key={j}
                  style={{
                    ...td,
                    textAlign: firstLeft && j === 0 ? 'left' : 'center',
                    fontWeight: j === 1 && String(head[1]).startsWith('目安') ? 700 : 400,
                    color: warnCols && warnCols.includes(j) && c !== '—' ? 'var(--c-danger, #ff8a80)' : undefined,
                  }}
                >
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const toggleStyle = (on) => ({
  minHeight: 42,
  padding: '6px 14px',
  borderRadius: 8,
  fontSize: 14,
  fontWeight: 600,
  border: '1px solid var(--c-border-2)',
  background: on ? 'var(--c-accent)' : 'transparent',
  color: on ? '#03202e' : 'var(--c-text)',
  cursor: 'pointer',
});
const headBtn = { width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '12px 14px', background: 'transparent', border: 'none', color: 'var(--c-text)', cursor: 'pointer', textAlign: 'left' };
const th = { border: '1px solid var(--c-border-2)', background: 'var(--c-bg-3)', padding: '5px 8px', fontWeight: 700, whiteSpace: 'nowrap' };
const td = { border: '1px solid var(--c-border-2)', padding: '4px 8px', whiteSpace: 'nowrap' };
