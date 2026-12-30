export type TenderSource = 'uk-fts' | 'uk-cf' | 'us-grants' | 'co-secop' | 'au-austender';
export type CountryCode = 'UK' | 'US' | 'CO' | 'AU';
export type LangCode = 'en' | 'es';
export type SectorCode =
  | 'construccion'
  | 'salud'
  | 'suministros'
  | 'consultoria'
  | 'tecnologia'
  | 'logistica'
  | 'energia'
  | 'educacion'
  | 'seguridad'
  | 'alimentos'
  | 'otros';
export type UrgencyLevel = 'critical' | 'soon' | 'open' | 'unspecified';

export const BUSINESS_SECTORS: SectorCode[] = [
  'construccion',
  'salud',
  'suministros',
  'consultoria',
  'tecnologia',
  'logistica',
  'energia',
  'educacion',
  'seguridad',
  'alimentos',
];

export interface Tender {
  tenderId: string;
  rawProcessId?: string;
  rawNoticeId?: string;
  opportunityId?: string;
  source: TenderSource;
  sourceLabel: string;
  country: CountryCode;
  language: LangCode;
  sector: SectorCode;
  unspscOrCpv: string;
  modality: string;
  contractType: string;
  department: string;
  city: string;
  durationText: string;
  interestedProviders: number;
  submittedBids: number;
  lowCompetition: boolean;
  valueSmllvApprox: number;
  title: string;
  buyer: string;
  category: string;
  description: string;
  valueAmount: number;
  valueCurrency: string;
  valueUsdApprox: number;
  publishedAt: string;
  deadlineAt: string;
  officialUrl: string;
  status: string;
  summaryBullets: string[];
  riskFlags: string[];
  urgency: UrgencyLevel;
  syncedAt: string;
}

export interface PublicCompanyContractSample {
  buyer: string;
  valueCop: number;
  valueSmllv: number;
  unspsc: string;
  date: string;
  objectSummary: string;
}

export interface PublicCompanyCandidate {
  companyName: string;
  nit: string;
  isMipyme: boolean | null;
  companyType: string;
  website: string;
  departments: string[];
  unspscCodes: string[];
  detectedSectors: SectorCode[];
  publicContractsCount: number;
  totalPublicValueCop: number;
  maxPublicContractCop: number;
  maxPublicContractSmllv: number;
  estimatedYears: number | null;
  recentContracts: PublicCompanyContractSample[];
  aiPublicSummary: string;
}

export interface CompanyProfile {
  ownerId: string;
  companyName: string;
  nit: string;
  sectors: SectorCode[];
  unspscCodes: string[];
  departments: string[];
  smmlvCop: number;
  maxContractSmllv: number;
  yearsExperience: number;
  liquidityIndex: number;
  indebtednessRatio: number;
  interestCoverage: number;
  workingCapitalSmllv: number;
  hasInvima: boolean;
  hasIso9001: boolean;
  hasRupActive: boolean;
  updatedAt: string;
}

export interface PliegoExtractedRequirements {
  sector: SectorCode;
  minExperienceSmllv: number;
  minLiquidity: number | null;
  maxIndebtednessPct: number | null;
  minInterestCoverage: number | null;
  minWorkingCapitalSmllv: number | null;
  requiredUnspsc: string[];
  requiresInvima: boolean;
  requiresSiteVisit: boolean;
  requiresIso9001: boolean;
  allowsConsortium: boolean;
}

export interface PliegoFicha {
  tenderTitle: string;
  officialUrl: string;
  objeto: {
    summary: string;
    buyer: string;
    modality: string;
    location: string;
    duration: string;
    budgetDisplay: string;
    budgetSmllv: number;
    deliverables: string[];
  };
  experiencia: {
    summary: string;
    maxContractsAllowed: string;
    minExperienceSmllv: number;
    requiredUnspsc: string[];
    specificRule: string;
    allowsConsortium: boolean;
  };
  economicos: {
    summary: string;
    minLiquidity: number | null;
    maxIndebtednessPct: number | null;
    minInterestCoverage: number | null;
    minWorkingCapitalSmllv: number | null;
    bidBondRule: string;
    paymentForm: string;
    specialRequirements: string[];
  };
  adjudicacion: {
    evaluationMethod: string;
    scoringBreakdown: string[];
    tieBreakers: string;
    scheduleHighlights: string[];
  };
  extractedRequirements: PliegoExtractedRequirements;
}

export type RupVerdict = 'go' | 'review' | 'nogo';

export interface SavedFicha {
  id: string;
  ownerId: string;
  tenderTitle: string;
  buyer: string;
  sector: SectorCode;
  verdict: RupVerdict;
  affinityScore: number;
  objetoSummary: string;
  experienciaSummary: string;
  economicosSummary: string;
  adjudicacionSummary: string;
  whatsappText: string;
  officialUrl: string;
  createdAt: string;
}

export type AlertChannel = 'email' | 'telegram' | 'webhook';
export type AlertFrequency = 'instant' | 'daily';

export interface Watchlist {
  id: string;
  ownerId: string;
  name: string;
  sector: 'ALL' | SectorCode;
  keywords: string[];
  country: 'ALL' | CountryCode;
  language: 'ALL' | LangCode;
  minValueUsd: number;
  channel: AlertChannel;
  destination: string;
  frequency: AlertFrequency;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type PipelineStage = 'watching' | 'qualifying' | 'bidding' | 'submitted';

export interface SavedTender {
  id: string;
  ownerId: string;
  tenderId: string;
  tenderTitle: string;
  buyer: string;
  country: CountryCode;
  sourceLabel: string;
  deadlineAt: string;
  valueDisplay: string;
  officialUrl: string;
  stage: PipelineStage;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProRequest {
  id: string;
  ownerId: string;
  companyName: string;
  contactEmail: string;
  telegramHandle: string;
  sector: string;
  targetMarkets: string;
  plan: 'pro' | 'agency';
  status: 'pending' | 'contacted' | 'active';
  createdAt: string;
}
