import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { extractText } from 'unpdf';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfigPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'));

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);
const FIREBASE_ISSUER = `https://securetoken.google.com/${firebaseConfig.projectId}`;

async function verifyFirebaseIdToken(idToken) {
  const { payload } = await jwtVerify(idToken, FIREBASE_JWKS, {
    issuer: FIREBASE_ISSUER,
    audience: firebaseConfig.projectId,
  });
  if (!payload.sub) throw new Error('Missing sub claim');
  return { uid: payload.sub, email: payload.email || '' };
}

const app = express();

// Raw PDF endpoint must be registered before express.json()
app.post(
  '/api/extract-pdf',
  express.raw({ type: 'application/pdf', limit: '15mb' }),
  async (req, res) => {
    try {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ error: 'PDF binary body is required (Content-Type: application/pdf).' });
      }
      const data = new Uint8Array(req.body);
      const { text, totalPages } = await extractText(data, { mergePages: true });
      const rawText = Array.isArray(text) ? text.join('\n\n') : String(text || '');
      const normalized = rawText
        .replace(/\r\n|\r/g, '\n')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

      if (!normalized) {
        return res.status(422).json({
          error: 'Could not extract selectable text from this PDF. It may be a scanned image; paste the text directly instead.',
        });
      }

      return res.json({
        ok: true,
        pages: totalPages || 1,
        charCount: normalized.length,
        text: normalized.slice(0, 80000),
      });
    } catch (err) {
      console.error('PDF extraction failed:', err);
      return res.status(400).json({
        error: 'Failed to parse PDF document. Confirm the file is a valid, unencrypted PDF.',
      });
    }
  }
);

app.use(express.json({ limit: '2mb' }));

const DEFAULT_SMMLV_COP = 1423500;
const CACHE_FILE = process.env.TENDERS_CACHE_FILE || '/tmp/tenderpulse-tenders.json';

const FX_TO_USD = {
  USD: 1,
  GBP: 1.27,
  EUR: 1.08,
  COP: 1 / 4150,
  CAD: 0.72,
  AUD: 0.65,
};

/** @type {Map<string, any>} */
const tendersMap = new Map();
let lastSyncMs = 0;
let lastSyncAt = '';
let lastPortalStats = {};
let syncInFlight = null;

