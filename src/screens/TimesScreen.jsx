import { useAuth } from '../context/AuthContext';
import { isTaikyo } from '../lib/roles';
import { useSticky } from '../lib/sticky';
import LoadingTimesScreen from './LoadingTimesScreen';
import TravelScreen from './TravelScreen';
import ArrivalScreen from './ArrivalScreen';

/**
 * 時間の記録（★2026-11-29）：メニューの「積込時間」「運行時間」「到着の振返り」を1つにまとめ、中をタブで切り替える
 * 運送会社は「運行時間」だけ
 */
const TABS = [
  { key: 'loading', label: '積込時間', taikyoOnly: true },
  { key: 'travel', label: '運行時間', taikyoOnly: false },
  { key: 'arrival', label: '到着の振返り', taikyoOnly: true },
];

export default function TimesScreen() {
  const { auth } = useAuth();
  const taikyo = isTaikyo(auth.role);
  const tabs = TABS.filter((t) => taikyo || !t.taikyoOnly);
  const [tab, setTab] = useSticky('times.tab', tabs[0].key);
  const cur = tabs.find((t) => t.key === tab) ? tab : tabs[0].key;

  return (
    <div style={{ background: 'var(--c-bg)' }}>
      {tabs.length > 1 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '12px 12px 0' }}>
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              style={{
                minHeight: 42,
                padding: '6px 16px',
                borderRadius: 8,
                fontSize: 15,
                fontWeight: 700,
                border: '1px solid var(--c-border-2)',
                background: cur === t.key ? 'var(--c-accent)' : 'var(--c-bg-2)',
                color: cur === t.key ? '#03202e' : 'var(--c-text)',
                cursor: 'pointer',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}
      {cur === 'loading' && <LoadingTimesScreen />}
      {cur === 'travel' && <TravelScreen />}
      {cur === 'arrival' && <ArrivalScreen />}
    </div>
  );
}
