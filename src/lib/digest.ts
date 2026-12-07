// Resumen de la mañana: ofertas nuevas ordenadas, preguntas pendientes,
// seguimientos que tocan y empresas cuyo rastreador puede estar roto.
import { db, getSetting } from './db.js';
import { send, esc } from './telegram.js';
import { offerCard } from './cards.js';

const MAX_CARDS = 6;

export async function sendDigest(): Promise<string> {
  if (await getSetting<boolean>('pausa', false)) return 'En pausa: no se envía resumen.';
  const minScore = Number(await getSetting('umbral_resumen', 50));

  const { data: offers, error } = await db()
    .from('offers')
    .select('id, title, location, url, score, score_reason, kind, companies(name)')
    .is('in_digest_at', null)
    .is('notified_at', null)
    .gte('score', minScore)
    .eq('decision', 'pendiente')
    .order('score', { ascending: false })
    .limit(30);
  if (error) throw error;

  const { count: screened } = await db()
    .from('offers')
    .select('id', { count: 'exact', head: true })
    .gte('first_seen_at', new Date(Date.now() - 24 * 3600e3).toISOString());

  const list = (offers ?? []) as any[];
  const header =
    list.length === 0
      ? `Buenos días. Ayer revisé ${screened ?? 0} ofertas nuevas y ninguna pasa de ${minScore}/100.`
      : `Buenos días. ${list.length} oferta${list.length === 1 ? '' : 's'} nueva${list.length === 1 ? '' : 's'} que te pueden encajar (de ${screened ?? 0} revisadas):`;
  await send(header);

  for (const o of list.slice(0, MAX_CARDS)) {
    const card = offerCard({ ...o, company: o.companies?.name ?? '' });
    await send(card.text, card.buttons);
  }
  if (list.length > MAX_CARDS) {
    await send(
      `Y ${list.length - MAX_CARDS} más con menos puntuación:\n` +
        list
          .slice(MAX_CARDS)
          .map((o) => `· ${o.score} — ${esc(o.title)} (${esc(o.companies?.name)})`)
          .join('\n') +
        '\nEscríbeme "enséñame las demás" si quieres verlas.',
    );
  }
  if (list.length) {
    await db()
      .from('offers')
      .update({ in_digest_at: new Date().toISOString() })
      .in('id', list.map((o) => o.id));
  }

  // Preguntas sin contestar (la más reciente)
  const { data: q } = await db()
    .from('questions')
    .select('id, question, offers(title, companies(name))')
    .is('answer', null)
    .order('asked_at', { ascending: false })
    .limit(1);
  if (q?.length) {
    const item: any = q[0];
    await send(`Una duda para afinar tu perfil (${esc(item.offers?.companies?.name)} — ${esc(item.offers?.title)}):\n${esc(item.question)}\nContéstame escribiendo aquí.`);
    await db().from('settings').upsert({ key: 'esperando', value: { tipo: 'respuesta', question_id: item.id } });
    await db().from('questions').update({ asked_at: new Date().toISOString() }).eq('id', item.id);
  }

  // Seguimientos que tocan hoy
  const { data: follow } = await db()
    .from('applications')
    .select('id, follow_up_at, companies(name)')
    .eq('status', 'enviada')
    .lte('follow_up_at', new Date().toISOString());
  for (const f of (follow ?? []) as any[]) {
    await send(`Hace una semana enviaste la candidatura a <b>${esc(f.companies?.name)}</b> y no hay respuesta. ¿Te preparo un correo de seguimiento?`, [
      [{ text: 'Sí, prepáralo', data: `f:${f.id}` }, { text: 'Todavía no', data: `n:${f.id}` }],
    ]);
  }

  // Salud del rastreador: empresas sin una pasada correcta en 3 días
  const { data: stale } = await db()
    .from('companies')
    .select('name, last_ok_at, platform')
    .eq('status', 'activa')
    .not('platform', 'in', '(por_verificar,none)')
    .or(`last_ok_at.is.null,last_ok_at.lt.${new Date(Date.now() - 3 * 24 * 3600e3).toISOString()}`);
  if (stale?.length) {
    await send(`Aviso técnico: no consigo leer la web de empleo de ${stale.map((s) => esc(s.name)).join(', ')} desde hace días. Habrá que revisarlas.`);
  }

  return `Resumen enviado: ${list.length} ofertas.`;
}