function loadCacheFromDisk() {
  try {
    if (!fs.existsSync(CACHE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    if (Array.isArray(raw?.tenders)) {
      for (const item of raw.tenders) {
        if (item?.tenderId) tendersMap.set(item.tenderId, item);
      }
      lastSyncMs = Number(raw.lastSyncMs || 0);
      lastSyncAt = String(raw.lastSyncAt || '');
      lastPortalStats = raw.portals || {};
      console.log(`Loaded ${tendersMap.size} tenders from cache file.`);
    }
  } catch (err) {
    console.warn('Cache load skipped:', err.message);
  }
}

function saveCacheToDisk() {
  try {
    const dir = path.dirname(CACHE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      CACHE_FILE,
      JSON.stringify({
        lastSyncMs,
        lastSyncAt,
        portals: lastPortalStats,
        tenders: Array.from(tendersMap.values()),
      }),
      'utf8'
    );
  } catch (err) {
    console.warn('Cache save skipped:', err.message);
  }
}

function cleanText(raw, maxLen = 3500) {
  if (!raw) return '';
  return String(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function safeDocId(prefix, rawId) {
  const cleaned = String(rawId || Math.random().toString(36).slice(2))
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 110);
  return `${prefix}_${cleaned}`;
}

function toIsoDate(raw) {
  if (!raw) return '';
  const str = String(raw).trim();
  const usMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(str);
  if (usMatch) {
    const [, mm, dd, yyyy] = usMatch;
    return `${yyyy}-${mm}-${dd}T23:59:00.000Z`;
  }
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString();
}

function computeUrgency(deadlineIso) {
  if (!deadlineIso) return { urgency: 'unspecified', daysLeft: null };
  const diffDays = Math.ceil((new Date(deadlineIso).getTime() - Date.now()) / 86400000);
  if (diffDays <= 7) return { urgency: 'critical', daysLeft: diffDays };
  if (diffDays <= 21) return { urgency: 'soon', daysLeft: diffDays };
  return { urgency: 'open', daysLeft: diffDays };
}

function formatCurrencyCompact(amount, currency) {
  if (!amount || amount <= 0) return '';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${Math.round(amount).toLocaleString('en-US')} ${currency || ''}`.trim();
  }
}

function normalizeCode(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  if (!s || s.toUpperCase() === 'UNSPECIFIED' || s.toLowerCase() === 'no definido') return '';
  return s.replace(/^V1\./i, '').slice(0, 50);
}

function classifySector(text, codeRaw, contractType = '') {
  const code = normalizeCode(codeRaw);
  const ct = String(contractType || '').toLowerCase();
  const hay = `${text || ''} ${contractType || ''}`.toLowerCase();

  const healthUnspsc = /^(42|51|85)/.test(code);
  const healthCpv = /^(33|85)/.test(code);
  const healthKw =
    /\b(hospital|e\.?s\.?e\.?|salud|médic[oa]|medic[oa]|quirúrgic|quirurgic|biomédic|biomedic|medicamento|invima|clínic|clinic|health|medical|nhs|enfermer|laboratorio clínico|odontol)\b/i.test(
      hay
    );
  if (healthUnspsc || healthCpv || (healthKw && !/\binterventor[ií]a.*obra\b/i.test(hay))) {
    return 'salud';
  }

  const constrUnspsc = /^(72|30|8110|95)/.test(code);
  const constrCpv = /^(45|71)/.test(code);
  const constrType = ct.includes('obra') || ct.includes('interventor');
  const constrKw =
    /\b(obra civil|obras|construcción|construccion|interventoría|interventoria|infraestructura|vial|acueducto|adecuación|adecuacion|mantenimiento locativo|paviment|alcantarillado|restoration|civil engineering|construction|refurbish|shopfront|remodelación)\b/i.test(
      hay
    );
  if (constrType || constrUnspsc || constrCpv || constrKw) {
    return 'construccion';
  }

  const suppType = ct.includes('suministro') || ct.includes('compraventa');
  const suppUnspsc = /^(14|15|24|26|27|31|39|40|43|44|46|47|52|53|55|56)/.test(code);
  const suppKw =
    /\b(suministro|adquisición|adquisicion|dotación|dotacion|mobiliario|insumos|ferretería|aseo y cafetería|combustible|papelería|procurement of|supply of|equipment supply|furniture)\b/i.test(
      hay
    );
  if (suppType || suppUnspsc || suppKw) {
    return 'suministros';
  }

  return 'otros';
}

function buildExecutiveBrief(item) {
  const isEs = item.language === 'es';
  const bullets = [];
  const riskFlags = [];

  const desc = cleanText(item.description, 2500);
  const firstSentence = desc
    ? desc.split(/(?<=[.!?])\s+/).slice(0, 2).join(' ').slice(0, 260)
    : item.title;

  if (firstSentence) {
    bullets.push(isEs ? `Objeto: ${firstSentence}` : `Scope: ${firstSentence}`);
  }

  const formattedVal = formatCurrencyCompact(item.valueAmount, item.valueCurrency);
  if (formattedVal) {
    const smmlvNote =
      item.valueCurrency === 'COP' && item.valueSmllvApprox > 0
        ? ` (~${item.valueSmllvApprox.toLocaleString('en-US')} SMMLV)`
        : '';
    const usdNote =
      item.valueCurrency !== 'USD' && item.valueUsdApprox > 0
        ? ` (~$${Math.round(item.valueUsdApprox).toLocaleString('en-US')} USD)`
        : '';
    bullets.push(
      isEs
        ? `Presupuesto oficial: ${formattedVal}${smmlvNote}${usdNote}`
        : `Estimated budget: ${formattedVal}${usdNote} · Buyer: ${item.buyer}`
    );
    if (item.valueUsdApprox >= 250000) {
      riskFlags.push(isEs ? 'Proceso de alto valor (> $250k USD)' : 'High-value opportunity (> $250k USD)');
    }
  } else {
    bullets.push(
      isEs
        ? `Entidad: ${item.buyer} · Revisar pliegos oficiales para presupuesto.`
        : `Contracting authority: ${item.buyer} · Verify official notice for full budget ceiling.`
    );
    riskFlags.push(isEs ? 'Monto no publicado en resumen' : 'Budget undisclosed in feed');
  }

  if (item.country === 'CO') {
    bullets.push(
      `Modalidad: ${item.modality || item.category} · Código UNSPSC: ${item.unspscOrCpv || 'Ver pliego'} · Ofertas recibidas: ${item.submittedBids}`
    );
    if (item.lowCompetition) {
      riskFlags.push(`Baja competencia (${item.submittedBids} ofertas registradas)`);
    }
  }

  const { urgency, daysLeft } = computeUrgency(item.deadlineAt);
  if (item.deadlineAt) {
    const shortDate = item.deadlineAt.slice(0, 10);
    if (daysLeft !== null && daysLeft >= 0) {
      bullets.push(
        isEs
          ? `Cierre estimado: ${shortDate} (${daysLeft} días restantes).`
          : `Submission deadline: ${shortDate} (${daysLeft} days remaining).`
      );
      if (daysLeft <= 7) {
        riskFlags.push(isEs ? `Cierre urgente (${daysLeft} días)` : `Urgent deadline (${daysLeft} days left)`);
      }
    } else {
      bullets.push(
        isEs
          ? `Fecha límite registrada: ${shortDate}. Validar adendas en portal.`
          : `Recorded deadline: ${shortDate}. Confirm extensions on official portal.`
      );
    }
  } else {
    bullets.push(
      isEs
        ? `Cronograma completo disponible en el portal oficial (${item.sourceLabel}).`
        : `Full submission timeline available in the official portal notice (${item.sourceLabel}).`
    );
  }

  if (item.sector === 'salud') {
    riskFlags.push(isEs ? 'Verificar registro INVIMA / requisitos sanitarios' : 'Check medical/regulatory compliance');
  }
  if (item.sector === 'construccion') {
    riskFlags.push(isEs ? 'Revisar visita de obra y pólizas de estabilidad' : 'Check site visit & warranty bonds');
  }
  if (/iso\s*27001|iso\s*9001|security clearance|póliza|garantía/i.test(desc)) {
    riskFlags.push(isEs ? 'Exige certificaciones o garantías' : 'Certifications or bond requirements noted');
  }

  return {
    summaryBullets: bullets.slice(0, 5),
    riskFlags: riskFlags.slice(0, 4),
    urgency,
  };
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': 'TenderPulse/2.0 (+https://tenderpulse.app)',
        ...(options.headers || {}),
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function mapSecopRow(r, nowIso) {
  const amount = Number(r.precio_base || 0) || 0;
  const usd = Math.round(amount * FX_TO_USD.COP);
  const smmlv = amount > 0 ? Math.round((amount / DEFAULT_SMMLV_COP) * 10) / 10 : 0;
  const rawUrl = r.urlproceso?.url || 'https://community.secop.gov.co/STS/Users/Login/Index';
  const title = cleanText(r.nombre_del_procedimiento || r.descripci_n_del_procedimiento, 380);
  const desc = cleanText(r.descripci_n_del_procedimiento || r.nombre_del_procedimiento || '', 3800);
  const unspsc = normalizeCode(r.codigo_principal_de_categoria);
  const modality = cleanText(r.modalidad_de_contratacion || 'No especificada', 120);
  const contractType = cleanText(r.tipo_de_contrato || 'No especificado', 100);
  const department = cleanText(r.departamento_entidad || 'Colombia', 90);
  const city = cleanText(r.ciudad_entidad || '', 90);
  const durationText =
    r.duracion && Number(r.duracion) > 0
      ? cleanText(`${r.duracion} ${r.unidad_de_duracion || 'día(s)'}`, 70)
      : '';
  const interestedProviders = Math.max(0, Number(r.proveedores_que_manifestaron || 0) || 0);
  const submittedBids = Math.max(
    0,
    Number(r.respuestas_al_procedimiento || r.conteo_de_respuestas_a_ofertas || 0) || 0
  );
  const sector = classifySector(`${title} ${desc} ${r.entidad || ''}`, unspsc, contractType);

  const base = {
    tenderId: safeDocId('co_secop', r.id_del_proceso || r.referencia_del_proceso),
    source: 'co-secop',
    sourceLabel: 'Colombia SECOP II',
    country: 'CO',
    language: 'es',
    sector,
    unspscOrCpv: unspsc,
    modality,
    contractType,
    department,
    city,
    durationText,
    interestedProviders,
    submittedBids,
    lowCompetition: submittedBids <= 1,
    valueSmllvApprox: smmlv,
    title,
    buyer: cleanText(city ? `${r.entidad} (${city})` : r.entidad || 'Entidad Pública Colombia', 220),
    category: modality,
    description: desc,
    valueAmount: amount,
    valueCurrency: 'COP',
    valueUsdApprox: usd,
    publishedAt: toIsoDate(r.fecha_de_publicacion_del) || nowIso,
    deadlineAt: toIsoDate(r.fecha_de_recepcion_de),
    officialUrl: String(rawUrl).slice(0, 580),
    status: cleanText(r.estado_del_procedimiento || 'Publicado', 35),
    syncedAt: nowIso,
  };
  return { ...base, ...buildExecutiveBrief(base) };
}

async function fetchSecopQuery(where, limit) {
  const params = new URLSearchParams({
    $limit: String(limit),
    $where: where,
    $order: 'fecha_de_publicacion_del DESC',
  });
  return fetchJsonWithTimeout(`https://www.datos.gov.co/resource/p6dx-8zbt.json?${params.toString()}`);
}

async function fetchColombiaSecop() {
  const baseFilter =
    "estado_del_procedimiento='Publicado' AND estado_de_apertura_del_proceso='Abierto' AND modalidad_de_contratacion != 'Contratación directa' AND precio_base >= 15000000 AND fecha_de_publicacion_del IS NOT NULL";

  const queries = [
    // A: Construction & Interventoría
    `${baseFilter} AND (tipo_de_contrato='Obra' OR tipo_de_contrato='Interventoría' OR starts_with(codigo_principal_de_categoria,'V1.72') OR starts_with(codigo_principal_de_categoria,'V1.8110'))`,
    // B: Health & Medical
    `${baseFilter} AND (starts_with(codigo_principal_de_categoria,'V1.42') OR starts_with(codigo_principal_de_categoria,'V1.51') OR starts_with(codigo_principal_de_categoria,'V1.85'))`,
    // C: Supplies & Procurement
    `${baseFilter} AND (tipo_de_contrato='Suministros' OR tipo_de_contrato='Compraventa')`,
    // D: High-value competitive processes
    `${baseFilter} AND precio_base >= 80000000 AND (modalidad_de_contratacion='Licitación pública' OR modalidad_de_contratacion='Selección abreviada menor cuantía' OR modalidad_de_contratacion='Selección abreviada subasta inversa' OR modalidad_de_contratacion='Concurso de méritos')`,
  ];

  const limits = [15, 15, 15, 12];
  const results = await Promise.allSettled(queries.map((q, idx) => fetchSecopQuery(q, limits[idx])));
  const nowIso = new Date().toISOString();
  const dedup = new Map();

  for (const res of results) {
    if (res.status !== 'fulfilled' || !Array.isArray(res.value)) continue;
    for (const row of res.value) {
      if (!row?.nombre_del_procedimiento && !row?.descripci_n_del_procedimiento) continue;
      const mapped = mapSecopRow(row, nowIso);
      dedup.set(mapped.tenderId, mapped);
    }
  }

  if (dedup.size === 0) {
    throw new Error('SECOP II returned zero active competitive rows');
  }
  return Array.from(dedup.values());
}

async function fetchUkFindATender() {
  const data = await fetchJsonWithTimeout(
    'https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages?limit=12&stages=tender'
  );
  const releases = Array.isArray(data?.releases) ? data.releases : [];
  const nowIso = new Date().toISOString();
  return releases
    .filter((r) => r?.tender?.title)
    .map((r) => {
      const t = r.tender || {};
      const amount = Number(t.value?.amount || t.lots?.[0]?.value?.amount || 0) || 0;
      const currency = (t.value?.currency || t.lots?.[0]?.value?.currency || 'GBP').toUpperCase();
      const usd = Math.round(amount * (FX_TO_USD[currency] || 1));
      const title = cleanText(t.title, 380);
      const description = cleanText(t.description || t.title, 3800);
      const cpv = normalizeCode(t.classification?.id);
      const contractType = cleanText(t.mainProcurementCategory || 'services', 80);
      const sector = classifySector(`${title} ${description} ${t.classification?.description || ''}`, cpv, contractType);
      const base = {
        tenderId: safeDocId('uk_fts', r.id || r.ocid),
        source: 'uk-fts',
        sourceLabel: 'UK Find a Tender',
        country: 'UK',
        language: 'en',
        sector,
        unspscOrCpv: cpv ? `CPV ${cpv}` : '',
        modality: 'Open Tender',
        contractType,
        department: 'United Kingdom',
        city: '',
        durationText: '',
        interestedProviders: 0,
        submittedBids: 0,
        lowCompetition: false,
        valueSmllvApprox: 0,
        title,
        buyer: cleanText(r.buyer?.name || 'UK Public Sector Authority', 220),
        category: cleanText(t.classification?.description || contractType, 150),
        description,
        valueAmount: amount,
        valueCurrency: currency,
        valueUsdApprox: usd,
        publishedAt: toIsoDate(r.date) || nowIso,
        deadlineAt: toIsoDate(t.tenderPeriod?.endDate),
        officialUrl: `https://www.find-tender.service.gov.uk/Notice/${encodeURIComponent(r.id || '')}`,
        status: cleanText(t.status || 'active', 35),
        syncedAt: nowIso,
      };
      return { ...base, ...buildExecutiveBrief(base) };
    });
}

async function fetchUkContractsFinder() {
  const data = await fetchJsonWithTimeout(
    'https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search?size=12&stages=tender'
  );
  const releases = Array.isArray(data?.releases) ? data.releases : [];
  const nowIso = new Date().toISOString();
  return releases
    .filter((r) => r?.tender?.title)
    .map((r) => {
      const t = r.tender || {};
      const amount = Number(t.value?.amount || 0) || 0;
      const currency = (t.value?.currency || 'GBP').toUpperCase();
      const usd = Math.round(amount * (FX_TO_USD[currency] || 1));
      const noticeUuid = String(r.id || '').replace(/-\d+$/, '');
      const docUrl = t.documents?.[0]?.url;
      const officialUrl =
        (typeof docUrl === 'string' && docUrl.startsWith('http') ? docUrl : '') ||
        (noticeUuid
          ? `https://www.contractsfinder.service.gov.uk/Notice/${encodeURIComponent(noticeUuid)}`
          : 'https://www.contractsfinder.service.gov.uk/Search');
      const title = cleanText(t.title, 380);
      const description = cleanText(t.description || t.title, 3800);
      const cpv = normalizeCode(t.classification?.id);
      const contractType = cleanText(t.mainProcurementCategory || 'SME Contract', 80);
      const sector = classifySector(`${title} ${description} ${t.classification?.description || ''}`, cpv, contractType);
      const base = {
        tenderId: safeDocId('uk_cf', r.id || r.ocid),
        source: 'uk-cf',
        sourceLabel: 'UK Contracts Finder',
        country: 'UK',
        language: 'en',
        sector,
        unspscOrCpv: cpv ? `CPV ${cpv}` : '',
        modality: 'Public Notice',
        contractType,
        department: 'United Kingdom',
        city: '',
        durationText: '',
        interestedProviders: 0,
        submittedBids: 0,
        lowCompetition: false,
        valueSmllvApprox: 0,
        title,
        buyer: cleanText(r.buyer?.name || 'UK Contracting Authority', 220),
        category: cleanText(t.classification?.description || contractType, 150),
        description,
        valueAmount: amount,
        valueCurrency: currency,
        valueUsdApprox: usd,
        publishedAt: toIsoDate(r.date) || nowIso,
        deadlineAt: toIsoDate(t.tenderPeriod?.endDate),
        officialUrl: officialUrl.slice(0, 580),
        status: cleanText(t.status || 'active', 35),
        syncedAt: nowIso,
      };
      return { ...base, ...buildExecutiveBrief(base) };
    });
}

async function fetchUsGrantsGov() {
  const data = await fetchJsonWithTimeout('https://api.grants.gov/v1/api/search2', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rows: 10, oppStatuses: 'posted' }),
  });
  const hits = Array.isArray(data?.data?.oppHits) ? data.data.oppHits : [];
  const nowIso = new Date().toISOString();
  return hits
    .filter((h) => h?.title)
    .map((h) => {
      const title = cleanText(h.title, 380);
      const description = cleanText(
        `${h.title}. Federal funding opportunity (${h.number || h.id}) issued by ${h.agency || 'US Federal Government'}. Status: ${h.oppStatus || 'posted'}.`,
        3800
      );
      const sector = classifySector(`${title} ${h.agency || ''}`, '', 'grant');
      const base = {
        tenderId: safeDocId('us_grants', h.id || h.number),
        source: 'us-grants',
        sourceLabel: 'US Grants.gov',
        country: 'US',
        language: 'en',
        sector,
        unspscOrCpv: cleanText(h.number || '', 40),
        modality: 'Federal Grant',
        contractType: 'Grant',
        department: 'United States',
        city: '',
        durationText: '',
        interestedProviders: 0,
        submittedBids: 0,
        lowCompetition: false,
        valueSmllvApprox: 0,
        title,
        buyer: cleanText(h.agency || h.agencyCode || 'US Federal Agency', 220),
        category: cleanText(h.number ? `Federal Opportunity ${h.number}` : 'US Federal Funding', 150),
        description,
        valueAmount: 0,
        valueCurrency: 'USD',
        valueUsdApprox: 0,
        publishedAt: toIsoDate(h.openDate) || nowIso,
        deadlineAt: toIsoDate(h.closeDate),
        officialUrl: `https://www.grants.gov/search-results-detail/${encodeURIComponent(String(h.id || ''))}`,
        status: cleanText(h.oppStatus || 'posted', 35),
        syncedAt: nowIso,
      };
      return { ...base, ...buildExecutiveBrief(base) };
    });
}

