import type { CompanyProfile, LangCode, PliegoExtractedRequirements, PliegoFicha, RupVerdict, SectorCode } from './types';

export type CheckStatus = 'pass' | 'warn' | 'fail';

export interface RupCheckRow {
  label: string;
  requiredText: string;
  companyText: string;
  status: CheckStatus;
  note: string;
}

export interface RupEvaluation {
  verdict: RupVerdict;
  verdictLabel: string;
  affinityScore: number;
  checks: RupCheckRow[];
}

export const SECTOR_META: Record<SectorCode, { es: string; en: string; descEs: string; descEn: string; color: string }> = {
  construccion: { es: 'Construcción', en: 'Construction', descEs: 'Obra · Interventoría', descEn: 'Civil Works', color: '#c2410c' },
  salud: { es: 'Salud', en: 'Healthcare', descEs: 'Hospitales · INVIMA', descEn: 'Medical · Pharma', color: '#047857' },
  suministros: { es: 'Suministros', en: 'Supplies', descEs: 'Dotación · Mobiliario', descEn: 'Equipment · Goods', color: '#6d28d9' },
  consultoria: { es: 'Consultoría y Gestión', en: 'Consulting', descEs: 'Auditoría · Estudios', descEn: 'Audit · Advisory', color: '#0369a1' },
  tecnologia: { es: 'Tecnología y Software', en: 'Tech & Software', descEs: 'TI · Nube · Ciber', descEn: 'IT · Cloud · Cyber', color: '#4338ca' },
  logistica: { es: 'Logística y Transporte', en: 'Logistics', descEs: 'Operación · Eventos', descEn: 'Fleet · Events', color: '#b45309' },
  energia: { es: 'Energía y Ambiente', en: 'Energy & Env', descEs: 'Solar · Acueducto', descEn: 'Power · Water', color: '#0f766e' },
  educacion: { es: 'Educación y Cultura', en: 'Education', descEs: 'Formación · Colegios', descEn: 'Training · Schools', color: '#a21caf' },
  seguridad: { es: 'Seguridad y Vigilancia', en: 'Security', descEs: 'Vigilancia · CCTV', descEn: 'Guards · Systems', color: '#334155' },
  alimentos: { es: 'Alimentos y Aseo', en: 'Food & Cleaning', descEs: 'PAE · Cafetería · Aseo', descEn: 'Catering · Facility', color: '#be123c' },
  otros: { es: 'Otros', en: 'Other', descEs: 'Servicios generales', descEn: 'General services', color: '#475569' },
};

export function sectorLabel(sector: SectorCode, lang: LangCode): string {
  const m = SECTOR_META[sector] || SECTOR_META.otros;
  return lang === 'es' ? m.es : m.en;
}

