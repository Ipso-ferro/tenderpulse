export type FormCountry = 'CO' | 'US' | 'UK' | 'AU';

interface Bi {
  es: string;
  en: string;
}

export interface CountryFormConfig {
  code: FormCountry;
  name: Bi;
  currency: string;
  /** approx. local currency -> COP, used to store amounts in the shared SMMLV-equivalent scale */
  fxToCop: number;
  /** true when amounts are typed in SMMLV; otherwise in thousands of local currency */
  smmlvMode: boolean;
  hasPublicFinder: boolean;
  registry: string;
  nameLabel: Bi;
  namePlaceholder: string;
  taxIdLabel: Bi;
  taxIdPlaceholder: string;
  regionLabel: Bi;
  regionPlaceholder: string;
  codesLabel: Bi;
  codesPlaceholder: string;
  finderTitle: Bi;
  finderHint: Bi;
  finderPlaceholder: Bi;
  examples: string[];
  privateTitle: Bi;
  privateNote: Bi;
  liquidityLabel: Bi;
  debtLabel: Bi;
  coverageLabel: Bi;
  workingCapitalLabel: Bi;
  experienceLabel: Bi;
  yearsLabel: Bi;
  certs: { rup: Bi; sector: Bi; iso: Bi };
}

export const FORM_COUNTRIES: FormCountry[] = ['CO', 'US', 'UK', 'AU'];

