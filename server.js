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

  // 1. Salud
  const healthUnspsc = /^(42|51|85)/.test(code);
  const healthCpv = /^(33|85)/.test(code);
  const healthKw =
    /\b(hospital|e\.?s\.?e\.?|salud|médic[oa]|medic[oa]|quirúrgic|quirurgic|biomédic|biomedic|medicamento|invima|clínic|clinic|health|medical|nhs|enfermer|laboratorio clínico|odontol)\b/i.test(
      hay
    );
  if (healthUnspsc || healthCpv || (healthKw && !/\binterventor[ií]a.*obra\b/i.test(hay))) {
    return 'salud';
  }

  // 2. Construcción
  const constrUnspsc = /^(72|30|8110|95)/.test(code);
  const constrCpv = /^(45|71)/.test(code);
  const constrType = ct.includes('obra') || ct.includes('interventor');
  const constrKw =
    /\b(obra civil|obras|construcción|construccion|interventoría|interventoria|infraestructura|vial|adecuación|adecuacion|mantenimiento locativo|paviment|alcantarillado|restoration|civil engineering|construction|refurbish|shopfront|remodelación)\b/i.test(
      hay
    );
  if (constrType || constrUnspsc || constrCpv || constrKw) {
    return 'construccion';
  }

  // 3. Tecnología y Software
  const techUnspsc = /^(43|8111|8116|32)/.test(code);
  const techCpv = /^(48|72)/.test(code);
  const techKw =
    /\b(software|nube|cloud|ciberseguridad|cybersecurity|desarrollo web|sistema de información|plataforma digital|licencias|hardware|computador|servidores|datos|inteligencia artificial|telecomunicac|internet|hosting)\b/i.test(
      hay
    );
  if (techUnspsc || techCpv || techKw) {
    return 'tecnologia';
  }

  // 4. Seguridad y Vigilancia
  const secUnspsc = /^(92|46)/.test(code);
  const secKw = /\b(vigilancia|seguridad privada|defensa|cctv|monitoreo|blindaje|escolta|alarmas|security service)\b/i.test(hay);
  if (secUnspsc || secKw) {
    return 'seguridad';
  }

  // 5. Educación y Cultura
  const eduUnspsc = /^(86|60|5510)/.test(code);
  const eduKw = /\b(educación|educacion|capacitación|capacitacion|formación|formacion|universidad|colegio|escuela|académic|training|education)\b/i.test(hay);
  if (eduUnspsc || eduKw) {
    return 'educacion';
  }

  // 6. Alimentos y Aseo
  const foodUnspsc = /^(50|4713|76|91)/.test(code);
  const foodKw = /\b(alimentos|alimentación|alimentacion|pae|refrigerios|cafetería|cafeteria|aseo|limpieza|catering|food|cleaning)\b/i.test(hay);
  if (foodUnspsc || foodKw) {
    return 'alimentos';
  }

  // 7. Logística y Transporte
  const logUnspsc = /^(78|801115|8014|90|25)/.test(code);
  const logKw = /\b(logística|logistica|transporte|eventos|operador logístico|operador logistico|vehículos|vehiculos|mensajería|bodegaje|freight|transport|logistics|fleet)\b/i.test(hay);
  if (logUnspsc || logKw) {
    return 'logistica';
  }

  // 8. Energía y Ambiente
  const engUnspsc = /^(26|77|83|15)/.test(code);
  const engKw = /\b(energía|energia|solar|eléctric|electric|ambiental|acueducto|residuos|agua potable|combustible|energy|environmental|waste)\b/i.test(hay);
  if (engUnspsc || engKw) {
    return 'energia';
  }

  // 9. Consultoría y Gestión
  const consUnspsc = /^(8010|8012|8016|84|93|8011)/.test(code);
  const consType = ct.includes('consultor');
  const consKw = /\b(consultoría|consultoria|auditoría|auditoria|asesoría|asesoria|estudios y diseños|gerencia de proyecto|interventoría administrativa|jurídic|contable|consulting|advisory|audit)\b/i.test(hay);
  if (consType || consUnspsc || consKw) {
    return 'consultoria';
  }

  // 10. Suministros y Dotación
  const suppType = ct.includes('suministro') || ct.includes('compraventa');
  const suppUnspsc = /^(14|24|27|31|39|40|44|47|52|53|55|56)/.test(code);
  const suppKw =
    /\b(suministro|adquisición|adquisicion|dotación|dotacion|mobiliario|insumos|ferretería|papelería|uniformes|procurement of|supply of|equipment supply|furniture)\b/i.test(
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
        'User-Agent': 'TenderPulse/2.1 (+https://tenderpulse.pods.cachesail.com)',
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
    rawProcessId: cleanText(r.id_del_proceso || '', 80),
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
    // E: Consulting, Tech, Logistics, Education, Security, Food & Cleaning
    `${baseFilter} AND (starts_with(codigo_principal_de_categoria,'V1.80') OR starts_with(codigo_principal_de_categoria,'V1.81') OR starts_with(codigo_principal_de_categoria,'V1.43') OR starts_with(codigo_principal_de_categoria,'V1.78') OR starts_with(codigo_principal_de_categoria,'V1.84') OR starts_with(codigo_principal_de_categoria,'V1.86') OR starts_with(codigo_principal_de_categoria,'V1.92') OR starts_with(codigo_principal_de_categoria,'V1.50'))`,
  ];

  const limits = [15, 15, 15, 12, 18];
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
        rawNoticeId: cleanText(r.id || '', 100),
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
        rawNoticeId: cleanText(r.id || '', 100),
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
        opportunityId: cleanText(String(h.id || ''), 40),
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