async function syncAllPortals({ force = false } = {}) {
  if (syncInFlight) return syncInFlight;
  const now = Date.now();
  if (!force && tendersMap.size > 0 && now - lastSyncMs < 60_000) {
    return {
      skipped: true,
      reason: 'cooldown',
      syncedCount: tendersMap.size,
      portals: lastPortalStats,
      lastSyncAt,
    };
  }

  syncInFlight = (async () => {
    const tasks = [
      { key: 'co-secop', fn: fetchColombiaSecop },
      { key: 'uk-fts', fn: fetchUkFindATender },
      { key: 'uk-cf', fn: fetchUkContractsFinder },
      { key: 'us-grants', fn: fetchUsGrantsGov },
    ];

    const settled = await Promise.allSettled(tasks.map((t) => t.fn()));
    const portalStats = {};
    let totalFetched = 0;

    settled.forEach((result, idx) => {
      const key = tasks[idx].key;
      if (result.status === 'fulfilled') {
        portalStats[key] = { ok: true, count: result.value.length };
        totalFetched += result.value.length;
        for (const item of result.value) {
          tendersMap.set(item.tenderId, item);
        }
      } else {
        portalStats[key] = { ok: false, error: result.reason?.message || 'Fetch error' };
      }
    });

    // Keep cache bounded to freshest 160 records
    if (tendersMap.size > 160) {
      const sorted = Array.from(tendersMap.values())
        .sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)))
        .slice(0, 160);
      tendersMap.clear();
      for (const item of sorted) tendersMap.set(item.tenderId, item);
    }

    lastSyncMs = Date.now();
    lastSyncAt = new Date().toISOString();
    lastPortalStats = portalStats;
    saveCacheToDisk();

    return {
      skipped: false,
      syncedCount: totalFetched,
      totalCached: tendersMap.size,
      portals: portalStats,
      lastSyncAt,
    };
  })();

  try {
    return await syncInFlight;
  } finally {
    syncInFlight = null;
  }
}