export function evaluateAgainstRup(
  req: PliegoExtractedRequirements,
  profile: CompanyProfile,
  lang: LangCode
): RupEvaluation {
  const isEs = lang === 'es';
  const checks: RupCheckRow[] = [];
  let score = 100;
  let hardFails = 0;
  let warns = 0;

  // 1. Sector match
  const sectorMatch = profile.sectors.includes(req.sector) || req.sector === 'otros';
  if (!sectorMatch) {
    score -= 22;
    warns += 1;
  }
  checks.push({
    label: isEs ? 'Sector / Rubro' : 'Sector / Line',
    requiredText: sectorLabel(req.sector, lang),
    companyText: profile.sectors.map((s) => sectorLabel(s, lang)).slice(0, 4).join(', ') || '—',
    status: sectorMatch ? 'pass' : 'warn',
    note: sectorMatch
      ? isEs
        ? 'Alineado con tus sectores activos'
        : 'Matches active sectors'
      : isEs
      ? 'Fuera de tus sectores seleccionados'
      : 'Outside selected sectors',
  });

  // 2. UNSPSC code match (first 4 digits = class)
  if (req.requiredUnspsc.length > 0) {
    const cleanProfileCodes = profile.unspscCodes.map((c) => c.replace(/[^0-9]/g, '').slice(0, 4)).filter(Boolean);
    const matchingCodes = req.requiredUnspsc.filter((code) => {
      const prefix = code.replace(/[^0-9]/g, '').slice(0, 4);
      return prefix && cleanProfileCodes.some((pc) => prefix.startsWith(pc) || pc.startsWith(prefix.slice(0, 2)));
    });
    const exactMatch = matchingCodes.length > 0;
    if (!exactMatch) {
      score -= 18;
      warns += 1;
    }
    checks.push({
      label: 'UNSPSC / RUP',
      requiredText: req.requiredUnspsc.slice(0, 4).join(', '),
      companyText: profile.unspscCodes.slice(0, 5).join(', ') || '—',
      status: exactMatch ? 'pass' : 'warn',
      note: exactMatch
        ? isEs
          ? `Coincidencia en ${matchingCodes.slice(0, 2).join(', ')}`
          : `Matched ${matchingCodes.slice(0, 2).join(', ')}`
        : isEs
        ? 'Agregar código al RUP o ir en consorcio'
        : 'Verify code registration or partner',
    });
  }

  // 3. Experiencia (SMMLV)
  if (req.minExperienceSmllv > 0) {
    const ratio = profile.maxContractSmllv / req.minExperienceSmllv;
    let status: CheckStatus = 'pass';
    let note = isEs ? 'Capacidad acreditada suficiente' : 'Meets experience ceiling';
    if (ratio < 0.7 && !req.allowsConsortium) {
      status = 'fail';
      score -= 32;
      hardFails += 1;
      note = isEs ? 'Déficit crítico y no admite consorcio' : 'Shortfall without consortium option';
    } else if (ratio < 1) {
      status = 'warn';
      score -= 15;
      warns += 1;
      note = req.allowsConsortium
        ? isEs
          ? 'Requiere consorcio / unión temporal para sumar SMMLV'
          : 'Consider consortium to combine experience'
        : isEs
        ? 'Por debajo del umbral — revisar sumatoria'
        : 'Below threshold — verify contract aggregation';
    }
    checks.push({
      label: isEs ? 'Experiencia (SMMLV)' : 'Experience (SMMLV)',
      requiredText: `≥ ${Math.round(req.minExperienceSmllv).toLocaleString('en-US')} SMMLV`,
      companyText: `${Math.round(profile.maxContractSmllv).toLocaleString('en-US')} SMMLV`,
      status,
      note,
    });
  }

  // 4. Índice de liquidez
  if (req.minLiquidity !== null) {
    const ok = profile.liquidityIndex >= req.minLiquidity;
    if (!ok) {
      if (req.allowsConsortium) {
        warns += 1;
        score -= 14;
      } else {
        hardFails += 1;
        score -= 28;
      }
    }
    checks.push({
      label: isEs ? 'Índice de Liquidez' : 'Liquidity Index',
      requiredText: `≥ ${req.minLiquidity}`,
      companyText: `${profile.liquidityIndex}`,
      status: ok ? 'pass' : req.allowsConsortium ? 'warn' : 'fail',
      note: ok
        ? isEs
          ? 'Cumple indicador financiero'
          : 'Passes financial check'
        : req.allowsConsortium
        ? isEs
          ? 'Bajo el mínimo — evaluar consorcio'
          : 'Below min — evaluate JV'
        : isEs
        ? 'Descalificante individual'
        : 'Standalone disqualifier',
    });
  }

  // 5. Nivel de endeudamiento
  if (req.maxIndebtednessPct !== null) {
    const ok = profile.indebtednessRatio <= req.maxIndebtednessPct;
    if (!ok) {
      if (req.allowsConsortium) {
        warns += 1;
        score -= 14;
      } else {
        hardFails += 1;
        score -= 28;
      }
    }
    checks.push({
      label: isEs ? 'Nivel Endeudamiento' : 'Debt Ratio',
      requiredText: `≤ ${req.maxIndebtednessPct}%`,
      companyText: `${profile.indebtednessRatio}%`,
      status: ok ? 'pass' : req.allowsConsortium ? 'warn' : 'fail',
      note: ok
        ? isEs
          ? 'Cumple tope de endeudamiento'
          : 'Within debt ceiling'
        : req.allowsConsortium
        ? isEs
          ? 'Sobre el límite — revisar con socio'
          : 'Above limit — consider partner'
        : isEs
        ? 'Excede límite habilitante'
        : 'Exceeds max allowed',
    });
  }

  // 6. Cobertura de intereses
  if (req.minInterestCoverage !== null) {
    const ok = profile.interestCoverage >= req.minInterestCoverage;
    if (!ok) {
      warns += 1;
      score -= 10;
    }
    checks.push({
      label: isEs ? 'Cobertura de Intereses' : 'Interest Coverage',
      requiredText: `≥ ${req.minInterestCoverage}`,
      companyText: `${profile.interestCoverage}`,
      status: ok ? 'pass' : 'warn',
      note: ok
        ? isEs
          ? 'Cumple razón financiera'
          : 'Meets coverage threshold'
        : isEs
        ? 'Por debajo del requerido'
        : 'Below required ratio',
    });
  }

  // 7. Capital de trabajo
  if (req.minWorkingCapitalSmllv !== null && req.minWorkingCapitalSmllv > 0) {
    const ok = profile.workingCapitalSmllv >= req.minWorkingCapitalSmllv;
    if (!ok) {
      warns += 1;
      score -= 12;
    }
    checks.push({
      label: isEs ? 'Capital de Trabajo' : 'Working Capital',
      requiredText: `≥ ${Math.round(req.minWorkingCapitalSmllv).toLocaleString('en-US')} SMMLV`,
      companyText: `${Math.round(profile.workingCapitalSmllv).toLocaleString('en-US')} SMMLV`,
      status: ok ? 'pass' : 'warn',
      note: ok
        ? isEs
          ? 'Capital suficiente'
          : 'Sufficient working capital'
        : isEs
        ? 'Revisar respaldo financiero'
        : 'Verify working capital backing',
    });
  }

  // 8. Special certifications
  if (req.requiresInvima) {
    if (!profile.hasInvima) {
      hardFails += 1;
      score -= 25;
    }
    checks.push({
      label: 'Registro INVIMA',
      requiredText: isEs ? 'Exigido' : 'Required',
      companyText: profile.hasInvima ? (isEs ? 'Sí cuenta' : 'Active') : isEs ? 'No registrado' : 'Missing',
      status: profile.hasInvima ? 'pass' : 'fail',
      note: profile.hasInvima
        ? isEs
          ? 'Habilitado para ofertar en salud'
          : 'Cleared for health notices'
        : isEs
        ? 'Requiere distribuidor con registro INVIMA'
        : 'Requires authorized INVIMA holder',
    });
  }

  if (req.requiresIso9001) {
    if (!profile.hasIso9001) {
      warns += 1;
      score -= 8;
    }
    checks.push({
      label: 'ISO 9001 / Calidad',
      requiredText: isEs ? 'Mencionado / Puntaje' : 'Noted / Scoring',
      companyText: profile.hasIso9001 ? (isEs ? 'Vigente' : 'Certified') : isEs ? 'Sin registro' : 'Missing',
      status: profile.hasIso9001 ? 'pass' : 'warn',
      note: profile.hasIso9001
        ? isEs
          ? 'Suma puntos técnicos o cumple requisito'
          : 'Adds scoring/compliance advantage'
        : isEs
        ? 'Podría perder puntos de calidad'
        : 'May lose quality scoring points',
    });
  }

  if (req.requiresSiteVisit) {
    checks.push({
      label: isEs ? 'Visita Técnica / Obra' : 'Site Visit',
      requiredText: isEs ? 'Mencionada' : 'Mentioned',
      companyText: isEs ? 'Agendar' : 'Schedule',
      status: 'warn',
      note: isEs ? 'Confirmar si es obligatoria para no ser rechazado' : 'Confirm mandatory attendance date',
    });
  }

  const affinityScore = Math.max(5, Math.min(100, Math.round(score)));
  let verdict: RupVerdict = 'go';
  let verdictLabel = isEs ? 'Califica Directo' : 'Go — Qualified';
  if (hardFails > 0) {
    verdict = 'nogo';
    verdictLabel = isEs ? 'Riesgo de Rechazo' : 'No-Go Risk';
  } else if (warns > 0) {
    verdict = 'review';
    verdictLabel = isEs ? 'Revisar / Consorcio' : 'Review / Consortium';
  }

  return { verdict, verdictLabel, affinityScore, checks };
}

