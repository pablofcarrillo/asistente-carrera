// Resumen diario. Lo lanza el cron de Vercel (vercel.json) cada mañana.
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sendDigest } from '../src/lib/digest.js';
import { maybeLearn } from '../src/lib/learn.js';

export const config = { maxDuration: 60 };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Vercel manda "Authorization: Bearer <CRON_SECRET>" en las llamadas del cron
  if (req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).send('no');
  }
  try {
    await maybeLearn(true).catch((e) => console.error('learn', e)); // aplica lo aprendido ayer
    const result = await sendDigest();
    return res.status(200).send(result);
  } catch (e: any) {
    console.error(e);
    return res.status(500).send(String(e?.message ?? e));
  }
}
