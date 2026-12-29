import type { CompanyProfile, SectorCode } from './types';

// Demo profile on "/" seeded with ATI INTERNACIONAL S.A.S. verified public identifiers
// (RUP financial indicators are illustrative until the company enters its private data)
export const DEFAULT_ATI_PROFILE: CompanyProfile = {
  ownerId: '',
  companyName: 'ATI INTERNACIONAL S.A.S.',
  nit: '830.008.196-2',
  sectors: ['consultoria', 'logistica', 'construccion', 'salud', 'suministros'],
  unspscCodes: ['8411', '8011', '8010', '8114', '7214', '7215', '4219', '5610'],
  departments: ['Bogotá D.C.', 'Antioquia', 'Valle del Cauca', 'Cundinamarca', 'Boyacá', 'Santander'],
  smmlvCop: 1423500,
  maxContractSmllv: 1630,
  yearsExperience: 31,
  liquidityIndex: 2.3,
  indebtednessRatio: 42,
  interestCoverage: 4.1,
  workingCapitalSmllv: 480,
  hasInvima: true,
  hasIso9001: true,
  hasRupActive: true,
  updatedAt: new Date().toISOString(),
};

export interface SamplePliego {
  id: string;
  sector: SectorCode;
  label: string;
  title: string;
  buyer: string;
  modality: string;
  valueAmount: number;
  valueCurrency: string;
  valueSmllvApprox: number;
  unspscOrCpv: string;
  officialUrl: string;
  text: string;
}

