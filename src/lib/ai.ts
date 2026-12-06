// Todo lo que usa la IA: puntuar ofertas, aprender del perfil, redactar cartas.
// Haiku para lo frecuente y barato; Sonnet para lo que exige pensar.
import Anthropic from '@anthropic-ai/sdk';
import { env, MODEL_FAST, MODEL_SMART } from './env.js';

let client: Anthropic | null = null;
export function ai(): Anthropic {
  if (!client) client = new Anthropic({ apiKey: env('ANTHROPIC_API_KEY') });
  return client;
}

function textOf(msg: Anthropic.Message): string {
  return msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

// Extrae el primer objeto JSON de una respuesta (por si viene con texto alrededor).
export function parseJson<T>(raw: string): T {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error(`La IA no devolvió JSON: ${raw.slice(0, 200)}`);
  return JSON.parse(raw.slice(start, end + 1)) as T;
}

// El perfil va en el system prompt con caché: se reutiliza en cada oferta
// y la lectura desde caché cuesta una décima parte.
function profileSystem(profile: string, extra: string): Anthropic.TextBlockParam[] {
  return [
    { type: 'text', text: extra },
    {
      type: 'text',
      text: `<perfil_del_candidato>\n${profile}\n</perfil_del_candidato>`,
      cache_control: { type: 'ephemeral' },
    },
  ];
}

// --- 1. Puntuar una oferta ---------------------------------------------------

export interface Score {
  score: number;            // 0-100
  reason: string;           // una línea, en español
  kind: 'prácticas' | 'junior' | 'experiencia' | 'desconocido';
  question: string | null;  // pregunta al candidato si la oferta está en zona gris
}

const SCORE_INSTRUCTIONS = `Eres el filtro de ofertas de empleo de un estudiante de máster de telecomunicación que busca prácticas o primer empleo en RF y antenas.
Puntúa de 0 a 100 cuánto encaja la oferta con su perfil. Criterios, por orden:
1. Que sea de prácticas, beca, trainee o junior, o que no exija años de experiencia. Una oferta que pide 4 años o más no pasa de 30.
2. Que el trabajo sea de RF, antenas, microondas, SatCom, radar o comunicaciones (diseño > simulación > pruebas > soporte).
3. Que esté en su zona o sea remota.
4. Las "Reglas aprendidas" del perfil mandan sobre todo lo anterior.
Distingue bien: "RF" en una oferta de software o de ventas no es RF.
Si dudas de verdad sobre algo que solo el candidato puede decidir (por ejemplo, un puesto de pruebas de RF cuando prefiere diseño), formula UNA pregunta corta en "question"; si no, null.
Responde SOLO con JSON: {"score": n, "reason": "una línea en español que cite lo concreto de la oferta", "kind": "prácticas|junior|experiencia|desconocido", "question": "..." | null}`;

export async function scoreOffer(
  profile: string,
  offer: { company: string; title: string; location: string | null; description: string | null; url: string | null },
): Promise<Score> {
  const body = [
    `Empresa: ${offer.company}`,
    `Puesto: ${offer.title}`,
    `Ubicación: ${offer.location ?? 'no indicada'}`,
    `Enlace: ${offer.url ?? '-'}`,
    '',
    'Descripción:',
    (offer.description ?? '(sin descripción, puntúa solo por el título)').slice(0, 12000),
  ].join('\n');

  // El modelo puede gastar parte del presupuesto razonando antes de responder:
  // damos margen de sobra y, si aun así la respuesta llega cortada, reintentamos con más.
  let lastRaw = '';
  for (const maxTokens of [1500, 4000]) {
    const msg = await ai().messages.create({
      model: MODEL_FAST(),
      max_tokens: maxTokens,
      system: profileSystem(profile, SCORE_INSTRUCTIONS),
      messages: [{ role: 'user', content: body }],
    });
    lastRaw = textOf(msg);
    try {
      const s = parseJson<Score>(lastRaw);
      s.score = Math.max(0, Math.min(100, Math.round(Number(s.score) || 0)));
      return s;
    } catch {
      // respuesta vacía o cortada: siguiente intento con más margen
    }
  }
  throw new Error(`La IA no devolvió JSON válido: ${lastRaw.slice(0, 200)}`);
}

// --- 2. Aprender: reescribir el perfil con tus opiniones -----------------------

export async function updateProfile(profile: string, feedback: string[]): Promise<string> {
  const msg = await ai().messages.create({
    model: MODEL_SMART(),
    max_tokens: 6000,
    system:
      'Mantienes el documento de perfil de búsqueda de empleo de un candidato. ' +
      'Recibes el perfil actual y opiniones nuevas suyas sobre ofertas. ' +
      'Devuelve el perfil completo actualizado, en el mismo formato markdown. ' +
      'Incorpora lo aprendido sobre todo en la sección "Reglas aprendidas", como reglas cortas y concretas ' +
      '(ej.: "Le interesan puestos de pruebas de RF solo si son de SatCom"). ' +
      'Fusiona reglas repetidas, no inventes nada que no se deduzca de sus palabras, y no borres datos de formación ni experiencia. ' +
      'Responde solo con el documento.',
    messages: [
      {
        role: 'user',
        content: `PERFIL ACTUAL:\n${profile}\n\nOPINIONES NUEVAS:\n${feedback.map((f) => `- ${f}`).join('\n')}`,
      },
    ],
  });
  const out = textOf(msg);
  if (out.length < profile.length * 0.5) throw new Error('El perfil nuevo es sospechosamente corto; no se guarda.');
  return out;
}

// --- 3. Redactar una carta de presentación ---------------------------------

export async function draftLetter(params: {
  profile: string;
  cv: string | null;
  company: string;
  title: string | null;          // null = candidatura espontánea
  description: string | null;
  changeRequest?: string;        // "pedir cambios"
  previous?: string;
}): Promise<string> {
  const spontaneous = !params.title;
  const task = params.changeRequest
    ? `Reescribe la carta anterior aplicando este cambio que pide el candidato: "${params.changeRequest}".\n\nCARTA ANTERIOR:\n${params.previous}`
    : spontaneous
      ? `Escribe una carta de candidatura espontánea para ${params.company}, que no tiene ofertas publicadas.`
      : `Escribe la carta de presentación para la oferta "${params.title}" de ${params.company}.`;

  const msg = await ai().messages.create({
    model: MODEL_SMART(),
    max_tokens: 3000,
    system: profileSystem(
      params.profile,
      'Redactas cartas de presentación para un estudiante de máster de telecomunicación que busca prácticas en RF. ' +
        'Reglas: máximo 250 palabras; español salvo que la oferta esté en inglés; tono directo y profesional, sin frases hechas ' +
        '("me apasiona", "soy una persona proactiva"); conecta 2 o 3 cosas concretas de su formación o de sus proyectos con lo que pide el puesto; ' +
        'usa SOLO hechos que estén en el perfil o el CV, nunca inventes experiencia, notas ni herramientas; ' +
        'termina con una frase de disponibilidad según lo que diga el perfil. Devuelve solo la carta, sin comentarios.',
    ),
    messages: [
      {
        role: 'user',
        content: [
          `CV:\n${params.cv ?? '(aún no hay CV cargado: usa solo el perfil)'}`,
          params.description ? `OFERTA:\n${params.description.slice(0, 10000)}` : '',
          task,
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    ],
  });
  return textOf(msg);
}

// --- 4. Explicar en detalle por qué encaja (botón "¿Por qué?") -------------

export async function explainOffer(profile: string, company: string, title: string, description: string | null) {
  const msg = await ai().messages.create({
    model: MODEL_FAST(),
    max_tokens: 1500,
    system: profileSystem(
      profile,
      'Explica en 3 a 5 viñetas cortas, en español, qué encaja y qué no de esta oferta con el perfil del candidato. ' +
        'Sé concreto y honesto, cita requisitos de la oferta. Sin introducción.',
    ),
    messages: [{ role: 'user', content: `${company} — ${title}\n\n${(description ?? '').slice(0, 10000)}` }],
  });
  return textOf(msg);
}

// --- 5. Resumir qué cambió en una página vigilada (organismos sin plataforma)

export async function summarizePageChange(company: string, oldText: string, newText: string) {
  const msg = await ai().messages.create({
    model: MODEL_FAST(),
    max_tokens: 1500,
    system:
      'Comparas dos versiones del texto de la página de empleo de un organismo. ' +
      'Di en 1 a 3 frases, en español, si ha aparecido alguna vacante o convocatoria nueva y cuál. ' +
      'Si el cambio es irrelevante (fechas, menús, cookies), responde exactamente: IRRELEVANTE',
    messages: [
      {
        role: 'user',
        content: `Organismo: ${company}\n\nANTES:\n${oldText.slice(0, 8000)}\n\nAHORA:\n${newText.slice(0, 8000)}`,
      },
    ],
  });
  return textOf(msg);
}
