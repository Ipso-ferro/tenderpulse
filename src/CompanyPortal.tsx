import React, { useState } from 'react';
import {
  Building2,
  Check,
  Globe,
  Lock,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  BUSINESS_SECTORS,
  type CompanyProfile,
  type LangCode,
  type PublicCompanyCandidate,
  type SectorCode,
} from './types';
import { SECTOR_META, sectorLabel } from './rupEvaluator';

interface CompanyPortalProps {
  lang: LangCode;
  initialProfile: CompanyProfile | null;
  saving: boolean;
  onSaveProfile: (profile: CompanyProfile) => Promise<boolean>;
  onCancel?: () => void;
  renderSectorIcon: (sector: SectorCode, size?: number) => React.ReactNode;
}

const QUICK_EXAMPLES = [
  'ATI INTERNACIONAL',
  'AUDIFARMA',
  'CONSTRUCTORA CONCONCRETO',
];

function formatCopCompact(n: number): string {
  if (!n || n <= 0) return '$0 COP';
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B COP`;
  if (n >= 1_000_000) return `$${Math.round(n / 1_000_000).toLocaleString('es-CO')}M COP`;
  return `$${Math.round(n).toLocaleString('es-CO')} COP`;
}

export default function CompanyPortal({
  lang,
  initialProfile,
  saving,
  onSaveProfile,
  onCancel,
  renderSectorIcon,
}: CompanyPortalProps) {
  const isEs = lang === 'es';

  // AI / Open-data lookup state
  const [lookupQuery, setLookupQuery] = useState(initialProfile?.companyName || '');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [candidates, setCandidates] = useState<PublicCompanyCandidate[]>([]);
  const [selectedCandidate, setSelectedCandidate] = useState<PublicCompanyCandidate | null>(null);

  // Public fields (auto-filled by finder, editable)
  const [companyName, setCompanyName] = useState(initialProfile?.companyName || '');
  const [nit, setNit] = useState(initialProfile?.nit || '');
  const [sectors, setSectors] = useState<SectorCode[]>(
    initialProfile?.sectors?.length ? initialProfile.sectors : []
  );
  const [unspscInput, setUnspscInput] = useState(
    initialProfile?.unspscCodes?.join(', ') || ''
  );
  const [deptsInput, setDeptsInput] = useState(
    initialProfile?.departments?.join(', ') || ''
  );

  // Private fields (empty by default unless editing existing saved profile!)
  const [smmlvCop, setSmmlvCop] = useState(String(initialProfile?.smmlvCop || 1423500));
  const [maxContractSmllv, setMaxContractSmllv] = useState(
    initialProfile ? String(initialProfile.maxContractSmllv) : ''
  );
  const [yearsExperience, setYearsExperience] = useState(
    initialProfile ? String(initialProfile.yearsExperience) : ''
  );
  const [liquidityIndex, setLiquidityIndex] = useState(
    initialProfile ? String(initialProfile.liquidityIndex) : ''
  );
  const [indebtednessRatio, setIndebtednessRatio] = useState(
    initialProfile ? String(initialProfile.indebtednessRatio) : ''
  );
  const [interestCoverage, setInterestCoverage] = useState(
    initialProfile ? String(initialProfile.interestCoverage) : ''
  );
  const [workingCapitalSmllv, setWorkingCapitalSmllv] = useState(
    initialProfile ? String(initialProfile.workingCapitalSmllv) : ''
  );
  const [hasRupActive, setHasRupActive] = useState(initialProfile?.hasRupActive ?? true);
  const [hasInvima, setHasInvima] = useState(initialProfile?.hasInvima ?? false);
  const [hasIso9001, setHasIso9001] = useState(initialProfile?.hasIso9001 ?? false);

  const [formError, setFormError] = useState('');

  function applyCandidate(c: PublicCompanyCandidate) {
    setSelectedCandidate(c);
    setCompanyName(c.companyName);
    setNit(c.nit);
    if (c.detectedSectors.length > 0) {
      setSectors(Array.from(new Set(c.detectedSectors)).slice(0, 10));
    }
    if (c.unspscCodes.length > 0) {
      setUnspscInput(c.unspscCodes.slice(0, 15).join(', '));
    }
    if (c.departments.length > 0) {
      setDeptsInput(c.departments.slice(0, 15).join(', '));
    }
  }

  async function runLookup(overrideQ?: string) {
    const q = (overrideQ !== undefined ? overrideQ : lookupQuery).trim();
    if (q.length < 3) {
      setLookupError(
        isEs
          ? 'Escribe al menos 3 caracteres del nombre o NIT de la empresa.'
          : 'Enter at least 3 characters of the company name or tax ID.'
      );
      return;
    }
    setLookupError('');
    setLookingUp(true);
    setCandidates([]);
    setSelectedCandidate(null);
    try {
      const res = await fetch(`/api/company-lookup?q=${encodeURIComponent(q)}&lang=${lang}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error buscando datos públicos');
      const list = Array.isArray(data.matches) ? (data.matches as PublicCompanyCandidate[]) : [];
      setCandidates(list);
      if (list.length > 0) {
        applyCandidate(list[0]);
      } else {
        setLookupError(
          isEs
            ? 'No encontramos coincidencias exactas en el registro público rápido. Puedes completar los campos públicos manualmente abajo.'
            : 'No exact public matches found. You can complete the public fields manually below.'
        );
      }
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Lookup failed');
    } finally {
      setLookingUp(false);
    }
  }

  function toggleSector(s: SectorCode) {
    setSectors((prev) =>
      prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s].slice(0, 10)
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');

    if (!companyName.trim() || !nit.trim()) {
      setFormError(
        isEs
          ? 'Completa Razón Social y NIT en la sección pública.'
          : 'Please complete Company Name and Tax ID.'
      );
      return;
    }
    if (sectors.length === 0) {
      setFormError(
        isEs
          ? 'Selecciona al menos 1 sector activo en el que tu empresa licita.'
          : 'Select at least 1 active sector.'
      );
      return;
    }
    if (
      liquidityIndex === '' ||
      indebtednessRatio === '' ||
      interestCoverage === '' ||
      workingCapitalSmllv === '' ||
      maxContractSmllv === '' ||
      yearsExperience === ''
    ) {
      setFormError(
        isEs
          ? 'Completa todos los indicadores privados del RUP para desbloquear el buscador y evaluar cada licitación.'
          : 'Please fill in all private financial indicators to unlock tender search.'
      );
      return;
    }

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

    const payload: CompanyProfile = {
      ownerId: initialProfile?.ownerId || '',
      companyName: companyName.trim().slice(0, 140),
      nit: nit.trim().slice(0, 40),
      sectors: sectors.slice(0, 12),
      unspscCodes,
      departments,
      smmlvCop: Math.min(10_000_000, Math.max(500_000, Number(smmlvCop) || 1423500)),
      maxContractSmllv: Math.min(10_000_000, Math.max(0, Number(maxContractSmllv) || 0)),
      yearsExperience: Math.min(150, Math.max(0, Number(yearsExperience) || 0)),
      liquidityIndex: Math.min(1000, Math.max(0, Number(liquidityIndex) || 0)),
      indebtednessRatio: Math.min(100, Math.max(0, Number(indebtednessRatio) || 0)),
      interestCoverage: Math.min(10000, Math.max(-100, Number(interestCoverage) || 0)),
      workingCapitalSmllv: Math.min(10_000_000, Math.max(-1_000_000, Number(workingCapitalSmllv) || 0)),
      hasInvima,
      hasIso9001,
      hasRupActive,
      updatedAt: new Date().toISOString(),
    };

    await onSaveProfile(payload);
  }

  return (
    <div className="onboarding-wrap">
      <div className="onboarding-hero">
        <div className="badges" style={{ marginBottom: 8 }}>
          <span className="badge badge-match">
            <Building2 size={12} /> {isEs ? 'Portal para Empresas' : 'Company Portal'}
          </span>
          <span className="badge badge-open">
            <Sparkles size={12} /> {isEs ? 'Autocompletado de Datos Públicos' : 'Public Data Auto-Fill'}
          </span>
          <span className="badge badge-country">
            <Lock size={12} /> {isEs ? 'Indicadores RUP Privados' : 'Private RUP Vault'}
          </span>
        </div>
        <h1 style={{ margin: '0 0 8px', fontSize: '1.65rem', letterSpacing: '-0.02em' }}>
          {isEs
            ? 'Configura tu empresa antes de buscar licitaciones'
            : 'Set up your company profile before searching tenders'}
        </h1>
        <p style={{ margin: 0, color: 'var(--ink-600)', fontSize: '0.94rem', maxWidth: 820, lineHeight: 1.55 }}>
          {isEs
            ? 'Usa el buscador inteligente para traer automáticamente la información pública de tu empresa en registros abiertos (SECOP II). Luego ingresa tus indicadores privados del RUP para activar el filtro personalizado y el semáforo de compatibilidad.'
            : 'Use the smart finder to pull public company records automatically, then add your private financial indicators to unlock personalized tender search and qualification checks.'}
        </p>
      </div>

      {/* SECTION A: PUBLIC DATA FINDER */}
      <section className="panel-card" style={{ marginBottom: 18 }}>
        <div className="card-meta-top" style={{ marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Globe size={18} color="#0369a1" />
            <h2 style={{ margin: 0, fontSize: '1.08rem' }}>
              {isEs
                ? 'Paso 1 · Buscador con IA de Datos Públicos (SECOP II)'
                : 'Step 1 · AI Public Company Record Finder'}
            </h2>
          </div>
          <span className="visibility-pill public">
            <Globe size={11} /> {isEs ? 'Información Pública' : 'Public Data'}
          </span>
        </div>

        <p style={{ margin: '0 0 12px', fontSize: '0.84rem', color: 'var(--ink-600)' }}>
          {isEs
            ? 'Escribe el nombre o NIT de tu empresa. Consultamos únicamente registros públicos abiertos (razón social, códigos UNSPSC, contratos adjudicados y cobertura) — nunca extraemos datos personales de representantes.'
            : 'Enter your company name or tax ID. Only open public corporate records are queried.'}
        </p>

        <div className="filter-row" style={{ marginBottom: 10 }}>
          <div className="search-wrap">
            <Search size={15} className="search-icon" />
            <input
              className="input"
              type="text"
              value={lookupQuery}
              onChange={(e) => setLookupQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  runLookup();
                }
              }}
              placeholder={isEs ? 'Ej. ATI INTERNACIONAL o 830008196' : 'e.g. ATI INTERNACIONAL or 830008196'}
            />
          </div>
          <button
            type="button"
            className="btn btn-dark"
            onClick={() => runLookup()}
            disabled={lookingUp}
          >
            <Sparkles size={14} />{' '}
            {lookingUp
              ? isEs
                ? 'Buscando en registros...'
                : 'Searching...'
              : isEs
              ? 'Buscar Datos Públicos'
              : 'Find Public Data'}
          </button>
        </div>

        <div className="pill-group" style={{ marginBottom: lookupError || candidates.length ? 12 : 0 }}>
          <span style={{ fontSize: '0.74rem', color: 'var(--ink-500)', alignSelf: 'center' }}>
            {isEs ? 'Probar:' : 'Try:'}
          </span>
          {QUICK_EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              className="filter-pill"
              onClick={() => {
                setLookupQuery(ex);
                runLookup(ex);
              }}
            >
              {ex}
            </button>
          ))}
        </div>

        {lookupError && <div className="alert-banner" style={{ marginBottom: 8 }}>{lookupError}</div>}

        {candidates.length > 1 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            {candidates.map((c) => {
              const active = selectedCandidate?.nit === c.nit && selectedCandidate?.companyName === c.companyName;
              return (
                <button
                  key={`${c.nit}-${c.companyName}`}
                  type="button"
                  className={`candidate-chip ${active ? 'active' : ''}`}
                  onClick={() => applyCandidate(c)}
                >
                  <strong>{c.companyName}</strong>
                  <span className="mono">NIT {c.nit || 'N/D'}</span>
                </button>
              );
            })}
          </div>
        )}

        {selectedCandidate && (
          <div className="public-summary-card">
            <div className="badges" style={{ marginBottom: 6 }}>
              <span className="badge badge-go">
                <Check size={11} /> {isEs ? 'Datos públicos cargados' : 'Public data loaded'}
              </span>
              {selectedCandidate.isMipyme === true && (
                <span className="badge badge-match">MiPyME</span>
              )}
              {selectedCandidate.publicContractsCount > 0 && (
                <span className="badge badge-source mono">
                  {selectedCandidate.publicContractsCount} {isEs ? 'contratos SECOP II' : 'SECOP II contracts'}
                </span>
              )}
              {selectedCandidate.maxPublicContractSmllv > 0 && (
                <span className="badge badge-open mono">
                  {isEs ? 'Mayor contrato:' : 'Largest:'} {formatCopCompact(selectedCandidate.maxPublicContractCop)} (~
                  {selectedCandidate.maxPublicContractSmllv.toLocaleString('en-US')} SMMLV)
                </span>
              )}
            </div>
            <p style={{ margin: '0 0 8px', fontSize: '0.86rem', lineHeight: 1.5, color: 'var(--ink-800)' }}>
              {selectedCandidate.aiPublicSummary}
            </p>
            {selectedCandidate.recentContracts.length > 0 && (
              <div className="recent-contracts-list">
                {selectedCandidate.recentContracts.slice(0, 3).map((rc, i) => (
                  <div key={i} className="recent-contract-item">
                    <strong>{rc.buyer}</strong> ·{' '}
                    <span className="mono">{formatCopCompact(rc.valueCop)} ({rc.valueSmllv} SMMLV)</span>
                    {rc.unspsc ? ` · UNSPSC ${rc.unspsc}` : ''}
                    {rc.date ? ` · ${rc.date}` : ''}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* FORM: PUBLIC EDITABLE + PRIVATE MANDATORY */}
      <form onSubmit={handleSubmit}>
        {formError && (
          <div className="error-banner" role="alert">
            {formError}
          </div>
        )}

        {/* Editable Public Fields */}
        <section className="panel-card" style={{ marginBottom: 18 }}>
          <div className="card-meta-top" style={{ marginBottom: 12 }}>
            <h3 style={{ margin: 0, fontSize: '1rem', display: 'flex', alignItems: 'center', gap: 7 }}>
              <Building2 size={17} color="#0369a1" />
              {isEs ? 'Datos Públicos de la Empresa (Verificables)' : 'Public Company Profile'}
            </h3>
            <span className="visibility-pill public">
              <Globe size={11} /> {isEs ? 'Dato Público' : 'Public'}
            </span>
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label>
                {isEs ? 'Razón Social / Empresa *' : 'Company Name *'}{' '}
                <span className="inline-tag public">{isEs ? 'Público' : 'Public'}</span>
              </label>
              <input
                className="input"
                required
                maxLength={140}
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Ej. ATI INTERNACIONAL S.A.S."
              />
            </div>
            <div className="field">
              <label>
                {isEs ? 'NIT / Identificación Fiscal *' : 'Tax ID / NIT *'}{' '}
                <span className="inline-tag public">{isEs ? 'Público' : 'Public'}</span>
              </label>
              <input
                className="input mono"
                required
                maxLength={40}
                value={nit}
                onChange={(e) => setNit(e.target.value)}
                placeholder="830.008.196-2"
              />
            </div>
          </div>

          <div className="field">
            <label>
              {isEs
                ? 'Sectores Activos (puedes seleccionar varios) *'
                : 'Active Sectors (select multiple) *'}{' '}
              <span className="inline-tag public">{isEs ? `${sectors.length} seleccionados` : `${sectors.length} selected`}</span>
            </label>
            <div className="sector-pick-grid">
              {BUSINESS_SECTORS.map((s) => {
                const selected = sectors.includes(s);
                const meta = SECTOR_META[s];
                return (
                  <button
                    key={s}
                    type="button"
                    className={`sector-pick-card ${selected ? 'selected' : ''}`}
                    onClick={() => toggleSector(s)}
                  >
                    <span className="sector-pick-icon" style={{ color: meta.color }}>
                      {renderSectorIcon(s, 17)}
                    </span>
                    <span style={{ minWidth: 0, flex: 1 }}>
                      <span className="sector-pick-name">{sectorLabel(s, lang)}</span>
                      <span className="sector-pick-desc">{isEs ? meta.descEs : meta.descEn}</span>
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
                {isEs ? 'Códigos UNSPSC (separados por coma)' : 'UNSPSC / CPV Codes (comma separated)'}{' '}
                <span className="inline-tag public">{isEs ? 'Público' : 'Public'}</span>
              </label>
              <input
                className="input mono"
                value={unspscInput}
                onChange={(e) => setUnspscInput(e.target.value)}
                placeholder="8011, 7215, 4219, 5610, 8111"
              />
            </div>
            <div className="field">
              <label>
                {isEs ? 'Departamentos de Cobertura (separados por coma)' : 'Regions / Departments'}{' '}
                <span className="inline-tag public">{isEs ? 'Público' : 'Public'}</span>
              </label>
              <input
                className="input"
                value={deptsInput}
                onChange={(e) => setDeptsInput(e.target.value)}
                placeholder="Bogotá D.C., Antioquia, Valle del Cauca"
              />
            </div>
          </div>
        </section>

        {/* Private Mandatory RUP Fields */}
        <section className="panel-card private-section" style={{ marginBottom: 18 }}>
          <div className="card-meta-top" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: 0, fontSize: '1rem', display: 'flex', alignItems: 'center', gap: 7 }}>
              <Lock size={17} color="#7c2d12" />
              {isEs
                ? 'Paso 2 · Información Privada del RUP y Capacidad Interna'
                : 'Step 2 · Private Financial & Qualification Data'}
            </h3>
            <span className="visibility-pill private">
              <Lock size={11} /> {isEs ? '100% Privado' : '100% Private'}
            </span>
          </div>

          <div className="privacy-callout">
            <ShieldCheck size={20} color="#0f766e" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>
                {isEs
                  ? 'Esta información es estrictamente privada y confidencial'
                  : 'This information is strictly private and confidential'}
              </strong>
              <p style={{ margin: '4px 0 0', fontSize: '0.82rem', lineHeight: 1.45 }}>
                {isEs
                  ? 'Los indicadores financieros del RUP, el tope real de experiencia y las certificaciones internas NO aparecen en registros públicos. Se guardan únicamente bajo tu cuenta empresarial autenticada, nunca son visibles para otras empresas ni terceros, y solo se usan para calcular tu semáforo de calificación.'
                  : 'Internal financial ratios, real experience ceilings, and certifications are not publicly available. They are stored solely inside your authenticated account, never visible to other companies, and used exclusively to score tender eligibility for you.'}
              </p>
            </div>
          </div>

          <div className="form-grid-3">
            <div className="field">
              <label>
                {isEs ? 'Índice de Liquidez RUP *' : 'Liquidity Index *'}{' '}
                <span className="inline-tag private">{isEs ? 'Privado' : 'Private'}</span>
              </label>
              <input
                className="input mono"
                type="number"
                step="0.01"
                min={0}
                max={1000}
                required
                value={liquidityIndex}
                onChange={(e) => setLiquidityIndex(e.target.value)}
                placeholder="Ej. 2.3"
              />
            </div>

            <div className="field">
              <label>
                {isEs ? 'Nivel de Endeudamiento (%) *' : 'Debt Ratio (%) *'}{' '}
                <span className="inline-tag private">{isEs ? 'Privado' : 'Private'}</span>
              </label>
              <input
                className="input mono"
                type="number"
                step="0.1"
                min={0}
                max={100}
                required
                value={indebtednessRatio}
                onChange={(e) => setIndebtednessRatio(e.target.value)}
                placeholder="Ej. 42"
              />
            </div>

            <div className="field">
              <label>
                {isEs ? 'Razón de Cobertura de Intereses *' : 'Interest Coverage *'}{' '}
                <span className="inline-tag private">{isEs ? 'Privado' : 'Private'}</span>
              </label>
              <input
                className="input mono"
                type="number"
                step="0.1"
                min={-100}
                max={10000}
                required
                value={interestCoverage}
                onChange={(e) => setInterestCoverage(e.target.value)}
                placeholder="Ej. 4.1"
              />
            </div>

            <div className="field">
              <label>
                {isEs ? 'Capital de Trabajo (SMMLV) *' : 'Working Capital (SMMLV) *'}{' '}
                <span className="inline-tag private">{isEs ? 'Privado' : 'Private'}</span>
              </label>
              <input
                className="input mono"
                type="number"
                step="1"
                min={-1000000}
                max={10000000}
                required
                value={workingCapitalSmllv}
                onChange={(e) => setWorkingCapitalSmllv(e.target.value)}
                placeholder="Ej. 480"
              />
            </div>

            <div className="field">
              <label>
                {isEs ? 'Experiencia Total Acreditada (SMMLV) *' : 'Accredited Experience (SMMLV) *'}{' '}
                <span className="inline-tag private">{isEs ? 'Privado' : 'Private'}</span>
              </label>
              <input
                className="input mono"
                type="number"
                step="1"
                min={0}
                max={10000000}
                required
                value={maxContractSmllv}
                onChange={(e) => setMaxContractSmllv(e.target.value)}
                placeholder="Ej. 1630"
              />
              {selectedCandidate && selectedCandidate.maxPublicContractSmllv > 0 && (
                <button
                  type="button"
                  className="helper-chip"
                  onClick={() => setMaxContractSmllv(String(Math.round(selectedCandidate.maxPublicContractSmllv)))}
                >
                  {isEs
                    ? `Usar mayor contrato público (~${Math.round(selectedCandidate.maxPublicContractSmllv).toLocaleString('en-US')} SMMLV)`
                    : `Use largest public contract (~${Math.round(selectedCandidate.maxPublicContractSmllv)} SMMLV)`}
                </button>
              )}
            </div>

            <div className="field">
              <label>
                {isEs ? 'Años de Experiencia *' : 'Years of Experience *'}{' '}
                <span className="inline-tag private">{isEs ? 'Privado' : 'Private'}</span>
              </label>
              <input
                className="input mono"
                type="number"
                step="1"
                min={0}
                max={150}
                required
                value={yearsExperience}
                onChange={(e) => setYearsExperience(e.target.value)}
                placeholder="Ej. 15"
              />
              {selectedCandidate && selectedCandidate.estimatedYears && (
                <button
                  type="button"
                  className="helper-chip"
                  onClick={() => setYearsExperience(String(selectedCandidate.estimatedYears))}
                >
                  {isEs
                    ? `Usar antigüedad detectada (${selectedCandidate.estimatedYears} años)`
                    : `Use detected age (${selectedCandidate.estimatedYears} yrs)`}
                </button>
              )}
            </div>
          </div>

          <div className="form-grid-2" style={{ alignItems: 'end' }}>
            <div className="field">
              <label>{isEs ? 'SMMLV de Referencia (COP)' : 'Reference SMMLV (COP)'}</label>
              <input
                className="input mono"
                type="number"
                min={500000}
                max={10000000}
                value={smmlvCop}
                onChange={(e) => setSmmlvCop(e.target.value)}
              />
            </div>
            <div className="field">
              <label>
                {isEs ? 'Certificaciones y Registros' : 'Certifications & Registrations'}{' '}
                <span className="inline-tag private">{isEs ? 'Privado' : 'Private'}</span>
              </label>
              <div className="checkbox-row" style={{ margin: '6px 0 0' }}>
                <label>
                  <input type="checkbox" checked={hasRupActive} onChange={(e) => setHasRupActive(e.target.checked)} />
                  RUP Vigente
                </label>
                <label>
                  <input type="checkbox" checked={hasInvima} onChange={(e) => setHasInvima(e.target.checked)} />
                  INVIMA
                </label>
                <label>
                  <input type="checkbox" checked={hasIso9001} onChange={(e) => setHasIso9001(e.target.checked)} />
                  ISO 9001
                </label>
              </div>
            </div>
          </div>
        </section>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.8rem', color: 'var(--ink-500)' }}>
            {isEs
              ? 'Al guardar iniciarás sesión con Google para proteger tus datos privados en tu cuenta.'
              : 'Saving prompts Google Sign-In to protect your private data under your account.'}
          </span>
          <div style={{ display: 'flex', gap: 10 }}>
            {onCancel && (
              <button type="button" className="btn btn-outline" onClick={onCancel}>
                {isEs ? 'Cancelar' : 'Cancel'}
              </button>
            )}
            <button type="submit" className="btn btn-primary" disabled={saving} style={{ padding: '11px 20px', fontSize: '0.92rem' }}>
              <Lock size={15} />{' '}
              {saving
                ? isEs
                  ? 'Guardando...'
                  : 'Saving...'
                : isEs
                ? 'Guardar Perfil Privado y Activar Buscador'
                : 'Save Private Profile & Unlock Search'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
