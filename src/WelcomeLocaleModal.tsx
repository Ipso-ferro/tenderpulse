import React, { useEffect, useId, useState } from 'react';
import { ArrowRight, Check, Globe, Radar, X } from 'lucide-react';
import type { CountryCode, LangCode } from './types';

export type LocaleCountry = 'ALL' | CountryCode;

export interface SavedLocalePrefs {
  country: LocaleCountry;
  lang: LangCode;
}

const STORAGE_KEY = 'tenderpulse_locale_v1';
const VALID_COUNTRIES: readonly LocaleCountry[] = ['ALL', 'CO', 'UK', 'US', 'AU'];
const VALID_LANGS: readonly LangCode[] = ['es', 'en'];

export function readSavedLocale(): SavedLocalePrefs | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedLocalePrefs>;
    if (
      parsed &&
      VALID_COUNTRIES.includes(parsed.country as LocaleCountry) &&
      VALID_LANGS.includes(parsed.lang as LangCode)
    ) {
      return {
        country: parsed.country as LocaleCountry,
        lang: parsed.lang as LangCode,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeSavedLocale(country: LocaleCountry, lang: LangCode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ country, lang, updatedAt: new Date().toISOString() })
    );
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function detectBrowserLocaleDefaults(): SavedLocalePrefs {
  if (typeof window === 'undefined') return { country: 'CO', lang: 'es' };
  let tz = '';
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    tz = '';
  }
  const navLang = (navigator.language || '').toLowerCase();

  if (tz === 'America/Bogota' || navLang === 'es-co' || navLang.startsWith('es-co')) {
    return { country: 'CO', lang: 'es' };
  }
  if (tz === 'Europe/London' || navLang === 'en-gb') {
    return { country: 'UK', lang: 'en' };
  }
  if (tz.startsWith('Australia/') || navLang === 'en-au') {
    return { country: 'AU', lang: 'en' };
  }
  if (navLang === 'en-us' || (tz.startsWith('America/') && navLang.startsWith('en'))) {
    return { country: 'US', lang: 'en' };
  }
  if (navLang.startsWith('en')) {
    return { country: 'ALL', lang: 'en' };
  }
  return { country: 'CO', lang: 'es' };
}

