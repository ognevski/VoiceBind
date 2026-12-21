import React from "react";
import { Activity, AudioWaveform, Compass, Keyboard, Minimize2, ShieldAlert, ShieldCheck, Settings } from "lucide-react";
import type { Translations } from "../i18n";
import type { ActiveTab, Language } from "../types";

interface TopNavProps {
  t: Translations;
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  language: Language;
  onLanguageChange: (lang: Language) => void;
  allBindsDisabled: boolean;
  onToggleAllBindsDisabled: () => void;
  onHideToTray: () => void;
  triggerCount: number;
}

export const TopNav: React.FC<TopNavProps> = ({
  t,
  activeTab,
  onTabChange,
  language,
  onLanguageChange,
  allBindsDisabled,
  onToggleAllBindsDisabled,
  onHideToTray,
  triggerCount,
}) => {
  const tabs: Array<{ id: ActiveTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: "binds", label: t.nav.binds, icon: <Keyboard className="h-4 w-4" /> },
    { id: "catalog", label: t.nav.catalog, icon: <Compass className="h-4 w-4" /> },
    {
      id: "log",
      label: t.nav.liveLog,
      icon: <Activity className="h-4 w-4" />,
      badge: triggerCount > 0 ? triggerCount : undefined,
    },
    { id: "settings", label: t.nav.settings, icon: <Settings className="h-4 w-4" /> },
  ];

  return (
    <header className="liquid-glass mx-5 mt-4 flex items-center justify-between gap-4 rounded-2xl px-4 py-2.5">
      {/* Brand mark */}
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#0A84FF]/35 via-[#5E5CE6]/30 to-[#32D74B]/25 border border-white/20 shadow-[inset_0_1px_1px_rgba(255,255,255,0.35)]">
          <AudioWaveform className="h-5 w-5 text-[#64D2FF]" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[15px] font-semibold tracking-tight text-white">VoiceBind</span>
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-white/70 border border-white/10">
              {t.nav.badge}
            </span>
          </div>
          <p className="text-[11px] text-white/45">{t.nav.subtitle}</p>
        </div>
      </div>

      {/* Center segmented navigation tabs */}
      <nav className="flex items-center gap-1 rounded-xl bg-black/25 p-1 border border-white/10">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              className={`relative flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-[13px] font-medium transition-all duration-150 cursor-pointer ${
                isActive
                  ? "bg-white/15 text-white shadow-[inset_0_1px_1px_rgba(255,255,255,0.28),0_4px_12px_rgba(0,0,0,0.25)] border border-white/20"
                  : "text-white/60 hover:text-white/90 hover:bg-white/5 border border-transparent"
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge !== undefined && (
                <span className="ml-0.5 rounded-full bg-[#0A84FF]/30 px-1.5 py-0.2 text-[10px] font-semibold text-[#64D2FF] border border-[#0A84FF]/40">
                  {tab.badge > 99 ? "99+" : tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Global kill-switch + Speech language switcher + Tray button */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onToggleAllBindsDisabled}
          title={t.nav.disableAllTooltip}
          className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
            allBindsDisabled
              ? "bg-[#FF453A]/25 border-[#FF453A]/60 text-[#FF8B84] shadow-[0_0_16px_rgba(255,69,58,0.35)]"
              : "bg-white/[0.06] hover:bg-[#FF453A]/15 border-white/15 hover:border-[#FF453A]/40 text-white/75 hover:text-[#FF8B84]"
          }`}
        >
          {allBindsDisabled ? (
            <ShieldAlert className="h-3.5 w-3.5 text-[#FF453A]" />
          ) : (
            <ShieldCheck className="h-3.5 w-3.5 text-[#30D158]" />
          )}
          <span className="hidden md:inline">
            {allBindsDisabled ? t.nav.bindsDisabled : t.nav.disableAllBinds}
          </span>
        </button>

        <div
          className="flex items-center rounded-xl bg-black/25 p-1 border border-white/10"
          title={t.nav.speechLangTooltip}
        >
          {(["ru", "en"] as const).map((lang) => {
            const active = language === lang;
            return (
              <button
                key={lang}
                type="button"
                onClick={() => onLanguageChange(lang)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold uppercase tracking-wider transition-all cursor-pointer ${
                  active
                    ? "bg-[#0A84FF] text-white shadow-[0_2px_12px_rgba(10,132,255,0.45),inset_0_1px_1px_rgba(255,255,255,0.35)]"
                    : "text-white/55 hover:text-white"
                }`}
              >
                {lang}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onHideToTray}
          title={t.nav.toTrayTooltip}
          className="flex items-center gap-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] border border-white/15 px-3 py-1.5 text-xs font-medium text-white/80 hover:text-white transition-all cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]"
        >
          <Minimize2 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{t.nav.toTray}</span>
        </button>
      </div>
    </header>
  );
};
