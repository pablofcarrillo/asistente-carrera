// Criba gratis antes de gastar IA: descarta lo que claramente no es para ti.
// Solo se puntúan con IA las ofertas que pasan este filtro.

const RELEVANT = [
  'rf', 'radiofrecuencia', 'radio frecuencia', 'radio frequency', 'antena', 'antenna', 'microondas', 'microwave',
  'satélite', 'satelite', 'satellite', 'satcom', 'radar', 'telecomunicaci', 'telecommunication', 'telecom',
  'comunicaciones', 'communications', 'payload', 'carga útil', 'electromagn', 'emc', 'hardware', 'electrónic',
  'electronic', 'señal', 'signal', 'dsp', 'sdr', 'gnss', 'ew ', 'guerra electrónica', 'electronic warfare',
  'espacio', 'space', 'aeroespacial', 'aerospace', 'defensa', 'defence', 'defense', 'sensor', 'propagación',
  'propagation', 'onda', 'wave', 'filtro', 'filter', 'amplificador', 'amplifier', 'cst', 'hfss', 'ads',
];

const JUNIOR = [
  'prácticas', 'practicas', 'becario', 'beca', 'intern', 'internship', 'trainee', 'graduate', 'junior',
  'recién titulado', 'recien titulado', 'tfm', 'estudiante', 'student', 'entry level', 'sin experiencia',
];

const CLEARLY_OUT = [
  'senior', 'lead ', 'jefe de', 'head of', 'director', 'manager', 'principal', 'responsable de',
  'comercial', 'sales', 'administrativ', 'contable', 'recursos humanos', 'abogad', 'legal counsel',
  'operario', 'operator', 'tornero', 'fresador', 'soldad', 'welder', 'delineante', 'buyer', 'comprador',
  'compras', 'procurement', 'recepcionista', 'limpieza', 'conductor', 'carretiller', 'mozo', 'almacén',
  'warehouse', 'mecánico', 'mantenimiento de edificios', 'tubería', 'piping', 'bim', 'revit',
];

// Las palabras cortas ("rf", "emc", "ads") se buscan como palabra entera,
// para que "perfil" o "performance" no cuenten como RF.
const has = (text: string, words: string[]) =>
  words.some((w) => {
    const t = w.trim();
    return t.length <= 4 ? new RegExp(`(^|[^a-záéíóúñ])${t}([^a-záéíóúñ]|$)`).test(text) : text.includes(t);
  });

export function prefilter(
  offer: { title: string; location?: string | null; description?: string | null },
  zoneTerms: string[],
): { pass: boolean; reason: string } {
  const title = ` ${offer.title.toLowerCase()} `;
  const all = `${title} ${(offer.description ?? '').toLowerCase().slice(0, 6000)}`;
  const loc = (offer.location ?? '').toLowerCase();

  if (has(title, CLEARLY_OUT) && !has(title, JUNIOR)) return { pass: false, reason: 'puesto senior o no técnico' };
  if (loc && zoneTerms.length && !has(loc, zoneTerms)) return { pass: false, reason: `fuera de zona (${offer.location})` };
  if (has(all, RELEVANT) || has(title, JUNIOR)) return { pass: true, reason: 'relevante' };
  return { pass: false, reason: 'sin relación con RF, telecom o espacio' };
}
