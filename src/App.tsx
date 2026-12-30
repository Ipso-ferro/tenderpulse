import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  Award,
  Bell,
  Bookmark,
  BookmarkCheck,
  Briefcase,
  Building2,
  Check,
  Copy,
  Cpu,
  Edit3,
  ExternalLink,
  FileSearch,
  FileText,
  FileUp,
  Globe,
  GraduationCap,
  HardHat,
  HeartPulse,
  Leaf,
  Lock,
  LogIn,
  LogOut,
  Package,
  Radar,
  RefreshCw,
  Scale,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  Truck,
  UtensilsCrossed,
  Wallet,
  Zap,
} from 'lucide-react';
import {
  auth,
  db,
  getStandaloneUrl,
  handleFirestoreError,
  isEmbeddedPreview,
  OperationType,
  POPUP_FALLBACK_CODES,
  signInWithGoogle,
} from './firebase';
import { t } from './i18n';
import CompanyPortal from './CompanyPortal';
import WelcomeLocaleModal, {
  CountryFlagIcon,
  detectBrowserLocaleDefaults,
  readSavedLocale,
  writeSavedLocale,
  type LocaleCountry,
} from './WelcomeLocaleModal';
import { DEFAULT_ATI_PROFILE, SAMPLE_PLIEGOS, type SamplePliego } from './samples';
import {
  evaluateAgainstRup,
  formatFichaForWhatsApp,
  SECTOR_META,
  sectorLabel,
  type RupEvaluation,
} from './rupEvaluator';
import {
  BUSINESS_SECTORS,
  type AlertChannel,
  type AlertFrequency,
  type CompanyProfile,
  type CountryCode,
  type LangCode,
  type PipelineStage,
  type PliegoExtractedRequirements,
  type PliegoFicha,
  type ProRequest,
  type SavedFicha,
  type SavedTender,
  type SectorCode,
  type Tender,
  type Watchlist,
} from './types';

type ActiveTab = 'radar' | 'analyzer' | 'rup' | 'watchlists' | 'pipeline';
type PortalMode = 'demo' | 'empresas';

function detectPortalMode(): PortalMode {
  if (typeof window === 'undefined') return 'demo';
  const p = window.location.pathname.toLowerCase();
  if (p.startsWith('/empresas') || p.startsWith('/onboarding') || p.startsWith('/buscar')) {
    return 'empresas';
  }
  return 'demo';
}

