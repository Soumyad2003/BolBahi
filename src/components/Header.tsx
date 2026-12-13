import { CloudOff, LogOut, RefreshCw, Store, Users, Volume2, VolumeX } from 'lucide-react';

export type ActiveTab = 'counter' | 'khata' | 'galla';
export type ParserBadgeLabel =
  | 'Gemini Flash-Lite'
  | '0-Token Local'
  | 'Offline Local'
  | 'Offline Fallback';

interface HeaderProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  parserLabel: ParserBadgeLabel;
  muted: boolean;
  onToggleMute: () => void;
  lowStockCount: number;
  shopName: string;
  memberCount: number;
  isOnline?: boolean;
  pendingSyncCount?: number;
  onOpenTeamModal: () => void;
  onSignOut: () => void;
}

export function Header({
  activeTab,
  onTabChange,
  parserLabel,
  muted,
  onToggleMute,
  lowStockCount,
  shopName,
  memberCount,
  isOnline = true,
  pendingSyncCount = 0,
  onOpenTeamModal,
  onSignOut,
}: HeaderProps) {
  const parserStyle =
    parserLabel === 'Gemini Flash-Lite' || parserLabel === '0-Token Local'
      ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
      : parserLabel === 'Offline Local'
        ? 'text-blue-800 bg-blue-50 border-blue-200'
        : 'text-amber-800 bg-amber-50 border-amber-300';

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-stone-200">
      <div className="max-w-6xl mx-auto px-3 sm:px-4 lg:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 lg:gap-4">
        {/* Zone 1: Brand + Shop Name + Parser indicator */}
        <div className="flex items-center gap-2 lg:gap-2.5 min-w-0 shrink">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Store className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="leading-tight min-w-0">
              <span className="text-base lg:text-lg font-bold tracking-tight text-stone-900 whitespace-nowrap block">
                BolBahi
              </span>
              <span
                title={shopName}
                className="hidden sm:block text-[11px] font-medium text-stone-500 max-w-[120px] lg:max-w-[165px] xl:max-w-[180px] truncate"
              >
                {shopName}
              </span>
            </div>
          </div>
          <span
            data-testid="parser-badge"
            className={`hidden xl:inline-flex items-center px-2.5 py-1 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 ${parserStyle}`}
          >
            {parserLabel}
          </span>
        </div>

        {/* Zone 2: Desktop Navigation Tabs */}
        <nav
          aria-label="Primary sections"
          className="hidden md:flex items-center gap-0.5 lg:gap-1 p-1 bg-stone-100 rounded-xl shrink-0"
        >
          <button
            type="button"
            onClick={() => onTabChange('counter')}
            className={`h-8 lg:h-9 px-2.5 lg:px-3.5 rounded-lg text-[13px] lg:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'counter'
                ? 'bg-white text-stone-900 shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            Counter
          </button>
          <button
            type="button"
            onClick={() => onTabChange('khata')}
            className={`h-8 lg:h-9 px-2.5 lg:px-3.5 rounded-lg text-[13px] lg:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'khata'
                ? 'bg-white text-stone-900 shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            Khata
          </button>
          <button
            type="button"
            onClick={() => onTabChange('galla')}
            className={`h-8 lg:h-9 px-2.5 lg:px-3.5 rounded-lg text-[13px] lg:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1 ${
              activeTab === 'galla'
                ? 'bg-white text-stone-900 shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <span>Galla &amp; Stock</span>
            {lowStockCount > 0 && (
              <span className="text-xs font-mono font-bold text-red-600">({lowStockCount})</span>
            )}
          </button>
        </nav>

        {/* Zone 3: Shop & Team, Voice Mute, Sign Out */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenTeamModal}
            data-testid="shop-team-button"
            aria-label="Shop & Team settings"
            title={`Team (${Math.max(1, memberCount)})`}
            className="h-9 lg:h-10 px-2.5 lg:px-3 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs lg:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer shrink-0"
          >
            <Users className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">Team ({Math.max(1, memberCount)})</span>
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute voice read-back' : 'Mute voice read-back'}
            title={muted ? 'Unmute voice read-back' : 'Mute voice read-back'}
            aria-pressed={muted}
            className={`h-9 w-9 lg:h-10 lg:w-10 rounded-xl border text-sm font-semibold inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
              muted
                ? 'bg-stone-100 border-stone-300 text-stone-600'
                : 'bg-white border-stone-200 text-stone-800 hover:bg-stone-50'
            }`}
          >
            {muted ? (
              <VolumeX className="w-4 h-4" />
            ) : (
              <Volume2 className="w-4 h-4 text-emerald-600" />
            )}
          </button>

          <button
            type="button"
            onClick={onSignOut}
            data-testid="auth-action-button"
            aria-label="Sign Out"
            title="Sign Out"
            className="h-9 lg:h-10 px-2.5 lg:px-3 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-stone-800 text-xs lg:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4 text-stone-600 shrink-0" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </div>

      {/* Mobile compact shop + parser strip */}
      <div className="sm:hidden px-3 py-1.5 border-t border-stone-100 flex items-center justify-between gap-2 text-xs text-stone-600">
        <span className="font-semibold text-stone-800 truncate">{shopName}</span>
        <span className={`px-2 py-0.5 rounded-md border font-semibold shrink-0 ${parserStyle}`}>
          {parserLabel}
        </span>
      </div>

      {/* Offline / Pending Sync Banner (visible only when offline or syncing queued bills) */}
      {(!isOnline || pendingSyncCount > 0) && (
        <div
          role="status"
          data-testid="offline-sync-banner"
          className={`border-t px-3 sm:px-6 py-1.5 text-xs font-semibold flex items-center justify-center gap-2 ${
            !isOnline
              ? 'bg-amber-50 border-amber-200 text-amber-950'
              : 'bg-emerald-50 border-emerald-200 text-emerald-950'
          }`}
        >
          {!isOnline ? (
            <>
              <CloudOff className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              <span>
                Offline Mode — Bills save locally on this device and auto-sync when internet returns
                {pendingSyncCount > 0
                  ? ` · ${pendingSyncCount} ${pendingSyncCount === 1 ? 'bill' : 'bills'} pending sync`
                  : ''}
              </span>
            </>
          ) : (
            <>
              <RefreshCw className="w-3.5 h-3.5 text-emerald-700 animate-spin shrink-0" />
              <span>
                Back online — syncing {pendingSyncCount}{' '}
                {pendingSyncCount === 1 ? 'pending bill' : 'pending bills'} to cloud...
              </span>
            </>
          )}
        </div>
      )}
    </header>
  );
}