async function fetchAustraliaAusTender() {
  const end = new Date(Date.now() - 24 * 3600 * 1000);
  const start = new Date(end.getTime() - 7 * 24 * 3600 * 1000);
  const fmt = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const url = `https://api.tenders.gov.au/ocds/findByDates/contractPublished/${fmt(start)}/${fmt(end)}`;
  const data = await fetchJsonWithTimeout(url, { headers: { Accept: 'application/json' } }, 20000);
  const releases = Array.isArray(data?.releases) ? data.releases : [];
  const nowIso = new Date().toISOString();
  const out = [];
  for (const rel of releases) {
    const c = Array.isArray(rel?.contracts) ? rel.contracts[0] : null;
    if (!c) continue;
    const buyerParty = (rel.parties || []).find((p) => (p.roles || []).includes('procuringEntity'));
    const supplier = (rel.parties || []).find((p) => (p.roles || []).includes('supplier'));
    const unspsc = c.items?.[0]?.classification?.id || '';
    const desc = cleanText(c.description || c.title || '', 600);
    if (!desc) continue;
    const amount = Number(c.value?.amount) || 0;
    const title = cleanText(desc.length > 160 ? desc.slice(0, 157) + '...' : desc, 200);
    const method = rel.tender?.procurementMethodDetails || rel.tender?.procurementMethod || 'Commonwealth procurement';
    const sector = classifySector(`${desc} ${buyerParty?.name || ''}`, String(unspsc), 'contract');
    const description = cleanText(
      `${desc}. Commonwealth contract notice ${c.id} published on AusTender by ${buyerParty?.name || 'an Australian Government agency'}. Procurement method: ${method}.${supplier?.name ? ` Awarded to ${supplier.name}.` : ''}`,
      3800
    );
    const base = {
      tenderId: safeDocId('au_austender', c.id || rel.id),
      rawNoticeId: cleanText(String(c.id || ''), 40),
      source: 'au-austender',
      sourceLabel: 'AusTender',
      country: 'AU',
      language: 'en',
      sector,
      unspscOrCpv: cleanText(String(unspsc), 40),
      modality: cleanText(method, 80),
      contractType: 'Contract notice',
      department: cleanText(supplier?.address?.region || 'Australia', 60),
      city: cleanText(supplier?.address?.locality || '', 60),
      durationText: c.period?.startDate && c.period?.endDate ? `${String(c.period.startDate).slice(0, 10)} → ${String(c.period.endDate).slice(0, 10)}` : '',
      interestedProviders: 0,
      submittedBids: 0,
      lowCompetition: false,
      valueSmllvApprox: 0,
      title,
      buyer: cleanText(buyerParty?.name || 'Australian Government', 220),
      category: cleanText(c.id ? `Contract ${c.id}` : 'Commonwealth contract', 150),
      description,
      valueAmount: amount,
      valueCurrency: c.value?.currency || 'AUD',
      valueUsdApprox: Math.round(amount * 0.65),
      publishedAt: toIsoDate(rel.date || c.dateSigned) || nowIso,
      deadlineAt: '',
      officialUrl: 'https://www.tenders.gov.au/cn/search',
      status: 'Awarded',
      syncedAt: nowIso,
    };
    out.push({ ...base, ...buildExecutiveBrief(base) });
    if (out.length >= 60) break;
  }
  return out;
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
      { key: 'au-austender', fn: fetchAustraliaAusTender },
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

    // Keep cache bounded to freshest 200 records
    if (tendersMap.size > 200) {
      const sorted = Array.from(tendersMap.values())
        .sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)))
        .slice(0, 200);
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

  const ALL_SECTORS = ['construccion', 'salud', 'suministros', 'consultoria', 'tecnologia', 'logistica', 'energia', 'educacion', 'seguridad', 'alimentos', 'otros'];
  const sector =
    tenderMeta?.sector && ALL_SECTORS.includes(tenderMeta.sector)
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
  "extractedRequirements": { "sector": "construccion"|"salud"|"suministros"|"consultoria"|"tecnologia"|"logistica"|"energia"|"educacion"|"seguridad"|"alimentos"|"otros", "minExperienceSmllv": number, "minLiquidity": number|null, "maxIndebtednessPct": number|null, "minInterestCoverage": number|null, "minWorkingCapitalSmllv": number|null, "requiredUnspsc": string[], "requiresInvima": boolean, "requiresSiteVisit": boolean, "requiresIso9001": boolean, "allowsConsortium": boolean }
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
    service: 'tenderpulse-v2.3',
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

