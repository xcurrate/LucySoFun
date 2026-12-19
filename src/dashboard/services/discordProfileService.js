const https = require('https');

// Jangan pernah log token mentah. Cukup panjangnya untuk diagnosa.
function maskToken(token) {
    const value = String(token || '');
    return value ? `len=${value.length}` : 'kosong';
}

function createDiscordHttpError(status, bodyText, headers, token) {
    let parsed = null;
    try {
        parsed = bodyText ? JSON.parse(bodyText) : null;
    } catch {
        parsed = null;
    }
    const message = parsed?.message || String(bodyText || '').slice(0, 200) || 'Unknown error';
    const error = new Error(`Discord HTTP ${status}: ${message}${parsed?.code !== undefined ? ` (code ${parsed.code})` : ''}`);
    error.status = status;
    error.code = parsed?.code;
    error.body = parsed;
    error.retryAfter = headers?.['retry-after'] || parsed?.retry_after;
    error.token = maskToken(token);
    return error;
}

function hintForStatus(status, error = {}) {
    if (status === 401) return 'Token invalid/expired (401). Perbarui token akun.';
    if (status === 403) return 'Akses ditolak Discord (403).';
    if (status === 429) return `Rate limited Discord (429). Coba lagi setelah ${error.retryAfter || '?'} detik.`;
    if (status >= 500) return `Discord sedang error (${status}). Coba lagi nanti.`;
    if (['ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNRESET'].includes(error.code)) {
        return `Koneksi ke Discord gagal (${error.code}). Cek internet/DNS/firewall.`;
    }
    return 'Gagal mengambil data akun dari Discord.';
}

function fetchCurrentProfile(token) {
    const tokenValue = String(token || '').trim();
    if (!tokenValue) {
        const error = new Error('Token kosong.');
        error.code = 'EMPTY_TOKEN';
        error.token = 'kosong';
        return Promise.reject(error);
    }

    const options = {
        hostname: 'discord.com',
        path: '/api/v9/users/@me',
        method: 'GET',
        headers: {
            'Authorization': tokenValue,
            'Content-Type': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        }
    };

    return new Promise((resolve, reject) => {
        const request = https.request(options, (response) => {
            let data = '';
            response.on('data', (chunk) => { data += chunk; });
            response.on('end', () => {
                const status = response.statusCode || 0;
                if (status < 200 || status >= 300) {
                    return reject(createDiscordHttpError(status, data, response.headers, tokenValue));
                }
                try {
                    resolve(data ? JSON.parse(data) : {});
                } catch {
                    const error = new Error(`Respons Discord bukan JSON (HTTP ${status}): ${String(data).slice(0, 200)}`);
                    error.status = status;
                    error.code = 'BAD_JSON';
                    error.body = String(data).slice(0, 500);
                    error.token = maskToken(tokenValue);
                    reject(error);
                }
            });
        });

        request.on('error', (error) => {
            error.code = error.code || 'NETWORK_ERROR';
            error.token = maskToken(tokenValue);
            reject(error);
        });
        request.end();
    });
}

module.exports = { fetchCurrentProfile, maskToken, createDiscordHttpError, hintForStatus };
