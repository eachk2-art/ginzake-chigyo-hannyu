import { useCallback, useEffect, useMemo, useState } from 'react';
import { getAllocSetup, saveAllocSetup, saveAllocCase, deleteAllocCase } from '../../lib/api';
import { ErrorMsg, LoadingMsg } from '../UI';
import BusyButton from '../BusyButton';
import { inputStyle, smallBtnStyle } from '../FormParts';
import { num } from '../../lib/planUtils';
import { pondNameDistinct } from '../../lib/masterLookup';
import { formatDateTimeJP } from '../../lib/dateUtils';
import { cellKey, tText } from '../../lib/seasonPlan';
import { buildCases, slotsOf } from '../../lib/allocation';

const STEP = 1000; // 配分の単位（1t）

/**
 * 配分の検討（★2026-12-01、浜池別搬入予定のタブ。太協・管理者）
 * ・条件：固定の範囲、池場の出荷見込み、生産者ごとの生簀（生簀数×1生簀の量）、チェック（この池の魚を入れてよい）、そろえる組
 * ・「配分の案を作る」：案A・B・Cを作って並べる。気に入った案を保存（名前・メモ）、「採用」で割り振りの表へ入れる
 * ・出荷見込みは、割り振りの表の1行目と同じ値（どちらで直しても同じ）
 */
