// Lanza el resumen diario a mano, para probar:  npm run digest
import { sendDigest } from '../lib/digest.js';
console.log(await sendDigest());
