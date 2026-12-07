// Cerebro del bot: botones y mensajes libres.
// Los mensajes libres los entiende Claude con "herramientas" que tocan tu base de datos,
// así puedes escribir como hablas: "¿qué tengo pendiente?", "añade Sateliot", un enlace...
import Anthropic from '@anthropic-ai/sdk';
import { db, getProfile, getSetting, setSetting } from './db.js';
import { ai, explainOffer, scoreOffer } from './ai.js';
import { MODEL_FAST } from './env.js';
import { send, esc, answerCallback, editButtons, typing } from './telegram.js';
import { offerCard, discardButtons, DISCARD_REASONS } from './cards.js';
import { addFeedback, maybeLearn } from './learn.js';
import {
  prepareApplication,
  reviseDraft,
  saveOwnVersion,
  approveDraft,
  markSent,
  prepareFollowUp,
} from './apply.js';
import { getText, htmlToText } from '../scrapers/types.js';

type Waiting =
  | null
  | { tipo: 'motivo'; offer_id: string }
  | { tipo: 'cambios'; draft_id: string }
  | { tipo: 'version_propia'; draft_id: string }
  | { tipo: 'respuesta'; question_id: string };

// ---------------------------------------------------------------- botones
export async function handleCallback(cb: any) {
  const [action, id, extra] = String(cb.data).split(':');
  const chatId = cb.message?.chat?.id;
  const msgId = cb.message?.message_id;
  await answerCallback(cb.id).catch(() => undefined);

  switch (action) {
    case 'i': { // Me interesa
      await db().from('offers').update({ decision: 'interesa' }).eq('id', id);
      const o = await offerTitle(id);
      await addFeedback('interesa', `Le interesa: ${o}`, id);
      if (chatId && msgId) await editButtons(chatId, msgId, [[{ text: 'Preparar candidatura', data: `p:${id}` }]]);
      await send('Apuntada como interesante. ¿Te preparo la carta? Pulsa "Preparar candidatura" cuando quieras.');
      break;
    }
    case 'd': // Descartar -> pedir motivo
      if (chatId && msgId) await editButtons(chatId, msgId, discardButtons(id));
      break;
    case 'r': { // Motivo del descarte
      await db()
        .from('offers')
        .update({ decision: 'descartada', discard_reason: DISCARD_REASONS[extra] ?? extra })
        .eq('id', id);
      if (chatId && msgId) await editButtons(chatId, msgId, undefined);
      if (extra === 'otro') {
        await setSetting('esperando', { tipo: 'motivo', offer_id: id });
        await send('Escríbeme el motivo en una frase.');
      } else {
        await addFeedback('descartada', `Descarta "${await offerTitle(id)}" porque: ${DISCARD_REASONS[extra]}`, id);
        await send('Descartada. Lo tendré en cuenta.');
      }
      break;
    }
    case 'w': { // ¿Por qué?
      await typing();
      const { data: o } = await db().from('offers').select('title, description, companies(name)').eq('id', id).single();
      const profile = await getProfile();
      const why = await explainOffer(profile.content, (o as any).companies.name, o!.title, o!.description);
      await send(esc(why));
      break;
    }
    case 'p': // Preparar candidatura
      await typing();
      await prepareApplication({ offerId: id });
      break;
    case 'a':
      await approveDraft(id);
      if (chatId && msgId) await editButtons(chatId, msgId, undefined);
      break;
    case 'c':
      await setSetting('esperando', { tipo: 'cambios', draft_id: id });
      await send('¿Qué cambio en la carta? Escríbelo en una frase (por ejemplo: "más corta y menciona CST").');
      break;
    case 'e':
      await setSetting('esperando', { tipo: 'version_propia', draft_id: id });
      await send('Copia la carta, edítala y mándamela aquí. La guardaré como definitiva.');
      break;
    case 's':
      await markSent(id);
      if (chatId && msgId) await editButtons(chatId, msgId, undefined);
      break;
    case 'f':
      await typing();
      await prepareFollowUp(id);
      break;
    case 'n':
      await db()
        .from('applications')
        .update({ follow_up_at: new Date(Date.now() + 4 * 24 * 3600e3).toISOString() })
        .eq('id', id);
      await send('Vale, te lo vuelvo a recordar en unos días.');
      break;
    case 'ok': // aceptar empresa propuesta por el explorador
      await db().from('companies').update({ status: 'activa' }).eq('id', id);
      await send('Añadida a tus empresas. Revisaré su web de empleo.');
      break;
    case 'no':
      await db().from('companies').update({ status: 'descartada' }).eq('id', id);
      await send('Descartada.');
      break;
  }
}

async function offerTitle(id: string) {
  const { data } = await db().from('offers').select('title, companies(name)').eq('id', id).single();
  return `${data?.title} (${(data as any)?.companies?.name})`;
}

