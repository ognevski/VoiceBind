import React, { useState } from "react";
import { AudioWaveform, Globe } from "lucide-react";
import type { UiLanguage } from "../types";

interface LanguageOnboardingModalProps {
  open: boolean;
  onSelectLanguage: (lang: UiLanguage) => void;
}

export const LanguageOnboardingModal: React.FC<LanguageOnboardingModalProps> = ({
  open,
  onSelectLanguage,
}) => {
  const [closing, setClosing] = useState(false);

  if (!open && !closing) return null;

  const choose = (lang: UiLanguage) => {
    if (closing) return;
    setClosing(true);
    onSelectLanguage(lang);
    window.setTimeout(() => {
      setClosing(false);
    }, 200);
  };

  return (
    <div
      className={`liquid-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-5 transition-opacity duration-200 ${
        closing ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
    >
      <div
        className={`liquid-glass-modal w-full max-w-md rounded-3xl p-7 text-center transition-all duration-200 ${
          closing ? "scale-95 opacity-0" : "scale-100 opacity-100"
        }`}
      >
        {/* VoiceBind Brand Logo */}
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-[#0A84FF]/40 via-[#5E5CE6]/35 to-[#30D158]/30 border border-white/25 shadow-[0_14px_34px_rgba(10,132,255,0.35),inset_0_1px_1px_rgba(255,255,255,0.4)]">
          <AudioWaveform className="h-8 w-8 text-[#64D2FF]" />
        </div>

        <h1 className="text-xl font-bold tracking-tight text-white">VoiceBind</h1>
        <p className="mt-1.5 flex items-center justify-center gap-1.5 text-xs font-medium text-white/60">
          <Globe className="h-3.5 w-3.5 text-[#64D2FF]" />
          <span>Выберите язык интерфейса · Choose interface language</span>
        </p>

        {/* Two large Liquid Glass buttons */}
        <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <button
            type="button"
            onClick={() => choose("ru")}
            className="tactile-card liquid-glass-card group flex flex-col items-center justify-center gap-1.5 rounded-2xl px-5 py-5 hover:border-[#0A84FF]/60 hover:bg-[#0A84FF]/15 cursor-pointer"
          >
            <span className="rounded-lg bg-[#0A84FF]/25 px-2.5 py-0.5 text-[11px] font-bold tracking-wider text-[#64D2FF] border border-[#0A84FF]/40">
              RU
            </span>
            <span className="mt-1 text-base font-semibold text-white">Русский</span>
            <span className="text-[11px] text-white/50 group-hover:text-white/75">
              Интерфейс на русском
            </span>
          </button>

          <button
            type="button"
            onClick={() => choose("en")}
            className="tactile-card liquid-glass-card group flex flex-col items-center justify-center gap-1.5 rounded-2xl px-5 py-5 hover:border-[#30D158]/60 hover:bg-[#30D158]/15 cursor-pointer"
          >
            <span className="rounded-lg bg-[#30D158]/20 px-2.5 py-0.5 text-[11px] font-bold tracking-wider text-[#66E585] border border-[#30D158]/40">
              EN
            </span>
            <span className="mt-1 text-base font-semibold text-white">English</span>
            <span className="text-[11px] text-white/50 group-hover:text-white/75">
              English interface
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
