// Rastreador: lo ejecuta GitHub Actions cada hora (de 7 a 23).
// Para cada empresa activa: lista ofertas -> guarda las nuevas -> criba gratis ->
// puntúa con IA las que pasan -> avisa al momento si superan el umbral.
//
// Uso:  npm run crawl                 (todas)
//       npm run crawl:one -- "GMV"    (una, para probar)
import { db, Company, getProfile, getSetting } from './lib/db.js';
import { SCRAPERS, pageText, hashText } from './scrapers/platforms.js';
import { getText, RawOffer } from './scrapers/types.js';
import { prefilter } from './lib/prefilter.js';
import { scoreOffer, summarizePageChange } from './lib/ai.js';
import { send, esc } from './lib/telegram.js';
import { offerCard } from './lib/cards.js';

const MAX_SCORED_PER_RUN = 60; // tope de seguridad de gasto por pasada

async function main() {
  const only = process.argv.includes('--company') ? process.argv[process.argv.indexOf('--company') + 1] : null;

  let q = db().from('companies').select('*').eq('status', 'activa');
  if (only) q = q.ilike('name', `%${only}%`);
  const { data: companies, error } = await q;
  if (error) throw error;

  const paused = await getSetting<boolean>('pausa', false);
  const alertAt = Number(await getSetting('umbral_aviso', 85));
  const zone = await getSetting<{ terminos: string[] }>('zona', { terminos: [] });
  const profile = (await getProfile()).content;

  let scoredThisRun = 0;
  const summary: string[] = [];

  for (const c of (companies ?? []) as Company[]) {
    try {
      if (c.platform === 'page_watch') {
        await watchPage(c, paused);
        continue;
      }
      const scraper = SCRAPERS[c.platform_config?.connector ?? c.platform];
      if (!scraper) continue; // por_verificar, none...

      const listed = await scraper.list(c);
      const fresh = await onlyNew(c, listed);
      // Primera lectura de una empresa: todo es "nuevo"; no avisamos al momento, va al resumen
      const firstRun = !c.last_ok_at;

      for (const raw of fresh) {
        if (!raw.description && scraper.detail) {
          raw.description = await scraper.detail(c, raw).catch(() => null);
        }
        const pf = prefilter(raw, zone.terminos);
        const { data: inserted, error: insErr } = await db()
          .from('offers')
          .insert({
            company_id: c.id,
            external_id: raw.external_id,
            title: raw.title,
            location: raw.location ?? null,
            url: raw.url ?? null,
            description: raw.description ?? null,
            published_at: raw.published_at ?? null,
            prefilter_pass: pf.pass,
            score_reason: pf.pass ? null : `Descartada sin IA: ${pf.reason}`,
          })
          .select('id')
          .single();
        if (insErr) {
          if (insErr.code === '23505') continue; // ya existía (carrera entre pasadas)
          throw insErr;
        }
        if (!pf.pass || scoredThisRun >= MAX_SCORED_PER_RUN) continue;

        const s = await scoreOffer(profile, {
          company: c.name,
          title: raw.title,
          location: raw.location ?? null,
          description: raw.description ?? null,
          url: raw.url ?? null,
        });
        scoredThisRun++;
        await db()
          .from('offers')
          .update({ score: s.score, score_reason: s.reason, kind: s.kind })
          .eq('id', inserted.id);

        if (s.question) {
          await db().from('questions').insert({ offer_id: inserted.id, question: s.question });
        }

        if (s.score >= alertAt && !paused && !firstRun) {
          const card = offerCard({
            id: inserted.id,
            title: raw.title,
            company: c.name,
            location: raw.location ?? null,
            url: raw.url ?? null,
            score: s.score,
            score_reason: s.reason,
            kind: s.kind,
          });
          await send(`Oferta nueva que encaja mucho\n\n${card.text}`, card.buttons);
          if (s.question) await send(`Una duda sobre esta: ${esc(s.question)}\n(Contéstame escribiendo aquí.)`);
          await db().from('offers').update({ notified_at: new Date().toISOString() }).eq('id', inserted.id);
        }
      }

      await db()
        .from('companies')
        .update({
          last_ok_at: new Date().toISOString(),
          ...(fresh.length ? { last_new_offer_at: new Date().toISOString() } : {}),
        })
        .eq('id', c.id);
      await db().from('crawl_runs').insert({ company_id: c.id, ok: true, offers_found: listed.length, new_offers: fresh.length });
      summary.push(`${c.name}: ${listed.length} ofertas, ${fresh.length} nuevas`);
    } catch (e: any) {
      console.error(`[${c.name}]`, e?.message ?? e);
      await db().from('crawl_runs').insert({ company_id: c.id, ok: false, error: String(e?.message ?? e).slice(0, 500) });
      summary.push(`${c.name}: ERROR ${e?.message ?? e}`);
    }
  }

  // Ofertas que pasaron la criba pero se quedaron sin nota (por un fallo de la IA,
  // o porque llegaron por LinkedIn y la llamada se cortó): se puntúan ahora.
  const { data: pending } = await db()
    .from('offers')
    .select('id, title, location, url, description, companies(name)')
    .eq('prefilter_pass', true)
    .is('score', null)
    .eq('decision', 'pendiente')
    .order('first_seen_at', { ascending: false })
    .limit(Math.max(0, MAX_SCORED_PER_RUN - scoredThisRun));
  for (const o of (pending ?? []) as any[]) {
    try {
      const s = await scoreOffer(profile, {
        company: o.companies?.name ?? '',
        title: o.title,
        location: o.location,
        description: o.description,
        url: o.url,
      });
      scoredThisRun++;
      await db().from('offers').update({ score: s.score, score_reason: s.reason, kind: s.kind }).eq('id', o.id);
      if (s.question) await db().from('questions').insert({ offer_id: o.id, question: s.question });
      if (s.score >= alertAt && !paused) {
        const card = offerCard({ id: o.id, title: o.title, company: o.companies?.name ?? '', location: o.location, url: o.url, score: s.score, score_reason: s.reason, kind: s.kind });
        await send(`Oferta que encaja mucho\n\n${card.text}`, card.buttons);
        await db().from('offers').update({ notified_at: new Date().toISOString() }).eq('id', o.id);
      }
    } catch (e: any) {
      console.error(`[re-puntuar ${o.title}]`, e?.message ?? e);
    }
  }

  console.log(summary.join('\n'));
  console.log(`Puntuadas con IA en esta pasada: ${scoredThisRun}`);
}