// ---------- COMPANY LOOKUP & DIRECT PLIEGO LOADER ----------

function normalizeDepartment(raw) {
  const s = cleanText(raw, 60);
  if (!s || /no provisto|no definido|unspecified/i.test(s)) return '';
  if (/distrito capital de bogot/i.test(s) || /^bogot[aá]/i.test(s)) return 'Bogotá D.C.';
  return s;
}

function escapeSocrataLiteral(raw) {
  return String(raw || '').replace(/'/g, "''").trim();
}

async function generatePublicCompanySummary(candidate, lang) {
  const isEs = lang === 'es';
  const apiKey = process.env.GEMINI_API_KEY;
  if (apiKey) {
    try {
      const prompt = isEs
        ? `Resume en 2 frases concisas y profesionales la huella pública de contratación estatal en Colombia de esta empresa. Indica claramente que los indicadores financieros del RUP son privados y deben completarse manualmente. Datos: ${JSON.stringify({
            companyName: candidate.companyName,
            nit: candidate.nit,
            isMipyme: candidate.isMipyme,
            contracts: candidate.publicContractsCount,
            maxContractSmllv: candidate.maxPublicContractSmllv,
            sectors: candidate.detectedSectors,
            unspscCodes: candidate.unspscCodes,
          })}`
        : `Summarize in 2 concise sentences this company's public government procurement footprint in Colombia, noting that RUP financial ratios are private and must be entered manually. Data: ${JSON.stringify({
            companyName: candidate.companyName,
            nit: candidate.nit,
            contracts: candidate.publicContractsCount,
            maxContractSmllv: candidate.maxPublicContractSmllv,
            sectors: candidate.detectedSectors,
          })}`;
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2 } }),
        }
      );
      if (r.ok) {
        const j = await r.json();
        const txt = j?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (txt) return cleanText(txt, 500);
      }
    } catch {
      // Fallback to deterministic brief
    }
  }

  const sectorText = candidate.detectedSectors.length ? candidate.detectedSectors.join(', ') : 'multisector';
  if (isEs) {
    const cPart =
      candidate.publicContractsCount > 0
        ? `Se encontraron ${candidate.publicContractsCount} contrato(s) público(s) en SECOP II (mayor contrato: ~${candidate.maxPublicContractSmllv.toLocaleString('en-US')} SMMLV).`
        : 'La empresa aparece registrada en SECOP II (sin contratos electrónicos indexados en la consulta rápida).';
    return `${candidate.companyName} (NIT ${candidate.nit || 'por confirmar'}) · Perfil público detectado en sectores: ${sectorText}. ${cPart} Los indicadores financieros del RUP (liquidez, endeudamiento, cobertura y capital de trabajo) no son públicos y deben ingresarse en la sección privada.`;
  }
  const cPart =
    candidate.publicContractsCount > 0
      ? `Found ${candidate.publicContractsCount} public contract(s) on SECOP II (largest: ~${candidate.maxPublicContractSmllv.toLocaleString('en-US')} SMMLV).`
      : 'Company found in the SECOP II supplier registry.';
  return `${candidate.companyName} (Tax ID ${candidate.nit || 'pending'}) · Public footprint detected across: ${sectorText}. ${cPart} Private RUP financial ratios must be entered manually in the private section below.`;
}

