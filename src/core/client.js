const { Client } = require('discord.js-selfbot-v13');
const log = require('../../logger');
const { accountPrefix } = require('../utils');
const statsService = require('../services/stats');

const WATCHDOG_MS = 60_000;
const STALE_MS = 120_000;
const RETRY_MS = 300_000;

// True bila client perlu di-login ulang (belum ada / tidak ready terlalu lama).
const shouldReconnect = (state, now = Date.now()) => {
    if (state.clientDeleted) return false;
    if (now < (state.clientNextReconnectAt || 0)) return false;
    if (state.client?.isReady?.() === true) return false;
    const lastOk = state.clientReadyAt || state.clientCreatedAt || 0;
    return !state.client || now - lastOk >= STALE_MS;
};

// Jangan pernah log token mentah.
const maskToken = (token) => {
    const value = String(token || '');
    return value ? `len=${value.length}` : 'kosong';
};

const classifyLoginError = (error = {}) => {
    const status = Number(error.status) || 0;
    const code = String(error.code || '').toUpperCase();
    const message = String(error.message || '').toLowerCase();
    if (
        status === 401 ||
        code === 'TOKEN_INVALID' ||
        code === '40001' ||
        message.includes('invalid token') ||
        message.includes('unauthorized')
    ) {
        return 'token invalid/expired — regenerate the token';
    }
    if (status === 403) return 'forbidden (403)';
    if (status === 429) return 'rate limited (429)';
    if (status >= 500) return `Discord server error (${status})`;
    if (['ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNRESET'].includes(code)) {
        return `network (${code})`;
    }
    return 'unknown';
};

const describeDiscordError = (error) => {
    if (!error) return '(tanpa error)';
    const parts = [];
    if (error.name) parts.push(`name=${error.name}`);
    if (error.code !== undefined) parts.push(`code=${error.code}`);
    if (error.status !== undefined) parts.push(`status=${error.status}`);
    if (error.method) parts.push(`method=${error.method}`);
    if (error.path) parts.push(`path=${error.path}`);
    parts.push(`message=${error.message || String(error)}`);
    if (error.body) {
        try { parts.push(`body=${JSON.stringify(error.body).slice(0, 300)}`); } catch { }
    }
    parts.push(`hint=${classifyLoginError(error)}`);
    return parts.join(' | ');
};

module.exports = (state, configManager, messageHandler, voiceManager, huntbot2Manager, dailyManager, cookieManager, blackjackManager) => ({
    initialize() {
        state.clientDeleted = false;
        if (state.client) {
            log.warn(`${accountPrefix(state)}🔄 Merestart sesi Discord...`);
            try {
                state.client.destroy();
            } catch (e) { }
            state.client = null;
        }

        state.client = new Client({ checkUpdate: false });
        state.clientCreatedAt = Date.now();
        state.clientReadyAt = 0;

        state.client.on('ready', () => {
            state.clientReadyAt = Date.now();
            state.accountUsername = state.client.user.tag || state.client.user.username || '';
            log.success(`${accountPrefix(state)}✅ Login Sukses: ${state.client.user.tag}`);

            state.config.botStatus = state.config.botStatus || { running: false, paused: true };
            if (typeof state.config.botStatus.running !== 'boolean') state.config.botStatus.running = false;
            if (typeof state.config.botStatus.paused !== 'boolean') state.config.botStatus.paused = !state.config.botStatus.running;
            statsService.syncBotUptime(state);
            configManager.save();

            if (voiceManager && state.config.botStatus?.running === true && state.config.botStatus?.paused !== true) {
                voiceManager.joinConfigured('restart').catch(err => log.error(`${accountPrefix(state)}❌ Auto Join VC gagal: ${err.message}`));
            }

            // Rutinitas setiap bot baru startup: Huntbot2 mengirim lhb ke channel
            // huntbot2 (captcha ditangani lewat pesan Lucy), lalu siklus lhb diulang
            // saat Lucy mengirim "siap berburu". Daily & Cookie mengirim sekali saat
            // startup lalu dijadwalkan ulang pukul 00:05 WIB.
            if (huntbot2Manager && typeof huntbot2Manager.start === 'function') {
                huntbot2Manager.start();
            }
            // Sesi baru: izinkan rutinitas startup Daily/Cookie terkirim lagi.
            dailyManager?.markClientReady?.();
            cookieManager?.markClientReady?.();
            if (dailyManager && typeof dailyManager.start === 'function') {
                dailyManager.start();
            }
            if (cookieManager && typeof cookieManager.start === 'function') {
                cookieManager.start();
            }
            if (blackjackManager && typeof blackjackManager.start === 'function') {
                blackjackManager.start().catch(error => log.error(`${accountPrefix(state)}❌ Blackjack gagal dimulai: ${error.message}`));
            }
        });

        state.client.on('messageCreate', (msg) => messageHandler.handle(msg));
        state.client.on('messageUpdate', (_oldMsg, newMsg) => messageHandler.handleUpdate(newMsg));

        if (state.activeToken && state.activeToken.length > 20) {
            state.client.login(state.activeToken).catch(e => {
                state.clientNextReconnectAt = Date.now() + RETRY_MS;
                log.error(`${accountPrefix(state)}❌ Login gagal: ${describeDiscordError(e)} | token=${maskToken(state.activeToken)} | accountId=${state.accountId || '-'}`);
            });
        } else {
            log.error(`${accountPrefix(state)}❌ Tidak ada token yang valid di config! token=${maskToken(state.activeToken)} | accountId=${state.accountId || '-'}`);
        }

        this.startWatchdog();
    },

    // Watchdog: kalau sesi Discord mati (mis. setelah pause lama) dan tidak
    // reconnect sendiri, login ulang supaya `lucy start` dari Discord tetap
    // bisa diterima. Berjalan juga saat akun paused.
    startWatchdog() {
        if (state.clientWatchdog) return;
        state.clientWatchdog = setInterval(() => {
            if (state.clientDeleted) return;
            if (!shouldReconnect(state)) return;
            log.warn(`${accountPrefix(state)}🔄 Sesi Discord tidak ready; login ulang otomatis...`);
            state.clientNextReconnectAt = Date.now() + RETRY_MS;
            try {
                this.initialize();
            } catch (error) {
                log.error(`${accountPrefix(state)}❌ Login ulang otomatis gagal: ${error.message}`);
            }
        }, WATCHDOG_MS);
        if (typeof state.clientWatchdog.unref === 'function') state.clientWatchdog.unref();
    },

    // Hentikan watchdog + client (dipakai saat logout/hapus profil).
    stop() {
        state.clientDeleted = true;
        if (state.clientWatchdog) clearInterval(state.clientWatchdog);
        state.clientWatchdog = null;
        if (state.client) {
            try { state.client.destroy(); } catch (e) { }
            state.client = null;
        }
    }
});

module.exports.shouldReconnect = shouldReconnect;
module.exports.maskToken = maskToken;
module.exports.classifyLoginError = classifyLoginError;
module.exports.describeDiscordError = describeDiscordError;