export function CountryFlagIcon({
  country,
  size = 28,
}: {
  country: LocaleCountry;
  size?: number;
}) {
  const uid = useId();
  const clipId = `tp-flag-${uid.replace(/[:]/g, '')}`;

  if (country === 'CO') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        aria-hidden="true"
        style={{ display: 'block', flexShrink: 0 }}
      >
        <defs>
          <clipPath id={clipId}>
            <rect width="32" height="32" rx="8" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          <rect width="32" height="16" y="0" fill="#FCD116" />
          <rect width="32" height="8" y="16" fill="#003893" />
          <rect width="32" height="8" y="24" fill="#CE1126" />
        </g>
        <rect
          x="0.5"
          y="0.5"
          width="31"
          height="31"
          rx="7.5"
          fill="none"
          stroke="rgba(15, 23, 42, 0.12)"
        />
      </svg>
    );
  }

  if (country === 'US') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        aria-hidden="true"
        style={{ display: 'block', flexShrink: 0 }}
      >
        <defs>
          <clipPath id={clipId}>
            <rect width="32" height="32" rx="8" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          <rect width="32" height="32" fill="#FFFFFF" />
          <rect width="32" height="3.2" y="0" fill="#B22234" />
          <rect width="32" height="3.2" y="6.4" fill="#B22234" />
          <rect width="32" height="3.2" y="12.8" fill="#B22234" />
          <rect width="32" height="3.2" y="19.2" fill="#B22234" />
          <rect width="32" height="3.2" y="25.6" fill="#B22234" />
          <rect width="16" height="16" x="0" y="0" fill="#3C3B6E" />
          <circle cx="4" cy="4" r="1.1" fill="#FFFFFF" />
          <circle cx="8" cy="4" r="1.1" fill="#FFFFFF" />
          <circle cx="12" cy="4" r="1.1" fill="#FFFFFF" />
          <circle cx="6" cy="8" r="1.1" fill="#FFFFFF" />
          <circle cx="10" cy="8" r="1.1" fill="#FFFFFF" />
          <circle cx="4" cy="12" r="1.1" fill="#FFFFFF" />
          <circle cx="8" cy="12" r="1.1" fill="#FFFFFF" />
          <circle cx="12" cy="12" r="1.1" fill="#FFFFFF" />
        </g>
        <rect
          x="0.5"
          y="0.5"
          width="31"
          height="31"
          rx="7.5"
          fill="none"
          stroke="rgba(15, 23, 42, 0.12)"
        />
      </svg>
    );
  }

  if (country === 'AU') {
    const dots: Array<[number, number, number]> = [
      [8, 25, 2.4],
      [24, 7, 1.5],
      [19, 14, 1.5],
      [29, 13, 1.5],
      [24, 25, 1.5],
      [26, 17, 1],
    ];
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" style={{ display: 'block', flexShrink: 0 }}>
        <defs>
          <clipPath id={clipId}>
            <rect width="32" height="32" rx="8" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          <rect width="32" height="32" fill="#012169" />
          <path d="M0 0L16 16M16 0L0 16" stroke="#fff" strokeWidth="3" />
          <path d="M8 0V16M0 8H16" stroke="#fff" strokeWidth="5" />
          <path d="M8 0V16M0 8H16" stroke="#C8102E" strokeWidth="3" />
          {dots.map((d, i) => (
            <circle key={i} cx={d[0]} cy={d[1]} r={d[2]} fill="#fff" />
          ))}
        </g>
        <rect x="0.5" y="0.5" width="31" height="31" rx="7.5" fill="none" stroke="rgba(15, 23, 42, 0.12)" />
      </svg>
    );
  }

  if (country === 'UK') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        aria-hidden="true"
        style={{ display: 'block', flexShrink: 0 }}
      >
        <defs>
          <clipPath id={clipId}>
            <rect width="32" height="32" rx="8" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          <rect width="32" height="32" fill="#012169" />
          <path d="M-2 0 L32 34 M34 0 L0 34" stroke="#FFFFFF" strokeWidth="6" />
          <path d="M-2 0 L32 34 M34 0 L0 34" stroke="#C8102E" strokeWidth="2.4" />
          <rect x="12.5" y="0" width="7" height="32" fill="#FFFFFF" />
          <rect x="0" y="12.5" width="32" height="7" fill="#FFFFFF" />
          <rect x="14" y="0" width="4" height="32" fill="#C8102E" />
          <rect x="0" y="14" width="32" height="4" fill="#C8102E" />
        </g>
        <rect
          x="0.5"
          y="0.5"
          width="31"
          height="31"
          rx="7.5"
          fill="none"
          stroke="rgba(15, 23, 42, 0.12)"
        />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      style={{ display: 'block', flexShrink: 0 }}
    >
      <rect width="32" height="32" rx="8" fill="#0f172a" />
      <circle cx="16" cy="16" r="8.5" fill="none" stroke="#f8fafc" strokeWidth="1.6" />
      <ellipse cx="16" cy="16" rx="4" ry="8.5" fill="none" stroke="#5eead4" strokeWidth="1.4" />
      <line x1="7.8" y1="16" x2="24.2" y2="16" stroke="#f8fafc" strokeWidth="1.4" />
      <line x1="9.2" y1="11.5" x2="22.8" y2="11.5" stroke="rgba(248, 250, 252, 0.6)" strokeWidth="1.1" />
      <line x1="9.2" y1="20.5" x2="22.8" y2="20.5" stroke="rgba(248, 250, 252, 0.6)" strokeWidth="1.1" />
      <rect
        x="0.5"
        y="0.5"
        width="31"
        height="31"
        rx="7.5"
        fill="none"
        stroke="rgba(15, 23, 42, 0.12)"
      />
    </svg>
  );
}

interface CountryOption {
  code: LocaleCountry;
  nameEs: string;
  nameEn: string;
  metaEs: string;
  metaEn: string;
}