export const SAMPLE_PLIEGOS: SamplePliego[] = [
  {
    id: 'obra-hospital',
    sector: 'construccion',
    label: '🏗️ Obra Civil / Adecuación Hospitalaria',
    title: 'Adecuación de infraestructura física y redes eléctricas para urgencias E.S.E. Hospital Regional',
    buyer: 'E.S.E. Hospital Regional de Cundinamarca',
    modality: 'Licitación pública',
    valueAmount: 685000000,
    valueCurrency: 'COP',
    valueSmllvApprox: 481.2,
    unspscOrCpv: '72151500',
    officialUrl: 'https://community.secop.gov.co/STS/Users/Login/Index',
    text: `PROYECTO DE PLIEGO DE CONDICIONES - LICITACIÓN PÚBLICA No. LP-014-2026
Entidad: E.S.E. Hospital Regional de Cundinamarca.
Lugar de ejecución: Zipaquirá, Cundinamarca.
Objeto del contrato: Contratar la ejecución de obras civiles de adecuación física, cielos rasos sanitarios, red eléctrica regulada y sistema de iluminación LED para el servicio de urgencias y observación hospitalaria.
Presupuesto oficial: $685.000.000 COP (equivalente a 481,2 SMMLV), impuestos incluidos.
Plazo de ejecución: 5 meses contados a partir del acta de inicio.
Clasificador UNSPSC: 72151500, 72154000, 39111500.

REQUISITOS HABILITANTES - EXPERIENCIA:
El proponente deberá acreditar experiencia específica mediante hasta 3 contratos ejecutados y liquidados en obras civiles o adecuaciones eléctricas/hospitalarias cuya sumatoria sea igual o superior a 480 SMMLV. Se admite participación en Consorcio o Unión Temporal. RUP vigente y en firme obligatorio.

REQUISITOS ECONÓMICOS Y FINANCIEROS:
- Índice de liquidez mayor o igual a 1,8.
- Nivel de endeudamiento menor o igual al 55%.
- Razón de cobertura de intereses mayor o igual a 2,5.
- Capital de trabajo mayor o igual a 250 SMMLV.
Garantía de seriedad de la oferta: 10% del presupuesto oficial.
Forma de pago: Anticipo del 20% previa aprobación de pólizas y actas parciales mensuales contra avance de obra.
Visita de obra obligatoria: 14 de enero de 2027 a las 9:00 a.m. en la sede principal. Certificación ISO 9001 vigente valorada.

PLAN DE ADJUDICACIÓN (100 PUNTOS):
Evaluación por ponderación técnica y económica:
- Propuesta económica / precio: 50 puntos.
- Factor de calidad (personal técnico adicional e ISO 9001): 25 puntos.
- Apoyo a la industria nacional: 20 puntos.
- Vinculación de trabajadores con discapacidad: 5 puntos.
Desempate: Aplican reglas de desempate Ley 2069 de 2020 (MiPyME, liderazgo femenino y discapacidad).
Cierre de presentación de ofertas: 22 de enero de 2027 a las 16:00.`,
  },
  {
    id: 'salud-invima',
    sector: 'salud',
    label: '🏥 Salud / Dispositivos Médicos (INVIMA)',
    title: 'Suministro de dispositivos biomédicos, insumos médico-quirúrgicos y monitores de signos vitales',
    buyer: 'Hospital Universitario Departamental',
    modality: 'Selección abreviada subasta inversa',
    valueAmount: 1120000000,
    valueCurrency: 'COP',
    valueSmllvApprox: 786.8,
    unspscOrCpv: '42191810',
    officialUrl: 'https://community.secop.gov.co/STS/Users/Login/Index',
    text: `PLIEGO DE CONDICIONES - SELECCIÓN ABREVIADA POR SUBASTA INVERSA No. SASI-022-2026
Entidad: Hospital Universitario Departamental.
Lugar de entrega: Almacén biomédico central, Medellín, Antioquia.
Objeto: Suministro de dispositivos médicos, insumos médico-quirúrgicos descartables y 12 monitores de signos vitales multiparámetro para UCI adultos.
Presupuesto oficial: $1.120.000.000 COP (equivalente a 786,8 SMMLV).
Plazo de ejecución: 8 meses o hasta agotar presupuesto.
Códigos UNSPSC: 42181900, 42191810, 42295100.

EXPERIENCIA HABILITANTE:
Acreditar máximo en 4 contratos ejecutados con entidades públicas o privadas de salud cuya sumatoria sea igual o superior a 1100 SMMLV. No se admiten consorcios sin registro sanitario del líder. Se exige RUP vigente y en firme.

REQUISITOS ECONÓMICOS Y SANITARIOS:
- Índice de liquidez mayor o igual a 2,1.
- Nivel de endeudamiento menor o igual al 50%.
- Razón de cobertura de intereses mayor o igual a 3,0.
- Capital de trabajo mayor o igual a 400 SMMLV.
Obligatorio presentar registro sanitario INVIMA vigente para cada lote ofertado y certificación ISO 13485 o ISO 9001 del distribuidor.
Garantía de seriedad de la oferta: 10% del valor del presupuesto.
Forma de pago: Sin anticipo; pagos a 60 días calendario tras recibo a satisfacción del supervisor biomédico.

PLAN DE ADJUDICACIÓN:
Selección abreviada por Subasta inversa (adjudicación al menor precio total ofertado entre proponentes habilitados).
Desempate conforme a la Ley 2069 de 2020.
Observaciones hasta el 12 de enero de 2027. Cierre de propuestas: 20 de enero de 2027.`,
  },
  {
    id: 'suministros-mobiliario',
    sector: 'suministros',
    label: '📦 Suministros / Dotación Mobiliario',
    title: 'Adquisición y suministro de mobiliario ergonómico, estantería y dotación administrativa',
    buyer: 'Alcaldía Municipal — Secretaría Administrativa',
    modality: 'Selección abreviada menor cuantía',
    valueAmount: 318000000,
    valueCurrency: 'COP',
    valueSmllvApprox: 223.4,
    unspscOrCpv: '56101504',
    officialUrl: 'https://community.secop.gov.co/STS/Users/Login/Index',
    text: `ESTUDIOS PREVIOS Y PLIEGO - SELECCIÓN ABREVIADA DE MENOR CUANTÍA No. SAMC-009-2026
Entidad: Alcaldía Municipal — Secretaría Administrativa.
Lugar de entrega: Sede administrativa municipal, Bogotá D.C. / Sabana Centro.
Objeto: Suministro, transporte e instalación de mobiliario ergonómico de oficina, escritorios modulares, sillas ejecutivas certificadas y estantería metálica de archivo.
Presupuesto oficial: $318.000.000 COP (223,4 SMMLV).
Plazo de ejecución: 60 días calendario.
Clasificador UNSPSC: 56101504, 56112100.

EXPERIENCIA HABILITANTE:
Acreditar hasta 2 contratos ejecutados de suministro de mobiliario o dotación institucional cuya sumatoria sea igual o superior a 225 SMMLV. Se permite proponente plural (Consorcio o Unión Temporal).

REQUISITOS ECONÓMICOS:
- Índice de liquidez mayor o igual a 1,5.
- Nivel de endeudamiento menor o igual al 60%.
- Razón de cobertura de intereses mayor o igual a 1,8.
- Capital de trabajo mayor o igual a 110 SMMLV.
Garantía de seriedad: 10% del presupuesto oficial.
Forma de pago: Pago único contra entrega total e instalación a satisfacción en 30 días.

PLAN DE ADJUDICACIÓN (100 PUNTOS):
Evaluación por ponderación:
- Oferta económica: 60 puntos.
- Calidad (garantía extendida 5 años y tiempos de entrega): 20 puntos.
- Apoyo a industria nacional: 15 puntos.
- Trabajadores con discapacidad: 5 puntos.
Fecha de cierre: 19 de enero de 2027. Adjudicación estimada: 28 de enero de 2027.`,
  },
];