function formatMoney(amount: number, currency: string): string {
  if (!amount || amount <= 0) return '';
  try {
    return new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency: currency || 'COP',
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${Math.round(amount).toLocaleString('en-US')} ${currency}`;
  }
}

function formatCompactUsd(totalUsd: number): string {
  if (totalUsd >= 1_000_000_000) return `$${(totalUsd / 1_000_000_000).toFixed(1)}B`;
  if (totalUsd >= 1_000_000) return `$${(totalUsd / 1_000_000).toFixed(1)}M`;
  if (totalUsd >= 1_000) return `$${Math.round(totalUsd / 1_000)}K`;
  return `$${Math.round(totalUsd)}`;
}

function matchesWatchlist(tender: Tender, wl: Watchlist): boolean {
  if (!wl.active) return false;
  if (wl.sector && wl.sector !== 'ALL' && tender.sector !== wl.sector) return false;
  if (wl.country !== 'ALL' && tender.country !== wl.country) return false;
  if (wl.language !== 'ALL' && tender.language !== wl.language) return false;
  if (wl.minValueUsd > 0 && (tender.valueUsdApprox || 0) < wl.minValueUsd) return false;
  if (wl.keywords.length === 0) return true;
  const hay = `${tender.title} ${tender.buyer} ${tender.category} ${tender.unspscOrCpv} ${tender.description}`.toLowerCase();
  return wl.keywords.some((kw) => hay.includes(kw.toLowerCase()));
}

function quickRequirementsFromTender(item: Tender): PliegoExtractedRequirements {
  return {
    sector: item.sector,
    minExperienceSmllv: item.valueSmllvApprox || 0,
    minLiquidity: null,
    maxIndebtednessPct: null,
    minInterestCoverage: null,
    minWorkingCapitalSmllv: null,
    requiredUnspsc: item.unspscOrCpv ? [item.unspscOrCpv.replace(/[^0-9]/g, '')].filter(Boolean) : [],
    requiresInvima: item.sector === 'salud',
    requiresSiteVisit: false,
    requiresIso9001: /iso\s*9001|iso\s*13485/i.test(item.description),
    allowsConsortium: true,
  };
}

function SectorIcon({ sector, size = 14 }: { sector: SectorCode; size?: number }) {
  if (sector === 'construccion') return <HardHat size={size} />;
  if (sector === 'salud') return <HeartPulse size={size} />;
  if (sector === 'suministros') return <Package size={size} />;
  if (sector === 'consultoria') return <Briefcase size={size} />;
  if (sector === 'tecnologia') return <Cpu size={size} />;
  if (sector === 'logistica') return <Truck size={size} />;
  if (sector === 'energia') return <Leaf size={size} />;
  if (sector === 'educacion') return <GraduationCap size={size} />;
  if (sector === 'seguridad') return <Shield size={size} />;
  if (sector === 'alimentos') return <UtensilsCrossed size={size} />;
  return <Globe size={size} />;
}

export default function App() {
  const initialLocale = useMemo(() => {
    const saved = readSavedLocale();
    const browser = detectBrowserLocaleDefaults();
    return { saved, browser };
  }, []);
  const browserLocaleDefaults = initialLocale.browser;
  const [lang, setLang] = useState<LangCode>(
    () => initialLocale.saved?.lang ?? initialLocale.browser.lang
  );
  const [showLocaleModal, setShowLocaleModal] = useState<boolean>(
    () => initialLocale.saved === null
  );
  const [isFirstLocaleVisit, setIsFirstLocaleVisit] = useState<boolean>(
    () => initialLocale.saved === null
  );
  const [portalMode, setPortalMode] = useState<PortalMode>(() => detectPortalMode());
  const [editingCompanyPortal, setEditingCompanyPortal] = useState(false);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [tab, setTab] = useState<ActiveTab>('radar');
  const [user, setUser] = useState<User | null>(null);
  const [authNotice, setAuthNotice] = useState('');
  const [showOpenInBrowser, setShowOpenInBrowser] = useState(isEmbeddedPreview());
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    const onPop = () => {
      setPortalMode(detectPortalMode());
      setEditingCompanyPortal(false);
      setTab('radar');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  function navigatePortal(mode: PortalMode) {
    const targetPath = mode === 'empresas' ? '/empresas' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setPortalMode(mode);
    setEditingCompanyPortal(false);
    setTab('radar');
    setErrorMsg('');
  }

  // Tenders loaded from backend API
  const [tenders, setTenders] = useState<Tender[]>([]);
  const [loadingTenders, setLoadingTenders] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // User-owned Firestore state
  const [companyProfile, setCompanyProfile] = useState<CompanyProfile>(DEFAULT_ATI_PROFILE);
  const [hasSavedProfile, setHasSavedProfile] = useState(false);
  const [profileSavedNotice, setProfileSavedNotice] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);
  const [savedTenders, setSavedTenders] = useState<SavedTender[]>([]);
  const [savedFichas, setSavedFichas] = useState<SavedFicha[]>([]);
  const [proRequests, setProRequests] = useState<ProRequest[]>([]);

  // RUP form string helpers
  const [unspscInput, setUnspscInput] = useState(DEFAULT_ATI_PROFILE.unspscCodes.join(', '));
  const [deptsInput, setDeptsInput] = useState(DEFAULT_ATI_PROFILE.departments.join(', '));

  // Radar filters
  const [search, setSearch] = useState('');
  const [sectorFilter, setSectorFilter] = useState<'ALL' | SectorCode>('ALL');
  const [countryFilter, setCountryFilter] = useState<LocaleCountry>(
    () => initialLocale.saved?.country ?? 'ALL'
  );
  const [modalityFilter, setModalityFilter] = useState('ALL');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [minUsdFilter, setMinUsdFilter] = useState(0);
  const [lowCompOnly, setLowCompOnly] = useState(false);
  const [qualifiedOnly, setQualifiedOnly] = useState(false);

  // 4-Block Analyzer state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pliegoText, setPliegoText] = useState('');
  const [pliegoMeta, setPliegoMeta] = useState<Partial<Tender> | null>(null);
  const [pdfFileName, setPdfFileName] = useState('');
  const [sourceLoadedFrom, setSourceLoadedFrom] = useState('');
  const [loadingPliego, setLoadingPliego] = useState(false);
  const [extractingPdf, setExtractingPdf] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisMode, setAnalysisMode] = useState<'ai' | 'smart-parser' | null>(null);
  const [ficha, setFicha] = useState<PliegoFicha | null>(null);
  const [copiedWa, setCopiedWa] = useState(false);
  const [fichaSavedMsg, setFichaSavedMsg] = useState(false);

  // Watchlist form
  const [wlName, setWlName] = useState('');
  const [wlSector, setWlSector] = useState<'ALL' | SectorCode>('construccion');
  const [wlKeywords, setWlKeywords] = useState('');
  const [wlCountry, setWlCountry] = useState<LocaleCountry>(
    () => initialLocale.saved?.country ?? initialLocale.browser.country
  );
  const [wlMinVal, setWlMinVal] = useState('10000');
  const [wlChannel, setWlChannel] = useState<AlertChannel>('telegram');
  const [wlDest, setWlDest] = useState('');
  const [wlFreq, setWlFreq] = useState<AlertFrequency>('daily');
  const [savingWl, setSavingWl] = useState(false);

  // Digest modal
  const [digestTitle, setDigestTitle] = useState('');
  const [digestText, setDigestText] = useState<string | null>(null);
  const [copiedDigest, setCopiedDigest] = useState(false);

  // Pipeline notes drafts
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

  // Pro request form
  const [proCompany, setProCompany] = useState('');
  const [proEmail, setProEmail] = useState('');
  const [proTelegram, setProTelegram] = useState('');
  const [proSector, setProSector] = useState('Construcción, Salud y Suministros');
  const [proMarkets, setProMarkets] = useState('Colombia (SECOP II), UK, US');
  const [proPlan, setProPlan] = useState<'pro' | 'agency'>('pro');
  const [submittingPro, setSubmittingPro] = useState(false);
  const [proSuccess, setProSuccess] = useState(false);

  const L = t(lang);

  async function loadTenders() {
    setLoadingTenders(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/tenders');
      if (!res.ok) throw new Error('Error al consultar portales oficiales');
      const data = await res.json();
      const list = Array.isArray(data?.tenders) ? (data.tenders as Tender[]) : [];
      setTenders(list);
      if (list.length > 0 && !selectedId) setSelectedId(list[0].tenderId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingTenders(false);
    }
  }

  useEffect(() => {
    loadTenders();
  }, []);

  // Auth & private Firestore listeners
  useEffect(() => {
    let unsubProfile: Unsubscribe | null = null;
    let unsubWl: Unsubscribe | null = null;
    let unsubSaved: Unsubscribe | null = null;
    let unsubFichas: Unsubscribe | null = null;
    let unsubPro: Unsubscribe | null = null;

    const unsubAuth = onAuthStateChanged(auth, (currentUser) => {
      unsubProfile?.();
      unsubWl?.();
      unsubSaved?.();
      unsubFichas?.();
      unsubPro?.();
      unsubProfile = null;
      unsubWl = null;
      unsubSaved = null;
      unsubFichas = null;
      unsubPro = null;

      setUser(currentUser);
      if (!currentUser) {
        setWatchlists([]);
        setSavedTenders([]);
        setSavedFichas([]);
        setProRequests([]);
        setHasSavedProfile(false);
        setProfileLoaded(true);
        return;
      }

      setProfileLoaded(false);
      if (!proEmail && currentUser.email) setProEmail(currentUser.email);

      unsubProfile = onSnapshot(
        doc(db, 'companyProfiles', currentUser.uid),
        (snap) => {
          if (snap.exists()) {
            const p = snap.data() as CompanyProfile;
            setCompanyProfile(p);
            setUnspscInput(p.unspscCodes.join(', '));
            setDeptsInput(p.departments.join(', '));
            setHasSavedProfile(true);
          } else {
            setHasSavedProfile(false);
          }
          setProfileLoaded(true);
        },
        (err) => {
          setProfileLoaded(true);
          setErrorMsg(err.message);
          try {
            handleFirestoreError(err, OperationType.GET, `companyProfiles/${currentUser.uid}`);
          } catch {
            // structured log
          }
        }
      );

      unsubWl = onSnapshot(
        query(collection(db, 'watchlists'), where('ownerId', '==', currentUser.uid)),
        (snap) => {
          setWatchlists(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<Watchlist, 'id'>) }))
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          );
        },
        (err) => {
          setErrorMsg(err.message);
          try {
            handleFirestoreError(err, OperationType.LIST, 'watchlists');
          } catch {
            // structured log
          }
        }
      );

      unsubSaved = onSnapshot(
        query(collection(db, 'savedTenders'), where('ownerId', '==', currentUser.uid)),
        (snap) => {
          const items = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<SavedTender, 'id'>) }))
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          setSavedTenders(items);
          setNoteDrafts((prev) => {
            const next = { ...prev };
            items.forEach((it) => {
              if (next[it.id] === undefined) next[it.id] = it.notes;
            });
            return next;
          });
        },
        (err) => {
          setErrorMsg(err.message);
          try {
            handleFirestoreError(err, OperationType.LIST, 'savedTenders');
          } catch {
            // structured log
          }
        }
      );

      unsubFichas = onSnapshot(
        query(collection(db, 'savedFichas'), where('ownerId', '==', currentUser.uid)),
        (snap) => {
          setSavedFichas(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<SavedFicha, 'id'>) }))
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          );
        },
        (err) => {
          setErrorMsg(err.message);
          try {
            handleFirestoreError(err, OperationType.LIST, 'savedFichas');
          } catch {
            // structured log
          }
        }
      );

      unsubPro = onSnapshot(
        query(collection(db, 'proRequests'), where('ownerId', '==', currentUser.uid)),
        (snap) => {
          setProRequests(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<ProRequest, 'id'>) }))
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          );
        },
        (err) => {
          setErrorMsg(err.message);
          try {
            handleFirestoreError(err, OperationType.LIST, 'proRequests');
          } catch {
            // structured log
          }
        }
      );
    });

    return () => {
      unsubAuth();
      unsubProfile?.();
      unsubWl?.();
      unsubSaved?.();
      unsubFichas?.();
      unsubPro?.();
    };
  }, []);

  async function ensureSignedIn(): Promise<User | null> {
    if (auth.currentUser) return auth.currentUser;
    setAuthNotice('');
    try {
      return await signInWithGoogle();
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (POPUP_FALLBACK_CODES.has(code)) {
        setShowOpenInBrowser(true);
        setAuthNotice(L.embeddedSignInHint);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Error al iniciar sesión');
      }
      return null;
    }
  }

  async function handleManualSync() {
    setSyncing(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: true }),
      });
      if (!res.ok) throw new Error('Error sincronizando portales');
      const data = await res.json();
      if (Array.isArray(data?.tenders)) {
        setTenders(data.tenders);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncing(false);
    }
  }

  const tenderEvaluations = useMemo(() => {
    const map = new Map<string, RupEvaluation>();
    for (const item of tenders) {
      map.set(item.tenderId, evaluateAgainstRup(quickRequirementsFromTender(item), companyProfile, lang));
    }
    return map;
  }, [tenders, companyProfile, lang]);

  const sectorCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: tenders.length };
    BUSINESS_SECTORS.forEach((s) => {
      counts[s] = 0;
    });
    counts.otros = 0;
    tenders.forEach((it) => {
      counts[it.sector] = (counts[it.sector] || 0) + 1;
    });
    return counts;
  }, [tenders]);

  const countryCounts = useMemo<Record<LocaleCountry, number>>(() => {
    const counts: Record<LocaleCountry, number> = {
      ALL: tenders.length,
      CO: 0,
      UK: 0,
      AU: 0,
      US: 0,
    };
    tenders.forEach((it) => {
      if (it.country === 'CO' || it.country === 'UK' || it.country === 'US' || it.country === 'AU') {
        counts[it.country] += 1;
      }
    });
    return counts;
  }, [tenders]);

  function handleConfirmLocale(nextCountry: LocaleCountry, nextLang: LangCode) {
    setLang(nextLang);
    setCountryFilter(nextCountry);
    setWlCountry(nextCountry);
    writeSavedLocale(nextCountry, nextLang);
    if (nextCountry !== 'ALL') {
      const firstMatch = tenders.find((item) => item.country === nextCountry);
      if (firstMatch) setSelectedId(firstMatch.tenderId);
    }
    setShowLocaleModal(false);
    setIsFirstLocaleVisit(false);
  }

  function handleQuickLangChange(nextLang: LangCode) {
    setLang(nextLang);
    if (!isFirstLocaleVisit) {
      writeSavedLocale(countryFilter, nextLang);
    }
  }

  const modalityOptions = useMemo(() => {
    return Array.from(new Set(tenders.map((x) => x.modality).filter(Boolean))).sort();
  }, [tenders]);

  const deptOptions = useMemo(() => {
    return Array.from(new Set(tenders.map((x) => x.department).filter(Boolean))).sort();
  }, [tenders]);

  const filteredTenders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tenders.filter((item) => {
      if (sectorFilter !== 'ALL' && item.sector !== sectorFilter) return false;
      if (countryFilter !== 'ALL' && item.country !== countryFilter) return false;
      if (modalityFilter !== 'ALL' && item.modality !== modalityFilter) return false;
      if (deptFilter !== 'ALL' && item.department !== deptFilter) return false;
      if (minUsdFilter > 0 && (item.valueUsdApprox || 0) < minUsdFilter) return false;
      if (lowCompOnly && !item.lowCompetition) return false;
      if (qualifiedOnly && tenderEvaluations.get(item.tenderId)?.verdict !== 'go') return false;
      if (!q) return true;
      const hay = `${item.title} ${item.buyer} ${item.unspscOrCpv} ${item.department} ${item.city} ${item.modality} ${item.description}`.toLowerCase();
      return hay.includes(q);
    });
  }, [
    tenders,
    search,
    sectorFilter,
    countryFilter,
    modalityFilter,
    deptFilter,
    minUsdFilter,
    lowCompOnly,
    qualifiedOnly,
    tenderEvaluations,
  ]);

  const selectedTender = useMemo(
    () => filteredTenders.find((x) => x.tenderId === selectedId) || filteredTenders[0] || null,
    [filteredTenders, selectedId]
  );

  const kpis = useMemo(() => {
    const totalUsd = tenders.reduce((sum, x) => sum + (x.valueUsdApprox || 0), 0);
    const lowComp = tenders.filter((x) => x.country === 'CO' && x.lowCompetition).length;
    const qualified = tenders.filter((x) => tenderEvaluations.get(x.tenderId)?.verdict === 'go').length;
    return { count: tenders.length, totalUsd, lowComp, qualified };
  }, [tenders, tenderEvaluations]);

  const savedByTenderId = useMemo(() => {
    const map = new Map<string, SavedTender>();
    savedTenders.forEach((s) => map.set(s.tenderId, s));
    return map;
  }, [savedTenders]);

  const fichaEvaluation = useMemo(() => {
    if (!ficha) return null;
    return evaluateAgainstRup(ficha.extractedRequirements, companyProfile, lang);
  }, [ficha, companyProfile, lang]);

  // Run 4-block analysis
  async function runPliegoAnalysis(textOverride?: string, metaOverride?: Partial<Tender> | null) {
    setErrorMsg('');
    setFichaSavedMsg(false);
    setCopiedWa(false);
    const textToAnalyze = textOverride !== undefined ? textOverride : pliegoText;
    const metaToUse = metaOverride !== undefined ? metaOverride : pliegoMeta;

    if (!textToAnalyze.trim() && !metaToUse?.title) {
      setErrorMsg(
        lang === 'es'
          ? 'Sube un PDF, pega el texto del pliego o elige un ejemplo antes de analizar.'
          : 'Upload a PDF, paste tender text, or pick a sample first.'
      );
      return;
    }

    setAnalyzing(true);
    try {
      const res = await fetch('/api/analyze-pliego', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: textToAnalyze,
          tenderMeta: metaToUse,
          lang,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error analizando pliego');
      setFicha(data.ficha as PliegoFicha);
      setAnalysisMode(data.mode || 'smart-parser');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error analizando pliego');
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleLoadAndAnalyzeTender(item: Tender) {
    setErrorMsg('');
    setFichaSavedMsg(false);
    setCopiedWa(false);
    setFicha(null);
    setPdfFileName('');
    setSourceLoadedFrom('');
    setPliegoMeta(item);
    setTab('analyzer');
    setLoadingPliego(true);
    try {
      const res = await fetch('/api/load-and-analyze-tender', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tender: item, lang }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error cargando el pliego oficial');
      setPliegoText(data.fullPliegoText || '');
      setSourceLoadedFrom(data.sourceLoadedFrom || item.sourceLabel);
      setFicha(data.ficha as PliegoFicha);
      setAnalysisMode(data.mode || 'smart-parser');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error cargando el pliego oficial');
      const fallbackText = `${item.title}\nEntidad: ${item.buyer}\nDepartamento/Ciudad: ${item.department} ${item.city}\nModalidad: ${item.modality}\nTipo de contrato: ${item.contractType}\nCódigo UNSPSC/CPV: ${item.unspscOrCpv}\nPresupuesto: ${formatMoney(item.valueAmount, item.valueCurrency)} (${item.valueSmllvApprox} SMMLV)\nPlazo: ${item.durationText}\nObjeto y descripción: ${item.description}`;
      setPliegoText(fallbackText);
    } finally {
      setLoadingPliego(false);
    }
  }

  function handleLoadSample(sample: SamplePliego) {
    const meta = {
      title: sample.title,
      buyer: sample.buyer,
      modality: sample.modality,
      sector: sample.sector,
      valueAmount: sample.valueAmount,
      valueCurrency: sample.valueCurrency,
      valueSmllvApprox: sample.valueSmllvApprox,
      unspscOrCpv: sample.unspscOrCpv,
      officialUrl: sample.officialUrl,
    };
    setPliegoMeta(meta);
    setPliegoText(sample.text);
    setPdfFileName('');
    setSourceLoadedFrom(lang === 'es' ? `Ejemplo: ${sample.label}` : `Sample: ${sample.label}`);
    runPliegoAnalysis(sample.text, meta);
  }

  async function handlePdfUpload(file: File | null) {
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setErrorMsg(lang === 'es' ? 'Selecciona un archivo PDF válido.' : 'Please select a valid PDF file.');
      return;
    }
    setErrorMsg('');
    setExtractingPdf(true);
    setPdfFileName(file.name);
    setSourceLoadedFrom(`PDF: ${file.name}`);
    try {
      const buf = await file.arrayBuffer();
      const res = await fetch('/api/extract-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/pdf' },
        body: buf,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo extraer texto del PDF');
      setPliegoText(data.text);
      const nextMeta = { ...(pliegoMeta || {}), title: pliegoMeta?.title || file.name.replace(/\.pdf$/i, '') };
      setPliegoMeta(nextMeta);
      await runPliegoAnalysis(data.text, nextMeta);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'PDF extraction error');
    } finally {
      setExtractingPdf(false);
    }
  }

  async function handleSaveFicha() {
    if (!ficha || !fichaEvaluation) return;
    setErrorMsg('');
    const currentUser = await ensureSignedIn();
    if (!currentUser) return;
    const waText = formatFichaForWhatsApp(ficha, fichaEvaluation, ficha.officialUrl, lang);
    try {
      await addDoc(collection(db, 'savedFichas'), {
        ownerId: currentUser.uid,
        tenderTitle: ficha.tenderTitle.slice(0, 400),
        buyer: ficha.objeto.buyer.slice(0, 240),
        sector: ficha.extractedRequirements.sector,
        verdict: fichaEvaluation.verdict,
        affinityScore: fichaEvaluation.affinityScore,
        objetoSummary: ficha.objeto.summary.slice(0, 1200),
        experienciaSummary: ficha.experiencia.summary.slice(0, 1200),
        economicosSummary: ficha.economicos.summary.slice(0, 1200),
        adjudicacionSummary: `${ficha.adjudicacion.evaluationMethod}. ${ficha.adjudicacion.scoringBreakdown.join(' ')}`.slice(
          0,
          1200
        ),
        whatsappText: waText.slice(0, 4000),
        officialUrl: ficha.officialUrl ? ficha.officialUrl.slice(0, 600) : '',
        createdAt: new Date().toISOString(),
      });
      setFichaSavedMsg(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error guardando ficha');
      try {
        handleFirestoreError(err, OperationType.CREATE, 'savedFichas');
      } catch {
        // logged
      }
    }
  }

  async function saveCompanyProfileObj(raw: CompanyProfile): Promise<boolean> {
    setErrorMsg('');
    setProfileSavedNotice(false);
    const currentUser = await ensureSignedIn();
    if (!currentUser) return false;
    setSavingProfile(true);
    const payload: CompanyProfile = {
      ...raw,
      ownerId: currentUser.uid,
      companyName: raw.companyName.trim().slice(0, 140) || 'Mi Empresa',
      nit: raw.nit.trim().slice(0, 40),
      sectors: Array.from(new Set(raw.sectors)).slice(0, 12),
      unspscCodes: raw.unspscCodes.map((s) => s.trim().slice(0, 20)).filter(Boolean).slice(0, 15),
      departments: raw.departments.map((s) => s.trim().slice(0, 60)).filter(Boolean).slice(0, 15),
      smmlvCop: Math.min(10_000_000, Math.max(500_000, Number(raw.smmlvCop) || 1423500)),
      maxContractSmllv: Math.min(10_000_000, Math.max(0, Number(raw.maxContractSmllv) || 0)),
      yearsExperience: Math.max(0, Math.min(150, Number(raw.yearsExperience) || 0)),
      liquidityIndex: Math.max(0, Math.min(1000, Number(raw.liquidityIndex) || 0)),
      indebtednessRatio: Math.max(0, Math.min(100, Number(raw.indebtednessRatio) || 0)),
      interestCoverage: Math.max(-100, Math.min(10000, Number(raw.interestCoverage) || 0)),
      workingCapitalSmllv: Math.max(-1_000_000, Math.min(10_000_000, Number(raw.workingCapitalSmllv) || 0)),
      updatedAt: new Date().toISOString(),
    };
    try {
      await setDoc(doc(db, 'companyProfiles', currentUser.uid), payload);
      setCompanyProfile(payload);
      setUnspscInput(payload.unspscCodes.join(', '));
      setDeptsInput(payload.departments.join(', '));
      setHasSavedProfile(true);
      setProfileLoaded(true);
      setEditingCompanyPortal(false);
      setProfileSavedNotice(true);
      return true;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error guardando perfil RUP');
      try {
        handleFirestoreError(err, OperationType.WRITE, `companyProfiles/${currentUser.uid}`);
      } catch {
        // logged
      }
      return false;
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSaveRupProfile(e: React.FormEvent) {
    e.preventDefault();
    const unspscCodes = unspscInput
      .split(',')
      .map((s) => s.trim().slice(0, 20))
      .filter(Boolean)
      .slice(0, 15);
    const departments = deptsInput
      .split(',')
      .map((s) => s.trim().slice(0, 60))
      .filter(Boolean)
      .slice(0, 15);
    await saveCompanyProfileObj({
      ...companyProfile,
      unspscCodes,
      departments,
    });
  }

  async function handleToggleSaveTender(tender: Tender) {
    setErrorMsg('');
    const currentUser = await ensureSignedIn();
    if (!currentUser) return;
    const existing = savedByTenderId.get(tender.tenderId);
    if (existing) {
      await deleteDoc(doc(db, 'savedTenders', existing.id));
      return;
    }
    const nowIso = new Date().toISOString();
    const valDisp =
      tender.valueAmount > 0
        ? formatMoney(tender.valueAmount, tender.valueCurrency)
        : L.undisclosed;
    try {
      await addDoc(collection(db, 'savedTenders'), {
        ownerId: currentUser.uid,
        tenderId: tender.tenderId.slice(0, 140),
        tenderTitle: tender.title.slice(0, 400),
        buyer: tender.buyer.slice(0, 240),
        country: tender.country,
        sourceLabel: tender.sourceLabel.slice(0, 80),
        deadlineAt: (tender.deadlineAt || '').slice(0, 40),
        valueDisplay: valDisp.slice(0, 80),
        officialUrl: tender.officialUrl.slice(0, 600),
        stage: 'watching' as PipelineStage,
        notes: '',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error guardando proceso');
      try {
        handleFirestoreError(err, OperationType.CREATE, 'savedTenders');
      } catch {
        // logged
      }
    }
  }

  async function handleCreateWatchlist(e: React.FormEvent) {
    e.preventDefault();
    if (!wlName.trim()) return;
    setErrorMsg('');
    const currentUser = await ensureSignedIn();
    if (!currentUser) return;
    setSavingWl(true);
    const nowIso = new Date().toISOString();
    const keywords = wlKeywords
      .split(',')
      .map((s) => s.trim().slice(0, 60))
      .filter(Boolean)
      .slice(0, 15);
    try {
      await addDoc(collection(db, 'watchlists'), {
        ownerId: currentUser.uid,
        name: wlName.trim().slice(0, 100),
        sector: wlSector,
        keywords,
        country: wlCountry,
        language: wlCountry === 'CO' ? 'es' : 'ALL',
        minValueUsd: Math.min(10_000_000_000, Math.max(0, Number(wlMinVal) || 0)),
        channel: wlChannel,
        destination: wlDest.trim().slice(0, 200),
        frequency: wlFreq,
        active: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      setWlName('');
      setWlKeywords('');
      setWlDest('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error creando alerta');
      try {
        handleFirestoreError(err, OperationType.CREATE, 'watchlists');
      } catch {
        // logged
      }
    } finally {
      setSavingWl(false);
    }
  }

  async function handlePreviewDigest(wl: Watchlist) {
    setErrorMsg('');
    const currentUser = await ensureSignedIn();
    if (!currentUser) return;
    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/watchlists/preview-digest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ watchlist: wl }),
      });
      if (!res.ok) throw new Error('Error generando vista previa de alerta');
      const data = await res.json();
      setDigestTitle(wl.name);
      setDigestText(data.digestText);
      setCopiedDigest(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error de vista previa');
    }
  }

  async function handleUpdateSaved(item: SavedTender, updates: Partial<Pick<SavedTender, 'stage' | 'notes'>>) {
    setErrorMsg('');
    try {
      await updateDoc(doc(db, 'savedTenders', item.id), {
        ...updates,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error actualizando pipeline');
    }
  }

  async function handleSubmitProRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!proCompany.trim() || !proEmail.trim()) return;
    setErrorMsg('');
    setProSuccess(false);
    const currentUser = await ensureSignedIn();
    if (!currentUser) return;
    setSubmittingPro(true);
    try {
      await addDoc(collection(db, 'proRequests'), {
        ownerId: currentUser.uid,
        companyName: proCompany.trim().slice(0, 120),
        contactEmail: proEmail.trim().slice(0, 160),
        telegramHandle: proTelegram.trim().slice(0, 80),
        sector: proSector.trim().slice(0, 120),
        targetMarkets: proMarkets.trim().slice(0, 160),
        plan: proPlan,
        status: 'pending',
        createdAt: new Date().toISOString(),
      });
      setProSuccess(true);
      setProCompany('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error enviando solicitud');
    } finally {
      setSubmittingPro(false);
    }
  }

  function toggleProfileSector(s: SectorCode) {
    setCompanyProfile((prev) => {
      const exists = prev.sectors.includes(s);
      const next = exists ? prev.sectors.filter((x) => x !== s) : [...prev.sectors, s];
      return { ...prev, sectors: next.length ? next : [s] };
    });
  }

  const isEmpresasLoadingProfile = portalMode === 'empresas' && Boolean(user) && !profileLoaded;
  const showCompanyOnboardingGate =
    portalMode === 'empresas' && !isEmpresasLoadingProfile && (!hasSavedProfile || editingCompanyPortal);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Radar size={19} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="brand-title">TenderPulse</div>
            <div className="brand-sub">{L.brandSub}</div>
          </div>
        </div>

        {!showCompanyOnboardingGate && !isEmpresasLoadingProfile && (
          <nav className="nav-tabs" aria-label="Navegación principal">
            <button
              type="button"
              className={`nav-tab ${tab === 'radar' ? 'active' : ''}`}
              onClick={() => setTab('radar')}
            >
              <Globe size={14} /> {L.navRadar}
            </button>
            <button
              type="button"
              className={`nav-tab ${tab === 'analyzer' ? 'active' : ''}`}
              onClick={() => setTab('analyzer')}
            >
              <FileSearch size={14} /> {L.navAnalyzer}
              {savedFichas.length > 0 && <span className="nav-badge">{savedFichas.length}</span>}
            </button>
            <button
              type="button"
              className={`nav-tab ${tab === 'rup' ? 'active' : ''}`}
              onClick={() => setTab('rup')}
            >
              <ShieldCheck size={14} /> {L.navRup}
            </button>
            <button
              type="button"
              className={`nav-tab ${tab === 'watchlists' ? 'active' : ''}`}
              onClick={() => setTab('watchlists')}
            >
              <Bell size={14} /> {L.navWatchlists}
              {watchlists.length > 0 && <span className="nav-badge">{watchlists.length}</span>}
            </button>
            <button
              type="button"
              className={`nav-tab ${tab === 'pipeline' ? 'active' : ''}`}
              onClick={() => setTab('pipeline')}
            >
              <Briefcase size={14} /> {L.navPipeline}
              {savedTenders.length > 0 && <span className="nav-badge">{savedTenders.length}</span>}
            </button>
          </nav>
        )}

        <div className="topbar-actions">
          {portalMode === 'demo' ? (
            <button
              type="button"
              className="btn btn-ghost-light"
              onClick={() => navigatePortal('empresas')}
            >
              <Building2 size={14} />
              <span>{L.companyPortalBtn}</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-ghost-light"
              onClick={() => navigatePortal('demo')}
            >
              <Radar size={14} />
              <span>{L.demoLinkBtn}</span>
            </button>
          )}
          <div className="locale-capsule" role="group" aria-label={lang === 'es' ? 'País e idioma' : 'Country and language'}>
            <button
              type="button"
              id="open-locale-modal-btn"
              className="locale-country-trigger"
              onClick={() => setShowLocaleModal(true)}
              title={lang === 'es' ? 'Cambiar país e idioma' : 'Change country & language'}
            >
              <CountryFlagIcon country={countryFilter} size={16} />
              <span>{countryFilter === 'ALL' ? 'GLOBAL' : countryFilter}</span>
            </button>
            <span className="locale-capsule-divider" aria-hidden="true" />
            <button
              type="button"
              className={`lang-btn ${lang === 'es' ? 'active' : ''}`}
              onClick={() => handleQuickLangChange('es')}
            >
              ES
            </button>
            <button
              type="button"
              className={`lang-btn ${lang === 'en' ? 'active' : ''}`}
              onClick={() => handleQuickLangChange('en')}
            >
              EN
            </button>
          </div>
          {user ? (
            <button
              type="button"
              className="btn btn-ghost-light"
              onClick={() => signOut(auth)}
              title={user.email || ''}
            >
              <LogOut size={14} />
              <span>{user.displayName?.split(' ')[0] || L.signOut}</span>
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={ensureSignedIn}>
              <LogIn size={14} />
              <span>{L.signIn}</span>
            </button>
          )}
        </div>
      </header>

      <main className="main">
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0] || null;
            e.target.value = '';
            if (f) {
              setTab('analyzer');
              handlePdfUpload(f);
            }
          }}
        />

        {showOpenInBrowser && !user && (
          <div className="alert-banner">
            <span>{authNotice || L.embeddedSignInHint}</span>
            <a
              className="btn btn-dark"
              href={getStandaloneUrl()}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink size={14} /> {L.openBrowserSignIn}
            </a>
          </div>
        )}

        {errorMsg && (
          <div className="error-banner" role="alert">
            {errorMsg}
          </div>
        )}

        {isEmpresasLoadingProfile ? (
          <div className="panel-card" style={{ textAlign: 'center', padding: 48 }}>
            {lang === 'es' ? 'Cargando perfil privado de tu empresa...' : 'Loading your private company profile...'}
          </div>
        ) : showCompanyOnboardingGate ? (
          <CompanyPortal
            lang={lang}
            initialCountry={countryFilter}
            initialProfile={hasSavedProfile ? companyProfile : null}
            saving={savingProfile}
            onSaveProfile={saveCompanyProfileObj}
            onCancel={hasSavedProfile ? () => setEditingCompanyPortal(false) : undefined}
            renderSectorIcon={(s, sz) => <SectorIcon sector={s} size={sz} />}
          />
        ) : (
          <>
            {portalMode === 'empresas' && hasSavedProfile && (
              <div className="active-company-bar">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <Building2 size={18} color="#0f766e" />
                  <strong style={{ fontSize: '0.94rem' }}>{companyProfile.companyName}</strong>
                  {companyProfile.nit && (
                    <span className="badge badge-country mono">NIT {companyProfile.nit}</span>
                  )}
                  <span className="badge badge-open">
                    <Lock size={11} />{' '}
                    {lang === 'es' ? 'Perfil RUP Privado Activo' : 'Private Profile Active'}
                  </span>
                  <span className="badge badge-match mono">
                    {companyProfile.sectors.length}{' '}
                    {lang === 'es' ? 'sectores' : 'sectors'}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-xs"
                  onClick={() => setEditingCompanyPortal(true)}
                >
                  <Edit3 size={13} />{' '}
                  {lang === 'es'
                    ? 'Editar Datos Públicos / Privados'
                    : 'Edit Public / Private Data'}
                </button>
              </div>
            )}

        {/* TAB 1: RADAR EN VIVO */}
        {tab === 'radar' && (
          <>
            <section className="sector-scroll-row" aria-label={L.allSectors}>
              <button
                type="button"
                className={`sector-chip ${sectorFilter === 'ALL' ? 'active' : ''}`}
                onClick={() => setSectorFilter('ALL')}
              >
                <Globe size={14} />
                <span>{L.allSectors}</span>
                <span className="sector-chip-count mono">{sectorCounts.ALL || 0}</span>
              </button>
              {BUSINESS_SECTORS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`sector-chip ${sectorFilter === s ? 'active' : ''}`}
                  onClick={() => setSectorFilter(s)}
                >
                  <span style={{ display: 'inline-flex', color: sectorFilter === s ? 'inherit' : SECTOR_META[s].color }}>
                    <SectorIcon sector={s} size={14} />
                  </span>
                  <span>{sectorLabel(s, lang)}</span>
                  <span className="sector-chip-count mono">{sectorCounts[s] || 0}</span>
                </button>
              ))}
              {(sectorCounts.otros || 0) > 0 && (
                <button
                  type="button"
                  className={`sector-chip ${sectorFilter === 'otros' ? 'active' : ''}`}
                  onClick={() => setSectorFilter('otros')}
                >
                  <Globe size={14} />
                  <span>{sectorLabel('otros', lang)}</span>
                  <span className="sector-chip-count mono">{sectorCounts.otros || 0}</span>
                </button>
              )}
            </section>

            <section className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">
                  {L.kpiOpportunities} <Radar size={14} />
                </div>
                <div className="kpi-value mono">{kpis.count}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">
                  {L.kpiTrackedValue} <Wallet size={14} />
                </div>
                <div className="kpi-value mono">{formatCompactUsd(kpis.totalUsd)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">
                  {L.kpiLowComp} <Sparkles size={14} />
                </div>
                <div className="kpi-value mono">{kpis.lowComp}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">
                  {L.kpiRupQualified} <ShieldCheck size={14} />
                </div>
                <div className="kpi-value mono" style={{ color: 'var(--emerald)' }}>
                  {kpis.qualified}
                </div>
              </div>
            </section>

            <section className="filter-bar">
              <div className="filter-row">
                <div className="search-wrap">
                  <Search size={15} className="search-icon" />
                  <input
                    className="input"
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={L.searchPlaceholder}
                  />
                </div>
                <select
                  className="select"
                  style={{ width: 165 }}
                  value={modalityFilter}
                  onChange={(e) => setModalityFilter(e.target.value)}
                >
                  <option value="ALL">{L.allModalities}</option>
                  {modalityOptions.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <select
                  className="select"
                  style={{ width: 155 }}
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                >
                  <option value="ALL">{L.allDepts}</option>
                  {deptOptions.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                <select
                  className="select"
                  style={{ width: 140 }}
                  value={minUsdFilter}
                  onChange={(e) => setMinUsdFilter(Number(e.target.value))}
                >
                  <option value={0}>{L.anyBudget}</option>
                  <option value={10000}>≥ $10k USD</option>
                  <option value={50000}>≥ $50k USD</option>
                  <option value={200000}>≥ $200k USD</option>
                </select>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={handleManualSync}
                  disabled={syncing}
                >
                  <RefreshCw size={14} /> {syncing ? L.syncing : L.syncNow}
                </button>
              </div>

              <div className="filter-row" style={{ justifyContent: 'space-between' }}>
                <div className="pill-group">
                  {(['ALL', 'CO', 'UK', 'US', 'AU'] as const).map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`filter-pill ${countryFilter === c ? 'active' : ''}`}
                      onClick={() => {
                        setCountryFilter(c);
                        if (!isFirstLocaleVisit) writeSavedLocale(c, lang);
                      }}
                    >
                      {c === 'ALL'
                        ? L.allCountries
                        : c === 'CO'
                        ? 'Colombia SECOP II'
                        : c === 'UK'
                        ? 'UK (FTS/CF)'
                        : c === 'AU'
                        ? 'Australia AusTender'
                        : 'US Federal'}
                    </button>
                  ))}
                </div>
                <div className="pill-group">
                  <button
                    type="button"
                    className={`filter-pill ${lowCompOnly ? 'active' : ''}`}
                    onClick={() => setLowCompOnly((v) => !v)}
                  >
                    ⚡ {L.lowCompOnly}
                  </button>
                  <button
                    type="button"
                    className={`filter-pill ${qualifiedOnly ? 'active' : ''}`}
                    onClick={() => setQualifiedOnly((v) => !v)}
                  >
                    🟢 {L.qualifiedOnly}
                  </button>
                  <span style={{ fontSize: '0.74rem', color: 'var(--ink-500)', alignSelf: 'center', marginLeft: 4 }}>
                    {lang === 'es' ? 'Perfil:' : 'Profile:'} <strong>{companyProfile.companyName}</strong>
                  </span>
                </div>
              </div>
            </section>

            {loadingTenders ? (
              <div className="panel-card" style={{ textAlign: 'center', padding: 48 }}>
                {L.loadingTenders}
              </div>
            ) : filteredTenders.length === 0 ? (
              <div className="panel-card" style={{ textAlign: 'center', padding: 48 }}>
                {L.noTenders}
              </div>
            ) : (
              <div className="radar-layout">
                <div className="tender-list">
                  {filteredTenders.map((item) => {
                    const isSelected = selectedTender?.tenderId === item.tenderId;
                    const isSaved = savedByTenderId.has(item.tenderId);
                    const evalRes = tenderEvaluations.get(item.tenderId);
                    const money = formatMoney(item.valueAmount, item.valueCurrency);
                    const matchedWl = watchlists.find((wl) => matchesWatchlist(item, wl));

                    return (
                      <article
                        key={item.tenderId}
                        className={`tender-card ${isSelected ? 'selected' : ''}`}
                        onClick={() => setSelectedId(item.tenderId)}
                      >
                        <div className="card-meta-top">
                          <div className="badges">
                            <span className={`badge badge-${item.sector}`}>
                              <SectorIcon sector={item.sector} size={11} />
                              {sectorLabel(item.sector, lang)}
                            </span>
                            <span className="badge badge-country">{item.country}</span>
                            {item.unspscOrCpv && (
                              <span className="badge badge-source mono">{item.unspscOrCpv}</span>
                            )}
                            {item.country === 'CO' && item.lowCompetition && (
                              <span className="badge badge-open">
                                {item.submittedBids} {L.bidsCount}
                              </span>
                            )}
                            {evalRes && (
                              <span className={`badge badge-${evalRes.verdict}`}>
                                {evalRes.verdict === 'go' ? '🟢' : evalRes.verdict === 'review' ? '🟡' : '🔴'}{' '}
                                {evalRes.affinityScore}%
                              </span>
                            )}
                            {matchedWl && (
                              <span className="badge badge-match">
                                <Bell size={10} /> {matchedWl.name}
                              </span>
                            )}
                          </div>
                          {isSaved && <BookmarkCheck size={15} color="#0f766e" />}
                        </div>

                        <h3 className="tender-title">{item.title}</h3>
                        <div className="tender-buyer">
                          {item.buyer} · <strong>{item.modality}</strong>
                        </div>

                        <div className="tender-footer">
                          <span className="value-tag mono">
                            {money || L.undisclosed}
                            {item.valueSmllvApprox > 0 ? ` (~${item.valueSmllvApprox} SMMLV)` : ''}
                          </span>
                          <span className="mono">
                            {item.department} · {L.deadline}:{' '}
                            <strong>{item.deadlineAt ? item.deadlineAt.slice(0, 10) : '—'}</strong>
                          </span>
                        </div>
                        <div className="card-action-row">
                          <button
                            type="button"
                            className="btn btn-primary btn-xs"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleLoadAndAnalyzeTender(item);
                            }}
                            disabled={loadingPliego}
                          >
                            <FileText size={12} /> {L.cardAnalyzeBtn}
                          </button>
                          <a
                            className="btn btn-outline btn-xs"
                            href={item.officialUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <ExternalLink size={12} /> {L.openPortal}
                          </a>
                        </div>
                      </article>
                    );
                  })}
                </div>

                {selectedTender && (
                  <aside className="detail-panel">
                    {(() => {
                      const ev = tenderEvaluations.get(selectedTender.tenderId);
                      return (
                        <>
                          <div className="badges" style={{ marginBottom: 10 }}>
                            <span className={`badge badge-${selectedTender.sector}`}>
                              <SectorIcon sector={selectedTender.sector} size={11} />
                              {sectorLabel(selectedTender.sector, lang)}
                            </span>
                            <span className="badge badge-country">{selectedTender.sourceLabel}</span>
                            {ev && (
                              <span className={`badge badge-${ev.verdict}`}>
                                {ev.verdict === 'go' ? '🟢' : ev.verdict === 'review' ? '🟡' : '🔴'}{' '}
                                {ev.verdictLabel} ({ev.affinityScore}%)
                              </span>
                            )}
                          </div>

                          <h2 style={{ margin: '0 0 6px', fontSize: '1.1rem', lineHeight: 1.35 }}>
                            {selectedTender.title}
                          </h2>
                          <div style={{ fontSize: '0.82rem', color: 'var(--ink-600)' }}>
                            {selectedTender.buyer}
                          </div>

                          <div className="kv-grid">
                            <div className="kv-box">
                              <div className="kv-label">{L.budget}</div>
                              <div className="kv-val mono">
                                {formatMoney(selectedTender.valueAmount, selectedTender.valueCurrency) ||
                                  L.undisclosed}
                                {selectedTender.valueSmllvApprox > 0
                                  ? ` · ${selectedTender.valueSmllvApprox} SMMLV`
                                  : ''}
                              </div>
                            </div>
                            <div className="kv-box">
                              <div className="kv-label">
                                {lang === 'es' ? 'Modalidad / Código' : 'Modality / Code'}
                              </div>
                              <div className="kv-val">
                                {selectedTender.modality}
                                {selectedTender.unspscOrCpv ? ` · ${selectedTender.unspscOrCpv}` : ''}
                              </div>
                            </div>
                            <div className="kv-box">
                              <div className="kv-label">
                                {lang === 'es' ? 'Ubicación / Plazo' : 'Location / Duration'}
                              </div>
                              <div className="kv-val">
                                {selectedTender.department}
                                {selectedTender.durationText ? ` · ${selectedTender.durationText}` : ''}
                              </div>
                            </div>
                            <div className="kv-box">
                              <div className="kv-label">
                                {lang === 'es' ? 'Competencia' : 'Competition'} / {L.deadline}
                              </div>
                              <div className="kv-val mono">
                                {selectedTender.country === 'CO'
                                  ? `${selectedTender.submittedBids} ${L.bidsCount} · `
                                  : ''}
                                {selectedTender.deadlineAt ? selectedTender.deadlineAt.slice(0, 10) : '—'}
                              </div>
                            </div>
                          </div>

                          <div className="detail-section">
                            <h4 className="detail-heading">
                              <Sparkles size={13} /> {lang === 'es' ? 'Resumen rápido' : 'Quick Summary'}
                            </h4>
                            <ul className="brief-list">
                              {selectedTender.summaryBullets.map((b, i) => (
                                <li key={i}>{b}</li>
                              ))}
                            </ul>
                          </div>

                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 16 }}>
                            <button
                              type="button"
                              className="btn btn-primary"
                              style={{ width: '100%' }}
                              onClick={() => handleLoadAndAnalyzeTender(selectedTender)}
                              disabled={loadingPliego}
                            >
                              <FileText size={15} /> {L.analyzeThisBtn}
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline"
                              style={{ width: '100%' }}
                              onClick={() => {
                                setPliegoMeta(selectedTender);
                                setPdfFileName('');
                                fileInputRef.current?.click();
                              }}
                            >
                              <FileUp size={14} /> {L.uploadQuickPdfBtn}
                            </button>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                              <button
                                type="button"
                                className="btn btn-outline"
                                onClick={() => handleToggleSaveTender(selectedTender)}
                              >
                                {savedByTenderId.has(selectedTender.tenderId) ? (
                                  <>
                                    <BookmarkCheck size={14} /> {L.savedInPipeline}
                                  </>
                                ) : (
                                  <>
                                    <Bookmark size={14} /> {L.saveToPipeline}
                                  </>
                                )}
                              </button>
                              <a
                                className="btn btn-dark"
                                href={selectedTender.officialUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <ExternalLink size={14} /> Portal
                              </a>
                            </div>
                          </div>
                        </>
                      );
                    })()}
                  </aside>
                )}
              </div>
            )}
          </>
        )}

        {/* TAB 2: ANALIZADOR 4 BLOQUES */}
        {tab === 'analyzer' && (
          <section>
            <div style={{ marginBottom: 16 }}>
              <h1 style={{ margin: '0 0 6px', fontSize: '1.42rem' }}>{L.analyzerTitle}</h1>
              <p style={{ margin: 0, color: 'var(--ink-600)', fontSize: '0.92rem' }}>
                {L.analyzerSub}
              </p>
            </div>

            {loadingPliego && (
              <div className="loading-pliego-banner" role="status">
                <RefreshCw size={17} />
                <span>{L.loadingOfficialPliego}</span>
              </div>
            )}

            <div className="panel-card" style={{ marginBottom: 18 }}>
              <div
                className="dropzone"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0] || null;
                  handlePdfUpload(file);
                }}
              >
                <FileUp size={26} color="#0f766e" style={{ marginBottom: 6 }} />
                <div style={{ fontWeight: 700, fontSize: '0.94rem' }}>
                  {extractingPdf ? L.extractingPdf : L.uploadPdfBtn}
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--ink-500)', marginTop: 3 }}>
                  {pdfFileName
                    ? `${lang === 'es' ? 'Archivo cargado' : 'File loaded'}: ${pdfFileName}`
                    : lang === 'es'
                    ? 'Arrastra un PDF (hasta 15 MB) o haz clic para seleccionarlo'
                    : 'Drag a PDF (up to 15 MB) or click to choose a file'}
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', margin: '12px 0' }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--ink-600)' }}>
                  {L.samplesLabel}
                </span>
                {SAMPLE_PLIEGOS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="btn btn-outline"
                    style={{ fontSize: '0.78rem', padding: '6px 10px' }}
                    onClick={() => handleLoadSample(s)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <textarea
                className="textarea"
                rows={6}
                value={pliegoText}
                onChange={(e) => setPliegoText(e.target.value)}
                placeholder={L.pliegoTextPlaceholder}
              />

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.78rem', color: 'var(--ink-500)' }}>
                  {lang === 'es' ? 'Evaluando contra perfil:' : 'Evaluating against profile:'}{' '}
                  <strong>{companyProfile.companyName}</strong> ({companyProfile.maxContractSmllv} SMMLV ·{' '}
                  {lang === 'es' ? 'Liq' : 'Liq'} {companyProfile.liquidityIndex} ·{' '}
                  {lang === 'es' ? 'End' : 'Debt'} {companyProfile.indebtednessRatio}%)
                </span>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => runPliegoAnalysis()}
                  disabled={analyzing || extractingPdf || loadingPliego}
                >
                  <Sparkles size={15} /> {analyzing || loadingPliego ? L.analyzingBtn : L.runAnalysisBtn}
                </button>
              </div>
            </div>

            {ficha && fichaEvaluation && (
              <>
                <div className={`verdict-header ${fichaEvaluation.verdict}`}>
                  <div>
                    <div className="badges" style={{ marginBottom: 6 }}>
                      <span className={`badge badge-${fichaEvaluation.verdict}`} style={{ fontSize: '0.8rem', padding: '4px 10px' }}>
                        {fichaEvaluation.verdict === 'go' ? '🟢' : fichaEvaluation.verdict === 'review' ? '🟡' : '🔴'}{' '}
                        {fichaEvaluation.verdictLabel}
                      </span>
                      <span className="badge badge-match mono">
                        {fichaEvaluation.affinityScore}% {lang === 'es' ? 'afinidad' : 'fit'}
                      </span>
                      {sourceLoadedFrom && (
                        <span className="badge badge-source">
                          <FileText size={11} /> {L.sourceLoadedLabel} {sourceLoadedFrom}
                        </span>
                      )}
                      {analysisMode === 'ai' && (
                        <span className="badge badge-open">
                          {lang === 'es' ? 'Análisis Profundo' : 'Deep Analysis'}
                        </span>
                      )}
                    </div>
                    <h2 style={{ margin: 0, fontSize: '1.15rem' }}>{ficha.tenderTitle}</h2>
                    <div style={{ fontSize: '0.84rem', color: 'var(--ink-600)', marginTop: 3 }}>
                      {ficha.objeto.buyer} · {ficha.objeto.budgetDisplay}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-dark"
                      onClick={() => {
                        navigator.clipboard.writeText(
                          formatFichaForWhatsApp(ficha, fichaEvaluation, ficha.officialUrl, lang)
                        );
                        setCopiedWa(true);
                      }}
                    >
                      {copiedWa ? <Check size={14} /> : <Copy size={14} />}
                      {copiedWa ? L.copied : L.copyWhatsapp}
                    </button>
                    <button type="button" className="btn btn-primary" onClick={handleSaveFicha}>
                      <Bookmark size={14} /> {L.saveFichaBtn}
                    </button>
                  </div>
                </div>

                {fichaSavedMsg && <div className="success-banner">{L.savedFichaOk}</div>}

                {/* 4 BLOCKS GRID */}
                <div className="blocks-grid">
                  {/* Block 1: Objeto */}
                  <div className="block-card">
                    <h3 className="block-header">
                      <Building2 size={18} color="#0f766e" /> {L.block1Title}
                    </h3>
                    <p style={{ fontSize: '0.88rem', lineHeight: 1.5, margin: '0 0 10px' }}>
                      {ficha.objeto.summary}
                    </p>
                    <div className="kv-grid">
                      <div className="kv-box">
                        <div className="kv-label">{L.budget}</div>
                        <div className="kv-val mono">
                          {ficha.objeto.budgetDisplay}
                          {ficha.objeto.budgetSmllv > 0 ? ` (~${ficha.objeto.budgetSmllv} SMMLV)` : ''}
                        </div>
                      </div>
                      <div className="kv-box">
                        <div className="kv-label">{lang === 'es' ? 'Modalidad' : 'Modality'}</div>
                        <div className="kv-val">{ficha.objeto.modality}</div>
                      </div>
                      <div className="kv-box">
                        <div className="kv-label">{lang === 'es' ? 'Ubicación' : 'Location'}</div>
                        <div className="kv-val">{ficha.objeto.location}</div>
                      </div>
                      <div className="kv-box">
                        <div className="kv-label">{lang === 'es' ? 'Plazo' : 'Duration'}</div>
                        <div className="kv-val">{ficha.objeto.duration}</div>
                      </div>
                    </div>
                  </div>

                  {/* Block 2: Experiencia */}
                  <div className="block-card">
                    <h3 className="block-header">
                      <Award size={18} color="#c2410c" /> {L.block2Title}
                    </h3>
                    <p style={{ fontSize: '0.88rem', lineHeight: 1.5, margin: '0 0 10px' }}>
                      {ficha.experiencia.summary}
                    </p>
                    <div className="kv-grid">
                      <div className="kv-box">
                        <div className="kv-label">{lang === 'es' ? 'Contratos permitidos' : 'Allowed contracts'}</div>
                        <div className="kv-val">{ficha.experiencia.maxContractsAllowed}</div>
                      </div>
                      <div className="kv-box">
                        <div className="kv-label">{lang === 'es' ? 'Sumatoria mínima' : 'Min. total value'}</div>
                        <div className="kv-val mono">
                          {ficha.experiencia.minExperienceSmllv > 0
                            ? `${ficha.experiencia.minExperienceSmllv.toLocaleString('en-US')} SMMLV`
                            : lang === 'es'
                            ? 'Ver anexo'
                            : 'See annex'}
                        </div>
                      </div>
                    </div>
                    <div className="badges" style={{ marginTop: 8 }}>
                      <span className={`badge ${ficha.experiencia.allowsConsortium ? 'badge-go' : 'badge-review'}`}>
                        {ficha.experiencia.allowsConsortium
                          ? lang === 'es'
                            ? '✓ Consorcio / Unión Temporal admitido'
                            : '✓ Consortium / JV allowed'
                          : lang === 'es'
                          ? '⚠ Restricción a consorcio'
                          : '⚠ Consortium restricted'}
                      </span>
                      {ficha.experiencia.requiredUnspsc.map((c) => (
                        <span key={c} className="badge badge-source mono">
                          UNSPSC {c}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Block 3: Requisitos Económicos */}
                  <div className="block-card">
                    <h3 className="block-header">
                      <Wallet size={18} color="#1d4ed8" /> {L.block3Title}
                    </h3>
                    <p style={{ fontSize: '0.88rem', lineHeight: 1.5, margin: '0 0 10px' }}>
                      {ficha.economicos.summary}
                    </p>
                    <div className="kv-grid">
                      <div className="kv-box">
                        <div className="kv-label">
                          {lang === 'es' ? 'Liquidez / Endeudamiento' : 'Liquidity / Debt Ratio'}
                        </div>
                        <div className="kv-val mono">
                          {ficha.economicos.minLiquidity !== null ? `≥ ${ficha.economicos.minLiquidity}` : '—'} /{' '}
                          {ficha.economicos.maxIndebtednessPct !== null
                            ? `≤ ${ficha.economicos.maxIndebtednessPct}%`
                            : '—'}
                        </div>
                      </div>
                      <div className="kv-box">
                        <div className="kv-label">
                          {lang === 'es' ? 'Cobertura / Cap. Trabajo' : 'Coverage / Working Cap.'}
                        </div>
                        <div className="kv-val mono">
                          {ficha.economicos.minInterestCoverage !== null
                            ? `≥ ${ficha.economicos.minInterestCoverage}`
                            : '—'}{' '}
                          /{' '}
                          {ficha.economicos.minWorkingCapitalSmllv !== null
                            ? `≥ ${ficha.economicos.minWorkingCapitalSmllv} SMMLV`
                            : '—'}
                        </div>
                      </div>
                    </div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--ink-600)', marginTop: 8, lineHeight: 1.45 }}>
                      <strong>{lang === 'es' ? 'Póliza:' : 'Bid Bond:'}</strong> {ficha.economicos.bidBondRule}
                      <br />
                      <strong>{lang === 'es' ? 'Pago:' : 'Payment:'}</strong> {ficha.economicos.paymentForm}
                    </div>
                    {ficha.economicos.specialRequirements.length > 0 && (
                      <div className="badges" style={{ marginTop: 10 }}>
                        {ficha.economicos.specialRequirements.map((sr, i) => (
                          <span key={i} className="badge badge-review">
                            {sr}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Block 4: Plan de Adjudicación */}
                  <div className="block-card">
                    <h3 className="block-header">
                      <Scale size={18} color="#6d28d9" /> {L.block4Title}
                    </h3>
                    <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 8 }}>
                      {ficha.adjudicacion.evaluationMethod}
                    </div>
                    <ul className="brief-list" style={{ marginBottom: 10 }}>
                      {ficha.adjudicacion.scoringBreakdown.map((sc, idx) => (
                        <li key={idx}>{sc}</li>
                      ))}
                    </ul>
                    <div style={{ fontSize: '0.8rem', color: 'var(--ink-600)', lineHeight: 1.45 }}>
                      <strong>{lang === 'es' ? 'Desempate:' : 'Tie-breaker:'}</strong> {ficha.adjudicacion.tieBreakers}
                      {ficha.adjudicacion.scheduleHighlights.length > 0 && (
                        <>
                          <br />
                          <strong>{lang === 'es' ? 'Cronograma:' : 'Schedule:'}</strong>{' '}
                          {ficha.adjudicacion.scheduleHighlights.join(' · ')}
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* RUP COMPARISON TABLE */}
                <div className="panel-card" style={{ marginBottom: 18, overflowX: 'auto' }}>
                  <h3 style={{ margin: '0 0 12px', fontSize: '1rem' }}>
                    {L.rupTableTitle} ({companyProfile.companyName})
                  </h3>
                  <table className="rup-table">
                    <thead>
                      <tr>
                        <th>{lang === 'es' ? 'Criterio' : 'Criterion'}</th>
                        <th>{lang === 'es' ? 'Exige el Pliego' : 'Tender Requires'}</th>
                        <th>{lang === 'es' ? 'Tu Perfil RUP' : 'Your Profile'}</th>
                        <th>{lang === 'es' ? 'Estado' : 'Status'}</th>
                        <th>{lang === 'es' ? 'Observación' : 'Note'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fichaEvaluation.checks.map((row, idx) => (
                        <tr key={idx}>
                          <td><strong>{row.label}</strong></td>
                          <td className="mono">{row.requiredText}</td>
                          <td className="mono">{row.companyText}</td>
                          <td>
                            <span
                              className={`badge ${
                                row.status === 'pass'
                                  ? 'badge-go'
                                  : row.status === 'warn'
                                  ? 'badge-review'
                                  : 'badge-nogo'
                              }`}
                            >
                              {row.status === 'pass'
                                ? lang === 'es'
                                  ? '🟢 Cumple'
                                  : '🟢 Pass'
                                : row.status === 'warn'
                                ? lang === 'es'
                                  ? '🟡 Revisar'
                                  : '🟡 Review'
                                : lang === 'es'
                                ? '🔴 Riesgo'
                                : '🔴 Risk'}
                            </span>
                          </td>
                          <td>{row.note}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {/* Saved Fichas History */}
            <div className="panel-card">
              <h3 style={{ margin: '0 0 12px', fontSize: '1rem' }}>{L.savedFichasTitle}</h3>
              {savedFichas.length === 0 ? (
                <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--ink-500)' }}>
                  {user
                    ? 'Cuando guardes un análisis en 4 bloques aparecerá aquí para compartirlo rápido con socios o gerencia.'
                    : 'Inicia sesión con Google y guarda tus fichas para conservar tu historial.'}
                </p>
              ) : (
                <div style={{ display: 'grid', gap: 10 }}>
                  {savedFichas.map((sf) => (
                    <div
                      key={sf.id}
                      style={{
                        border: '1px solid var(--border)',
                        borderRadius: 10,
                        padding: 12,
                        background: 'var(--surface-subtle)',
                      }}
                    >
                      <div className="card-meta-top">
                        <div>
                          <strong>{sf.tenderTitle}</strong>
                          <div style={{ fontSize: '0.78rem', color: 'var(--ink-500)' }}>
                            {sf.buyer} · {sf.createdAt.slice(0, 10)}
                          </div>
                        </div>
                        <div className="badges">
                          <span className={`badge badge-${sf.verdict}`}>
                            {sf.verdict === 'go' ? '🟢' : sf.verdict === 'review' ? '🟡' : '🔴'} {sf.affinityScore}%
                          </span>
                          <button
                            type="button"
                            className="btn btn-outline"
                            style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                            onClick={() => navigator.clipboard.writeText(sf.whatsappText)}
                          >
                            <Copy size={12} /> WhatsApp
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger-soft"
                            style={{ padding: '4px 8px' }}
                            onClick={() => deleteDoc(doc(db, 'savedFichas', sf.id))}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* TAB 3: PERFIL RUP */}
        {tab === 'rup' && (
          <section>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
              <div>
                <h1 style={{ margin: '0 0 6px', fontSize: '1.4rem' }}>{L.rupTitle}</h1>
                <p style={{ margin: 0, color: 'var(--ink-600)', fontSize: '0.9rem' }}>{L.rupSub}</p>
              </div>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  setCompanyProfile({ ...DEFAULT_ATI_PROFILE, ownerId: user?.uid || '' });
                  setUnspscInput(DEFAULT_ATI_PROFILE.unspscCodes.join(', '));
                  setDeptsInput(DEFAULT_ATI_PROFILE.departments.join(', '));
                }}
              >
                <Sparkles size={14} /> {L.loadAtiBtn}
              </button>
            </div>

            {!hasSavedProfile && (
              <div className="alert-banner">
                <span>{L.rupGuestNote}</span>
              </div>
            )}
            {profileSavedNotice && <div className="success-banner">{L.rupSavedOk}</div>}

            <form className="panel-card" onSubmit={handleSaveRupProfile}>
              <div className="form-grid-2">
                <div className="field">
                  <label>{lang === 'es' ? 'Razón Social / Empresa' : 'Company Name'}</label>
                  <input
                    className="input"
                    required
                    maxLength={140}
                    value={companyProfile.companyName}
                    onChange={(e) => setCompanyProfile((p) => ({ ...p, companyName: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label>{lang === 'es' ? 'NIT / Identificación Tributaria' : 'Tax ID / NIT'}</label>
                  <input
                    className="input"
                    maxLength={40}
                    value={companyProfile.nit}
                    onChange={(e) => setCompanyProfile((p) => ({ ...p, nit: e.target.value }))}
                  />
                </div>
              </div>

              <div className="field">
                <label>
                  {lang === 'es'
                    ? 'Sectores Activos (puedes seleccionar varios)'
                    : 'Active Sectors (select multiple)'}{' '}
                  <span className="inline-tag public">
                    {companyProfile.sectors.length}{' '}
                    {lang === 'es' ? 'seleccionados' : 'selected'}
                  </span>
                </label>
                <div className="sector-pick-grid">
                  {BUSINESS_SECTORS.map((s) => {
                    const selected = companyProfile.sectors.includes(s);
                    const meta = SECTOR_META[s];
                    return (
                      <button
                        key={s}
                        type="button"
                        className={`sector-pick-card ${selected ? 'selected' : ''}`}
                        onClick={() => toggleProfileSector(s)}
                      >
                        <span className="sector-pick-icon" style={{ color: meta.color }}>
                          <SectorIcon sector={s} size={17} />
                        </span>
                        <span style={{ minWidth: 0, flex: 1 }}>
                          <span className="sector-pick-name">{sectorLabel(s, lang)}</span>
                          <span className="sector-pick-desc">{lang === 'es' ? meta.descEs : meta.descEn}</span>
                        </span>
                        {selected && <Check size={15} color="#0f766e" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="form-grid-2">
                <div className="field">
                  <label>
                    {lang === 'es'
                      ? 'Códigos UNSPSC en RUP (separados por coma)'
                      : 'UNSPSC / CPV Codes (comma separated)'}
                  </label>
                  <input
                    className="input mono"
                    value={unspscInput}
                    onChange={(e) => setUnspscInput(e.target.value)}
                    placeholder="7215, 8110, 4219, 5610"
                  />
                </div>
                <div className="field">
                  <label>
                    {lang === 'es'
                      ? 'Departamentos de Cobertura (separados por coma)'
                      : 'Regions / Departments (comma separated)'}
                  </label>
                  <input
                    className="input"
                    value={deptsInput}
                    onChange={(e) => setDeptsInput(e.target.value)}
                  />
                </div>
              </div>

              <h3 style={{ margin: '18px 0 10px', fontSize: '0.96rem', borderTop: '1px solid var(--border)', paddingTop: 14 }}>
                {lang === 'es'
                  ? 'Indicadores Financieros del RUP y Experiencia Acreditada'
                  : 'Financial Indicators & Accredited Experience'}
              </h3>

              <div className="form-grid-3">
                <div className="field">
                  <label>
                    {lang === 'es'
                      ? 'Mayor Experiencia Acreditada (SMMLV)'
                      : 'Largest Accredited Experience (SMMLV)'}
                  </label>
                  <input
                    className="input mono"
                    type="number"
                    min={0}
                    value={companyProfile.maxContractSmllv}
                    onChange={(e) =>
                      setCompanyProfile((p) => ({ ...p, maxContractSmllv: Number(e.target.value) }))
                    }
                  />
                </div>
                <div className="field">
                  <label>{lang === 'es' ? 'Años de Experiencia' : 'Years of Experience'}</label>
                  <input
                    className="input mono"
                    type="number"
                    min={0}
                    value={companyProfile.yearsExperience}
                    onChange={(e) =>
                      setCompanyProfile((p) => ({ ...p, yearsExperience: Number(e.target.value) }))
                    }
                  />
                </div>
                <div className="field">
                  <label>{lang === 'es' ? 'SMMLV de Referencia (COP)' : 'Reference SMMLV (COP)'}</label>
                  <input
                    className="input mono"
                    type="number"
                    min={500000}
                    value={companyProfile.smmlvCop}
                    onChange={(e) =>
                      setCompanyProfile((p) => ({ ...p, smmlvCop: Number(e.target.value) }))
                    }
                  />
                </div>
                <div className="field">
                  <label>
                    {lang === 'es' ? 'Índice de Liquidez (ej. 2.3)' : 'Liquidity Index (e.g. 2.3)'}
                  </label>
                  <input
                    className="input mono"
                    type="number"
                    step="0.1"
                    min={0}
                    value={companyProfile.liquidityIndex}
                    onChange={(e) =>
                      setCompanyProfile((p) => ({ ...p, liquidityIndex: Number(e.target.value) }))
                    }
                  />
                </div>
                <div className="field">
                  <label>
                    {lang === 'es' ? 'Nivel de Endeudamiento (% ej. 42)' : 'Debt Ratio (% e.g. 42)'}
                  </label>
                  <input
                    className="input mono"
                    type="number"
                    min={0}
                    max={100}
                    value={companyProfile.indebtednessRatio}
                    onChange={(e) =>
                      setCompanyProfile((p) => ({ ...p, indebtednessRatio: Number(e.target.value) }))
                    }
                  />
                </div>
                <div className="field">
                  <label>
                    {lang === 'es' ? 'Cobertura de Intereses (ej. 4.1)' : 'Interest Coverage (e.g. 4.1)'}
                  </label>
                  <input
                    className="input mono"
                    type="number"
                    step="0.1"
                    value={companyProfile.interestCoverage}
                    onChange={(e) =>
                      setCompanyProfile((p) => ({ ...p, interestCoverage: Number(e.target.value) }))
                    }
                  />
                </div>
              </div>

              <div className="form-grid-2">
                <div className="field">
                  <label>
                    {lang === 'es' ? 'Capital de Trabajo (SMMLV)' : 'Working Capital (SMMLV)'}
                  </label>
                  <input
                    className="input mono"
                    type="number"
                    value={companyProfile.workingCapitalSmllv}
                    onChange={(e) =>
                      setCompanyProfile((p) => ({ ...p, workingCapitalSmllv: Number(e.target.value) }))
                    }
                  />
                </div>
                <div className="field">
                  <label>
                    {lang === 'es' ? 'Certificaciones y Registros' : 'Certifications & Registrations'}
                  </label>
                  <div className="checkbox-row" style={{ marginTop: 10 }}>
                    <label>
                      <input
                        type="checkbox"
                        checked={companyProfile.hasRupActive}
                        onChange={(e) => setCompanyProfile((p) => ({ ...p, hasRupActive: e.target.checked }))}
                      />
                      {lang === 'es' ? 'RUP Vigente' : 'Active RUP'}
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={companyProfile.hasInvima}
                        onChange={(e) => setCompanyProfile((p) => ({ ...p, hasInvima: e.target.checked }))}
                      />
                      INVIMA
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={companyProfile.hasIso9001}
                        onChange={(e) => setCompanyProfile((p) => ({ ...p, hasIso9001: e.target.checked }))}
                      />
                      ISO 9001
                    </label>
                  </div>
                </div>
              </div>

              <button type="submit" className="btn btn-primary" disabled={savingProfile}>
                <ShieldCheck size={15} /> {L.saveRupBtn}
              </button>
            </form>
          </section>
        )}

        {/* TAB 4: ALERTAS */}
        {tab === 'watchlists' && (
          <section>
            <div style={{ marginBottom: 16 }}>
              <h1 style={{ margin: '0 0 6px', fontSize: '1.4rem' }}>{L.watchlistTitle}</h1>
              <p style={{ margin: 0, color: 'var(--ink-600)', fontSize: '0.9rem' }}>{L.watchlistDesc}</p>
            </div>
            <div className="two-col">
              <form className="panel-card" onSubmit={handleCreateWatchlist}>
                <h3 style={{ margin: '0 0 12px', fontSize: '1rem' }}>{L.newWatchlist}</h3>
                <div className="field">
                  <label>{L.wlName}</label>
                  <input
                    className="input"
                    required
                    maxLength={100}
                    value={wlName}
                    onChange={(e) => setWlName(e.target.value)}
                    placeholder="Ej. Obras y Salud SECOP II > $10k USD"
                  />
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label>{L.wlSector}</label>
                    <select
                      className="select"
                      value={wlSector}
                      onChange={(e) => setWlSector(e.target.value as 'ALL' | SectorCode)}
                    >
                      <option value="ALL">{L.allSectors}</option>
                      {BUSINESS_SECTORS.map((s) => (
                        <option key={s} value={s}>
                          {sectorLabel(s, lang)}
                        </option>
                      ))}
                      <option value="otros">{sectorLabel('otros', lang)}</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>{L.wlCountry}</label>
                    <select
                      className="select"
                      value={wlCountry}
                      onChange={(e) => setWlCountry(e.target.value as 'ALL' | CountryCode)}
                    >
                      <option value="ALL">{L.allCountries}</option>
                      <option value="CO">Colombia SECOP II</option>
                      <option value="UK">UK</option>
                      <option value="US">US Federal</option>
                      <option value="AU">Australia AusTender</option>
                    </select>
                  </div>
                </div>
                <div className="field">
                  <label>{L.wlKeywords}</label>
                  <input
                    className="input"
                    value={wlKeywords}
                    onChange={(e) => setWlKeywords(e.target.value)}
                    placeholder="hospital, obra, interventoría, mobiliario, 7215, 4219"
                  />
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label>{L.wlMinVal}</label>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      value={wlMinVal}
                      onChange={(e) => setWlMinVal(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>{L.wlFreq}</label>
                    <select
                      className="select"
                      value={wlFreq}
                      onChange={(e) => setWlFreq(e.target.value as AlertFrequency)}
                    >
                      <option value="daily">{L.daily}</option>
                      <option value="instant">{L.instant}</option>
                    </select>
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label>{L.wlChannel}</label>
                    <select
                      className="select"
                      value={wlChannel}
                      onChange={(e) => setWlChannel(e.target.value as AlertChannel)}
                    >
                      <option value="telegram">Telegram</option>
                      <option value="email">Correo</option>
                      <option value="webhook">Webhook</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>{L.wlDest}</label>
                    <input
                      className="input"
                      maxLength={200}
                      value={wlDest}
                      onChange={(e) => setWlDest(e.target.value)}
                      placeholder="@usuario o correo@empresa.com"
                    />
                  </div>
                </div>
                <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={savingWl}>
                  <Bell size={14} /> {L.saveWatchlistBtn}
                </button>
              </form>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {watchlists.length === 0 ? (
                  <div className="panel-card" style={{ textAlign: 'center', padding: 40, color: 'var(--ink-500)' }}>
                    {user
                      ? 'Crea tu primera regla a la izquierda para monitorear procesos automáticamente.'
                      : 'Al guardar iniciarás sesión con Google para mantener tus reglas activas.'}
                  </div>
                ) : (
                  watchlists.map((wl) => {
                    const count = tenders.filter((it) => matchesWatchlist(it, wl)).length;
                    return (
                      <div key={wl.id} className="panel-card">
                        <div className="card-meta-top">
                          <div>
                            <h3 style={{ margin: 0, fontSize: '1rem' }}>{wl.name}</h3>
                            <div style={{ fontSize: '0.78rem', color: 'var(--ink-500)', marginTop: 2 }}>
                              {wl.sector?.toUpperCase() || 'ALL'} · {wl.country} · {wl.channel.toUpperCase()} ({wl.destination || user?.email})
                            </div>
                          </div>
                          <span className="badge badge-match mono">{count} hoy</span>
                        </div>
                        <div className="badges" style={{ margin: '8px 0 12px' }}>
                          {wl.keywords.map((k, i) => (
                            <span key={i} className="badge badge-open">
                              {k}
                            </span>
                          ))}
                        </div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button type="button" className="btn btn-dark" onClick={() => handlePreviewDigest(wl)}>
                            <Sparkles size={13} /> {L.previewDigest}
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger-soft"
                            onClick={() => deleteDoc(doc(db, 'watchlists', wl.id))}
                          >
                            <Trash2 size={13} /> {L.deleteBtn}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </section>
        )}

        {/* TAB 5: PIPELINE & PRO */}
        {tab === 'pipeline' && (
          <section>
            <h1 style={{ margin: '0 0 12px', fontSize: '1.4rem' }}>{L.pipelineTitle}</h1>
            {savedTenders.length === 0 ? (
              <div className="panel-card" style={{ textAlign: 'center', padding: 36, color: 'var(--ink-500)', marginBottom: 24 }}>
                {L.pipelineEmpty}
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 12, marginBottom: 28 }}>
                {savedTenders.map((item) => (
                  <div key={item.id} className="panel-card">
                    <div className="card-meta-top">
                      <div className="badges">
                        <span className="badge badge-country">{item.country}</span>
                        <span className="badge badge-source">{item.sourceLabel}</span>
                        <span className="badge badge-open mono">{item.valueDisplay}</span>
                      </div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <select
                          className="select"
                          style={{ width: 165 }}
                          value={item.stage}
                          onChange={(e) => handleUpdateSaved(item, { stage: e.target.value as PipelineStage })}
                        >
                          <option value="watching">{L.stageWatching}</option>
                          <option value="qualifying">{L.stageQualifying}</option>
                          <option value="bidding">{L.stageBidding}</option>
                          <option value="submitted">{L.stageSubmitted}</option>
                        </select>
                        <button
                          type="button"
                          className="btn btn-danger-soft"
                          onClick={() => deleteDoc(doc(db, 'savedTenders', item.id))}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                    <h3 style={{ margin: '6px 0 4px', fontSize: '1rem' }}>{item.tenderTitle}</h3>
                    <div style={{ fontSize: '0.82rem', color: 'var(--ink-600)', marginBottom: 10 }}>{item.buyer}</div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <textarea
                        className="textarea"
                        rows={2}
                        style={{ flex: 1, minWidth: 240 }}
                        maxLength={1500}
                        value={noteDrafts[item.id] ?? item.notes}
                        onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        placeholder={L.notesPlaceholder}
                      />
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() =>
                          handleUpdateSaved(item, { notes: (noteDrafts[item.id] ?? item.notes).slice(0, 1500) })
                        }
                      >
                        <Check size={14} /> {L.saveNotes}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 22 }}>
              <h2 style={{ margin: '0 0 6px', fontSize: '1.25rem' }}>{L.proTitle}</h2>
              <p style={{ margin: '0 0 14px', color: 'var(--ink-600)', fontSize: '0.9rem' }}>{L.proSub}</p>

              <div className="pricing-grid" style={{ marginBottom: 18 }}>
                <div className="pricing-card">
                  <span className="badge badge-country">Radar Gratis</span>
                  <div className="price-num">$0 <span>/mes</span></div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--ink-600)' }}>
                    Consulta manual SECOP II/UK/US, 1 alerta y vista previa de ficha.
                  </div>
                </div>
                <div className="pricing-card featured">
                  <span className="badge badge-match">Pro Licitador</span>
                  <div className="price-num">$49 <span>/mes</span></div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--ink-600)' }}>
                    Alertas ilimitadas por sector/UNSPSC + Analizador PDF 4 Bloques + Semáforo RUP.
                  </div>
                </div>
                <div className="pricing-card">
                  <span className="badge badge-source">Plan Agencia</span>
                  <div className="price-num">$99 <span>/mes</span></div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--ink-600)' }}>
                    Hasta 5 usuarios, conectores a medida y reportes diarios automáticos.
                  </div>
                </div>
              </div>

              <div className="two-col">
                <form className="panel-card" onSubmit={handleSubmitProRequest}>
                  {proSuccess && <div className="success-banner">{L.proSavedOk}</div>}
                  <div className="field">
                    <label>Empresa</label>
                    <input
                      className="input"
                      required
                      maxLength={120}
                      value={proCompany}
                      onChange={(e) => setProCompany(e.target.value)}
                      placeholder="ATI Internacional"
                    />
                  </div>
                  <div className="form-grid-2">
                    <div className="field">
                      <label>Correo</label>
                      <input
                        className="input"
                        type="email"
                        required
                        maxLength={160}
                        value={proEmail}
                        onChange={(e) => setProEmail(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label>Telegram / WhatsApp</label>
                      <input
                        className="input"
                        maxLength={80}
                        value={proTelegram}
                        onChange={(e) => setProTelegram(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="form-grid-2">
                    <div className="field">
                      <label>Sector</label>
                      <input
                        className="input"
                        required
                        maxLength={120}
                        value={proSector}
                        onChange={(e) => setProSector(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label>Plan</label>
                      <select
                        className="select"
                        value={proPlan}
                        onChange={(e) => setProPlan(e.target.value as 'pro' | 'agency')}
                      >
                        <option value="pro">Pro ($49/mes)</option>
                        <option value="agency">Agencia ($99/mes)</option>
                      </select>
                    </div>
                  </div>
                  <div className="field">
                    <label>Portales objetivo</label>
                    <input
                      className="input"
                      required
                      maxLength={160}
                      value={proMarkets}
                      onChange={(e) => setProMarkets(e.target.value)}
                    />
                  </div>
                  <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={submittingPro}>
                    <Zap size={14} /> {L.submitProBtn}
                  </button>
                </form>

                <div className="panel-card">
                  <h3 style={{ margin: '0 0 10px', fontSize: '1rem' }}>Solicitudes Registradas</h3>
                  {proRequests.length === 0 ? (
                    <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--ink-500)' }}>
                      Envía tu solicitud para activar alertas automáticas personalizadas.
                    </p>
                  ) : (
                    proRequests.map((r) => (
                      <div key={r.id} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 10, marginBottom: 8 }}>
                        <div className="card-meta-top">
                          <strong>{r.companyName}</strong>
                          <span className="badge badge-match">{r.plan.toUpperCase()} · {r.status}</span>
                        </div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--ink-600)' }}>{r.sector}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </section>
        )}
          </>
        )}
      </main>

      {digestText !== null && (
        <div className="modal-backdrop" onClick={() => setDigestText(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="card-meta-top" style={{ marginBottom: 10 }}>
              <h3 style={{ margin: 0, fontSize: '1rem' }}>
                {L.digestModalTitle}: {digestTitle}
              </h3>
              <button type="button" className="btn btn-outline" onClick={() => setDigestText(null)}>
                {L.close}
              </button>
            </div>
            <pre className="digest-pre mono">{digestText}</pre>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  navigator.clipboard.writeText(digestText);
                  setCopiedDigest(true);
                }}
              >
                {copiedDigest ? <Check size={14} /> : <Copy size={14} />}
                {copiedDigest ? L.copied : L.copyWhatsapp}
              </button>
            </div>
          </div>
        </div>
      )}
      <WelcomeLocaleModal
        open={showLocaleModal}
        isFirstVisit={isFirstLocaleVisit}
        initialCountry={isFirstLocaleVisit ? browserLocaleDefaults.country : countryFilter}
        initialLang={lang}
        countryCounts={countryCounts}
        onConfirm={handleConfirmLocale}
        onClose={() => setShowLocaleModal(false)}
      />
    </div>
  );
}