const COUNTRY_OPTIONS: readonly CountryOption[] = [
  {
    code: 'CO',
    nameEs: 'Colombia',
    nameEn: 'Colombia',
    metaEs: 'SECOP II · COP · RUP',
    metaEn: 'SECOP II · COP · RUP',
  },
  {
    code: 'US',
    nameEs: 'Estados Unidos',
    nameEn: 'United States',
    metaEs: 'US Federal · Grants.gov · USD',
    metaEn: 'US Federal · Grants.gov · USD',
  },
  {
    code: 'UK',
    nameEs: 'Reino Unido',
    nameEn: 'United Kingdom',
    metaEs: 'Find a Tender · Contracts Finder · GBP',
    metaEn: 'Find a Tender · Contracts Finder · GBP',
  },
  {
    code: 'AU',
    nameEs: 'Australia',
    nameEn: 'Australia',
    metaEs: 'AusTender · Contratos federales · AUD',
    metaEn: 'AusTender · Federal contracts · AUD',
  },
  {
    code: 'ALL',
    nameEs: 'Internacional / Otro país',
    nameEn: 'Global / Other country',
    metaEs: 'Todos los países activos',
    metaEn: 'All active portals',
  },
];

interface WelcomeLocaleModalProps {
  open: boolean;
  isFirstVisit: boolean;
  initialCountry: LocaleCountry;
  initialLang: LangCode;
  countryCounts: Record<LocaleCountry, number>;
  onConfirm: (country: LocaleCountry, lang: LangCode) => void;
  onClose: () => void;
}

