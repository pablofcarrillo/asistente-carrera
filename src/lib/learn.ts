// Aprendizaje: cada opinión se guarda y, cuando hay varias sin aplicar,
// la IA reescribe el perfil. Así cada semana puntúa mejor.
import { db, getProfile, saveProfile } from './db.js';
import { updateProfile } from './ai.js';

const BATCH = 4; // opiniones acumuladas antes de reescribir el perfil

export async function addFeedback(kind: 'interesa' | 'descartada' | 'respuesta' | 'nota', text: string, offerId?: string) {
  await db().from('feedback').insert({ kind, text, offer_id: offerId ?? null });
  return maybeLearn();
}

export async function maybeLearn(force = false): Promise<boolean> {
  const { data: pending } = await db()
    .from('feedback')
    .select('id, kind, text, created_at')
    .eq('applied', false)
    .order('created_at');
  if (!pending?.length || (!force && pending.length < BATCH)) return false;

  const profile = await getProfile();
  const lines = pending.map((f) => `[${f.kind}] ${f.text}`);
  const updated = await updateProfile(profile.content, lines);
  await saveProfile(updated);
  await db()
    .from('feedback')
    .update({ applied: true })
    .in('id', pending.map((f) => f.id));
  return true;
}
