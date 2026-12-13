// ============================================
// Конфігурація застосунку
// ============================================
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');

// Завантажуємо .env ДО читання змінних, інакше значення з файлу не діють
try {
    const envPath = path.join(__dirname, '.env');
    if (fs.existsSync(envPath)) {
        fs.readFileSync(envPath, 'utf8').split('\n').forEach(line => {
            const [k, ...v] = line.trim().split('=');
            if (k && !k.startsWith('#') && !process.env[k]) process.env[k] = v.join('=');
        });
    }
} catch {}

if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
    console.error('❌  JWT_SECRET не задано в production! Встановіть змінну середовища JWT_SECRET.');
    process.exit(1);
}

// Без JWT_SECRET беремо випадковий секрет на час роботи процесу.
// Відомий запасний рядок у коді дозволяв підробити токен будь-кого, зокрема адміна.
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
    JWT_SECRET = crypto.randomBytes(48).toString('hex');
    console.warn('⚠️  JWT_SECRET не задано: використовується випадковий секрет, після перезапуску всім доведеться увійти знову.');
}

const PORT          = process.env.PORT || 3000;
const INITIAL_ADMIN = (process.env.INITIAL_ADMIN || 'bodik').toLowerCase();

module.exports = { JWT_SECRET, PORT, INITIAL_ADMIN };