function getSortedTenders() {
  return Array.from(tendersMap.values()).sort((a, b) => {
    // Prioritize Colombia SECOP II notices first, then newest publishedAt
    if (a.country === 'CO' && b.country !== 'CO') return -1;
    if (b.country === 'CO' && a.country !== 'CO') return 1;
    return String(b.publishedAt).localeCompare(String(a.publishedAt));
  });
}

// ---------- 4-BLOCK PLIEGO ANALYZER ----------

function parseNumberFlex(raw) {
  if (raw === undefined || raw === null) return null;
  let s = String(raw).trim().replace(/\s+/g, '');
  if (!s) return null;
  // Colombian formats: 1.250.000,50 or 1,250,000.50 or 2,3 or 1.8
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',')) {
    const parts = s.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      s = `${parts[0]}.${parts[1]}`;
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (s.includes('.')) {
    const parts = s.split('.');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && parts[0].length >= 1)) {
      s = s.replace(/\./g, '');
    }
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function extractSentencesMatching(text, regex, maxCount = 3) {
  const chunks = text
    .split(/(?<=[.;:\n])\s+/)
    .map((c) => c.trim())
    .filter((c) => c.length > 12);
  const hits = [];
  for (const ch of chunks) {
    if (regex.test(ch)) {
      hits.push(ch.slice(0, 260));
      if (hits.length >= maxCount) break;
    }
  }
  return hits;
}

