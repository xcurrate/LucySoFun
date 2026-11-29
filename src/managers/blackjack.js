const CONSTANTS = require('../constants');
const log = require('../../logger');
const { accountPrefix, removeInvisibleChars, randomInt, sleep } = require('../utils');

const HIT_EMOJI = '👊';
const STAND_EMOJI = '🛑';
const INITIAL_DELAY_MS = 3000;
const RESPONSE_TIMEOUT_MS = 45000;
const RETRY_DELAY_MS = 15000;
const EDIT_CHECK_DELAY_MS = 1000;
const REACTION_DELAY_MIN_MS = 2000;
const REACTION_DELAY_MAX_MS = 2000;
const REACTION_TOGGLE_DELAY_MS = 250;

const toNonNegativeInt = (value, fallback = 0) => {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(0, Math.round(num));
};

const normalizeAmount = (value, fallback = '1000') => {
    const raw = String(value ?? '').trim().toLowerCase();
    if (raw === 'all') return 'all';
    const digits = raw.replace(/[,_\s]/g, '');
    const num = parseInt(digits, 10);
    return Number.isFinite(num) && num > 0 ? String(num) : String(fallback || '1000');
};

const normalizeBlackjackSettings = (raw = {}) => {
    const defaults = CONSTANTS.BLACKJACK_DEFAULTS;
    const min = toNonNegativeInt(raw.cooldownMinMs, defaults.cooldownMinMs);
    const max = toNonNegativeInt(raw.cooldownMaxMs, defaults.cooldownMaxMs);
    return {
        enabled: raw.enabled === true,
        channelId: String(raw.channelId || '').trim(),
        amount: normalizeAmount(raw.amount, defaults.amount),
        cooldownMinMs: Math.min(min, max),
        cooldownMaxMs: Math.max(min, max),
        premiumOnly: raw.premiumOnly !== false
    };
};

const collectMessageText = (msg) => {
    const parts = [msg?.content || ''];
    for (const embed of msg?.embeds || []) {
        parts.push(embed.author?.name || '', embed.title || '', embed.description || '', embed.footer?.text || '');
        for (const field of embed.fields || []) parts.push(field.name || '', field.value || '');
    }
    return removeInvisibleChars(parts.join(' '));
};

// Pesan Blackjack Lucy menaruh total kartu di nama field, mis. `Dealer [9+?]`
// dan `nnneozen [15]`. Hanya total angka yang dipakai; kartu tidak dihitung.
const parseBlackjackMessage = (msg) => {
    const fields = (msg?.embeds || []).flatMap(embed => embed.fields || []);
    const text = collectMessageText(msg);
    if (!/blackjack/i.test(text) && !fields.some(field => /dealer/i.test(String(field.name || '')))) {
        return null;
    }

    const players = [];
    let dealerUp = null;
    for (const field of fields) {
        const name = removeInvisibleChars(String(field.name || '')).trim();
        const numberMatch = name.match(/\[(\d+)\s*\+?\s*\??\]/);
        if (/dealer/i.test(name)) {
            if (numberMatch) dealerUp = Number(numberMatch[1]);
            continue;
        }
        if (/\[bust\]/i.test(name)) {
            players.push({ name, total: 22, value: String(field.value || '') });
        } else if (numberMatch) {
            players.push({ name, total: Number(numberMatch[1]), value: String(field.value || '') });
        }
    }

    if (!players.length) return null;
    return { text, dealerUp, players };
};

// Menang/kalah/seri adalah penanda game Blackjack selesai. Pesan hasil bisa
// berupa pesan baru maupun hasil edit dari pesan game yang sama. Field kartu
// tidak ikut dibaca agar isi kartu tidak dianggap sebagai hasil.
const collectResultText = (msg) => {
    const parts = [msg?.content || ''];
    for (const embed of msg?.embeds || []) {
        parts.push(embed.title || '', embed.description || '', embed.footer?.text || '');
    }
    return removeInvisibleChars(parts.join(' '));
};
const isBlackjackResult = (msg) => /\b(menang|kalah|seri|bust|melampaui)\b/i.test(collectResultText(msg));

