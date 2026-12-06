// Webhook de Telegram (Vercel). Telegram llama aquí cada vez que escribes o pulsas un botón.
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleCallback, handleMessage } from '../src/lib/bot.js';
import { send } from '../src/lib/telegram.js';

export const config = { maxDuration: 60 };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(200).send('ok');

  // 1. Solo aceptamos llamadas de Telegram (cabecera secreta fijada con setWebhook)
  if (req.headers['x-telegram-bot-api-secret-token'] !== process.env.TELEGRAM_WEBHOOK_SECRET) {
    return res.status(401).send('no');
  }

  const update = req.body ?? {};
  const chatId = String(update.message?.chat?.id ?? update.callback_query?.message?.chat?.id ?? '');

  // 2. Solo respondemos a tu chat. Cualquier otro se ignora en silencio
  //    (salvo /start, para que puedas averiguar tu chat id la primera vez).
  const allowed = process.env.TELEGRAM_CHAT_ID;
  if (allowed && chatId !== allowed) return res.status(200).send('ok');
  if (!allowed && update.message?.text !== '/start') return res.status(200).send('ok');

  try {
    if (update.callback_query) await handleCallback(update.callback_query);
    else if (update.message) await handleMessage(update.message);
  } catch (e: any) {
    console.error(e);
    if (allowed) await send(`Algo ha fallado: ${String(e?.message ?? e).slice(0, 300)}`).catch(() => undefined);
  }
  // Siempre 200: si no, Telegram reintenta y duplica mensajes
  return res.status(200).send('ok');
}