function analyzePliegoDeterministic(rawText, tenderMeta = {}, lang = 'es') {
  const isEs = lang === 'es';
  const text = String(rawText || '').trim();
  const normalized = text.replace(/\s+/g, ' ');
  const combinedTitle =
    cleanText(tenderMeta?.title, 360) ||
    cleanText(text.split('\n').find((l) => l.trim().length > 10), 220) ||
    (isEs ? 'Proceso de Licitación Analizado' : 'Analyzed Tender Notice');
  const officialUrl =
    typeof tenderMeta?.officialUrl === 'string' && tenderMeta.officialUrl.startsWith('http')
      ? tenderMeta.officialUrl.slice(0, 580)
      : '';

  // Detect budget in COP / SMMLV / USD / GBP
  let budgetCop = Number(tenderMeta?.valueCurrency === 'COP' ? tenderMeta?.valueAmount : 0) || 0;
  let budgetDisplay = '';
  let budgetSmllv = Number(tenderMeta?.valueSmllvApprox || 0) || 0;

  if (tenderMeta?.valueAmount > 0 && tenderMeta?.valueCurrency) {
    budgetDisplay = formatCurrencyCompact(tenderMeta.valueAmount, tenderMeta.valueCurrency);
    if (tenderMeta.valueCurrency === 'COP') {
      budgetSmllv = Math.round((tenderMeta.valueAmount / DEFAULT_SMMLV_COP) * 10) / 10;
    }
  } else {
    const copMatch = normalized.match(
      /(?:presupuesto\s+oficial|valor\s+estimado|cuant[ií]a|precio\s+base)[^$0-9]{0,35}\$\s*([\d.,]+)/i
    );
    if (copMatch) {
      const parsed = parseNumberFlex(copMatch[1]);
      if (parsed && parsed > 100000) {
        budgetCop = parsed;
        budgetDisplay = formatCurrencyCompact(parsed, 'COP');
        budgetSmllv = Math.round((parsed / DEFAULT_SMMLV_COP) * 10) / 10;
      }
    }
  }
  const smmlvBudgetMatch = normalized.match(
    /(?:presupuesto|valor\s+estimado|cuant[ií]a)[^0-9]{0,45}([\d.,]+)\s*(?:SMMLV|SMLMV)/i
  );
  if (smmlvBudgetMatch && budgetSmllv === 0) {
    const parsedSm = parseNumberFlex(smmlvBudgetMatch[1]);
    if (parsedSm && parsedSm > 0) budgetSmllv = parsedSm;
  }

  // Extract UNSPSC / CPV codes
  const codeMatches = Array.from(
    new Set(
      [
        ...(tenderMeta?.unspscOrCpv ? [normalizeCode(tenderMeta.unspscOrCpv)] : []),
        ...(normalized.match(/\bV1\.\d{6,8}\b/gi) || []).map((m) => normalizeCode(m)),
        ...(normalized.match(/\b(?:UNSPSC|c[oó]digo[s]?\s+de\s+clasificador)[^0-9]{0,40}((?:\d{6,8}[,\s;/y]*)+)/gi) || [])
          .flatMap((seg) => seg.match(/\d{6,8}/g) || []),
        ...(normalized.match(/\b(?:[1-9]\d{7})\b/g) || []).slice(0, 6),
      ]
        .filter((c) => c && /^\d{4,8}$/.test(c))
        .map((c) => c.slice(0, 8))
    )
  ).slice(0, 8);

  const sector =
    tenderMeta?.sector && ['construccion', 'salud', 'suministros', 'otros'].includes(tenderMeta.sector)
      ? tenderMeta.sector
      : classifySector(`${combinedTitle} ${normalized}`, codeMatches[0] || '', tenderMeta?.contractType || '');

  // BLOCK 1: OBJETO
  const objMatch = normalized.match(
    /(?:objeto(?:\s+del\s+contrato|\s+a\s+contratar)?|alcance|description|scope)[:\s\-]+([^.]{25,420}[.])/i
  );
  const objetoSummary = cleanText(
    objMatch?.[1] ||
      tenderMeta?.description ||
      normalized.slice(0, 380) ||
      combinedTitle,
    460
  );
  const durationMatch = normalized.match(
    /(?:plazo(?:\s+de\s+ejecuci[oó]n)?|duraci[oó]n|duration)[:\s\-]*([^\n.;,]{3,55})/i
  );
  const locationMatch = normalized.match(
    /(?:lugar\s+de\s+(?:ejecuci[oó]n|entrega)|municipio|departamento|sede)[:\s\-]*([^\n.;]{3,75})/i
  );
  const modalityMatch = normalized.match(
    /(Licitaci[oó]n\s+p[uú]blica|Selecci[oó]n\s+abreviada(?:\s+de\s+menor\s+cuant[ií]a|\s+por\s+subasta\s+inversa)?|Subasta\s+inversa|Concurso\s+de\s+m[eé]ritos|M[ií]nima\s+cuant[ií]a|Contrataci[oó]n\s+r[eé]gimen\s+especial|Open\s+Tender)/i
  );
  const deliverables = extractSentencesMatching(
    text,
    /(?:entregable|obligaci[oó]n|alcance|suministrar|ejecutar|instalar|mantenimiento|lote\s+\d|ítem|deliverable|supply of)/i,
    4
  );

  // BLOCK 2: EXPERIENCIA
  const maxContractsMatch = normalized.match(
    /(?:hasta|m[aá]ximo(?:\s+en)?|no\s+m[aá]s\s+de|m[ií]nimo)\s+(\d{1,2})\s+contratos?/i
  );
  const expSmllvMatch = normalized.match(
    /(?:experiencia|sumatoria|valor\s+igual\s+o\s+superior|contratos?\s+ejecutados?)[^0-9]{0,70}([\d.,]+)\s*(?:SMMLV|SMLMV)/i
  );
  const expPctMatch = normalized.match(
    /(?:experiencia|sumatoria)[^%]{0,70}(\d{2,3})\s*%\s*(?:del\s+presupuesto|del\s+PO)/i
  );
  let minExperienceSmllv = 0;
  let expEstimated = false;
  if (expSmllvMatch) {
    minExperienceSmllv = parseNumberFlex(expSmllvMatch[1]) || 0;
  } else if (expPctMatch && budgetSmllv > 0) {
    const pct = Number(expPctMatch[1]) || 100;
    minExperienceSmllv = Math.round(((budgetSmllv * pct) / 100) * 10) / 10;
    expEstimated = true;
  } else if (budgetSmllv > 0) {
    minExperienceSmllv = budgetSmllv;
    expEstimated = true;
  }

  const allowsConsortium = !/no\s+se\s+admite[n]?\s+(?:consorcios?|uniones?\s+temporales?)/i.test(normalized);
  const explicitConsortium = /consorcio|uni[oó]n\s+temporal|proponente\s+plural|consortium|joint\s+venture/i.test(
    normalized
  );
  const expRuleHits = extractSentencesMatching(
    text,
    /(?:experiencia\s+(?:general|espec[ií]fica|habilitante)|contratos?\s+ejecutados?|RUP|SMMLV|SMLMV|previous\s+contracts?)/i,
    2
  );
  const maxContractsAllowed = maxContractsMatch
    ? isEs
      ? `Hasta ${maxContractsMatch[1]} contrato(s) ejecutados`
      : `Up to ${maxContractsMatch[1]} contracts`
    : isEs
    ? 'Revisar límite en pliego (usual: 2 a 5 contratos)'
    : 'Verify contract count limit in official notice';
  const experienciaSummary =
    expRuleHits.length > 0
      ? expRuleHits.join(' ')
      : expEstimated && minExperienceSmllv > 0
      ? isEs
        ? `No se detectó tabla explícita en este texto. Estimación estándar SECOP: acreditar experiencia por ~100% del presupuesto (${minExperienceSmllv.toLocaleString('en-US')} SMMLV) en contratos del mismo sector.`
        : `No explicit contract-experience table detected. Standard estimate: ~100% of budget (${minExperienceSmllv.toLocaleString('en-US')} SMMLV).`
      : isEs
      ? 'Confirmar requisitos de experiencia acreditada en los Estudios Previos / Anexo Técnico del portal oficial.'
      : 'Confirm required prior contract experience inside the official tender attachments.';

  // BLOCK 3: REQUISITOS ECONÓMICOS
  const liqMatch = normalized.match(
    /(?:[ií]ndice\s+de\s+)?liquidez[^0-9]{0,40}(\d+[.,]\d+|\d+)/i
  );
  const endMatch = normalized.match(
    /(?:nivel\s+de\s+)?endeudamiento[^0-9]{0,40}(\d+[.,]?\d*)\s*(%)?/i
  );
  const cobMatch = normalized.match(
    /(?:raz[oó]n\s+de\s+)?cobertura\s+de\s+intereses[^0-9]{0,45}(\d+[.,]\d+|\d+)/i
  );
  const capMatch = normalized.match(
    /capital\s+de\s+trabajo[^0-9]{0,45}([\d.,]+)\s*(SMMLV|SMLMV|%)?/i
  );

  let minLiquidity = liqMatch ? parseNumberFlex(liqMatch[1]) : null;
  if (minLiquidity !== null && (minLiquidity <= 0 || minLiquidity > 20)) minLiquidity = null;

  let maxIndebtednessPct = endMatch ? parseNumberFlex(endMatch[1]) : null;
  if (maxIndebtednessPct !== null) {
    if (maxIndebtednessPct > 0 && maxIndebtednessPct <= 1) {
      maxIndebtednessPct = Math.round(maxIndebtednessPct * 100);
    }
    if (maxIndebtednessPct <= 5 || maxIndebtednessPct > 100) maxIndebtednessPct = null;
  }

  let minInterestCoverage = cobMatch ? parseNumberFlex(cobMatch[1]) : null;
  if (minInterestCoverage !== null && (minInterestCoverage <= 0 || minInterestCoverage > 100)) {
    minInterestCoverage = null;
  }

  let minWorkingCapitalSmllv = null;
  if (capMatch) {
    const val = parseNumberFlex(capMatch[1]);
    if (val && capMatch[2] && /sm/i.test(capMatch[2])) {
      minWorkingCapitalSmllv = val;
    } else if (val && capMatch[2] === '%' && budgetSmllv > 0) {
      minWorkingCapitalSmllv = Math.round(((budgetSmllv * val) / 100) * 10) / 10;
    }
  }

  const bondMatch = normalized.match(
    /(?:garant[ií]a\s+de\s+seriedad|p[oó]liza\s+de\s+seriedad|seriedad\s+de\s+la\s+oferta)[^.]{0,65}/i
  );
  const paymentMatch = normalized.match(
    /(?:forma\s+de\s+pago|anticipo|pago\s+anticipado)[^.]{0,120}/i
  );

  const requiresInvima = /invima|registro\s+sanitario|permiso\s+de\s+comercializaci[oó]n/i.test(normalized) || sector === 'salud';
  const requiresSiteVisit = /visita\s+(?:de\s+obra|t[eé]cnica)\s+(?:obligatoria)?|mandatory\s+site\s+visit/i.test(normalized);
  const requiresIso9001 = /iso\s*9001|iso\s*13485|iso\s*27001|certificaci[oó]n\s+de\s+calidad/i.test(normalized);

  const specialRequirements = [];
  if (requiresInvima) specialRequirements.push(isEs ? 'Registro sanitario INVIMA / habilitación sanitaria' : 'Health/INVIMA regulatory registration');
  if (requiresSiteVisit) specialRequirements.push(isEs ? 'Visita técnica / de obra mencionada' : 'Site visit mentioned');
  if (requiresIso9001) specialRequirements.push(isEs ? 'Certificación ISO (9001 / 13485 / 27001)' : 'ISO quality certification noted');
  if (/rup|registro\s+[uú]nico\s+de\s+proponentes/i.test(normalized)) {
    specialRequirements.push(isEs ? 'RUP vigente y en firme' : 'Active supplier registry (RUP)');
  }
  if (/seguridad\s+social|parafiscales|antecedentes/i.test(normalized)) {
    specialRequirements.push(isEs ? 'Paz y salvo seguridad social y parafiscales' : 'Tax and social security clearance');
  }

  const econParts = [];
  if (minLiquidity !== null) econParts.push(`Liquidez ≥ ${minLiquidity}`);
  if (maxIndebtednessPct !== null) econParts.push(`Endeudamiento ≤ ${maxIndebtednessPct}%`);
  if (minInterestCoverage !== null) econParts.push(`Cobertura de intereses ≥ ${minInterestCoverage}`);
  if (minWorkingCapitalSmllv !== null) econParts.push(`Capital de trabajo ≥ ${minWorkingCapitalSmllv} SMMLV`);

  const economicosSummary =
    econParts.length > 0
      ? isEs
        ? `Indicadores financieros detectados: ${econParts.join(' · ')}.`
        : `Detected financial thresholds: ${econParts.join(' · ')}.`
      : isEs
      ? 'No se encontraron indicadores numéricos explícitos en este extracto. Sube el PDF de Pliegos o Estudios Previos para contrastar Liquidez, Endeudamiento y Cobertura contra tu RUP.'
      : 'No explicit financial ratios detected in this snippet. Upload the full tender PDF to cross-check liquidity and leverage thresholds.';

  // BLOCK 4: PLAN DE ADJUDICACIÓN
  let evaluationMethod = isEs ? 'Verificar criterio en pliego oficial' : 'Verify award criterion in official notice';
  if (/subasta\s+inversa/i.test(normalized)) {
    evaluationMethod = isEs ? 'Subasta inversa (adjudicación al menor precio)' : 'Reverse auction (lowest price wins)';
  } else if (/menor\s+precio/i.test(normalized) && !/ponderaci[oó]n|calidad/i.test(normalized)) {
    evaluationMethod = isEs ? 'Menor precio (entre ofertas habilitadas)' : 'Lowest compliant price';
  } else if (/concurso\s+de\s+m[eé]ritos/i.test(normalized)) {
    evaluationMethod = isEs ? 'Concurso de méritos (calidad y experiencia técnica)' : 'Quality-based technical selection';
  } else if (/ponderaci[oó]n|factores\s+de\s+escogencia|calidad\s+y\s+precio|puntaje|\d{1,3}\s*puntos/i.test(normalized)) {
    evaluationMethod = isEs ? 'Ponderación técnica + económica (sistema de puntos)' : 'Weighted technical + price scoring';
  }

  const scoringHits = extractSentencesMatching(
    text,
    /(?:\d{1,3}\s*(?:puntos|pts|%)\b|industria\s+nacional|mipyme|discapacidad|criterio\s+econ[oó]mico|factor\s+t[eé]cnico|calidad)/i,
    5
  );
  const tieMatch = normalized.match(/(?:desempate|ley\s+2069)[^.]{0,160}/i);
  const scheduleHits = extractSentencesMatching(
    text,
    /(?:cierre|adjudicaci[oó]n|observaciones|audiencia|deadline|cronograma|\b\d{1,2}\s+de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b|\b202\d-\d{2}-\d{2}\b)/i,
    4
  );
  if (tenderMeta?.deadlineAt && scheduleHits.length === 0) {
    scheduleHits.push(
      isEs
        ? `Cierre registrado en portal: ${String(tenderMeta.deadlineAt).slice(0, 10)}`
        : `Portal closing date: ${String(tenderMeta.deadlineAt).slice(0, 10)}`
    );
  }

  return {
    tenderTitle: combinedTitle,
    officialUrl,
    objeto: {
      summary: objetoSummary,
      buyer: cleanText(tenderMeta?.buyer || (isEs ? 'Ver entidad en encabezado del pliego' : 'See tender header'), 200),
      modality: cleanText(modalityMatch?.[1] || tenderMeta?.modality || tenderMeta?.category || 'Por confirmar', 120),
      location: cleanText(
        locationMatch?.[1] ||
          (tenderMeta?.city ? `${tenderMeta.city}, ${tenderMeta.department || ''}` : tenderMeta?.department) ||
          'Colombia',
        120
      ),
      duration: cleanText(durationMatch?.[1] || tenderMeta?.durationText || (isEs ? 'Ver pliego oficial' : 'See official notice'), 80),
      budgetDisplay: budgetDisplay || (isEs ? 'No especificado en texto' : 'Not disclosed'),
      budgetSmllv,
      deliverables: deliverables.length > 0 ? deliverables : [objetoSummary.slice(0, 180)],
    },
    experiencia: {
      summary: experienciaSummary,
      maxContractsAllowed,
      minExperienceSmllv,
      requiredUnspsc: codeMatches,
      specificRule: expRuleHits[0] || (isEs ? 'Validar contratos similares en Anexo de Experiencia del RUP.' : 'Validate similar scope contracts in attachments.'),
      allowsConsortium: allowsConsortium || explicitConsortium,
    },
    economicos: {
      summary: economicosSummary,
      minLiquidity,
      maxIndebtednessPct,
      minInterestCoverage,
      minWorkingCapitalSmllv,
      bidBondRule: cleanText(
        bondMatch?.[0] || (isEs ? 'Estándar usual: póliza de seriedad del 10% del presupuesto oficial.' : 'Standard bid bond (verify exact % in notice).'),
        180
      ),
      paymentForm: cleanText(
        paymentMatch?.[0] || (isEs ? 'Verificar anticipo / pagos parciales contra acta de entrega.' : 'Check advance / milestone payment terms in notice.'),
        180
      ),
      specialRequirements,
    },
    adjudicacion: {
      evaluationMethod,
      scoringBreakdown:
        scoringHits.length > 0
          ? scoringHits
          : [
              isEs
                ? 'Revisar tabla de ponderación (precio, calidad, apoyo a industria nacional, MiPyME y personal con discapacidad).'
                : 'Review full award weighting table inside official tender attachments.',
            ],
      tieBreakers: cleanText(
        tieMatch?.[0] ||
          (isEs ? 'Aplican factores de desempate Ley 2069 de 2020 (MiPyME, mujeres, discapacidad, etc.).' : 'Apply statutory public procurement tie-break rules.'),
        200
      ),
      scheduleHighlights: scheduleHits.length > 0 ? scheduleHits : [isEs ? 'Consultar cronograma vigente en SECOP II.' : 'Verify live schedule on portal.'],
    },
    extractedRequirements: {
      sector,
      minExperienceSmllv,
      minLiquidity,
      maxIndebtednessPct,
      minInterestCoverage,
      minWorkingCapitalSmllv,
      requiredUnspsc: codeMatches,
      requiresInvima,
      requiresSiteVisit,
      requiresIso9001,
      allowsConsortium: allowsConsortium || explicitConsortium,
    },
  };
}

