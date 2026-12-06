// Conecta Telegram con tu despliegue de Vercel. Se ejecuta una vez:
//   npm run set-webhook -- https://tu-proyecto.vercel.app
import { setWebhook } from '../lib/telegram.js';
import { env } from '../lib/env.js';

const base = process.argv[2];
if (!base) {
  console.error('Uso: npm run set-webhook -- https://tu-proyecto.vercel.app');
  process.exit(1);
}
await setWebhook(`${base.replace(/\/$/, '')}/api/telegram`, env('TELEGRAM_WEBHOOK_SECRET'));
console.log('Webhook configurado. Escribe /start a tu bot.');
