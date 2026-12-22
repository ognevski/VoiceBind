import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, Loader2, LogIn, MailCheck, UserPlus, X } from "lucide-react";
import {
  authLogin,
  authRegister,
  authVerify,
  discordAuthPoll,
  discordAuthStart,
  saveStoredAuth,
} from "../catalogApi";
import type { Translations } from "../i18n";
import type { CatalogUser } from "../types";

const DISCORD_POLL_INTERVAL_MS = 3_000;
const DISCORD_POLL_TIMEOUT_MS = 180_000; // 3 minutes

type AuthStep = "form" | "verify" | "discord_wait";

interface CatalogAuthModalProps {
  t: Translations;
  open: boolean;
  onClose: () => void;
  onAuthenticated: (token: string, user: CatalogUser) => void;
}

const DiscordIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
  >
    <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
  </svg>
);

export const CatalogAuthModal: React.FC<CatalogAuthModalProps> = ({
  t,
  open,
  onClose,
  onAuthenticated,
}) => {
  const [step, setStep] = useState<AuthStep>("form");
  const [mode, setMode] = useState<"login" | "register">("login");
  const [login, setLogin] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verifyEmail, setVerifyEmail] = useState("");
  const [verifyCode, setVerifyCode] = useState("");
  const [discordStarting, setDiscordStarting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pollTimerRef = useRef<number | null>(null);
  const pollActiveRef = useRef(false);

  const sessionGenRef = useRef(0);
  const stopDiscordPolling = () => {
    sessionGenRef.current += 1;
    pollActiveRef.current = false;
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) {
      stopDiscordPolling();
      setStep("form");
      setDiscordStarting(false);
      setVerifyCode("");
      setError(null);
      return;
    }
    setError(null);
    setPassword("");
  }, [open, mode]);

  useEffect(() => {
    return () => {
      stopDiscordPolling();
    };
  }, []);

  if (!open) return null;

  const handleClose = () => {
    stopDiscordPolling();
    setStep("form");
    onClose();
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === "login") {
      if (!login.trim() || !password) {
        setError(t.catalog.errFillAllFields);
        return;
      }
      setSubmitting(true);
      const gen = sessionGenRef.current;
      try {
        const result = await authLogin(login, password);
        if (sessionGenRef.current !== gen) return;
        saveStoredAuth(result.token, result.user);
        onAuthenticated(result.token, result.user);
        handleClose();
      } catch (err) {
        if (sessionGenRef.current !== gen) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (sessionGenRef.current === gen) setSubmitting(false);
      }
      return;
    }

    if (!username.trim() || !email.trim() || !password) {
      setError(t.catalog.errFillAllFields);
      return;
    }

    setSubmitting(true);
    const gen = sessionGenRef.current;
    try {
      const result = await authRegister(username, email, password);
      if (sessionGenRef.current !== gen) return;
      if (result.needsVerification) {
        setVerifyEmail(result.email);
        setVerifyCode("");
        setStep("verify");
      } else {
        saveStoredAuth(result.token, result.user);
        onAuthenticated(result.token, result.user);
        handleClose();
      }
    } catch (err) {
      if (sessionGenRef.current !== gen) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (sessionGenRef.current === gen) setSubmitting(false);
    }
  };

  const handleVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const digits = verifyCode.replace(/\D/g, "");
    if (digits.length !== 6) {
      setError(t.catalog.errInvalidCode);
      return;
    }
    setSubmitting(true);
    const gen = sessionGenRef.current;
    try {
      const result = await authVerify(verifyEmail, digits);
      if (sessionGenRef.current !== gen) return;
      saveStoredAuth(result.token, result.user);
      onAuthenticated(result.token, result.user);
      handleClose();
    } catch (err) {
      if (sessionGenRef.current !== gen) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (sessionGenRef.current === gen) setSubmitting(false);
    }
  };

  const handleDiscordLogin = async () => {
    if (discordStarting || submitting) return;
    stopDiscordPolling();
    const gen = sessionGenRef.current;
    setError(null);
    setDiscordStarting(true);

    try {
      const { url, state } = await discordAuthStart();
      if (sessionGenRef.current !== gen) return;
      if (!url.startsWith("https://")) {
        throw new Error("Discord OAuth URL must use https://");
      }
      await invoke("open_external_url", { url });
      if (sessionGenRef.current !== gen) return;
      setStep("discord_wait");
      setDiscordStarting(false);

      const deadline = Date.now() + DISCORD_POLL_TIMEOUT_MS;
      pollActiveRef.current = true;

      const pollOnce = async () => {
        if (!pollActiveRef.current || sessionGenRef.current !== gen) return;
        if (Date.now() >= deadline) {
          stopDiscordPolling();
          setStep("form");
          setError(t.catalog.discordTimeoutErr);
          return;
        }
        try {
          const res = await discordAuthPoll(state);
          if (!pollActiveRef.current || sessionGenRef.current !== gen) return;
          if (res.status === "done") {
            stopDiscordPolling();
            saveStoredAuth(res.token, res.user);
            onAuthenticated(res.token, res.user);
            handleClose();
            return;
          }
          if (res.status === "error") {
            stopDiscordPolling();
            setStep("form");
            setError(res.message);
            return;
          }
        } catch {
          // Transient network hiccup — keep polling until deadline
        }
        if (pollActiveRef.current && sessionGenRef.current === gen) {
          pollTimerRef.current = window.setTimeout(() => {
            void pollOnce();
          }, DISCORD_POLL_INTERVAL_MS);
        }
      };

      pollTimerRef.current = window.setTimeout(() => {
        void pollOnce();
      }, DISCORD_POLL_INTERVAL_MS);
    } catch (err) {
      if (sessionGenRef.current !== gen) return;
      stopDiscordPolling();
      setStep("form");
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDiscordStarting(false);
    }
  };

  const handleCancelDiscord = () => {
    stopDiscordPolling();
    setError(null);
    setStep("form");
  };

  return (
    <div className="liquid-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="liquid-glass-modal modal-enter w-full max-w-md rounded-3xl p-6 space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-9 w-9 items-center justify-center rounded-xl border ${
                step === "discord_wait"
                  ? "bg-[#5865F2]/25 border-[#5865F2]/55 text-[#A5AEFF]"
                  : step === "verify"
                    ? "bg-[#30D158]/20 border-[#30D158]/45 text-[#7CEB98]"
                    : "bg-[#0A84FF]/20 border-[#0A84FF]/40 text-[#64D2FF]"
              }`}
            >
              {step === "discord_wait" ? (
                <DiscordIcon className="h-5 w-5" />
              ) : step === "verify" ? (
                <MailCheck className="h-4.5 w-4.5" />
              ) : mode === "login" ? (
                <LogIn className="h-4.5 w-4.5" />
              ) : (
                <UserPlus className="h-4.5 w-4.5" />
              )}
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                {step === "discord_wait"
                  ? t.catalog.discordLoginBtn
                  : step === "verify"
                    ? t.catalog.verifyTitle
                    : mode === "login"
                      ? t.catalog.loginTitle
                      : t.catalog.registerTitle}
              </h2>
              <p className="text-xs text-white/50">{t.catalog.authSubtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-xl bg-white/10 hover:bg-white/15 p-2 text-white/65 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {step === "discord_wait" ? (
          <div className="space-y-4 py-3 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#5865F2]/20 border border-[#5865F2]/45 shadow-[0_0_24px_rgba(88,101,242,0.35)]">
              <Loader2 className="h-7 w-7 animate-spin text-[#8B95FF]" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-white">{t.catalog.discordWaiting}</p>
              <p className="text-xs text-white/55">{t.catalog.discordWaitingHint}</p>
            </div>
            <button
              type="button"
              onClick={handleCancelDiscord}
              className="rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 px-5 py-2 text-sm font-medium text-white/85 cursor-pointer"
            >
              {t.modal.cancel}
            </button>
          </div>
        ) : step === "verify" ? (
          <form onSubmit={handleVerifySubmit} className="space-y-4">
            <div className="rounded-2xl bg-[#30D158]/10 border border-[#30D158]/30 px-4 py-3 text-xs leading-relaxed text-[#A7F3BD]">
              {t.catalog.verifySentTo(verifyEmail)}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-white/75">
                {t.catalog.verifyCodeLabel}
              </label>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
                autoFocus
                className="w-full rounded-2xl bg-black/40 border border-white/15 px-4 py-3 text-center font-mono text-xl font-bold tracking-[0.45em] text-white placeholder:text-white/25 focus:border-[#30D158] focus:outline-none"
              />
            </div>

            {error && (
              <div className="rounded-2xl bg-[#FF453A]/15 border border-[#FF453A]/40 px-3.5 py-2 text-xs text-[#FF6961]">
                {error}
              </div>
            )}

            <div className="flex items-center justify-between gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStep("form");
                }}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 px-4 py-2 text-sm font-medium text-white/80 cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>{t.catalog.verifyBackBtn}</span>
              </button>
              <button
                type="submit"
                disabled={submitting || verifyCode.length !== 6}
                className="btn-accent-shimmer inline-flex items-center gap-2 rounded-2xl bg-gradient-to-b from-[#30D158] to-[#249A42] hover:from-[#3EE066] hover:to-[#28AC49] px-5 py-2 text-sm font-semibold text-white border border-white/25 disabled:opacity-50 cursor-pointer"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{t.catalog.verifySubmitBtn}</span>
              </button>
            </div>
          </form>
        ) : (
          <>
            {/* Discord OAuth2 button */}
            <button
              type="button"
              disabled={discordStarting || submitting}
              onClick={() => void handleDiscordLogin()}
              className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-[#5865F2] hover:bg-[#4752C4] active:scale-[0.98] px-4 py-2.5 text-sm font-semibold text-white border border-white/20 shadow-[0_8px_22px_-6px_rgba(88,101,242,0.65)] transition-all disabled:opacity-55 cursor-pointer"
            >
              {discordStarting ? (
                <Loader2 className="h-4.5 w-4.5 animate-spin" />
              ) : (
                <DiscordIcon className="h-4.5 w-4.5" />
              )}
              <span>{t.catalog.discordLoginBtn}</span>
            </button>

            <div className="flex items-center gap-3 text-[11px] text-white/40">
              <div className="h-px flex-1 bg-white/12" />
              <span>{t.catalog.orDivider}</span>
              <div className="h-px flex-1 bg-white/12" />
            </div>

            {/* Mode Switcher */}
            <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-black/35 p-1 border border-white/12">
              <button
                type="button"
                onClick={() => setMode("login")}
                className={`rounded-xl py-2 text-xs font-semibold cursor-pointer ${
                  mode === "login"
                    ? "bg-[#0A84FF] text-white shadow"
                    : "text-white/60 hover:text-white"
                }`}
              >
                {t.catalog.loginTab}
              </button>
              <button
                type="button"
                onClick={() => setMode("register")}
                className={`rounded-xl py-2 text-xs font-semibold cursor-pointer ${
                  mode === "register"
                    ? "bg-[#0A84FF] text-white shadow"
                    : "text-white/60 hover:text-white"
                }`}
              >
                {t.catalog.registerTab}
              </button>
            </div>

            <form onSubmit={handleFormSubmit} className="space-y-3.5">
              {mode === "login" ? (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-white/75">
                    {t.catalog.loginLabel}
                  </label>
                  <input
                    type="text"
                    value={login}
                    onChange={(e) => setLogin(e.target.value)}
                    placeholder={t.catalog.loginPlaceholder}
                    autoFocus
                    className="w-full rounded-2xl bg-black/35 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>
              ) : (
                <>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-white/75">
                      {t.catalog.usernameLabel}
                    </label>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={t.catalog.usernamePlaceholder}
                      autoFocus
                      className="w-full rounded-2xl bg-black/35 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-[#0A84FF] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-white/75">
                      {t.catalog.emailLabel}
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full rounded-2xl bg-black/35 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-[#0A84FF] focus:outline-none"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-medium text-white/75">
                  {t.catalog.passwordLabel}
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-2xl bg-black/35 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-[#0A84FF] focus:outline-none"
                />
              </div>

              {error && (
                <div className="rounded-2xl bg-[#FF453A]/15 border border-[#FF453A]/40 px-3.5 py-2 text-xs text-[#FF6961]">
                  {error}
                </div>
              )}

              <div className="flex justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleClose}
                  className="rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 px-4 py-2 text-sm font-medium text-white/80 cursor-pointer"
                >
                  {t.modal.cancel}
                </button>
                <button
                  type="submit"
                  disabled={submitting || discordStarting}
                  className="btn-accent-shimmer inline-flex items-center gap-2 rounded-2xl bg-gradient-to-b from-[#0A84FF] to-[#0066D6] hover:from-[#1E90FF] hover:to-[#0A74FF] px-5 py-2 text-sm font-semibold text-white border border-white/25 disabled:opacity-50 cursor-pointer"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>
                    {mode === "login" ? t.catalog.loginSubmitBtn : t.catalog.registerSubmitBtn}
                  </span>
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
};