// Hanya tersedia 👊 (hit) dan 🛑 (stand). Strategi dasar sederhana tanpa split/double.
const decideAction = (playerTotal, dealerUp) => {
    const total = Number(playerTotal);
    if (!Number.isFinite(total)) return 'stand';
    if (total > 21) return 'bust';
    if (total >= 21) return 'stand';
    if (total <= 11) return 'hit';
    if (total >= 17) return 'stand';
    const dealer = Number(dealerUp);
    const dealerValue = Number.isFinite(dealer) && dealer > 0 ? (dealer === 1 ? 11 : dealer) : 0;
    if (total === 12) return dealerValue >= 4 && dealerValue <= 6 ? 'stand' : 'hit';
    return dealerValue >= 2 && dealerValue <= 6 ? 'stand' : 'hit';
};

const createBlackjackManager = (state, configManager, commandSender, deps = {}) => {
    const prefix = () => `${accountPrefix(state)}🃏 Blackjack: `;
    const initialDelayMs = Number.isFinite(Number(deps.initialDelayMs)) ? Number(deps.initialDelayMs) : INITIAL_DELAY_MS;
    const responseTimeoutMs = Number.isFinite(Number(deps.responseTimeoutMs)) ? Number(deps.responseTimeoutMs) : RESPONSE_TIMEOUT_MS;
    const retryDelayMs = Number.isFinite(Number(deps.retryDelayMs)) ? Number(deps.retryDelayMs) : RETRY_DELAY_MS;
    const editCheckDelayMs = Number.isFinite(Number(deps.editCheckDelayMs)) ? Number(deps.editCheckDelayMs) : EDIT_CHECK_DELAY_MS;
    const reactionDelayMinMs = Number.isFinite(Number(deps.reactionDelayMinMs)) ? Math.max(0, Number(deps.reactionDelayMinMs)) : REACTION_DELAY_MIN_MS;
    const reactionDelayMaxMs = Number.isFinite(Number(deps.reactionDelayMaxMs)) ? Math.max(reactionDelayMinMs, Number(deps.reactionDelayMaxMs)) : REACTION_DELAY_MAX_MS;
    const reactionToggleDelayMs = Number.isFinite(Number(deps.reactionToggleDelayMs)) ? Math.max(0, Number(deps.reactionToggleDelayMs)) : REACTION_TOGGLE_DELAY_MS;
    const editCheckMaxAttempts = Math.max(1, Math.min(120, Math.ceil(responseTimeoutMs / Math.max(1, editCheckDelayMs))));

    let timer = null;
    let responseTimer = null;
    let editCheckTimer = null;
    let editCheckAttempts = 0;
    let running = false;
    let current = null;
    let reactionSeq = 0;

    const settings = () => configManager.getBlackjackSettings();
    const isPremiumAllowed = (value) => value.premiumOnly !== true
        || String(state.config?.accountTier || 'premium').trim().toLowerCase() !== 'regular';
    const isStatusAllowed = () => {
        const status = state.config?.botStatus;
        if (status && (status.running !== true || status.paused === true)) return false;
        return !state.rest?.active;
    };
    const canRun = (value) => value.enabled === true && !!value.channelId
        && isPremiumAllowed(value) && isStatusAllowed();
    const commandFor = (value) => `lbj ${value.amount === 'all' ? 'all' : value.amount}`;
    const blockedReason = (value) => {
        if (!value.channelId) return 'Channel ID kosong';
        if (!isPremiumAllowed(value)) return 'akun Reguler (fitur Premium)';
        return 'akun sedang pause/istirahat';
    };

    const clearResponseTimer = () => {
        if (responseTimer) clearTimeout(responseTimer);
        responseTimer = null;
    };

    const clearEditCheck = () => {
        if (editCheckTimer) clearTimeout(editCheckTimer);
        editCheckTimer = null;
    };

    const clearTimer = () => {
        if (timer) clearTimeout(timer);
        timer = null;
        state.blackjackTimer = null;
    };

    const stop = () => {
        const wasRunning = running;
        running = false;
        clearTimer();
        clearResponseTimer();
        clearEditCheck();
        current = null;
        if (wasRunning) log.info(`${prefix()}dihentikan.`);
    };

    const scheduleNext = (delayMs) => {
        if (!running) return;
        clearTimer();
        const wait = Math.max(0, Number(delayMs) || 0);
        timer = setTimeout(() => {
            timer = null;
            state.blackjackTimer = null;
            play().catch(error => log.error(`${prefix()}gagal memulai game: ${error.message || error}`));
        }, wait);
        state.blackjackTimer = timer;
    };

    const randomCooldown = (value) => {
        const min = Math.max(0, Number(value.cooldownMinMs) || 0);
        const max = Math.max(min, Number(value.cooldownMaxMs) || 0);
        return min === max ? min : randomInt(min, max);
    };

    const finish = (reason) => {
        clearResponseTimer();
        clearEditCheck();
        current = null;
        if (!running) return;
        const value = settings();
        const wait = randomCooldown(value);
        log.info(`${prefix()}game selesai (${reason}); game berikutnya dalam ${Math.ceil(wait / 1000)} detik.`);
        scheduleNext(wait);
    };

    const armResponseTimer = () => {
        clearResponseTimer();
        if (!current) return;
        responseTimer = setTimeout(() => {
            responseTimer = null;
            if (!current) return;
            log.warn(`${prefix()}tidak ada update dari Lucy; lanjut ke game berikutnya.`);
            finish('timeout');
        }, Math.max(1000, responseTimeoutMs));
    };

    // Lucy mengedit pesan game yang sudah ada (bukan selalu mengirim pesan baru).
    // Selain event messageUpdate, cek ulang channel ~1 detik setelah command agar
    // edit yang tidak ter-cache / tidak memicu event tetap terbaca.
    const checkEditedMessage = async () => {
        if (!running || !current) return 'ignored';
        const game = current;
        const value = settings();
        if (!canRun(value)) return 'ignored';
        const channel = state.client?.channels?.cache?.get?.(value.channelId);
        if (!channel?.messages?.fetch) return 'ignored';

        const collected = new Map();
        const addMessages = (result) => {
            if (!result) return;
            if (result.id) collected.set(result.id, result);
            for (const item of result.values?.() || []) {
                if (item?.id) collected.set(item.id, item);
            }
        };

        // Channel bisa ramai oleh command lain (lb/lh), sehingga pesan game
        // keluar dari 10 pesan terbaru. Ambil pesan game langsung by id juga.
        if (game.messageId) {
            try {
                addMessages(await channel.messages.fetch(game.messageId));
            } catch (_) { }
        }
        try {
            addMessages(await channel.messages.fetch({ limit: 10 }));
        } catch (error) {
            log.warn(`${prefix()}gagal memeriksa pesan edit: ${error.message || error}`);
            return 'ignored';
        }

        // Game bisa selesai (current menjadi null) saat fetch masih berjalan.
        if (!running || !current || current !== game) return 'ignored';

        const candidates = [...collected.values()]
            .filter(item => String(item?.author?.id || '') === CONSTANTS.LUCY_BOT_ID)
            .filter(item => isBlackjackResult(item) || !!parseBlackjackMessage(item))
            .sort((a, b) => (Number(b.editedTimestamp || b.createdTimestamp || 0)) - (Number(a.editedTimestamp || a.createdTimestamp || 0)));

        const startedAt = Number(game.startedAt) || 0;
        const fresh = candidates.filter(item => {
            if (game.messageId && item.id === game.messageId) return true;
            const editedAt = Number(item.editedTimestamp) || 0;
            const createdAt = Number(item.createdTimestamp) || 0;
            if (!startedAt) return true;
            // Pesan hasil harus benar-benar baru; pesan kartu boleh sedikit
            // mendahului startedAt karena perbedaan jam server/lokal.
            if (isBlackjackResult(item)) return editedAt >= startedAt || createdAt >= startedAt;
            return editedAt >= startedAt - 2000 || createdAt >= startedAt - 2000;
        });
        // Kandidat terbaru bisa saja pesan yang sudah diproses (dedupe). Jangan
        // berhenti di situ; lanjut ke kandidat berikutnya yang punya state baru.
        for (const item of fresh) {
            const outcome = await handle(item);
            if (outcome !== 'ignored') return outcome;
        }
        return 'ignored';
    };

    const scheduleEditCheck = ({ reset = false } = {}) => {
        clearEditCheck();
        if (reset) editCheckAttempts = 0;
        if (!running || !current || editCheckAttempts >= editCheckMaxAttempts) return;
        editCheckAttempts += 1;
        editCheckTimer = setTimeout(async () => {
            editCheckTimer = null;
            if (!running || !current) return;
            try {
                const outcome = await checkEditedMessage();
                if (outcome === 'ignored' && running && current) scheduleEditCheck();
            } catch (error) {
                log.warn(`${prefix()}cek pesan edit gagal: ${error.message || error}`);
                if (running && current) scheduleEditCheck();
            }
        }, Math.max(0, editCheckDelayMs));
    };

    const play = async () => {
        if (!running) return false;
        const value = settings();
        if (!canRun(value)) {
            if (value.enabled) log.warn(`${prefix()}tidak bisa berjalan: ${blockedReason(value)}.`);
            stop();
            return false;
        }

        const command = commandFor(value);
        current = { messageId: null, startedAt: Date.now(), lastKey: '' };
        log.info(`${prefix()}kirim ${command} ke channel ${value.channelId}.`);
        let sent = false;
        try {
            sent = await commandSender.send(command, 'Blackjack', value.channelId);
        } catch (error) {
            log.warn(`${prefix()}gagal mengirim ${command}: ${error.message || error}`);
        }
        if (!sent) {
            current = null;
            log.warn(`${prefix()}${command} tidak terkirim; coba lagi dalam ${Math.ceil(retryDelayMs / 1000)} detik.`);
            scheduleNext(retryDelayMs);
            return false;
        }
        armResponseTimer();
        scheduleEditCheck({ reset: true });
        return true;
    };

    const handle = async (msg) => {
        if (!running || !current) return 'ignored';
        const value = settings();
        if (!canRun(value)) return 'ignored';

        const channelId = String(msg?.channel?.id || msg?.channelId || '');
        if (channelId !== value.channelId) return 'ignored';
        if (String(msg?.author?.id || '') !== CONSTANTS.LUCY_BOT_ID) return 'ignored';

        // Hasil game harus dicek lebih dulu: Lucy dapat mengedit pesan game yang
        // masih berisi kartu, jadi field lama tidak boleh memicu reaksi lagi.
        if (isBlackjackResult(msg)) {
            finish('result');
            return 'result';
        }

        // Jangan memfilter berdasarkan createdTimestamp: Lucy bisa melanjutkan
        // game lama dengan mengedit pesan yang sudah ada (footer "melanjutkan
        // permainan sebelumnya"), jadi pesan itu tetap valid untuk game aktif.
        const game = parseBlackjackMessage(msg);
        if (!game) {
            const text = collectMessageText(msg).toLowerCase();
            if (/\bbust\b|\bmelampaui\b|blackjack\s*[!!]/.test(text)) {
                finish('result');
                return 'result';
            }
            return 'ignored';
        }

        const ownNames = [
            state.client?.user?.username,
            state.client?.user?.tag,
            state.accountUsername,
            msg?.guild?.members?.me?.displayName
        ]
            .map(name => String(name || '').trim().toLowerCase())
            .filter(Boolean);
        const player = game.players.find(item => ownNames.some(name => item.name.toLowerCase().includes(name)))
            || game.players[0];

        const action = decideAction(player.total, game.dealerUp);
        if (action === 'bust') {
            // Bust sudah terminal; jangan menunggu pesan hasil yang mungkin tidak
            // datang (mis. field hanya berubah menjadi `[BUST]`).
            log.warn(`${prefix()}total ${player.total} bust; game selesai.`);
            finish('bust');
            return 'bust';
        }

        current.messageId = msg.id;
        const key = `${msg.id}:${player.total}:${action}:${player.value}`;
        if (current.lastKey === key) return 'ignored';
        current.lastKey = key;
        const token = ++reactionSeq;
        current.reactionSeq = token;
        clearEditCheck();

        // Selalu tunggu 2 detik dari saat bot melihat state ini. Jangan memakai
        // timestamp Discord: kalau event terlambat, elapsed bisa >2 detik dan
        // reaksi langsung terkirim sebelum Lucy selesai memproses.
        const session = current;
        const wait = reactionDelayMinMs === reactionDelayMaxMs
            ? reactionDelayMinMs
            : randomInt(reactionDelayMinMs, reactionDelayMaxMs);
        if (wait > 0) {
            await sleep(wait);
            if (!running || !current || current !== session) return 'ignored';
            // Edit yang lebih baru sudah mengambil alih; jangan bereaksi ke
            // state kartu yang belum lengkap.
            if (current.lastKey !== key || current.reactionSeq !== token) return 'ignored';
        }

        const emoji = action === 'stand' ? STAND_EMOJI : HIT_EMOJI;

        // Discord tidak membuat event reaction-add baru kalau user yang sama
        // memasang emoji yang sama. Lepas reaksi lama dulu (1 -> 0 -> 1) agar
        // hit berikutnya tetap terbaca Lucy.
        let removed = false;
        const botId = state.client?.user?.id;
        for (const reaction of [...(msg.reactions?.cache?.values?.() || [])]) {
            const mine = reaction?.me === true
                || (botId && reaction?.users?.cache?.has?.(botId));
            if (!mine) continue;
            try {
                await reaction.users.remove(botId);
                removed = true;
            } catch (error) {
                log.warn(`${prefix()}gagal melepas reaksi lama: ${error.message || error}`);
            }
        }
        if (removed) await sleep(reactionToggleDelayMs);

        try {
            if (typeof msg.react === 'function') await msg.react(emoji);
        } catch (error) {
            log.warn(`${prefix()}gagal react ${emoji}: ${error.message || error}`);
            finish('react-error');
            return 'react-error';
        }

        log.info(`${prefix()}total ${player.total}${Number.isFinite(game.dealerUp) ? ` vs dealer ${game.dealerUp}` : ''} → ${emoji} ${action}.`);
        // Stand/hit/bust belum tentu selesai; tunggu pesan hasil (menang/kalah/seri)
        // sebelum mengirim lbj berikutnya.
        armResponseTimer();
        scheduleEditCheck({ reset: true });
        return action;
    };

    const start = async ({ delayMs = initialDelayMs } = {}) => {
        if (running) return false;
        const value = settings();
        if (!canRun(value)) {
            if (value.enabled) log.warn(`${prefix()}tidak bisa berjalan: ${blockedReason(value)}.`);
            return false;
        }
        running = true;
        log.success(`${prefix()}aktif; ${commandFor(value)} dengan jeda ${Math.ceil(value.cooldownMinMs / 1000)}-${Math.ceil(value.cooldownMaxMs / 1000)} detik.`);
        const wait = Math.max(0, Number(delayMs) || 0);
        if (wait > 0) await sleep(wait);
        if (!running) return false;
        return play();
    };

    return {
        start,
        stop,
        play,
        handle,
        isRunning: () => running,
        getCurrentGame: () => current
    };
};

createBlackjackManager.HIT_EMOJI = HIT_EMOJI;
createBlackjackManager.STAND_EMOJI = STAND_EMOJI;
createBlackjackManager.normalizeBlackjackSettings = normalizeBlackjackSettings;
createBlackjackManager.parseBlackjackMessage = parseBlackjackMessage;
createBlackjackManager.isBlackjackResult = isBlackjackResult;
createBlackjackManager.decideAction = decideAction;
module.exports = createBlackjackManager;
