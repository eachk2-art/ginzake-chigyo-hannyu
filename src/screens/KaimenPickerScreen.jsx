import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useMasters } from '../context/MasterContext';
import { kaimenName } from '../lib/masterLookup';
import { getKaimenPrintFlags } from '../lib/api';
import { formatDateTimeJP } from '../lib/dateUtils';

/**
 * 浜個別予定（生産者を選ぶ画面）
 * ★2026-11-29 ギンザケ搬入予定表を印刷したあとに予定が変わった生産者に「変更あり（FAXし直し）」と出す
 */
export default function KaimenPickerScreen({ onSelectKaimen, onSelectJoint }) {
  const { auth } = useAuth();
  const { masters } = useMasters();
  const [flags, setFlags] = useState({});
  const list = masters?.海面業者 || [];
  const yokouraIds = list.filter((k) => (k['所在地'] || '').indexOf('横浦') >= 0).map((k) => k['海面業者ID']);

  useEffect(() => {
    let alive = true;
    getKaimenPrintFlags(auth)
      .then((f) => alive && setFlags(f || {}))
      .catch(() => {}); // 読めなくても選ぶことはできる
    return () => {
      alive = false;
    };
  }, [auth]);

  const changedCount = Object.values(flags).filter((f) => f['変更あり']).length;

  return (
    <div style={{ minHeight: '100vh', background: 'var(--c-bg)', color: 'var(--c-text)', padding: '20px 16px 60px' }}>
      <h2 style={{ fontSize: 19, fontWeight: 700, marginBottom: 16 }}>浜個別予定</h2>

      {yokouraIds.length > 0 && (
        <button onClick={() => onSelectJoint(yokouraIds)} style={{ ...rowStyle, marginBottom: 16, borderColor: 'var(--c-accent)' }}>
          横浦地区全体予定表 ›
        </button>
      )}

      <div style={{ fontSize: 13, color: 'var(--c-text-3)', marginBottom: 8, lineHeight: 1.6 }}>
        海面業者を選んでください。
        {changedCount > 0 && <span style={{ color: 'var(--c-warn)', fontWeight: 700 }}>　前回印刷したあとに予定が変わった生産者が {changedCount}人います。</span>}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {list.map((k) => {
          const f = flags[k['海面業者ID']];
          return (
            <button key={k['海面業者ID']} onClick={() => onSelectKaimen(k['海面業者ID'])} style={{ ...rowStyle, borderColor: f?.['変更あり'] ? 'var(--c-warn)' : 'var(--c-border-2)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span>{kaimenName(masters, k['海面業者ID'])} ›</span>
                {f?.['変更あり'] && <span style={badge}>変更あり（FAXし直し）</span>}
              </div>
              {f?.['印刷日時'] && (
                <div style={{ fontSize: 12, fontWeight: 400, color: 'var(--c-text-3)', marginTop: 2 }}>前回の印刷：{formatDateTimeJP(f['印刷日時'])}</div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const rowStyle = {
  width: '100%',
  minHeight: 50,
  padding: '12px 16px',
  borderRadius: 10,
  fontSize: 15,
  fontWeight: 600,
  border: '1px solid var(--c-border-2)',
  background: 'var(--c-bg-2)',
  color: 'var(--c-text)',
  textAlign: 'left',
  cursor: 'pointer',
};
const badge = { fontSize: 12, fontWeight: 700, padding: '3px 8px', borderRadius: 6, background: 'var(--c-warn)', color: '#2b1d00' };
