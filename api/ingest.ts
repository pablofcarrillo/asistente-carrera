// Recibe ofertas desde fuera del rastreador (por ahora, las alertas de LinkedIn
// que llegan a tu Gmail, enviadas por el Apps Script de integrations/gmail-linkedin.gs).
// Cada oferta pasa por el mismo proceso que las del rastreador: duplicados -> criba -> IA -> aviso.
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { db, getProfile, getSetting } from '../src/lib/db.js';
import { prefilter } from '../src/lib/prefilter.js';
import { scoreOffer } from '../src/lib/ai.js';
import { send, esc } from '../src/lib/telegram.js';
import { offerCard } from '../src/lib/cards.js';
import { htmlToText, UA } from '../src/scrapers/types.js';
import * as cheerio from 'cheerio';

export const config = { maxDuration: 60 };

interface Incoming {
  source: string;        // 'linkedin'
  job_id: string;        // id de la oferta en la fuente
  title: string;
  company: string;
  location?: string;
  url: string;
}

const MAX_PER_CALL = 8;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).send('POST');
  if (req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).send('no');

  const items: Incoming[] = (req.body?.offers ?? []).slice(0, MAX_PER_CALL);
  const zone = await getSetting<{ terminos: string[] }>('zona', { terminos: [] });
  const alertAt = Number(await getSetting('umbral_aviso', 85));
  const paused = await getSetting<boolean>('pausa', false);
  const profile = (await getProfile()).content;

  const result = { received: items.length, new: 0, duplicates: 0, scored: 0, alerted: 0, errors: [] as string[] };

  for (const it of items) {
    try {
      if (!it.title || !it.company || !it.job_id) continue;
      const company = await findOrCreateCompany(it.company, it.location);
      const externalId = `${it.source}:${it.job_id}`;

      // Duplicado: mismo id de fuente, o mismo puesto ya visto en la web de la empresa
      const { data: same } = await db()
        .from('offers')
        .select('id')
        .eq('company_id', company.id)
        .or(`external_id.eq."${externalId}",title.ilike."${escapeLike(it.title)}"`)
        .limit(1);
      if (same?.length) {
        result.duplicates++;
        continue;
      }

      const description = await fetchLinkedInDescription(it.job_id);
      const pf = prefilter({ title: it.title, location: it.location, description }, zone.terminos);

      const { data: ins, error } = await db()
        .from('offers')
        .insert({
          company_id: company.id,
          external_id: externalId,
          title: it.title,
          location: it.location ?? null,
          url: it.url,
          description,
          prefilter_pass: pf.pass,
          score_reason: pf.pass ? null : `Descartada sin IA: ${pf.reason}`,
        })
        .select('id')
        .single();
      if (error) {
        if (error.code === '23505') {
          result.duplicates++;
          continue;
        }
        throw error;
      }
      result.new++;
      if (!pf.pass) continue;

      const s = await scoreOffer(profile, {
        company: company.name,
        title: it.title,
        location: it.location ?? null,
        description,
        url: it.url,
      });
      result.scored++;
      await db().from('offers').update({ score: s.score, score_reason: s.reason, kind: s.kind }).eq('id', ins.id);
      if (s.question) await db().from('questions').insert({ offer_id: ins.id, question: s.question });

      if (s.score >= alertAt && !paused) {
        const card = offerCard({
          id: ins.id,
          title: it.title,
          company: company.name,
          location: it.location ?? null,
          url: it.url,
          score: s.score,
          score_reason: s.reason,
          kind: s.kind,
        });
        await send(`Oferta nueva que encaja mucho (vía LinkedIn)\n\n${card.text}`, card.buttons);
        if (s.question) await send(`Una duda sobre esta: ${esc(s.question)}\n(Contéstame escribiendo aquí.)`);
        await db().from('offers').update({ notified_at: new Date().toISOString() }).eq('id', ins.id);
        result.alerted++;
      }
    } catch (e: any) {
      result.errors.push(`${it.company} / ${it.title}: ${String(e?.message ?? e).slice(0, 200)}`);
    }
  }
  return res.status(200).json(result);
}

function escapeLike(s: string): string {
  // Para el filtro .or() de PostgREST: quitamos comas y paréntesis, que rompen la sintaxis
  return s.replace(/[,()%*"\\]/g, ' ').trim();
}

async function findOrCreateCompany(name: string, location?: string) {
  const clean = name.trim();
  const { data } = await db().from('companies').select('id, name').ilike('name', clean).limit(1);
  if (data?.length) return data[0];
  // Nombre parecido ya existente (p. ej. "Indra Group" frente a "Indra")
  const first = clean.split(/\s+/)[0];
  if (first.length >= 4) {
    const { data: similar } = await db().from('companies').select('id, name').ilike('name', `${first}%`).limit(1);
    if (similar?.length) return similar[0];
  }
  const { data: created, error } = await db()
    .from('companies')
    .insert({ name: clean, location: location ?? null, platform: 'none', status: 'activa', notes: 'Añadida desde alertas de LinkedIn' })
    .select('id, name')
    .single();
  if (error) throw error;
  return created!;
}

// La página pública de la oferta en LinkedIn a veces se puede leer sin sesión.
// Si no, se puntúa solo con el título, la empresa y la ubicación.
async function fetchLinkedInDescription(jobId: string): Promise<string | null> {
  try {
    const r = await fetch(`https://www.linkedin.com/jobs/view/${jobId}/`, {
      headers: { 'user-agent': UA, 'accept-language': 'es-ES,es;q=0.9' },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const $ = cheerio.load(await r.text());
    const html = $('.show-more-less-html__markup').html() || $('.description__text').html();
    const txt = htmlToText(html);
    return txt && txt.length > 80 ? txt.slice(0, 12000) : null;
  } catch {
    return null;
  }
}