async function analyzeWithGemini(text, tenderMeta, lang) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const languageLabel = lang === 'es' ? 'Spanish' : 'English';
  const prompt = `You are a senior Colombian & international public procurement analyst helping ATI Internacional evaluate tenders in Construcción, Salud, and Suministros.
Extract a structured 4-block executive ficha strictly as valid JSON (no markdown fences) in ${languageLabel}.
Use exact keys:
{
  "tenderTitle": string,
  "officialUrl": string,
  "objeto": { "summary": string, "buyer": string, "modality": string, "location": string, "duration": string, "budgetDisplay": string, "budgetSmllv": number, "deliverables": string[] },
  "experiencia": { "summary": string, "maxContractsAllowed": string, "minExperienceSmllv": number, "requiredUnspsc": string[], "specificRule": string, "allowsConsortium": boolean },
  "economicos": { "summary": string, "minLiquidity": number|null, "maxIndebtednessPct": number|null, "minInterestCoverage": number|null, "minWorkingCapitalSmllv": number|null, "bidBondRule": string, "paymentForm": string, "specialRequirements": string[] },
  "adjudicacion": { "evaluationMethod": string, "scoringBreakdown": string[], "tieBreakers": string, "scheduleHighlights": string[] },
  "extractedRequirements": { "sector": "construccion"|"salud"|"suministros"|"otros", "minExperienceSmllv": number, "minLiquidity": number|null, "maxIndebtednessPct": number|null, "minInterestCoverage": number|null, "minWorkingCapitalSmllv": number|null, "requiredUnspsc": string[], "requiresInvima": boolean, "requiresSiteVisit": boolean, "requiresIso9001": boolean, "allowsConsortium": boolean }
}
For numeric fields, return null if not mentioned (use 0 for SMMLV if unknown). Reference SMMLV COP = ${DEFAULT_SMMLV_COP}.
Metadata: ${JSON.stringify(tenderMeta || {})}
Tender / Pliego text:
${String(text || '').slice(0, 45000)}`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
      }),
    }
  );
  if (!res.ok) return null;
  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) return null;
  const parsed = JSON.parse(raw);
  if (!parsed?.objeto || !parsed?.experiencia || !parsed?.economicos || !parsed?.adjudicacion) return null;
  if (!parsed.officialUrl && tenderMeta?.officialUrl) parsed.officialUrl = tenderMeta.officialUrl;
  return parsed;
}

