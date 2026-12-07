import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { env } from './env.js';

let client: SupabaseClient | null = null;

export function db(): SupabaseClient {
  if (!client) {
    client = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { persistSession: false },
    });
  }
  return client;
}

// --- Tipos de las filas que más usamos ------------------------------------

export interface Company {
  id: string;
  name: string;
  sector: string | null;
  location: string | null;
  size: string | null;
  careers_url: string | null;
  platform: string;
  platform_config: Record<string, any>;
  backup_sources: string[];
  priority: string;
  status: string;
  page_hash: string | null;
  last_ok_at: string | null;
  last_new_offer_at: string | null;
}

export interface Offer {
  id: string;
  company_id: string;
  external_id: string;
  title: string;
  location: string | null;
  url: string | null;
  description: string | null;
  score: number | null;
  score_reason: string | null;
  kind: string | null;
  decision: string;
  first_seen_at: string;
  notified_at: string | null;
  companies?: { name: string } | null;
}

// --- Ajustes -----------------------------------------------------------------

export async function getSetting<T = any>(key: string, fallback: T): Promise<T> {
  const { data } = await db().from('settings').select('value').eq('key', key).maybeSingle();
  return (data?.value ?? fallback) as T;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  // La columna no admite NULL: "sin valor" se guarda borrando la fila
  // (getSetting devuelve entonces el valor por defecto).
  const { error } = value === null || value === undefined
    ? await db().from('settings').delete().eq('key', key)
    : await db().from('settings').upsert({ key, value });
  if (error) throw error;
}

// --- Perfil ----------------------------------------------------------------

export async function getProfile(): Promise<{ content: string; cv_text: string | null }> {
  const { data, error } = await db().from('profile').select('content, cv_text').eq('id', 1).single();
  if (error) throw error;
  return data;
}

export async function saveProfile(content: string): Promise<void> {
  const { error } = await db()
    .from('profile')
    .update({ content, updated_at: new Date().toISOString() })
    .eq('id', 1);
  if (error) throw error;
}