// ---------------------------------------------------------------- mensajes
export async function handleMessage(msg: any) {
  const text: string = (msg.text ?? '').trim();
  if (!text) return;

  if (text === '/start') {
    await send(
      `Hola. Tu chat id es <code>${msg.chat.id}</code>. Ya estoy en marcha: cada mañana te mando el resumen y te aviso al momento si sale algo muy bueno. Escríbeme lo que quieras.`,
      undefined,
      String(msg.chat.id),
    );
    return;
  }
  if (text === '/pausa') {
    await setSetting('pausa', true);
    await send('Pausado. Sigo guardando ofertas, pero no te escribo hasta que pongas /seguir.');
    return;
  }
  if (text === '/seguir') {
    await setSetting('pausa', false);
    await send('De vuelta. Mañana te llega el resumen con lo que se haya acumulado.');
    return;
  }

  // ¿Estábamos esperando algo concreto?
  const waiting = await getSetting<Waiting>('esperando', null);
  if (waiting) {
    await setSetting('esperando', null);
    if (waiting.tipo === 'motivo') {
      await addFeedback('descartada', `Descarta "${await offerTitle(waiting.offer_id)}" porque: ${text}`, waiting.offer_id);
      await send('Apuntado.');
      return;
    }
    if (waiting.tipo === 'cambios') {
      await typing();
      await reviseDraft(waiting.draft_id, text);
      return;
    }
    if (waiting.tipo === 'version_propia') {
      await saveOwnVersion(waiting.draft_id, text);
      return;
    }
    if (waiting.tipo === 'respuesta' && /\?\s*$/.test(text)) {
      // Es una pregunta tuya, no la respuesta a la del bot: la pregunta pendiente sigue ahí
      await setSetting('esperando', waiting);
      await chat(text);
      return;
    }
    if (waiting.tipo === 'respuesta') {
      const { data: q } = await db()
        .from('questions')
        .update({ answer: text, answered_at: new Date().toISOString() })
        .eq('id', waiting.question_id)
        .select('question')
        .single();
      await addFeedback('respuesta', `A la pregunta "${q?.question}" responde: ${text}`);
      await send('Gracias, lo añado a tu perfil.');
      return;
    }
  }

  await chat(text);
}

// ---------------------------------------------------------------- conversación libre
const TOOLS: Anthropic.Tool[] = [
  {
    name: 'ofertas_pendientes',
    description: 'Lista las ofertas sin decidir (ni interesa ni descartada), ordenadas por puntuación.',
    input_schema: { type: 'object', properties: { minimo: { type: 'number', description: 'Puntuación mínima, por defecto 0' } } },
  },
  {
    name: 'candidaturas',
    description: 'Lista las candidaturas con su estado (preparando, enviada, entrevista...).',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'anadir_empresa',
    description: 'Añade una empresa u organismo a la lista de seguimiento. Queda como "por verificar" hasta que se configure su web de empleo.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string' },
        sector: { type: 'string' },
        ubicacion: { type: 'string' },
        web_empleo: { type: 'string', description: 'URL de su página "Trabaja con nosotros", si el usuario la da' },
      },
      required: ['nombre'],
    },
  },
  {
    name: 'analizar_enlace',
    description: 'Descarga una oferta desde un enlace que pega el usuario, la puntúa con su perfil y la guarda.',
    input_schema: {
      type: 'object',
      properties: { url: { type: 'string' }, empresa: { type: 'string', description: 'Nombre de la empresa si se sabe' } },
      required: ['url'],
    },
  },
  {
    name: 'preparar_candidatura',
    description: 'Prepara el borrador de carta para una oferta guardada (por id) o una candidatura espontánea a una empresa (por nombre). El borrador se le enseña al usuario para aprobar; nunca se envía solo.',
    input_schema: {
      type: 'object',
      properties: { oferta_id: { type: 'string' }, empresa: { type: 'string' } },
    },
  },
  {
    name: 'ver_perfil',
    description: 'Devuelve el perfil de búsqueda actual del usuario (lo que busca y las reglas aprendidas).',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'anotar_preferencia',
    description: 'Guarda una preferencia que el usuario dice sobre su búsqueda (ej.: "no quiero nada de software") para que se incorpore al perfil.',
    input_schema: { type: 'object', properties: { texto: { type: 'string' } }, required: ['texto'] },
  },
];