// ---------- AUTH MIDDLEWARE ----------

async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const idToken = header.slice(7).trim();
  if (!idToken) return res.status(401).json({ error: 'Missing token' });
  try {
    req.user = await verifyFirebaseIdToken(idToken);
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired authentication token' });
  }
}

function matchesWatchlist(tender, wl) {
  if (wl.sector && wl.sector !== 'ALL' && tender.sector !== wl.sector) return false;
  if (wl.country && wl.country !== 'ALL' && tender.country !== wl.country) return false;
  if (wl.language && wl.language !== 'ALL' && tender.language !== wl.language) return false;
  if (wl.minValueUsd > 0 && (tender.valueUsdApprox || 0) < wl.minValueUsd) return false;
  const keywords = Array.isArray(wl.keywords)
    ? wl.keywords.map((k) => String(k).trim().toLowerCase()).filter(Boolean)
    : [];
  if (keywords.length === 0) return true;
  const hay = `${tender.title} ${tender.buyer} ${tender.category} ${tender.unspscOrCpv} ${tender.description}`.toLowerCase();
  return keywords.some((kw) => hay.includes(kw));
}

// ---------- API ROUTES ----------

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'tenderpulse-v2',
    cachedTenders: tendersMap.size,
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/tenders', async (_req, res) => {
  try {
    if (tendersMap.size === 0) {
      await syncAllPortals({ force: true });
    }
    res.json({
      tenders: getSortedTenders(),
      lastSyncAt,
      portals: lastPortalStats,
    });
  } catch (err) {
    console.error('GET /api/tenders failed:', err);
    res.status(500).json({ error: 'Failed to load public procurement portals' });
  }
});