export default function AllocStudy({ auth, masters, season, range, lines, values, setCell, onAdopt, onTargetsSaved }) {
  const [loaded, setLoaded] = useState(null); // getAllocSetup の結果
  const [error, setError] = useState('');
  const [setup, setSetup] = useState(emptySetup());
  const [savedSnap, setSavedSnap] = useState('');
  const [saveError, setSaveError] = useState('');
  const [info, setInfo] = useState('');
  const [result, setResult] = useState(null); // buildCases の結果
  const [resultSnap, setResultSnap] = useState('');
  const [view, setView] = useState(null); // 詳しく見る案 { kind: 'new'|'saved', id }
  const [openSetup, setOpenSetup] = useState(true);

  const kaimens = useMemo(() => masters?.海面業者 || [], [masters]);
  const lineKeyOf = (l) => `${l.ikeba}|${l.origin || ''}`;
  const lineLabel = useCallback(
    (l) => {
      const name = pondNameDistinct(masters, l.ikeba);
      return l.origin ? `${name}(${pondNameDistinct(masters, l.origin)})` : name;
    },
    [masters]
  );
  const lineByKey = useMemo(() => new Map(lines.map((l) => [lineKeyOf(l), l])), [lines]);
  const kaimenName = useCallback((id) => kaimens.find((k) => k['海面業者ID'] === id)?.['氏名'] || id, [kaimens]);

  const load = useCallback(async () => {
    setError('');
    setLoaded(null);
    try {
      const d = await getAllocSetup(auth, season, range?.from, range?.to);
      setLoaded(d);
      const s = { ...emptySetup(), ...(d.setup || {}) };
      setSetup(s);
      setSavedSnap(JSON.stringify(s));
      setResult(null);
      setView(null);
    } catch (e) {
      setError(e.message);
    }
  }, [auth, season, range]);

  useEffect(() => {
    load();
  }, [load]);

  // 固定する分（切替：完了確認済みだけ／登録済みの予定も）："海面業者|池場|元の池" → kg
  const fixed = useMemo(() => {
    const m = {};
    (loaded?.fixed || []).forEach((r) => {
      const kg = num(setup.fixedMode === 'done' ? r['完了kg'] : r['登録kg']);
      if (kg > 0) m[cellKey(r['海面業者ID'], r['池場ID'], r['由来池場ID'])] = kg;
    });
    return m;
  }, [loaded, setup.fixedMode]);

  const supplyKg = (l) => num(values[cellKey('', l.ikeba, l.origin)]) * 1000;
  const fixedLine = (l) => kaimens.reduce((s, k) => s + (fixed[cellKey(k['海面業者ID'], l.ikeba, l.origin)] || 0), 0);
  const fixedKaimen = (id) => lines.reduce((s, l) => s + (fixed[cellKey(id, l.ikeba, l.origin)] || 0), 0);
  const targetOf = (id) => slotsOf(setup.ikesu[id]).reduce((s, x) => s + x, 0);
  const isSaved = savedSnap === JSON.stringify(setup);

  // 条件が変わったら、作った案は古いものとして知らせる
  const condSnap = JSON.stringify({ setup, fixed, supply: lines.map((l) => supplyKg(l)) });
  const stale = result && resultSnap !== condSnap;

  // ---- 条件の編集 ----
  const update = (fn) => setSetup((s) => fn(structuredClone(s)));
  function setIkesuRow(id, i, key, v) {
    update((s) => {
      const rows = s.ikesu[id] || [{ count: '', ton: '' }];
      rows[i] = { ...rows[i], [key]: v };
      s.ikesu[id] = rows;
      return s;
    });
  }
  function addIkesuRow(id) {
    update((s) => {
      s.ikesu[id] = [...(s.ikesu[id] || [{ count: '', ton: '' }]), { count: '', ton: '' }];
      return s;
    });
  }
  function removeIkesuRow(id, i) {
    update((s) => {
      const rows = [...(s.ikesu[id] || [])];
      rows.splice(i, 1);
      if (rows.length) s.ikesu[id] = rows;
      else delete s.ikesu[id];
      return s;
    });
  }
  const checked = (id, lk) => (setup.checks[id] || []).includes(lk);
  function toggleCheck(id, lk) {
    update((s) => {
      const set = new Set(s.checks[id] || []);
      if (set.has(lk)) set.delete(lk);
      else set.add(lk);
      s.checks[id] = [...set];
      return s;
    });
  }
  function setColumn(lk, on) {
    update((s) => {
      kaimens.forEach((k) => {
        const id = k['海面業者ID'];
        const set = new Set(s.checks[id] || []);
        if (on) set.add(lk);
        else set.delete(lk);
        s.checks[id] = [...set];
      });
      return s;
    });
  }
  function setRow(id, on) {
    update((s) => {
      s.checks[id] = on ? lines.map(lineKeyOf) : [];
      return s;
    });
  }
  function addGroup(members) {
    update((s) => {
      s.groups.push({ name: members ? '横浦' : '組', members: members || [] });
      return s;
    });
  }
  function makeYokouraGroup() {
    const ids = kaimens.filter((k) => String(k['所在地'] || '').indexOf('横浦') >= 0).map((k) => k['海面業者ID']);
    if (ids.length < 2) {
      setInfo('海面業者マスタの所在地に「横浦」が入った生産者が2人以上いません');
      return;
    }
    const max = Math.max(...ids.map((id) => targetOf(id)));
    addGroup(ids.map((id) => ({ kaimen: id, strict: max <= 0 || targetOf(id) === max })));
  }

  async function saveSetup() {
    setSaveError('');
    setInfo('');
    try {
      const res = await saveAllocSetup(auth, season, setup);
      const s = { ...emptySetup(), ...(res.setup || {}) };
      setSetup(s);
      setSavedSnap(JSON.stringify(s));
      const t = {};
      Object.entries(s.ikesu).forEach(([id, rows]) => (t[id] = slotsOf(rows).reduce((a, b) => a + b, 0)));
      onTargetsSaved?.(t);
      if ((res.noTarget || []).length) {
        setInfo(`搬入目標マスタに「${season}」の行がないため、目標を書き換えていない生産者：${res.noTarget.map(kaimenName).join('、')}（マスタ管理で行を足してください）`);
      } else {
        setInfo('保存しました。生簀の合計を、搬入目標マスタの目標に入れました。');
      }
    } catch (e) {
      setSaveError(e.message);
    }
  }

  // ---- 案を作る ----
  function build() {
    setInfo('');
    const r = buildCases({
      lines: lines.map((l) => ({ key: lineKeyOf(l), ikeba: l.ikeba, origin: l.origin || '' })),
      supply: Object.fromEntries(lines.map((l) => [lineKeyOf(l), supplyKg(l)])),
      kaimens: kaimens.map((k) => k['海面業者ID']),
      ikesu: setup.ikesu,
      checks: setup.checks,
      groups: setup.groups,
      fixed,
      step: STEP,
    });
    setResult(r);
    setResultSnap(condSnap);
    setView({ kind: 'new', id: r.cases[0]?.id });
  }

  // 保存・採用で使う形
  function caseData(c) {
    return {
      fixedMode: setup.fixedMode,
      fixed,
      supply: Object.fromEntries(lines.map((l) => [lineKeyOf(l), supplyKg(l)])),
      cells: c.cells,
      lineRest: c.lineRest,
      metrics: c.metrics,
      scale: result?.scale ?? 1,
      kind: c.name,
      members: Object.fromEntries(
        Object.entries(c.members).map(([k, m]) => [
          k,
          { target: m.target, fixed: m.fixed, alloc: m.alloc, short: m.short, reduced: m.reduced, mixed: m.mixed, slots: m.slots },
        ])
      ),
      warnings: result?.warnings || [],
    };
  }

  async function saveCase(c) {
    const name = window.prompt('この案の名前（例：12/1 均等寄り）', `${todayLabel()} ${c.name.replace(/^案[A-C] /, '')}`);
    if (!name) return;
    const note = window.prompt('メモ（任意）', '') || '';
    setSaveError('');
    try {
      const res = await saveAllocCase(auth, season, name, note, caseData(c));
      setLoaded((d) => ({ ...d, cases: res.cases }));
      setInfo(`「${name}」を保存しました`);
    } catch (e) {
      setSaveError(e.message);
    }
  }

  async function removeCase(c) {
    if (!window.confirm(`保存した案「${c['名前']}」を消しますか？`)) return;
    setSaveError('');
    try {
      const res = await deleteAllocCase(auth, c['案ID']);
      setLoaded((d) => ({ ...d, cases: res.cases }));
      if (view?.kind === 'saved' && view.id === c['案ID']) setView(null);
    } catch (e) {
      setSaveError(e.message);
    }
  }

  /** 採用：割り振りの表に「固定した分＋配分」を入れる（生簀のある生産者の行だけ書き換える） */
  function adopt(data, label) {
    const ids = Object.keys(data.members || {}).filter((k) => num(data.members[k].target) > 0);
    if (!ids.length) return;
    if (!window.confirm(`「${label}」を割り振りの表に入れますか？\n\n生簀を入れた生産者（${ids.length}人）の行を、実績（固定）＋配分で書き換えます。\n入れたあと、割り振りのタブで「保存」を押してください。`)) return;
    const cells = {};
    ids.forEach((k) =>
      lines.forEach((l) => {
        const ck = cellKey(k, l.ikeba, l.origin);
        cells[ck] = num(data.fixed?.[ck]) + num(data.cells?.[ck]);
      })
    );
    onAdopt(cells);
  }

  if (error) return <ErrorMsg message={`読み込みに失敗しました：${error}`} onRetry={load} />;
  if (!loaded) return <LoadingMsg>配分の検討を読み込んでいます…</LoadingMsg>;

  const viewing =
    view?.kind === 'new'
      ? (() => {
          const c = result?.cases.find((x) => x.id === view.id);
          return c ? { label: c.name, data: caseData(c), live: c } : null;
        })()
      : view?.kind === 'saved'
        ? (() => {
            const c = (loaded.cases || []).find((x) => x['案ID'] === view.id);
            return c ? { label: c['名前'], data: c['中身'], note: c['メモ'], saved: c } : null;
          })()
        : null;

  return (
    <div>
      <div style={{ fontSize: 13, color: 'var(--c-text-3)', margin: '0 4px 12px', lineHeight: 1.7 }}>
        池場の残り（出荷見込み − 固定した分）を、生簀の残りへ1t単位で配る案を作ります。切りの良くない分は「残り」「不足」として置いておきます。
        {!range && <span style={{ color: 'var(--c-warn)' }}>　搬入目標マスタにこのシーズンの期間がないため、実績・登録済みの予定を固定できません。</span>}
      </div>

      {/* ---------------- 条件 ---------------- */}
      <button onClick={() => setOpenSetup(!openSetup)} style={foldBtn}>
        <span>条件（固定の範囲・出荷見込み・生簀・チェック・そろえる組）</span>
        <span style={{ color: 'var(--c-text-3)' }}>{openSetup ? '▲' : '▼'}</span>
      </button>
      {openSetup && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', margin: '4px 4px 10px', fontSize: 14 }}>
            <span style={{ color: 'var(--c-text-3)' }}>固定する分：</span>
            {[
              ['done', '完了確認済みの実績だけ'],
              ['registered', '登録済みの予定も含める'],
            ].map(([v, label]) => (
              <label key={v} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input type="radio" checked={setup.fixedMode === v} onChange={() => update((s) => ({ ...s, fixedMode: v }))} />
                {label}
              </label>
            ))}
          </div>

          <div style={{ overflowX: 'auto', border: '1px solid var(--c-border)', borderRadius: 10 }}>
            <table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr>
                  <th style={{ ...th, ...stickyHead, minWidth: 96 }} />
                  <th style={th}>生簀（数 × 1生簀t）</th>
                  <th style={th}>目標</th>
                  <th style={th}>固定</th>
                  {lines.map((l) => {
                    const lk = lineKeyOf(l);
                    const all = kaimens.every((k) => checked(k['海面業者ID'], lk));
                    return (
                      <th key={lk} style={th}>
                        <div>{lineLabel(l)}</div>
                        <button style={tinyBtn} onClick={() => setColumn(lk, !all)}>
                          {all ? '全員外す' : '全員'}
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                <tr style={{ background: 'var(--c-bg-3)' }}>
                  <td style={{ ...rowHead, background: 'var(--c-bg-3)' }}>出荷見込み t</td>
                  <td style={td} colSpan={3}>
                    <span style={{ fontSize: 12, color: 'var(--c-text-3)' }}>計 {tText(lines.reduce((s, l) => s + supplyKg(l), 0)) || 0}t</span>
                  </td>
                  {lines.map((l) => {
                    const k = cellKey('', l.ikeba, l.origin);
                    return (
                      <td key={k} style={td}>
                        <NumInput value={values[k] ?? ''} onChange={(v) => setCell(k, v)} />
                      </td>
                    );
                  })}
                </tr>
                <tr>
                  <td style={rowHead}>池の残り t</td>
                  <td style={td} colSpan={3}>
                    <span style={{ fontSize: 12, color: 'var(--c-text-3)' }}>出荷見込み − 固定</span>
                  </td>
                  {lines.map((l) => {
                    const rest = supplyKg(l) - fixedLine(l);
                    return (
                      <td key={lineKeyOf(l)} style={{ ...td, color: rest < 0 ? 'var(--c-danger)' : 'var(--c-text-2)' }}>
                        {supplyKg(l) > 0 || fixedLine(l) > 0 ? round2(rest / 1000) : ''}
                      </td>
                    );
                  })}
                </tr>
                {kaimens.map((k) => {
                  const id = k['海面業者ID'];
                  const rows = setup.ikesu[id] || [{ count: '', ton: '' }];
                  const target = targetOf(id);
                  const fx = fixedKaimen(id);
                  const allOn = lines.every((l) => checked(id, lineKeyOf(l)));
                  return (
                    <tr key={id}>
                      <td style={rowHead}>
                        <div>{k['氏名']}</div>
                        <button style={tinyBtn} onClick={() => setRow(id, !allOn)}>
                          {allOn ? '全部外す' : '全部'}
                        </button>
                      </td>
                      <td style={{ ...td, textAlign: 'left' }}>
                        {rows.map((r, i) => (
                          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 3 }}>
                            <NumInput value={r.count} onChange={(v) => setIkesuRow(id, i, 'count', v)} width={44} step="1" />
                            <span>×</span>
                            <NumInput value={r.ton} onChange={(v) => setIkesuRow(id, i, 'ton', v)} width={52} step="0.5" />
                            <span>t</span>
                            {(rows.length > 1 || r.count || r.ton) && (
                              <button style={tinyBtn} title="この行を消す" onClick={() => removeIkesuRow(id, i)}>
                                ×
                              </button>
                            )}
                          </div>
                        ))}
                        <button style={tinyBtn} onClick={() => addIkesuRow(id)}>
                          ＋行
                        </button>
                      </td>
                      <td style={{ ...td, fontWeight: 700 }}>{target > 0 ? round2(target / 1000) : ''}</td>
                      <td style={td}>{fx > 0 ? round2(fx / 1000) : ''}</td>
                      {lines.map((l) => {
                        const lk = lineKeyOf(l);
                        const f = fixed[cellKey(id, l.ikeba, l.origin)] || 0;
                        return (
                          <td key={lk} style={{ ...td, background: checked(id, lk) ? 'rgba(79,195,247,0.12)' : 'transparent' }}>
                            <input type="checkbox" checked={checked(id, lk)} onChange={() => toggleCheck(id, lk)} style={{ width: 20, height: 20, cursor: 'pointer' }} />
                            {f > 0 && <div style={{ fontSize: 11, color: 'var(--c-text-3)' }}>固定 {round2(f / 1000)}</div>}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* そろえる組 */}
          <div style={{ border: '1px solid var(--c-border)', borderRadius: 10, padding: '10px 12px', marginTop: 12 }}>
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>そろえる組</div>
            <div style={{ fontSize: 13, color: 'var(--c-text-3)', marginBottom: 8, lineHeight: 1.6 }}>
              「必ず同じ」の生産者は、池場ごとの量（実績＋配分）を同じにします（生簀の合計が同じ人どうし）。「だいたい」の生産者は、組の池の割合に合わせ、量は生簀の合計の比にします。
            </div>
            {setup.groups.map((g, gi) => (
              <div key={gi} style={{ border: '1px dashed var(--c-border-2)', borderRadius: 8, padding: 8, marginBottom: 8 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                  <input
                    value={g.name}
                    onChange={(e) => update((s) => ((s.groups[gi].name = e.target.value), s))}
                    style={{ ...inputStyle, width: 140, padding: '6px 8px' }}
                  />
                  <button
                    style={{ ...tinyBtn, color: 'var(--c-danger)' }}
                    onClick={() => update((s) => (s.groups.splice(gi, 1), s))}
                  >
                    組を消す
                  </button>
                </div>
                {g.members.map((m, mi) => (
                  <div key={mi} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, marginBottom: 4, flexWrap: 'wrap' }}>
                    <span style={{ minWidth: 90 }}>{kaimenName(m.kaimen)}</span>
                    <span style={{ fontSize: 12, color: 'var(--c-text-3)' }}>{targetOf(m.kaimen) > 0 ? `${round2(targetOf(m.kaimen) / 1000)}t` : '生簀なし'}</span>
                    {[
                      [true, '必ず同じ'],
                      [false, 'だいたい'],
                    ].map(([v, label]) => (
                      <label key={label} style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                        <input type="radio" checked={!!m.strict === v} onChange={() => update((s) => ((s.groups[gi].members[mi].strict = v), s))} />
                        {label}
                      </label>
                    ))}
                    <button style={tinyBtn} onClick={() => update((s) => (s.groups[gi].members.splice(mi, 1), s))}>
                      外す
                    </button>
                  </div>
                ))}
                <select
                  value=""
                  onChange={(e) => e.target.value && update((s) => (s.groups[gi].members.push({ kaimen: e.target.value, strict: false }), s))}
                  style={{ ...inputStyle, width: 200, padding: '6px 8px' }}
                >
                  <option value="">＋ 生産者を足す</option>
                  {kaimens
                    .filter((k) => !setup.groups.some((x) => x.members.some((m) => m.kaimen === k['海面業者ID'])))
                    .map((k) => (
                      <option key={k['海面業者ID']} value={k['海面業者ID']}>
                        {k['氏名']}
                      </option>
                    ))}
                </select>
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button style={smallBtnStyle} onClick={makeYokouraGroup}>
                横浦の組を作る（所在地から）
              </button>
              <button style={smallBtnStyle} onClick={() => addGroup(null)}>
                ＋ 組を足す
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', margin: '12px 4px 0' }}>
            <BusyButton onClick={saveSetup} done={isSaved && !!loaded.updatedAt}>
              条件を保存
            </BusyButton>
            {loaded.updatedAt && (
              <span style={{ fontSize: 12, color: 'var(--c-text-3)' }}>前回の保存：{formatDateTimeJP(loaded.updatedAt)}</span>
            )}
            {!isSaved && <span style={{ fontSize: 13, color: 'var(--c-warn)' }}>条件に保存していない変更があります（案は今の条件で作れます）</span>}
          </div>
          <div style={{ fontSize: 12, color: 'var(--c-text-3)', margin: '4px 4px 0' }}>
            出荷見込みは、割り振りのタブの「池場の出荷予定」と同じ値です。割り振りのタブの「保存」で保存されます。
          </div>
        </div>
      )}

      <ErrorMsg message={saveError} />
      {info && <div style={{ fontSize: 14, color: 'var(--c-accent)', margin: '6px 4px 10px', lineHeight: 1.6 }}>{info}</div>}

      {/* ---------------- 案を作る ---------------- */}
      <div style={{ margin: '10px 0' }}>
        <button onClick={build} style={buildBtn}>
          配分の案を作る
        </button>
        {stale && <span style={{ marginLeft: 10, fontSize: 13, color: 'var(--c-warn)' }}>条件が変わりました。作り直してください</span>}
      </div>

      {result && (
        <>
          {result.warnings.length > 0 && (
            <div style={{ border: '1px solid var(--c-warn)', borderRadius: 10, padding: '8px 12px', marginBottom: 10, fontSize: 14, lineHeight: 1.7 }}>
              {result.warnings.map((w, i) => (
                <div key={i} style={{ color: 'var(--c-warn)' }}>
                  ⚠ {w.kaimen ? `${kaimenName(w.kaimen)}：` : ''}
                  {w.group ? `組「${w.group}」：` : ''}
                  {w.line && lineByKey.get(w.line) ? `${lineLabel(lineByKey.get(w.line))}：` : ''}
                  {w.text}
                </div>
              ))}
            </div>
          )}
          <CompareTable
            cases={result.cases}
            activeId={view?.kind === 'new' ? view.id : null}
            onView={(id) => setView({ kind: 'new', id })}
            onSave={saveCase}
            onAdopt={(c) => adopt(caseData(c), c.name)}
          />
        </>
      )}

      {/* ---------------- 保存した案 ---------------- */}
      <div style={{ border: '1px solid var(--c-border)', borderRadius: 10, padding: '10px 12px', margin: '14px 0' }}>
        <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>保存した案（{(loaded.cases || []).length}）</div>
        {(loaded.cases || []).length === 0 && <div style={{ fontSize: 13, color: 'var(--c-text-3)' }}>まだありません。作った案の「保存」で残せます。</div>}
        {(loaded.cases || []).map((c) => {
          const mt = c['中身']?.metrics || {};
          return (
            <div key={c['案ID']} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '6px 0', borderTop: '1px solid var(--c-border)' }}>
              <div style={{ flex: 1, minWidth: 220 }}>
                <div style={{ fontWeight: 700 }}>{c['名前']}</div>
                <div style={{ fontSize: 12, color: 'var(--c-text-3)' }}>
                  {formatDateTimeJP(c['作成日時'])}　{c['中身']?.fixedMode === 'done' ? '固定＝完了確認済み' : '固定＝登録済みの予定も'}　残り {round2(num(mt.restTotal) / 1000)}t・不足 {round2(num(mt.shortTotal) / 1000)}t・混ぜる生簀 {mt.mixedSlots ?? '-'}
                  {c['メモ'] ? `　${c['メモ']}` : ''}
                </div>
              </div>
              <button style={tinyBtn} onClick={() => setView({ kind: 'saved', id: c['案ID'] })}>
                詳しく見る
              </button>
              <button style={tinyBtn} onClick={() => adopt(c['中身'], c['名前'])}>
                採用
              </button>
              <button style={{ ...tinyBtn, color: 'var(--c-danger)' }} onClick={() => removeCase(c)}>
                消す
              </button>
            </div>
          );
        })}
      </div>

      {viewing && (
        <CaseDetail
          label={viewing.label}
          note={viewing.note}
          data={viewing.data}
          kaimens={kaimens}
          lines={lines}
          lineKeyOf={lineKeyOf}
          lineLabel={lineLabel}
          lineByKey={lineByKey}
          isSaved={!!viewing.saved}
          onClose={() => setView(null)}
        />
      )}
    </div>
  );
}

function emptySetup() {
  return { ikesu: {}, checks: {}, groups: [], fixedMode: 'registered' };
}

function round2(x) {
  return Math.round(x * 100) / 100;
}

function todayLabel() {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** 案を並べて比べる表 */
function CompareTable({ cases, activeId, onView, onSave, onAdopt }) {
  const rows = [
    ['配った量', (m) => `${round2(m.allocTotal / 1000)}t`],
    ['池の残り', (m) => `${round2(m.restTotal / 1000)}t`],
    ['不足（配れなかった分）', (m) => `${round2(m.shortTotal / 1000)}t`],
    ['混ぜる生簀', (m) => `${m.mixedSlots}`],
    ['均等のずれ', (m) => `${m.evenness}%`],
  ];
  return (
    <div style={{ overflowX: 'auto', border: '1px solid var(--c-border)', borderRadius: 10 }}>
      <table style={{ borderCollapse: 'collapse', fontSize: 14, width: '100%' }}>
        <thead>
          <tr>
            <th style={th} />
            {cases.map((c) => (
              <th key={c.id} style={{ ...th, background: activeId === c.id ? 'var(--c-bg-2)' : th.background, minWidth: 150 }}>
                <div>{c.name}</div>
                <div style={{ fontSize: 11, fontWeight: 400, color: 'var(--c-text-3)', whiteSpace: 'normal' }}>{c.note}</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, f]) => (
            <tr key={label}>
              <td style={{ ...td, textAlign: 'left', fontWeight: 700 }}>{label}</td>
              {cases.map((c) => (
                <td key={c.id} style={td}>
                  {f(c.metrics)}
                </td>
              ))}
            </tr>
          ))}
          <tr>
            <td style={td} />
            {cases.map((c) => (
              <td key={c.id} style={{ ...td, whiteSpace: 'normal' }}>
                <div style={{ display: 'flex', gap: 4, justifyContent: 'center', flexWrap: 'wrap' }}>
                  <button style={tinyBtn} onClick={() => onView(c.id)}>
                    詳しく見る
                  </button>
                  <button style={tinyBtn} onClick={() => onSave(c)}>
                    保存
                  </button>
                  <button style={{ ...tinyBtn, color: 'var(--c-accent)', borderColor: 'var(--c-accent)' }} onClick={() => onAdopt(c)}>
                    採用
                  </button>
                </div>
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <div style={{ fontSize: 12, color: 'var(--c-text-3)', padding: '6px 10px', lineHeight: 1.6 }}>
        均等のずれ：生産者ごとの池の割合（実績＋配分）と、チェックの付いた池の出荷見込みの割合との差の平均。小さいほど均等です。混ぜる生簀：2つ以上の池の魚が入る生簀の数。
      </div>
    </div>
  );
}

/** 案の中身：生産者 × 池場（実績＋配分）、池の残り、生簀ごとの中身 */
function CaseDetail({ label, note, data, kaimens, lines, lineKeyOf, lineLabel, lineByKey, isSaved, onClose }) {
  const [openSlots, setOpenSlots] = useState(false);
  const members = data.members || {};
  const ids = kaimens.map((k) => k['海面業者ID']).filter((id) => members[id] && (num(members[id].target) > 0 || num(members[id].fixed) > 0));
  const nameOf = (id) => kaimens.find((k) => k['海面業者ID'] === id)?.['氏名'] || id;
  const t = (kg) => (num(kg) > 0 ? round2(num(kg) / 1000) : '');
  const partText = (p) => {
    const l = lineByKey.get(p.line);
    return `${l ? lineLabel(l) : p.line} ${round2(p.kg / 1000)}`;
  };
  const usedLines = lines.filter((l) => {
    const lk = lineKeyOf(l);
    return ids.some((id) => num(data.cells?.[`${id}|${lk}`]) > 0 || num(data.fixed?.[`${id}|${lk}`]) > 0) || num(data.supply?.[lk]) > 0;
  });
  return (
    <div style={{ border: '2px solid var(--c-accent)', borderRadius: 12, padding: '10px 12px', marginBottom: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 700 }}>
            {label}
            {isSaved && <span style={{ fontSize: 12, marginLeft: 8, color: 'var(--c-text-3)' }}>（保存したときの条件と数字です）</span>}
          </div>
          {note && <div style={{ fontSize: 13, color: 'var(--c-text-2)' }}>{note}</div>}
          {num(data.scale) > 0 && num(data.scale) < 1 && (
            <div style={{ fontSize: 13, color: 'var(--c-warn)' }}>在庫不足のため、各生簀の量を {Math.round(num(data.scale) * 1000) / 10}% に減らした案です</div>
          )}
        </div>
        <button style={tinyBtn} onClick={onClose}>
          閉じる
        </button>
      </div>
      <div style={{ fontSize: 12, color: 'var(--c-text-3)', marginBottom: 6 }}>単位 t。セルは「実績（固定）＋配分」の合計、下の小さい数字がこれから配る分です。</div>
      <div style={{ overflowX: 'auto', border: '1px solid var(--c-border)', borderRadius: 10 }}>
        <table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr>
              <th style={{ ...th, ...stickyHead, minWidth: 96 }} />
              {usedLines.map((l) => (
                <th key={lineKeyOf(l)} style={th}>
                  {lineLabel(l)}
                </th>
              ))}
              <th style={th}>計</th>
              <th style={th}>目標</th>
              <th style={th}>不足</th>
            </tr>
          </thead>
          <tbody>
            {ids.map((id) => {
              const m = members[id];
              return (
                <tr key={id}>
                  <td style={rowHead}>{nameOf(id)}</td>
                  {usedLines.map((l) => {
                    const ck = `${id}|${lineKeyOf(l)}`;
                    const f = num(data.fixed?.[ck]);
                    const a = num(data.cells?.[ck]);
                    return (
                      <td key={ck} style={{ ...td, background: a > 0 ? 'rgba(79,195,247,0.12)' : 'transparent' }}>
                        <div style={{ fontWeight: 700 }}>{t(f + a)}</div>
                        {a > 0 && f > 0 && <div style={{ fontSize: 11, color: 'var(--c-accent)' }}>＋{t(a)}</div>}
                      </td>
                    );
                  })}
                  <td style={{ ...td, fontWeight: 700 }}>{t(num(m.fixed) + num(m.alloc))}</td>
                  <td style={td}>{t(m.target)}</td>
                  <td style={{ ...td, color: num(m.short) > 0 ? 'var(--c-danger)' : 'var(--c-text-3)' }}>
                    {t(m.short)}
                    {num(m.reduced) > 0 && <div style={{ fontSize: 11, color: 'var(--c-warn)' }}>減 {t(m.reduced)}</div>}
                  </td>
                </tr>
              );
            })}
            <tr style={{ background: 'var(--c-bg-3)' }}>
              <td style={{ ...rowHead, background: 'var(--c-bg-3)' }}>池の残り</td>
              {usedLines.map((l) => {
                const r = num(data.lineRest?.[lineKeyOf(l)]);
                return (
                  <td key={lineKeyOf(l)} style={{ ...td, fontWeight: 700, color: r < -1 ? 'var(--c-danger)' : 'var(--c-text-2)' }}>
                    {Math.abs(r) >= 1 ? round2(r / 1000) : ''}
                  </td>
                );
              })}
              <td style={td} />
              <td style={td} />
              <td style={td} />
            </tr>
          </tbody>
        </table>
      </div>

      <button onClick={() => setOpenSlots(!openSlots)} style={{ ...foldBtn, marginTop: 10 }}>
        <span>生簀ごとの中身（これから配る分）</span>
        <span style={{ color: 'var(--c-text-3)' }}>{openSlots ? '▲' : '▼'}</span>
      </button>
      {openSlots && (
        <div style={{ fontSize: 14, lineHeight: 1.8, padding: '4px 4px 0' }}>
          {ids.map((id) => {
            const m = members[id];
            const slots = (m.slots || []).filter((s) => (s.parts || []).length > 0 || num(s.cap) > 0);
            return (
              <div key={id} style={{ marginBottom: 6 }}>
                <span style={{ fontWeight: 700 }}>{nameOf(id)}</span>
                {num(m.fixed) > 0 && <span style={{ fontSize: 12, color: 'var(--c-text-3)' }}>　（実績 {t(m.fixed)}t は先に入っている生簀へ）</span>}
                <div style={{ paddingLeft: 12 }}>
                  {slots.length === 0 && <span style={{ color: 'var(--c-text-3)' }}>これから配る分はありません</span>}
                  {slots.map((s, i) => {
                    const filled = (s.parts || []).reduce((a, p) => a + num(p.kg), 0);
                    return (
                      <div key={i} style={{ color: s.over ? 'var(--c-danger)' : (s.parts || []).length > 1 ? 'var(--c-warn)' : 'var(--c-text)' }}>
                        {s.over ? 'はみ出し' : `生簀${i + 1}（${round2(num(s.cap) / 1000)}t）`}：
                        {(s.parts || []).length ? s.parts.map(partText).join(' ＋ ') : '（空き）'}
                        {!s.over && num(s.cap) - filled >= 1 && <span style={{ color: 'var(--c-text-3)' }}>　空き {round2((num(s.cap) - filled) / 1000)}</span>}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function NumInput({ value, onChange, width = 60, step = '0.5' }) {
  return (
    <input
      type="number"
      inputMode="decimal"
      step={step}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
      style={{
        width,
        padding: '5px 5px',
        fontSize: 14,
        textAlign: 'right',
        borderRadius: 6,
        border: '1px solid var(--c-border-2)',
        background: 'var(--c-bg)',
        color: 'var(--c-text)',
      }}
    />
  );
}

const th = { border: '1px solid var(--c-border-2)', background: 'var(--c-bg-3)', padding: '6px 8px', fontWeight: 700, whiteSpace: 'nowrap' };
const td = { border: '1px solid var(--c-border-2)', padding: '4px 6px', textAlign: 'center', verticalAlign: 'top', whiteSpace: 'nowrap' };
const stickyHead = { position: 'sticky', left: 0, zIndex: 2 };
const rowHead = { ...td, textAlign: 'left', fontWeight: 700, position: 'sticky', left: 0, background: 'var(--c-bg-2)', zIndex: 1 };
const tinyBtn = {
  padding: '3px 8px',
  marginTop: 2,
  borderRadius: 6,
  border: '1px solid var(--c-border-2)',
  background: 'transparent',
  color: 'var(--c-text-2)',
  fontSize: 12,
  cursor: 'pointer',
};
const foldBtn = {
  width: '100%',
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  padding: '10px 14px',
  borderRadius: 10,
  border: '1px solid var(--c-border)',
  background: 'var(--c-bg-2)',
  color: 'var(--c-text)',
  fontSize: 15,
  fontWeight: 700,
  cursor: 'pointer',
  marginBottom: 8,
};
const buildBtn = {
  minHeight: 48,
  padding: '10px 22px',
  borderRadius: 10,
  border: 'none',
  background: 'var(--c-accent)',
  color: '#03202e',
  fontSize: 16,
  fontWeight: 700,
  cursor: 'pointer',
};
