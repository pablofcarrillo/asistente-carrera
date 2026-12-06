// Carga config/companies.json en Supabase (no duplica las que ya existen).
//   npm run seed
// Todas entran como "por_verificar": el siguiente paso es buscar la página de empleo
// propia de cada una ("Trabaja con nosotros") y fijar su plataforma y config.
import { readFile } from 'node:fs/promises';
import { db } from '../lib/db.js';

const list: any[] = JSON.parse(await readFile(new URL('../../config/companies.json', import.meta.url), 'utf8'));

const rows = list.map((c) => ({
  name: c.name,
  sector: c.sector ?? null,
  location: c.location ?? null,
  size: c.size ?? 'grande',
  careers_url: c.careers_url ?? null,
  platform: c.careers_url && c.platform ? c.platform : 'por_verificar',
  platform_config: c.platform_config ?? {},
  backup_sources: c.backup_sources ?? [],
  priority: c.priority ?? 'normal',
  notes: c.notes ?? null,
  status: 'activa',
}));

const { data, error } = await db().from('companies').upsert(rows, { onConflict: 'name', ignoreDuplicates: true }).select('name');
if (error) throw error;
console.log(`Cargadas ${data?.length ?? 0} empresas nuevas de ${rows.length}.`);