app.get('/api/company-lookup', async (req, res) => {
  try {
    const rawQ = String(req.query.q || '').trim();
    const lang = req.query.lang === 'en' ? 'en' : 'es';
    if (rawQ.length < 3) {
      return res.status(400).json({ error: lang === 'es' ? 'Escribe al menos 3 caracteres del nombre o NIT.' : 'Enter at least 3 characters.' });
    }

    const compact = rawQ.replace(/[.\s]/g, '');
    const isNitQuery = /^\d[\d-]{4,}$/.test(compact);
    const nitBase = isNitQuery ? compact.split('-')[0].replace(/\D/g, '') : '';
    const upperPrefix = escapeSocrataLiteral(rawQ.toUpperCase()).slice(0, 60);

    // Query qmzu-gj57 (Corporate public fields ONLY — never personal rep email/phone/ID)
    const supplierSelect =
      'nombre,nit,departamento,municipio,codigo_categoria_principal,descripcion_categoria_principal,fecha_creacion,espyme,tipo_empresa,sitio_web';
    const supplierWhere = nitBase
      ? `starts_with(nit,'${escapeSocrataLiteral(nitBase)}')`
      : `starts_with(upper(nombre),'${upperPrefix}')`;

    const supplierParams = new URLSearchParams({
      $select: supplierSelect,
      $where: supplierWhere,
      $limit: '6',
    });

    let supplierRows = [];
    try {
      supplierRows = await fetchJsonWithTimeout(
        `https://www.datos.gov.co/resource/qmzu-gj57.json?${supplierParams.toString()}`,
        {},
        9000
      );
    } catch (err) {
      console.warn('qmzu-gj57 lookup warning:', err.message);
    }

    // Build candidate map from suppliers
    const candidatesMap = new Map();
    const nitToFetch = new Set();

    for (const row of Array.isArray(supplierRows) ? supplierRows : []) {
      const nit = cleanText(row.nit || '', 30).replace(/\D/g, '');
      const key = nit || cleanText(row.nombre, 80).toUpperCase();
      if (!key) continue;
      const code = normalizeCode(row.codigo_categoria_principal);
      const dept = normalizeDepartment(row.departamento);
      const muni = normalizeDepartment(row.municipio);
      const detectedSector = classifySector(
        `${row.nombre || ''} ${row.descripcion_categoria_principal || ''}`,
        code,
        ''
      );
      const createdYear = row.fecha_creacion ? new Date(row.fecha_creacion).getFullYear() : null;
      const estYears =
        createdYear && createdYear >= 1950 && createdYear <= new Date().getFullYear()
          ? Math.max(1, new Date().getFullYear() - createdYear)
          : null;

      candidatesMap.set(key, {
        companyName: cleanText(row.nombre || rawQ, 140),
        nit: nit || cleanText(row.nit || '', 30),
        isMipyme:
          typeof row.espyme === 'string'
            ? /^s[ií]$/i.test(row.espyme)
              ? true
              : /^no$/i.test(row.espyme)
              ? false
              : null
            : null,
        companyType: cleanText(row.tipo_empresa || '', 80),
        website: cleanText(row.sitio_web || '', 160),
        departmentsSet: new Set([dept, muni && muni !== dept ? '' : ''].filter(Boolean)),
        unspscSet: new Set(code ? [code.slice(0, 8)] : []),
        sectorsSet: new Set(detectedSector !== 'otros' ? [detectedSector] : []),
        contracts: [],
        estimatedYears: estYears,
      });
      if (nit) nitToFetch.add(nit);
    }

    if (nitBase) nitToFetch.add(nitBase);

    const contractSelect =
      'proveedor_adjudicado,documento_proveedor,nombre_entidad,valor_del_contrato,codigo_de_categoria_principal,tipo_de_contrato,departamento,ciudad,fecha_de_firma,objeto_del_contrato';

    let contractRows = [];
    try {
      const targetNits = Array.from(nitToFetch).slice(0, 3);
      if (targetNits.length > 0) {
        const whereClause =
          targetNits.length === 1
            ? `documento_proveedor='${escapeSocrataLiteral(targetNits[0])}'`
            : targetNits.map((n) => `documento_proveedor='${escapeSocrataLiteral(n)}'`).join(' OR ');
        const cParams = new URLSearchParams({
          $select: contractSelect,
          $where: whereClause,
          $order: 'valor_del_contrato DESC',
          $limit: '15',
        });
        contractRows = await fetchJsonWithTimeout(
          `https://www.datos.gov.co/resource/jbjy-vk9h.json?${cParams.toString()}`,
          {},
          9000
        );
      } else if (candidatesMap.size === 0) {
        const cParams = new URLSearchParams({
          $select: contractSelect,
          $where: `starts_with(upper(proveedor_adjudicado),'${upperPrefix}')`,
          $order: 'valor_del_contrato DESC',
          $limit: '10',
        });
        contractRows = await fetchJsonWithTimeout(
          `https://www.datos.gov.co/resource/jbjy-vk9h.json?${cParams.toString()}`,
          {},
          9000
        );
      }
    } catch (err) {
      console.warn('jbjy-vk9h lookup warning:', err.message);
    }

    for (const cr of Array.isArray(contractRows) ? contractRows : []) {
      const docNit = cleanText(cr.documento_proveedor || '', 30).replace(/\D/g, '');
      const key = docNit || cleanText(cr.proveedor_adjudicado, 80).toUpperCase();
      if (!key) continue;
      if (!candidatesMap.has(key)) {
        candidatesMap.set(key, {
          companyName: cleanText(cr.proveedor_adjudicado || rawQ, 140),
          nit: docNit,
          isMipyme: null,
          companyType: '',
          website: '',
          departmentsSet: new Set(),
          unspscSet: new Set(),
          sectorsSet: new Set(),
          contracts: [],
          estimatedYears: null,
        });
      }
      const entry = candidatesMap.get(key);
      const val = Number(cr.valor_del_contrato || 0) || 0;
      const code = normalizeCode(cr.codigo_de_categoria_principal);
      const dept = normalizeDepartment(cr.departamento);
      if (dept) entry.departmentsSet.add(dept);
      if (code) entry.unspscSet.add(code.slice(0, 8));
      const sec = classifySector(`${cr.objeto_del_contrato || ''} ${cr.tipo_de_contrato || ''}`, code, cr.tipo_de_contrato || '');
      if (sec !== 'otros') entry.sectorsSet.add(sec);
      entry.contracts.push({
        buyer: cleanText(cr.nombre_entidad || '', 120),
        valueCop: val,
        valueSmllv: val > 0 ? Math.round((val / DEFAULT_SMMLV_COP) * 10) / 10 : 0,
        unspsc: code,
        date: cr.fecha_de_firma ? String(cr.fecha_de_firma).slice(0, 10) : '',
        objectSummary: cleanText(cr.objeto_del_contrato || '', 180),
      });
    }

    const matches = [];
    for (const entry of Array.from(candidatesMap.values()).slice(0, 5)) {
      const totalVal = entry.contracts.reduce((s, c) => s + (c.valueCop || 0), 0);
      const maxVal = entry.contracts.reduce((m, c) => Math.max(m, c.valueCop || 0), 0);
      const maxSmllv = maxVal > 0 ? Math.round((maxVal / DEFAULT_SMMLV_COP) * 10) / 10 : 0;
      const candidate = {
        companyName: entry.companyName,
        nit: entry.nit,
        isMipyme: entry.isMipyme,
        companyType: entry.companyType,
        website: entry.website,
        departments: Array.from(entry.departmentsSet).filter(Boolean).slice(0, 12),
        unspscCodes: Array.from(entry.unspscSet).filter(Boolean).slice(0, 12),
        detectedSectors: Array.from(entry.sectorsSet).slice(0, 10),
        publicContractsCount: entry.contracts.length,
        totalPublicValueCop: Math.round(totalVal),
        maxPublicContractCop: Math.round(maxVal),
        maxPublicContractSmllv: maxSmllv,
        estimatedYears: entry.estimatedYears,
        recentContracts: entry.contracts.slice(0, 5),
        aiPublicSummary: '',
      };
      candidate.aiPublicSummary = await generatePublicCompanySummary(candidate, lang);
      matches.push(candidate);
    }

    return res.json({ ok: true, query: rawQ, matches });
  } catch (err) {
    console.error('GET /api/company-lookup failed:', err);
    return res.status(500).json({ error: 'Failed to search public company registries.' });
  }
});