export const COUNTRY_FORMS: Record<FormCountry, CountryFormConfig> = {
  CO: {
    code: 'CO',
    name: { es: 'Colombia', en: 'Colombia' },
    currency: 'COP',
    fxToCop: 1,
    smmlvMode: true,
    hasPublicFinder: true,
    registry: 'SECOP II',
    nameLabel: { es: 'Razón Social / Empresa *', en: 'Company Name *' },
    namePlaceholder: 'Ej. ATI INTERNACIONAL S.A.S.',
    taxIdLabel: { es: 'NIT *', en: 'NIT (Tax ID) *' },
    taxIdPlaceholder: '830.008.196-2',
    regionLabel: { es: 'Departamentos de Cobertura (separados por coma)', en: 'Departments covered (comma separated)' },
    regionPlaceholder: 'Bogotá D.C., Antioquia, Valle del Cauca',
    codesLabel: { es: 'Códigos UNSPSC (separados por coma)', en: 'UNSPSC codes (comma separated)' },
    codesPlaceholder: '8011, 7215, 4219, 5610, 8111',
    finderTitle: {
      es: 'Paso 1 · Buscador con IA de Datos Públicos (SECOP II)',
      en: 'Step 1 · AI Public Record Finder (SECOP II)',
    },
    finderHint: {
      es: 'Escribe el nombre o NIT de tu empresa. Consultamos únicamente registros públicos abiertos (razón social, códigos UNSPSC, contratos adjudicados y cobertura) — nunca extraemos datos personales de representantes.',
      en: 'Enter your company name or NIT. Only open public records are queried (legal name, UNSPSC codes, awarded contracts, coverage).',
    },
    finderPlaceholder: { es: 'Ej. ATI INTERNACIONAL o 830008196', en: 'e.g. ATI INTERNACIONAL or 830008196' },
    examples: ['ATI INTERNACIONAL', 'AUDIFARMA', 'CONSTRUCTORA CONCONCRETO'],
    privateTitle: {
      es: 'Paso 2 · Información Privada del RUP y Capacidad Interna',
      en: 'Step 2 · Private RUP & Capacity Data',
    },
    privateNote: {
      es: 'Los indicadores financieros del RUP, el tope real de experiencia y las certificaciones internas NO aparecen en registros públicos. Se guardan únicamente bajo tu cuenta, nunca son visibles para otras empresas ni terceros, y solo se usan para calcular tu semáforo de calificación.',
      en: 'RUP financial ratios, real experience ceilings and internal certifications are not public. They are stored only under your account, never visible to others, and used only to score eligibility.',
    },
    liquidityLabel: { es: 'Índice de Liquidez RUP *', en: 'Liquidity Index (RUP) *' },
    debtLabel: { es: 'Nivel de Endeudamiento (%) *', en: 'Debt Ratio (%) *' },
    coverageLabel: { es: 'Razón de Cobertura de Intereses *', en: 'Interest Coverage *' },
    workingCapitalLabel: { es: 'Capital de Trabajo (SMMLV) *', en: 'Working Capital (SMMLV) *' },
    experienceLabel: { es: 'Experiencia Total Acreditada (SMMLV) *', en: 'Accredited Experience (SMMLV) *' },
    yearsLabel: { es: 'Años de Experiencia *', en: 'Years of Experience *' },
    certs: {
      rup: { es: 'RUP Vigente', en: 'Active RUP' },
      sector: { es: 'INVIMA', en: 'INVIMA' },
      iso: { es: 'ISO 9001', en: 'ISO 9001' },
    },
  },
  US: {
    code: 'US',
    name: { es: 'Estados Unidos', en: 'United States' },
    currency: 'USD',
    fxToCop: 4000,
    smmlvMode: false,
    hasPublicFinder: false,
    registry: 'SAM.gov',
    nameLabel: { es: 'Nombre legal de la empresa *', en: 'Legal business name *' },
    namePlaceholder: 'e.g. Acme Federal Services LLC',
    taxIdLabel: { es: 'EIN o UEI (SAM.gov) *', en: 'EIN or UEI (SAM.gov) *' },
    taxIdPlaceholder: '12-3456789 / UEI J6H4FB3N5YK7',
    regionLabel: { es: 'Estados de cobertura (separados por coma)', en: 'States served (comma separated)' },
    regionPlaceholder: 'Texas, Florida, California',
    codesLabel: { es: 'Códigos NAICS / PSC (separados por coma)', en: 'NAICS / PSC codes (comma separated)' },
    codesPlaceholder: '541330, 236220, 561210',
    finderTitle: { es: 'Paso 1 · Datos públicos de la empresa', en: 'Step 1 · Public company data' },
    finderHint: {
      es: 'Tu registro público en SAM.gov (UEI, códigos NAICS, tamaño SBA) es verificable. Complétalo aquí; no consultamos datos personales.',
      en: 'Your SAM.gov registration (UEI, NAICS codes, SBA size) is public. Enter it below; we never query personal data.',
    },
    finderPlaceholder: { es: '', en: '' },
    examples: [],
    privateTitle: { es: 'Paso 2 · Capacidad financiera privada', en: 'Step 2 · Private financial capacity' },
    privateNote: {
      es: 'Tus estados financieros, past performance y límites de bonding son confidenciales. Se guardan solo bajo tu cuenta y se usan únicamente para evaluar tu elegibilidad.',
      en: 'Your financial statements, past performance and bonding capacity are confidential. They are stored only under your account and used solely to score eligibility.',
    },
    liquidityLabel: { es: 'Current Ratio (activo / pasivo corriente) *', en: 'Current Ratio *' },
    debtLabel: { es: 'Deuda total / Activos (%) *', en: 'Total Debt / Assets (%) *' },
    coverageLabel: { es: 'Interest Coverage (EBIT / intereses) *', en: 'Interest Coverage (EBIT / interest) *' },
    workingCapitalLabel: { es: 'Capital de trabajo (miles de USD) *', en: 'Working capital (USD thousands) *' },
    experienceLabel: { es: 'Contrato federal más grande ejecutado (miles de USD) *', en: 'Largest past-performance contract (USD thousands) *' },
    yearsLabel: { es: 'Años en operación *', en: 'Years in business *' },
    certs: {
      rup: { es: 'Registro activo en SAM.gov', en: 'Active SAM.gov registration' },
      sector: { es: 'Pequeña empresa SBA / 8(a)', en: 'SBA small business / 8(a)' },
      iso: { es: 'ISO 9001', en: 'ISO 9001' },
    },
  },
  UK: {
    code: 'UK',
    name: { es: 'Reino Unido', en: 'United Kingdom' },
    currency: 'GBP',
    fxToCop: 5100,
    smmlvMode: false,
    hasPublicFinder: false,
    registry: 'Companies House',
    nameLabel: { es: 'Nombre registrado de la empresa *', en: 'Registered company name *' },
    namePlaceholder: 'e.g. Northbridge Facilities Ltd',
    taxIdLabel: { es: 'Número de Companies House *', en: 'Companies House number *' },
    taxIdPlaceholder: '01234567',
    regionLabel: { es: 'Regiones de cobertura (separadas por coma)', en: 'Regions covered (comma separated)' },
    regionPlaceholder: 'London, North West, Scotland',
    codesLabel: { es: 'Códigos CPV (separados por coma)', en: 'CPV codes (comma separated)' },
    codesPlaceholder: '45000000, 72000000, 79000000',
    finderTitle: { es: 'Paso 1 · Datos públicos de la empresa', en: 'Step 1 · Public company data' },
    finderHint: {
      es: 'Tu ficha en Companies House (número, actividad SIC) es pública. Complétala aquí; no consultamos datos personales de directores.',
      en: 'Your Companies House record (number, SIC activity) is public. Enter it below; we never query directors’ personal data.',
    },
    finderPlaceholder: { es: '', en: '' },
    examples: [],
    privateTitle: { es: 'Paso 2 · Capacidad financiera privada', en: 'Step 2 · Private financial capacity' },
    privateNote: {
      es: 'Tu facturación, ratios de las cuentas y referencias de contratos son confidenciales. Se guardan solo bajo tu cuenta y se usan únicamente para evaluar tu elegibilidad.',
      en: 'Your turnover, accounts ratios and contract references are confidential. They are stored only under your account and used solely to score eligibility.',
    },
    liquidityLabel: { es: 'Current Ratio (liquidez corriente) *', en: 'Current Ratio *' },
    debtLabel: { es: 'Gearing / Deuda sobre capital (%) *', en: 'Gearing (debt to capital, %) *' },
    coverageLabel: { es: 'Cobertura de intereses *', en: 'Interest cover *' },
    workingCapitalLabel: { es: 'Capital de trabajo (miles de GBP) *', en: 'Working capital (GBP thousands) *' },
    experienceLabel: { es: 'Mayor contrato público ejecutado (miles de GBP) *', en: 'Largest public contract delivered (GBP thousands) *' },
    yearsLabel: { es: 'Años de actividad *', en: 'Years trading *' },
    certs: {
      rup: { es: 'Cyber Essentials vigente', en: 'Cyber Essentials certified' },
      sector: { es: 'Registro MHRA / CQC', en: 'MHRA / CQC registered' },
      iso: { es: 'ISO 9001', en: 'ISO 9001' },
    },
  },
  AU: {
    code: 'AU',
    name: { es: 'Australia', en: 'Australia' },
    currency: 'AUD',
    fxToCop: 2600,
    smmlvMode: false,
    hasPublicFinder: false,
    registry: 'ABN Lookup',
    nameLabel: { es: 'Nombre comercial / entidad *', en: 'Entity / trading name *' },
    namePlaceholder: 'e.g. Southern Cross Projects Pty Ltd',
    taxIdLabel: { es: 'ABN (Australian Business Number) *', en: 'ABN (Australian Business Number) *' },
    taxIdPlaceholder: '51 824 753 556',
    regionLabel: { es: 'Estados / territorios de cobertura (separados por coma)', en: 'States / territories served (comma separated)' },
    regionPlaceholder: 'NSW, VIC, QLD, ACT',
    codesLabel: { es: 'Códigos UNSPSC (separados por coma)', en: 'UNSPSC codes (comma separated)' },
    codesPlaceholder: '8011, 7215, 4311, 8111',
    finderTitle: { es: 'Paso 1 · Datos públicos de la empresa', en: 'Step 1 · Public company data' },
    finderHint: {
      es: 'Tu ABN y razón social son públicos en ABN Lookup. Complétalos aquí; no consultamos datos personales.',
      en: 'Your ABN and entity name are public on ABN Lookup. Enter them below; we never query personal data.',
    },
    finderPlaceholder: { es: '', en: '' },
    examples: [],
    privateTitle: { es: 'Paso 2 · Capacidad financiera privada', en: 'Step 2 · Private financial capacity' },
    privateNote: {
      es: 'Tus estados financieros, referencias de contratos y cobertura de seguros son confidenciales. Se guardan solo bajo tu cuenta y se usan únicamente para evaluar tu elegibilidad.',
      en: 'Your financial statements, contract references and insurance cover are confidential. They are stored only under your account and used solely to score eligibility.',
    },
    liquidityLabel: { es: 'Current Ratio (liquidez corriente) *', en: 'Current Ratio *' },
    debtLabel: { es: 'Deuda sobre activos (%) *', en: 'Debt to assets (%) *' },
    coverageLabel: { es: 'Cobertura de intereses *', en: 'Interest cover *' },
    workingCapitalLabel: { es: 'Capital de trabajo (miles de AUD) *', en: 'Working capital (AUD thousands) *' },
    experienceLabel: { es: 'Mayor contrato gubernamental ejecutado (miles de AUD) *', en: 'Largest government contract delivered (AUD thousands) *' },
    yearsLabel: { es: 'Años de actividad *', en: 'Years trading *' },
    certs: {
      rup: { es: 'ABN activo y registrado en GST', en: 'Active ABN & GST registered' },
      sector: { es: 'Registro TGA', en: 'TGA registered' },
      iso: { es: 'ISO 9001', en: 'ISO 9001' },
    },
  },
};

export const REF_SMMLV_COP = 1423500;

/** local thousands -> stored SMMLV-equivalent */
export function toStoredUnits(cfg: CountryFormConfig, input: number): number {
  if (cfg.smmlvMode) return input;
  return Math.round((input * 1000 * cfg.fxToCop) / REF_SMMLV_COP);
}
/** stored SMMLV-equivalent -> local thousands */
export function fromStoredUnits(cfg: CountryFormConfig, stored: number): number {
  if (cfg.smmlvMode) return stored;
  return Math.round(((stored * REF_SMMLV_COP) / (1000 * cfg.fxToCop)) * 10) / 10;
}
