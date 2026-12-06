// Candidaturas y borradores. Regla de oro: el bot prepara, tú apruebas y tú envías.
import { db, getProfile } from './db.js';
import { draftLetter } from './ai.js';
import { send, esc } from './telegram.js';
import { draftButtons, sentButton } from './cards.js';

// Crea (o reutiliza) la candidatura y manda el borrador de carta para aprobar.
export async function prepareApplication(opts: { offerId?: string; companyId?: string }) {
  let companyId = opts.companyId;
  let offer: any = null;
  if (opts.offerId) {
    const { data, error } = await db()
      .from('offers')
      .select('id, title, description, company_id, companies(name)')
      .eq('id', opts.offerId)
      .single();
    if (error) throw error;
    offer = data;
    companyId = data.company_id;
  }
  if (!companyId) throw new Error('Falta empresa u oferta');

  const { data: company } = await db().from('companies').select('id, name').eq('id', companyId).single();

  let { data: app } = await db()
    .from('applications')
    .select('id')
    .eq('company_id', companyId)
    .eq(offer ? 'offer_id' : 'status', offer ? offer.id : 'preparando')
    .limit(1)
    .maybeSingle();
  if (!app) {
    const ins = await db()
      .from('applications')
      .insert({ company_id: companyId, offer_id: offer?.id ?? null })
      .select('id')
      .single();
    if (ins.error) throw ins.error;
    app = ins.data;
  }

  const profile = await getProfile();
  const letter = await draftLetter({
    profile: profile.content,
    cv: profile.cv_text,
    company: company!.name,
    title: offer?.title ?? null,
    description: offer?.description ?? null,
  });
  const { data: draft, error: dErr } = await db()
    .from('drafts')
    .insert({ application_id: app!.id, kind: offer ? 'carta' : 'espontanea', content: letter })
    .select('id')
    .single();
  if (dErr) throw dErr;

  await send(
    `Borrador de carta para <b>${esc(company!.name)}</b>${offer ? ` — ${esc(offer.title)}` : ' (candidatura espontánea)'}:\n\n${esc(letter)}`,
    draftButtons(draft.id),
  );
}

// "Pedir cambios": nueva versión del borrador con lo que has pedido.
export async function reviseDraft(draftId: string, changeRequest: string) {
  const { data: old, error } = await db()
    .from('drafts')
    .select('id, content, version, kind, application_id, applications(company_id, offer_id, companies(name), offers(title, description))')
    .eq('id', draftId)
    .single();
  if (error) throw error;
  const a: any = old.applications;
  const profile = await getProfile();
  const letter = await draftLetter({
    profile: profile.content,
    cv: profile.cv_text,
    company: a.companies.name,
    title: a.offers?.title ?? null,
    description: a.offers?.description ?? null,
    changeRequest,
    previous: old.content,
  });
  await db().from('drafts').update({ status: 'sustituido' }).eq('id', draftId);
  const { data: draft } = await db()
    .from('drafts')
    .insert({ application_id: old.application_id, kind: old.kind, content: letter, version: old.version + 1 })
    .select('id')
    .single();
  await send(`Versión ${old.version + 1}:\n\n${esc(letter)}`, draftButtons(draft!.id));
}

// "Lo edito yo": guardas tu versión, que queda aprobada.
export async function saveOwnVersion(draftId: string, text: string) {
  const { data: old } = await db().from('drafts').select('application_id, kind, version').eq('id', draftId).single();
  await db().from('drafts').update({ status: 'sustituido' }).eq('id', draftId);
  await db()
    .from('drafts')
    .insert({ application_id: old!.application_id, kind: old!.kind, content: text, version: old!.version + 1, status: 'aprobado' });
  await send('Guardada tu versión como definitiva. Cuando envíes la candidatura, pulsa el botón.', sentButton(old!.application_id));
}

export async function approveDraft(draftId: string) {
  const { data: d } = await db().from('drafts').update({ status: 'aprobado' }).eq('id', draftId).select('application_id, content').single();
  await send(
    `Aprobada. Aquí la tienes limpia para copiarla:\n\n${esc(d!.content)}\n\nEnvíala tú desde la web de la empresa o por correo, y pulsa el botón cuando lo hayas hecho.`,
    sentButton(d!.application_id),
  );
}

export async function markSent(applicationId: string) {
  const now = new Date();
  const followUp = new Date(now.getTime() + 7 * 24 * 3600e3);
  await db()
    .from('applications')
    .update({ status: 'enviada', applied_at: now.toISOString(), follow_up_at: followUp.toISOString() })
    .eq('id', applicationId);
  await send(`Apuntado como enviada. Si en una semana no hay respuesta, te aviso.`);
}

export async function prepareFollowUp(applicationId: string) {
  const { data: a } = await db()
    .from('applications')
    .select('id, applied_at, companies(name), offers(title)')
    .eq('id', applicationId)
    .single();
  const app: any = a;
  const profile = await getProfile();
  const text = await draftLetter({
    profile: profile.content,
    cv: null,
    company: app.companies.name,
    title: app.offers?.title ?? null,
    description: null,
    changeRequest:
      'Convierte esto en un correo de seguimiento breve (máximo 90 palabras) para preguntar por el estado de la candidatura enviada hace una semana, educado y sin insistir.',
    previous: '(no aplica)',
  });
  const { data: draft } = await db()
    .from('drafts')
    .insert({ application_id: applicationId, kind: 'seguimiento', content: text })
    .select('id')
    .single();
  await send(`Borrador de seguimiento para <b>${esc(app.companies.name)}</b>:\n\n${esc(text)}`, draftButtons(draft!.id));
  await db().from('applications').update({ follow_up_at: null }).eq('id', applicationId);
}