// Devuelve solo las ofertas cuyo external_id no está ya guardado.
async function onlyNew(c: Company, listed: RawOffer[]): Promise<RawOffer[]> {
  if (listed.length === 0) return [];
  const ids = listed.map((o) => o.external_id);
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db()
      .from('offers')
      .select('external_id')
      .eq('company_id', c.id)
      .in('external_id', ids.slice(i, i + 200));
    if (error) throw error;
    data?.forEach((r) => known.add(r.external_id));
  }
  return listed.filter((o) => !known.has(o.external_id));
}

// Organismos con página "Trabaja con nosotros" sin lista estructurada.
async function watchPage(c: Company, paused: boolean) {
  const url = c.platform_config.url ?? c.careers_url;
  if (!url) throw new Error('page_watch sin URL');
  const text = pageText(await getText(url), c.platform_config.selector);
  const hash = hashText(text);

  if (!c.page_hash) {
    // Primera vez: solo guardamos la foto de la página.
    await db().from('companies').update({ page_hash: hash, platform_config: { ...c.platform_config, last_text: text.slice(0, 20000) }, last_ok_at: new Date().toISOString() }).eq('id', c.id);
    return;
  }
  if (hash === c.page_hash) {
    await db().from('companies').update({ last_ok_at: new Date().toISOString() }).eq('id', c.id);
    return;
  }

  const verdict = await summarizePageChange(c.name, c.platform_config.last_text ?? '', text);
  await db()
    .from('companies')
    .update({ page_hash: hash, platform_config: { ...c.platform_config, last_text: text.slice(0, 20000) }, last_ok_at: new Date().toISOString() })
    .eq('id', c.id);

  if (!verdict.startsWith('IRRELEVANTE')) {
    await db().from('offers').insert({
      company_id: c.id,
      external_id: `page:${hash.slice(0, 16)}`,
      title: `Cambio en la página de empleo de ${c.name}`,
      url,
      description: verdict,
      score: 80,
      score_reason: verdict,
      kind: 'desconocido',
    });
    if (!paused) await send(`<b>${esc(c.name)}</b> ha cambiado su página de empleo:\n${esc(verdict)}\n<a href="${esc(url)}">Abrir la página</a>`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
