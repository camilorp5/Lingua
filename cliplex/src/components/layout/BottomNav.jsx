const TABS = [
  { id: 'immersion', icon: '📱', label: 'immersion' },
  { id: 'friction', icon: '⚡', label: 'friction' },
  { id: 'srs', icon: '🔄', label: 'srs' },
  { id: 'vault', icon: '📦', label: 'vault' },
  // La importación de videos sigue disponible desde Ajustes.
  { id: 'evaluate', icon: '📝', label: 'evaluate' },
  { id: 'profile', icon: '⚙️', label: 'profile' }
];

export default function BottomNav({ activeTab, onSelectTab, translations }) {
  return (
    <nav aria-label="Main navigation" className="px-[max(0.25rem,calc((100%_-_48rem)/2))] py-[clamp(0.25rem,1cqh,0.5rem)] bg-slate-950 border-t border-slate-900 grid grid-cols-6 items-center z-30 shrink-0">
      {TABS.map((tab) => (
        <button
          key={tab.id}
          type="button"
          onClick={() => onSelectTab(tab.id)}
          aria-current={activeTab === tab.id ? 'page' : undefined}
          className={`flex min-w-0 flex-col items-center gap-0.5 text-[clamp(0.5625rem,2.4cqw,0.625rem)] font-bold ${
            activeTab === tab.id ? 'text-amber-400' : 'text-slate-500'
          }`}
        >
          <span className="text-[clamp(0.875rem,2.6cqh,1rem)] leading-none">{tab.icon}</span>
          <span className="max-w-full truncate">{translations[tab.label]}</span>
        </button>
      ))}
    </nav>
  );
}