export function formatFichaForWhatsApp(
  ficha: PliegoFicha,
  evalRes: RupEvaluation,
  officialUrl: string,
  lang: LangCode
): string {
  const icon = evalRes.verdict === 'go' ? '🟢' : evalRes.verdict === 'review' ? '🟡' : '🔴';
  if (lang === 'en') {
    return [
      `${icon} *TenderPulse Brief — ${evalRes.verdictLabel} (${evalRes.affinityScore}% fit)*`,
      `*${ficha.tenderTitle}*`,
      `Buyer: ${ficha.objeto.buyer}`,
      `Budget: ${ficha.objeto.budgetDisplay}${ficha.objeto.budgetSmllv > 0 ? ` (~${ficha.objeto.budgetSmllv} SMMLV)` : ''}`,
      '',
      `1️⃣ *OBJECT:* ${ficha.objeto.summary}`,
      `   Duration: ${ficha.objeto.duration} · Modality: ${ficha.objeto.modality}`,
      '',
      `2️⃣ *EXPERIENCE:* ${ficha.experiencia.maxContractsAllowed}${ficha.experiencia.minExperienceSmllv > 0 ? ` · ${ficha.experiencia.minExperienceSmllv} SMMLV` : ''}`,
      `   Consortium allowed: ${ficha.experiencia.allowsConsortium ? 'Yes' : 'No'}`,
      '',
      `3️⃣ *FINANCIALS:* ${ficha.economicos.summary}`,
      `   Bond: ${ficha.economicos.bidBondRule}`,
      '',
      `4️⃣ *AWARD PLAN:* ${ficha.adjudicacion.evaluationMethod}`,
      ficha.adjudicacion.scoringBreakdown[0] ? `   Criteria: ${ficha.adjudicacion.scoringBreakdown[0]}` : '',
      officialUrl ? `\nPortal: ${officialUrl}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [
    `${icon} *Ficha Licitación — ${evalRes.verdictLabel} (${evalRes.affinityScore}% afinidad)*`,
    `*${ficha.tenderTitle}*`,
    `Entidad: ${ficha.objeto.buyer}`,
    `Presupuesto: ${ficha.objeto.budgetDisplay}${ficha.objeto.budgetSmllv > 0 ? ` (~${ficha.objeto.budgetSmllv} SMMLV)` : ''}`,
    '',
    `1️⃣ *OBJETO:* ${ficha.objeto.summary}`,
    `   Plazo: ${ficha.objeto.duration} · Modalidad: ${ficha.objeto.modality}`,
    '',
    `2️⃣ *EXPERIENCIA:* ${ficha.experiencia.maxContractsAllowed}${ficha.experiencia.minExperienceSmllv > 0 ? ` · ≥ ${ficha.experiencia.minExperienceSmllv} SMMLV` : ''}`,
    `   Consorcio/UT: ${ficha.experiencia.allowsConsortium ? 'Sí admite' : 'Revisar restricción'}`,
    '',
    `3️⃣ *ECONÓMICOS:* ${ficha.economicos.summary}`,
    `   Póliza seriedad: ${ficha.economicos.bidBondRule}`,
    '',
    `4️⃣ *ADJUDICACIÓN:* ${ficha.adjudicacion.evaluationMethod}`,
    ficha.adjudicacion.scoringBreakdown[0] ? `   Criterios: ${ficha.adjudicacion.scoringBreakdown[0]}` : '',
    officialUrl ? `\n🔗 Proceso: ${officialUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