app.post('/api/sync', async (req, res) => {
  try {
    const force = Boolean(req.body?.force) || tendersMap.size === 0;
    const result = await syncAllPortals({ force });
    res.json({
      ...result,
      tenders: getSortedTenders(),
    });
  } catch (err) {
    console.error('POST /api/sync failed:', err);
    res.status(500).json({ error: 'Failed to sync public procurement portals' });
  }
});

app.post('/api/analyze-pliego', async (req, res) => {
  try {
    const { text, tenderMeta, lang } = req.body || {};
    const safeLang = lang === 'en' ? 'en' : 'es';
    const rawText = String(text || '').trim();
    if (!rawText && !tenderMeta?.title) {
      return res.status(400).json({ error: 'Provide tender text, a PDF, or select a process from the radar.' });
    }
    const effectiveText =
      rawText ||
      `${tenderMeta.title || ''}\nEntidad: ${tenderMeta.buyer || ''}\nModalidad: ${tenderMeta.modality || ''}\nCódigo UNSPSC: ${tenderMeta.unspscOrCpv || ''}\nDescripción: ${tenderMeta.description || ''}\nPresupuesto: ${tenderMeta.valueAmount || ''} ${tenderMeta.valueCurrency || ''}\nDuración: ${tenderMeta.durationText || ''}`;

    try {
      const aiFicha = await analyzeWithGemini(effectiveText, tenderMeta, safeLang);
      if (aiFicha) {
        return res.json({ ficha: aiFicha, mode: 'ai' });
      }
    } catch (aiErr) {
      console.warn('AI extraction fallback to smart parser:', aiErr.message);
    }

    const ficha = analyzePliegoDeterministic(effectiveText, tenderMeta, safeLang);
    return res.json({ ficha, mode: 'smart-parser' });
  } catch (err) {
    console.error('POST /api/analyze-pliego failed:', err);
    return res.status(500).json({ error: 'Failed to analyze tender document.' });
  }
});

app.post('/api/watchlists/preview-digest', requireAuth, async (req, res) => {
  try {
    const wl = req.body?.watchlist;
    if (!wl || typeof wl !== 'object') {
      return res.status(400).json({ error: 'watchlist object is required' });
    }
    if (tendersMap.size === 0) {
      await syncAllPortals({ force: true });
    }
    const matches = getSortedTenders()
      .filter((item) => matchesWatchlist(item, wl))
      .slice(0, 6);

    const lines = [
      `📡 *TenderPulse Alerta:* ${wl.name || 'Watchlist'}`,
      `Canal: ${String(wl.channel || 'telegram').toUpperCase()} (${wl.destination || req.user.email || 'cuenta'}) · Coincidencias: ${matches.length}`,
      '----------------------------------------',
    ];
    if (matches.length === 0) {
      lines.push('No hay licitaciones activas que coincidan con esta regla ahora. Prueba ampliar palabras clave o sector.');
    } else {
      matches.forEach((m, idx) => {
        const val = m.valueAmount > 0 ? formatCurrencyCompact(m.valueAmount, m.valueCurrency) : 'Ver pliego';
        const smmlv = m.valueSmllvApprox > 0 ? ` (~${m.valueSmllvApprox} SMMLV)` : '';
        const due = m.deadlineAt ? m.deadlineAt.slice(0, 10) : 'Ver portal';
        lines.push(`${idx + 1}. [${m.country} · ${m.sector.toUpperCase()}] ${m.title}`);
        lines.push(`   Entidad: ${m.buyer}`);
        lines.push(`   Presupuesto: ${val}${smmlv} | Cierre: ${due} | Ofertas: ${m.submittedBids}`);
        lines.push(`   Link: ${m.officialUrl}`);
      });
    }

    res.json({
      watchlistName: wl.name || 'Watchlist',
      matchCount: matches.length,
      digestText: lines.join('\n'),
      matches: matches.map((m) => ({
        tenderId: m.tenderId,
        title: m.title,
        country: m.country,
        sector: m.sector,
        buyer: m.buyer,
        officialUrl: m.officialUrl,
      })),
    });
  } catch (err) {
    console.error('Digest preview failed:', err);
    res.status(500).json({ error: 'Could not generate alert digest preview' });
  }
});

// Serve built Vite SPA
const distDir = path.join(__dirname, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const PORT = Number(process.env.PORT) || 8080;
const isContainer = Boolean(
  process.env.IN_DOCKER ||
    process.env.CACHESAIL ||
    process.env.K_SERVICE ||
    process.env.NODE_ENV === 'production'
);
const host = isContainer ? '0.0.0.0' : '127.0.0.1';

loadCacheFromDisk();

app.listen(PORT, host, () => {
  console.log(`TenderPulse v2 listening on http://localhost:${PORT} (bind ${host})`);
  if (tendersMap.size < 5) {
    console.log('Bootstrapping live government tender feeds (SECOP II + UK + US)...');
    syncAllPortals({ force: true })
      .then((res) => console.log('Initial portal sync complete:', JSON.stringify(res.portals)))
      .catch((err) => console.error('Startup tender sync warning:', err.message));
  }
});
