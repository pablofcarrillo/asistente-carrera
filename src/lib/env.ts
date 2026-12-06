// Lectura de variables de entorno con error claro si falta alguna.
export function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') {
    throw new Error(`Falta la variable de entorno ${name}. Mira .env.example.`);
  }
  return v;
}

export const MODEL_FAST = () => env('MODEL_FAST', 'claude-haiku-5-5');
export const MODEL_SMART = () => env('MODEL_SMART', 'claude-sonnet-5-5');