async function runTool(name: string, input: any): Promise<string> {
  switch (name) {
    case 'ofertas_pendientes': {
      const { data } = await db()
        .from('offers')
        .select('id, title, score, score_reason, url, companies(name)')
        .eq('decision', 'pendiente')
        .gte('score', input.minimo ?? 0)
        .order('score', { ascending: false })
        .limit(15);
      return JSON.stringify(data ?? []);
    }
    case 'candidaturas': {
      const { data } = await db()
        .from('applications')
        .select('id, status, applied_at, follow_up_at, companies(name), offers(title)')
        .order('created_at', { ascending: false })
        .limit(30);
      return JSON.stringify(data ?? []);
    }
    case 'anadir_empresa': {
      const { error } = await db().from('companies').insert({
        name: input.nombre,
        sector: input.sector ?? null,
        location: input.ubicacion ?? null,
        careers_url: input.web_empleo ?? null,
        platform: 'por_verificar',
        status: 'activa',
      });
      if (error) return error.code === '23505' ? 'Ya estaba en la lista.' : `Error: ${error.message}`;
      return 'Añadida. Queda pendiente configurar su web de empleo (plataforma "por verificar").';
    }
    case 'analizar_enlace': {
      const raw = await getText(input.url);
      const text = htmlToText(raw)?.slice(0, 15000) ?? '';
      const title = (raw.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ?? 'Oferta').trim();
      const companyName = input.empresa ?? 'Desconocida';
      let { data: company } = await db().from('companies').select('id').ilike('name', companyName).maybeSingle();
      if (!company) {
        const ins = await db()
          .from('companies')
          .insert({ name: companyName, platform: 'none', status: 'activa' })
          .select('id')
          .single();
        company = ins.data;
      }
      const profile = await getProfile();
      const s = await scoreOffer(profile.content, { company: companyName, title, location: null, description: text, url: input.url });
      const { data: offer } = await db()
        .from('offers')
        .upsert(
          { company_id: company!.id, external_id: input.url, title, url: input.url, description: text, score: s.score, score_reason: s.reason, kind: s.kind },
          { onConflict: 'company_id,external_id' },
        )
        .select('id')
        .single();
      const card = offerCard({ id: offer!.id, title, company: companyName, location: null, url: input.url, score: s.score, score_reason: s.reason, kind: s.kind });
      await send(card.text, card.buttons);
      return `Analizada y enviada como tarjeta: ${s.score}/100. ${s.reason}`;
    }
    case 'preparar_candidatura': {
      if (input.oferta_id) {
        await prepareApplication({ offerId: input.oferta_id });
      } else if (input.empresa) {
        const { data: c } = await db().from('companies').select('id').ilike('name', `%${input.empresa}%`).limit(1).maybeSingle();
        if (!c) return `No tengo "${input.empresa}" en la lista. Añádela primero.`;
        await prepareApplication({ companyId: c.id });
      } else return 'Falta oferta o empresa.';
      return 'Borrador enviado al usuario para que lo apruebe.';
    }
    case 'ver_perfil':
      return (await getProfile()).content;
    case 'anotar_preferencia':
      await addFeedback('nota', input.texto);
      await maybeLearn(true);
      return 'Preferencia guardada e incorporada al perfil.';
  }
  return 'Herramienta desconocida';
}

async function chat(text: string) {
  await typing();
  await db().from('messages').insert({ role: 'user', content: text });
  const { data: history } = await db()
    .from('messages')
    .select('role, content')
    .order('id', { ascending: false })
    .limit(12);
  const messages: Anthropic.MessageParam[] = (history ?? [])
    .reverse()
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
  // La API exige empezar por un mensaje del usuario
  while (messages.length && messages[0].role !== 'user') messages.shift();

  const profile = (await getProfile()).content;
  const system =
    'Eres el asistente personal de búsqueda de empleo del usuario. Su perfil (qué busca, formación y reglas aprendidas) está abajo. ' +
    'Hablas por Telegram: respuestas cortas, en español, directas, sin markdown (texto plano). ' +
    'Usa las herramientas para consultar o cambiar sus datos; no inventes ofertas ni empresas. ' +
    'Nunca envías nada en su nombre: preparas borradores y él decide. ' +
    `Hoy es ${new Date().toLocaleDateString('es-ES', { timeZone: 'Europe/Madrid' })}.\n\n<perfil>\n${profile}\n</perfil>`;

  let reply = '';
  for (let turn = 0; turn < 5; turn++) {
    const res = await ai().messages.create({ model: MODEL_FAST(), max_tokens: 3000, system, tools: TOOLS, messages });
    const toolUses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    reply = res.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();
    if (res.stop_reason !== 'tool_use' || toolUses.length === 0) break;

    messages.push({ role: 'assistant', content: res.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const t of toolUses) {
      let out: string;
      try {
        out = await runTool(t.name, t.input);
      } catch (e: any) {
        out = `Error: ${e?.message ?? e}`;
      }
      results.push({ type: 'tool_result', tool_use_id: t.id, content: out.slice(0, 20000) });
    }
    messages.push({ role: 'user', content: results });
  }

  if (reply) {
    await send(esc(reply));
    await db().from('messages').insert({ role: 'assistant', content: reply });
  }
}