app.post('/api/load-and-analyze-tender', async (req, res) => {
  try {
    const { tender, lang } = req.body || {};
    const safeLang = lang === 'en' ? 'en' : 'es';
    if (!tender || typeof tender !== 'object' || !tender.title) {
      return res.status(400).json({ error: 'tender object with title is required.' });
    }

    const sections = [];
    let sourceLoadedFrom = tender.sourceLabel || 'Official Feed';

    if (tender.source === 'co-secop') {
      const procId = escapeSocrataLiteral(tender.rawProcessId || '');
      let fullRow = null;
      let bidders = [];

      if (procId) {
        const tasks = await Promise.allSettled([
          fetchJsonWithTimeout(
            `https://www.datos.gov.co/resource/p6dx-8zbt.json?${new URLSearchParams({
              $where: `id_del_proceso='${procId}'`,
              $limit: '1',
            }).toString()}`,
            {},
            9000
          ),
          fetchJsonWithTimeout(
            `https://www.datos.gov.co/resource/hgi6-6wh3.json?${new URLSearchParams({
              $where: `id_procedimiento='${procId}'`,
              $limit: '10',
            }).toString()}`,
            {},
            8000
          ),
        ]);
        if (tasks[0].status === 'fulfilled' && Array.isArray(tasks[0].value) && tasks[0].value[0]) {
          fullRow = tasks[0].value[0];
          sourceLoadedFrom = 'SECOP II Expediente Oficial (Datos Abiertos)';
        }
        if (tasks[1].status === 'fulfilled' && Array.isArray(tasks[1].value)) {
          bidders = tasks[1].value;
        }
      }

      if (fullRow) {
        const valNum = Number(fullRow.precio_base || 0) || 0;
        const smmlv = valNum > 0 ? Math.round((valNum / DEFAULT_SMMLV_COP) * 10) / 10 : 0;
        sections.push(
          `EXPEDIENTE OFICIAL SECOP II — ${fullRow.id_del_proceso || ''}`,
          `Referencia: ${fullRow.referencia_del_proceso || 'N/A'} | Portafolio: ${fullRow.id_del_portafolio || 'N/A'}`,
          `Entidad: ${fullRow.entidad || tender.buyer} (NIT: ${fullRow.nit_entidad || 'N/D'})`,
          `Unidad de contratación: ${fullRow.nombre_de_la_unidad_de || 'N/D'}`,
          `Orden entidad: ${fullRow.ordenentidad || 'N/D'} | Centralizada: ${fullRow.entidad_centralizada || 'N/D'}`,
          `Lugar de ejecución: ${fullRow.ciudad_entidad || ''}, ${fullRow.departamento_entidad || 'Colombia'}`,
          `Modalidad: ${fullRow.modalidad_de_contratacion || tender.modality}`,
          `Justificación modalidad: ${fullRow.justificaci_n_modalidad_de || 'N/D'}`,
          `Tipo de contrato: ${fullRow.tipo_de_contrato || tender.contractType} | Subtipo: ${fullRow.subtipo_de_contrato || 'N/D'}`,
          `Clasificador UNSPSC principal: ${fullRow.codigo_principal_de_categoria || tender.unspscOrCpv || 'Ver pliego'}`,
          `Categorías adicionales: ${fullRow.categorias_adicionales || 'Ninguna'}`,
          `Objeto del contrato: ${fullRow.descripci_n_del_procedimiento || fullRow.nombre_del_procedimiento || tender.description}`,
          `Presupuesto oficial: ${valNum > 0 ? `$${valNum.toLocaleString('es-CO')} COP (${smmlv} SMMLV)` : 'Ver pliego oficial'}`,
          `Plazo de ejecución: ${fullRow.duracion || 'N/D'} ${fullRow.unidad_de_duracion || ''}`,
          `Número de lotes: ${fullRow.numero_de_lotes || '0'}`,
          `Fase actual: ${fullRow.fase || fullRow.estado_resumen || 'N/D'} | Estado: ${fullRow.estado_del_procedimiento || 'Publicado'}`,
          `Fecha publicación: ${fullRow.fecha_de_publicacion_del ? String(fullRow.fecha_de_publicacion_del).slice(0, 16) : 'N/D'}`,
          `Cierre recepción de ofertas: ${fullRow.fecha_de_recepcion_de ? String(fullRow.fecha_de_recepcion_de).slice(0, 16) : 'N/D'}`,
          `Apertura respuestas: ${fullRow.fecha_de_apertura_de_respuesta ? String(fullRow.fecha_de_apertura_de_respuesta).slice(0, 16) : 'N/D'}`,
          `Competencia en SECOP II: Invitados=${fullRow.proveedores_invitados || 0}, Manifestaron interés=${fullRow.proveedores_que_manifestaron || 0}, Respuestas/ofertas=${fullRow.respuestas_al_procedimiento || 0}`
        );
        if (bidders.length > 0) {
          sections.push(
            `Proponentes registrados (${bidders.length}): ${bidders
              .map((b) => `${cleanText(b.proveedor, 60)}`)
              .filter(Boolean)
              .join('; ')}`
          );
        }
        sections.push(
          `Nota: SECOP II publica los anexos PDF completos tras validación anti-bot en el portal oficial. Si ya descargaste el PDF de Pliegos o Estudios Previos, puedes subirlo arriba para extraer tablas exactas de Liquidez, Endeudamiento, Cobertura y Puntajes.`
        );
      } else {
        sections.push(
          `${tender.title}`,
          `Entidad: ${tender.buyer}`,
          `Lugar de ejecución: ${tender.city ? `${tender.city}, ` : ''}${tender.department || 'Colombia'}`,
          `Modalidad: ${tender.modality || tender.category}`,
          `UNSPSC: ${tender.unspscOrCpv || 'No especificado'}`,
          `Presupuesto oficial: ${tender.valueAmount > 0 ? formatCurrencyCompact(tender.valueAmount, tender.valueCurrency) : 'Ver pliego oficial'} (${tender.valueSmllvApprox || 0} SMMLV)`,
          `Plazo de ejecución: ${tender.durationText || 'Ver pliego oficial'}`,
          `Objeto: ${tender.description || tender.title}`
        );
      }
    } else if (tender.source === 'us-grants' && tender.opportunityId) {
      try {
        const oppData = await fetchJsonWithTimeout(
          'https://api.grants.gov/v1/api/fetchOpportunity',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ opportunityId: Number(tender.opportunityId) }),
          },
          10000
        );
        const d = oppData?.data || {};
        const syn = d.synopsis || {};
        sourceLoadedFrom = 'US Grants.gov Official Opportunity API';
        sections.push(
          `US FEDERAL FUNDING OPPORTUNITY — ${d.opportunityNumber || tender.unspscOrCpv}`,
          `Title: ${d.opportunityTitle || tender.title}`,
          `Agency: ${d.agencyDetails?.agencyName || tender.buyer}`,
          `Award Ceiling: ${syn.awardCeiling ? `$${syn.awardCeiling}` : 'Not specified'} | Award Floor: ${syn.awardFloor ? `$${syn.awardFloor}` : 'Not specified'}`,
          `Cost Sharing Required: ${syn.costSharing ? 'Yes' : 'No'}`,
          `Deadline: ${syn.responseDate || tender.deadlineAt || 'See notice'}`,
          `Eligible Applicants: ${(Array.isArray(syn.applicantTypes) ? syn.applicantTypes.map((a) => a.description).join('; ') : 'See synopsis')}`,
          `Contact: ${syn.agencyContactName || ''} ${syn.agencyContactEmail || ''}`,
          `Description: ${cleanText(syn.synopsisDesc || tender.description, 12000)}`
        );
      } catch (err) {
        console.warn('Grants.gov detail warning:', err.message);
        sections.push(`${tender.title}\nAgency: ${tender.buyer}\nDescription: ${tender.description}`);
      }
    } else if (tender.source === 'au-austender') {
      sourceLoadedFrom = 'AusTender Contract Notice (OCDS)';
      sections.push(
        `AUSTRALIAN GOVERNMENT CONTRACT NOTICE — ${tender.rawNoticeId || tender.category}`,
        `Title: ${tender.title}`,
        `Agency: ${tender.buyer}`,
        `Procurement method: ${tender.modality}`,
        `UNSPSC: ${tender.unspscOrCpv || 'Not specified'}`,
        `Contract value: ${tender.valueAmount > 0 ? formatCurrencyCompact(tender.valueAmount, tender.valueCurrency) : 'Not specified'}`,
        `Contract period: ${tender.durationText || 'See notice'}`,
        `Description: ${tender.description}`
      );
    } else {
      // UK Find a Tender / Contracts Finder — attempt public PDF extraction only from allowlisted HTTPS hosts
      let extractedFromPdf = '';
      const ALLOWED_UK_PDF_HOSTS = new Set([
        'www.find-tender.service.gov.uk',
        'find-tender.service.gov.uk',
        'www.contractsfinder.service.gov.uk',
        'contractsfinder.service.gov.uk',
        'assets.publishing.service.gov.uk',
      ]);
      let allowedPdfUrl = '';
      if (typeof tender.officialUrl === 'string') {
        try {
          const parsed = new URL(tender.officialUrl);
          if (
            parsed.protocol === 'https:' &&
            ALLOWED_UK_PDF_HOSTS.has(parsed.hostname.toLowerCase()) &&
            /\.pdf$/i.test(parsed.pathname)
          ) {
            allowedPdfUrl = parsed.toString();
          }
        } catch {
          allowedPdfUrl = '';
        }
      }
      if (allowedPdfUrl) {
        let timer;
        try {
          const controller = new AbortController();
          timer = setTimeout(() => controller.abort(), 8000);
          const pdfRes = await fetch(allowedPdfUrl, {
            signal: controller.signal,
            redirect: 'error',
            headers: { 'User-Agent': 'TenderPulse/2.1' },
          });
          if (pdfRes.ok) {
            const arr = new Uint8Array(await pdfRes.arrayBuffer());
            if (arr.byteLength > 0 && arr.byteLength <= 8 * 1024 * 1024) {
              const { text: pdfText } = await extractText(arr, { mergePages: true });
              extractedFromPdf = String(Array.isArray(pdfText) ? pdfText.join('\n') : pdfText || '').slice(0, 40000);
              sourceLoadedFrom = `${tender.sourceLabel} (PDF Oficial)`;
            }
          }
        } catch (err) {
          console.warn('UK PDF fetch skipped:', err.message);
        } finally {
          clearTimeout(timer);
        }
      }
      sections.push(
        `OFFICIAL NOTICE — ${tender.sourceLabel}`,
        `Title: ${tender.title}`,
        `Buyer: ${tender.buyer}`,
        `Classification: ${tender.unspscOrCpv || tender.category}`,
        `Estimated Value: ${tender.valueAmount > 0 ? formatCurrencyCompact(tender.valueAmount, tender.valueCurrency) : 'Undisclosed'}`,
        `Deadline: ${tender.deadlineAt ? tender.deadlineAt.slice(0, 10) : 'See notice'}`,
        `Scope: ${extractedFromPdf || tender.description || tender.title}`
      );
    }

    const fullPliegoText = sections.join('\n');

    let ficha = null;
    let mode = 'smart-parser';
    try {
      const aiFicha = await analyzeWithGemini(fullPliegoText, tender, safeLang);
      if (aiFicha) {
        ficha = aiFicha;
        mode = 'ai';
      }
    } catch (aiErr) {
      console.warn('AI extraction fallback:', aiErr.message);
    }
    if (!ficha) {
      ficha = analyzePliegoDeterministic(fullPliegoText, tender, safeLang);
    }

    return res.json({ ok: true, fullPliegoText, sourceLoadedFrom, ficha, mode });
  } catch (err) {
    console.error('POST /api/load-and-analyze-tender failed:', err);
    return res.status(500).json({ error: 'Failed to load and analyze tender specification.' });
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