export default function WelcomeLocaleModal({
  open,
  isFirstVisit,
  initialCountry,
  initialLang,
  countryCounts,
  onConfirm,
  onClose,
}: WelcomeLocaleModalProps) {
  const [draftCountry, setDraftCountry] = useState<LocaleCountry>(initialCountry);
  const [draftLang, setDraftLang] = useState<LangCode>(initialLang);
  const [langManuallyTouched, setLangManuallyTouched] = useState(!isFirstVisit);

  useEffect(() => {
    if (open) {
      setDraftCountry(initialCountry);
      setDraftLang(initialLang);
      setLangManuallyTouched(!isFirstVisit);
    }
  }, [open, initialCountry, initialLang, isFirstVisit]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isFirstVisit) onConfirm(draftCountry, draftLang);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, isFirstVisit, draftCountry, draftLang, onConfirm, onClose]);

  if (!open) return null;

  const isEs = draftLang === 'es';

  function handleSelectCountry(code: LocaleCountry) {
    setDraftCountry(code);
    if (!langManuallyTouched) {
      if (code === 'CO') setDraftLang('es');
      else if (code === 'US' || code === 'UK' || code === 'AU') setDraftLang('en');
    }
  }

  function handleSelectLang(next: LangCode) {
    setDraftLang(next);
    setLangManuallyTouched(true);
  }

  return (
    <div
      className="welcome-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-locale-title"
      onClick={() => {
        if (!isFirstVisit) onClose();
      }}
    >
      <div className="welcome-card" onClick={(e) => e.stopPropagation()}>
        <div className="welcome-top">
          <div className="welcome-brand">
            <div className="brand-mark welcome-brand-mark">
              <Radar size={16} />
            </div>
            <span className="welcome-brand-name">TenderPulse</span>
          </div>
          <button
            type="button"
            className="welcome-close-btn"
            aria-label={isEs ? 'Cerrar' : 'Close'}
            onClick={() => {
              if (isFirstVisit) onConfirm(draftCountry, draftLang);
              else onClose();
            }}
          >
            <X size={16} />
          </button>
        </div>

        <h2 id="welcome-locale-title" className="welcome-title">
          {isEs ? 'Bienvenido a TenderPulse' : 'Welcome to TenderPulse'}
        </h2>
        <p className="welcome-subtitle">
          {isEs
            ? 'Selecciona tu país y el idioma de tu preferencia para personalizar los portales oficiales, monedas y el análisis de pliegos.'
            : 'Choose your country and preferred language to tailor official procurement portals, currencies, and tender analysis.'}
        </p>

        <div className="welcome-section">
          <div className="welcome-section-label">
            {isEs ? '¿En qué país te encuentras?' : 'Which country are you in?'}
          </div>
          <div
            className="welcome-country-grid"
            role="radiogroup"
            aria-label={isEs ? 'Selección de país' : 'Country selection'}
          >
            {COUNTRY_OPTIONS.map((opt) => {
              const selected = draftCountry === opt.code;
              const liveCount = countryCounts[opt.code] || 0;
              return (
                <button
                  key={opt.code}
                  type="button"
                  id={`welcome-country-${opt.code.toLowerCase()}`}
                  role="radio"
                  aria-checked={selected}
                  className={`welcome-country-card ${selected ? 'selected' : ''}`}
                  onClick={() => handleSelectCountry(opt.code)}
                >
                  <div className="welcome-country-head">
                    <CountryFlagIcon country={opt.code} size={30} />
                    <div className="welcome-country-right">
                      {liveCount > 0 && (
                        <span className="welcome-count-pill mono">
                          {liveCount} {isEs ? 'activos' : 'live'}
                        </span>
                      )}
                      <span className={`welcome-check-dot ${selected ? 'active' : ''}`} aria-hidden="true">
                        {selected && <Check size={11} strokeWidth={3} />}
                      </span>
                    </div>
                  </div>
                  <div className="welcome-country-text">
                    <div className="welcome-country-name">{isEs ? opt.nameEs : opt.nameEn}</div>
                    <div className="welcome-country-meta">{isEs ? opt.metaEs : opt.metaEn}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="welcome-section">
          <div className="welcome-section-label">
            {isEs ? 'Idioma de la plataforma' : 'Interface language'}
          </div>
          <div
            className="welcome-lang-grid"
            role="radiogroup"
            aria-label={isEs ? 'Selección de idioma' : 'Language selection'}
          >
            <button
              type="button"
              id="welcome-lang-es"
              role="radio"
              aria-checked={draftLang === 'es'}
              className={`welcome-lang-card ${draftLang === 'es' ? 'selected' : ''}`}
              onClick={() => handleSelectLang('es')}
            >
              <span className="welcome-lang-code mono">ES</span>
              <span className="welcome-lang-info">
                <span className="welcome-lang-name">Español</span>
                <span className="welcome-lang-caption">Interfaz y análisis en español</span>
              </span>
              <span className={`welcome-check-dot ${draftLang === 'es' ? 'active' : ''}`} aria-hidden="true">
                {draftLang === 'es' && <Check size={11} strokeWidth={3} />}
              </span>
            </button>

            <button
              type="button"
              id="welcome-lang-en"
              role="radio"
              aria-checked={draftLang === 'en'}
              className={`welcome-lang-card ${draftLang === 'en' ? 'selected' : ''}`}
              onClick={() => handleSelectLang('en')}
            >
              <span className="welcome-lang-code mono">EN</span>
              <span className="welcome-lang-info">
                <span className="welcome-lang-name">English</span>
                <span className="welcome-lang-caption">Interface & analysis in English</span>
              </span>
              <span className={`welcome-check-dot ${draftLang === 'en' ? 'active' : ''}`} aria-hidden="true">
                {draftLang === 'en' && <Check size={11} strokeWidth={3} />}
              </span>
            </button>
          </div>
        </div>

        <div className="welcome-footer">
          <span className="welcome-footer-note">
            <Globe size={14} />
            <span>
              {isEs
                ? 'Puedes cambiarlo en cualquier momento en la barra superior.'
                : 'You can change this anytime from the top bar.'}
            </span>
          </span>
          <button
            type="button"
            id="welcome-confirm-btn"
            className="welcome-cta-btn"
            onClick={() => onConfirm(draftCountry, draftLang)}
          >
            <span>{isEs ? 'Continuar' : 'Continue'}</span>
            <ArrowRight size={16} className="welcome-cta-arrow" />
          </button>
        </div>
      </div>
    </div>
  );
}
