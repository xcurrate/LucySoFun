const CONSTANTS = require('../constants');
const log = require('../../logger');
const { accountPrefix, randomInt } = require('../utils');

const ADVENTURE_COMMAND = 'ladv';
const NEXT_ADVENTURE_DELAY_MIN_MS = 1000;
const NEXT_ADVENTURE_DELAY_MAX_MS = 3000;
const TOO_FAST_WAIT_MS = 4000;
const CLICK_DEDUPE_MS = 5000;
const DEFAULT_FIGHT_FALLBACK_MS = 120000;
const DEFAULT_RESET_BUFFER_MS = 5000;
const OPPONENT_GONE_TEXT = /lawan sudah pindah lokasi atau pergi/i;

const collectComponentTexts = (node, output = []) => {
    if (!node || typeof node !== 'object') return output;
    if (node.type === 10 && typeof node.content === 'string') output.push(node.content);
    for (const value of (Array.isArray(node) ? node : Object.values(node))) {
        collectComponentTexts(value, output);
    }
    return output;
};

const collectButtons = (node, output = []) => {
    if (!node || typeof node !== 'object') return output;
    if (node.custom_id || node.customId) output.push(node);
    for (const value of (Array.isArray(node) ? node : Object.values(node))) {
        collectButtons(value, output);
    }
    return output;
};

const messageText = (msg) => {
    const embeds = (msg.embeds || []).flatMap(embed => [
        embed.title,
        embed.description,
        embed.author?.name,
        embed.footer?.text,
        ...(embed.fields || []).flatMap(field => [field.name, field.value])
    ]);

    return [msg.content || '', ...embeds, ...collectComponentTexts(msg.components || [])]
        .filter(Boolean)
        .join('\n');
};

const interactionText = (result) => {
    if (!result) return '';
    return String(
        result.content
        || result.message?.content
        || result.data?.content
        || result.d?.content
        || ''
    );
};

module.exports = (state, configManager, commandSender) => ({
    getSettings() {
        const settings = configManager.getAdventureSettings() || {};
        return {
            enabled: settings.enabled === true,
            channelId: String(settings.channelId || '').trim(),
            route: settings.route === 'bold' ? 'bold' : 'safe'
        };
    },

    adventureConfig() {
        state.config = state.config || {};
        state.config.settings = state.config.settings || {};
        state.config.settings.adventure = state.config.settings.adventure || { enabled: false, channelId: '', route: 'safe' };
        return state.config.settings.adventure;
    },

    persistAdventureState(patch) {
        const adv = this.adventureConfig();
        Object.assign(adv, patch, { updatedAt: Date.now() });
        try {
            if (typeof configManager.save === 'function') configManager.save();
        } catch (error) {
            log.warn(`${accountPrefix(state)}Gagal simpan state Adventure: ${error.message}`);
        }
    },

    fightFallbackMs() {
        const value = Number(state.adventureFightFallbackMs);
        return Number.isFinite(value) && value >= 0 ? value : DEFAULT_FIGHT_FALLBACK_MS;
    },

    resetBufferMs() {
        const value = Number(state.adventureResetBufferMs);
        return Number.isFinite(value) && value >= 0 ? value : DEFAULT_RESET_BUFFER_MS;
    },

    clickRunner() {
        return typeof commandSender.runLucyClick === 'function'
            ? commandSender.runLucyClick.bind(commandSender)
            : commandSender.runLucyAction.bind(commandSender);
    },

    findButton(obj, targetId) {
        if (!obj || typeof obj !== 'object') return null;

        const id = obj.custom_id || obj.customId;
        if (id === targetId) return obj;

        if (Array.isArray(obj)) {
            for (const item of obj) {
                const found = this.findButton(item, targetId);
                if (found) return found;
            }
            return null;
        }

        for (const key in obj) {
            if (['client', 'guild', 'channel', 'member'].includes(key)) continue;
            const found = this.findButton(obj[key], targetId);
            if (found) return found;
        }
        return null;
    },

    // Lucy sekarang memakai custom_id berakhiran token, mis. `adv:explore|<uuid>`,
    // jadi pencocokan harus berbasis prefix, bukan exact.
    findButtonByPrefix(obj, prefix) {
        if (!obj || typeof obj !== 'object') return null;

        const id = String(obj.custom_id || obj.customId || '');
        if (id.startsWith(prefix)) return obj;

        for (const value of (Array.isArray(obj) ? obj : Object.values(obj))) {
            const found = this.findButtonByPrefix(value, prefix);
            if (found) return found;
        }
        return null;
    },

    findRouteButton(obj, preference = 'safe') {
        const routes = collectButtons(obj).filter(button => {
            const id = String(button.custom_id || button.customId || '');
            return id.startsWith('adv:route:');
        });
        if (!routes.length) return null;
        const want = preference === 'bold' ? ':bold' : ':safe';
        return routes.find(button => String(button.custom_id || button.customId || '').includes(want)) || routes[0];
    },

    matchesTarget(msg, settings = this.getSettings()) {
        return settings.enabled === true
            && String(msg.author?.id || '') === CONSTANTS.LUCY_BOT_ID
            && String(msg.channel?.id || msg.channelId || '') === settings.channelId;
    },

    async start({ restart = false } = {}) {
        const settings = this.getSettings();
        if (!settings.enabled || !settings.channelId) {
            log.warn(`${accountPrefix(state)}⚠️ Auto Adventure tidak dimulai: channelId belum diisi.`);
            return false;
        }

        if (state.rest?.active) {
            state.adventureResumeAfterRest = true;
            log.info(`${accountPrefix(state)}😴 Auto Adventure ditunda sampai istirahat selesai.`);
            return false;
        }

        if (state.adventureActive && !restart) return true;

        const adv = this.adventureConfig();
        const now = Date.now();
        let stepsLeft = Number.isFinite(adv.stepsLeft) ? adv.stepsLeft : null;
        let resetAt = Number.isFinite(adv.resetAt) ? adv.resetAt : null;

        // Reset sudah lewat -> langkah dianggap penuh lagi.
        if (resetAt && resetAt <= now) {
            stepsLeft = null;
            resetAt = null;
            this.persistAdventureState({ stepsLeft: null, resetAt: null });
        }

        // Langkah habis dan reset belum tiba -> jadwalkan mulai otomatis saat reset.
        if (stepsLeft === 0 && resetAt && resetAt > now) {
            this.stopTimer();
            state.adventurePaused = false;
            state.adventureActive = false;
            this.scheduleResetStart(resetAt - now + this.resetBufferMs());
            log.info(`${accountPrefix(state)}⏳ Adventure langkah habis; menunggu reset ${new Date(resetAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB.`);
            return false;
        }

        this.stopTimer();
        state.adventurePaused = false;
        state.adventureActive = true;
        const sent = await this.sendAdventureCommand();
        if (!sent) state.adventureActive = false;
        return sent;
    },

    scheduleResetStart(delayMs) {
        if (state.adventureResetTimer) clearTimeout(state.adventureResetTimer);
        state.adventureResetTimer = setTimeout(() => {
            state.adventureResetTimer = null;
            if (!this.getSettings().enabled || state.rest?.active) return;
            this.persistAdventureState({ stepsLeft: null, resetAt: null });
            log.info(`${accountPrefix(state)}🔄 Reset langkah Adventure tiba; memulai lagi.`);
            this.start({ restart: true }).catch(error => log.error(`${accountPrefix(state)}Gagal memulai Adventure setelah reset: ${error.message}`));
        }, Math.max(0, delayMs));
    },

    stopTimer() {
        if (state.adventureTimer) clearTimeout(state.adventureTimer);
        state.adventureTimer = null;
    },

    stop() {
        this.stopTimer();
        if (state.adventureResetTimer) clearTimeout(state.adventureResetTimer);
        state.adventureResetTimer = null;
        this.cancelEncounterTimer();
        state.adventureResumeAfterRest = false;
        state.adventurePaused = false;
        state.adventureProcessing = false;
        state.adventureActive = false;
        state.adventureLastClick = null;
        state.adventurePendingMsg = null;
    },

    cancelEncounterTimer() {
        if (state.adventureEncounter?.timer) clearTimeout(state.adventureEncounter.timer);
        state.adventureEncounter = null;
    },

    pauseForMap() {
        this.stopTimer();
        state.adventurePaused = true;
        log.warn(`${accountPrefix(state)}Pilih map terlebih dahulu!`);
    },

    async sendAdventureCommand() {
        const settings = this.getSettings();
        if (!settings.enabled || state.adventurePaused || state.rest?.active) return false;

        return commandSender.send(
            ADVENTURE_COMMAND,
            'Adventure',
            settings.channelId
        );
    },

    scheduleNextCommand() {
        if (state.adventureTimer || state.adventurePaused || state.rest?.active || !this.getSettings().enabled) {
            return false;
        }

        const delay = randomInt(
            NEXT_ADVENTURE_DELAY_MIN_MS,
            NEXT_ADVENTURE_DELAY_MAX_MS
        );

        state.adventureTimer = setTimeout(async () => {
            state.adventureTimer = null;
            await this.sendAdventureCommand();
        }, delay);

        return true;
    },

    clickOnce(msg, button) {
        const buttonId = button.custom_id || button.customId;
        const now = Date.now();
        const last = state.adventureLastClick;
        if (last && last.id === buttonId && now - last.at < CLICK_DEDUPE_MS) return false;
        state.adventureLastClick = { id: buttonId, at: now };
        // Klik = interaction, bukan command teks. Pakai antrian klik terpisah
        // supaya tidak menunggu cooldown/antrian command (terasa lebih cepat).
        this.clickRunner()(async () => {
            const waited = Date.now() - now;
            if (waited > 250) log.info(`${accountPrefix(state)}⏱️ Adventure click tertunda ${waited}ms (antrian).`);
            await msg.clickButton(buttonId);
        }).catch(error => {
            log.error(`${accountPrefix(state)}Adventure click error: ${error.message}`);
        });
        return true;
    },

    scheduleFleeFallback(msg, fleeButton) {
        this.cancelEncounterTimer();
        if (!fleeButton) return;
        const timer = setTimeout(() => {
            state.adventureEncounter = null;
            if (!this.getSettings().enabled || state.rest?.active) return;
            log.warn(`${accountPrefix(state)}⚠️ Pertarungan tidak selesai; memilih Kabur.`);
            this.clickFlee(msg, fleeButton).catch(error => log.error(`${accountPrefix(state)}Gagal klik Kabur: ${error.message}`));
        }, this.fightFallbackMs());
        state.adventureEncounter = { messageId: msg.id, timer, fleeButton };
    },

    async clickFlee(msg, fleeButton) {
        if (!fleeButton || fleeButton.disabled === true) return false;
        const fleeId = fleeButton.custom_id || fleeButton.customId;
        const now = Date.now();
        if (state.adventureLastClick?.id === fleeId && now - state.adventureLastClick.at < CLICK_DEDUPE_MS) return false;
        state.adventureLastClick = { id: fleeId, at: now };
        try {
            await this.clickRunner()(() => msg.clickButton(fleeId));
            log.success(`${accountPrefix(state)}🏃 ACTION: Kabur.`);
            return true;
        } catch (error) {
            log.error(`${accountPrefix(state)}Gagal klik Kabur: ${error.message}`);
            return false;
        }
    },

    async clickFight(msg, fightButton, fleeButton) {
        if (!fightButton || fightButton.disabled === true) return this.clickFlee(msg, fleeButton);
        const fightId = fightButton.custom_id || fightButton.customId;
        const now = Date.now();
        if (state.adventureLastClick?.id === fightId && now - state.adventureLastClick.at < CLICK_DEDUPE_MS) return false;
        state.adventureLastClick = { id: fightId, at: now };

        let result = null;
        try {
            result = await this.clickRunner()(() => msg.clickButton(fightId));
            log.success(`${accountPrefix(state)}⚔️ ACTION: Bertarung.`);
        } catch (error) {
            log.warn(`${accountPrefix(state)}Klik Bertarung gagal: ${error.message}`);
        }

        // Ephemeral "Lawan sudah pindah lokasi atau pergi!" -> pilih Kabur.
        if (OPPONENT_GONE_TEXT.test(interactionText(result))) {
            log.info(`${accountPrefix(state)}Lawan sudah pergi; memilih Kabur.`);
            this.cancelEncounterTimer();
            await this.clickFlee(msg, fleeButton);
            return true;
        }

        // Pertarungan berjalan; fallback Kabur bila tidak ada hasil dalam waktu lama.
        this.scheduleFleeFallback(msg, fleeButton);
        return true;
    },

    async handle(msg) {
        if (!this.matchesTarget(msg) || state.adventurePaused || state.rest?.active) {
            return false;
        }

        // Jangan buang update yang datang saat masih memproses klik sebelumnya
        // (mis. update "Eksplor Lagi" setelah klik Kabur). Simpan yang terbaru
        // dan proses setelah handle saat ini selesai.
        if (state.adventureProcessing) {
            state.adventurePendingMsg = msg;
            return false;
        }

        state.adventureProcessing = true;

        try {
            const text = messageText(msg);
            const content = msg.content || '';

            // Response terlalu cepat
            if (content.includes('Mohon pelan-pelan')) {
                log.warn(`${accountPrefix(state)}⏱️ Adventure terlalu cepat, menunggu 4 detik...`);

                this.stopTimer();

                state.adventureTimer = setTimeout(async () => {
                    state.adventureTimer = null;
                    await this.sendAdventureCommand();
                }, TOO_FAST_WAIT_MS);

                return true;
            }

            // Pilih map
            if (text.includes('🗺️ Adventure Map')) {
                this.pauseForMap();
                return true;
            }

            // Hasil battle/encounter kadang tidak memuat teks "Sylvaris"
            // (mis. header "## pa bertarung!"). Anggap pesan dengan tombol
            // adv:* sebagai pesan Adventure yang perlu diproses.
            const hasAdventureButton = !!this.findButtonByPrefix(msg.components, 'adv:');
            if (!text.includes('Sylvaris') && !hasAdventureButton) {
                return false;
            }

            const stepsMatch = text.match(/Sisa langkah\s*\*{0,2}\s*(\d+)\s*\/\s*(\d+)/i);
            const stepsLeft = stepsMatch ? Number(stepsMatch[1]) : null;
            const stepsMax = stepsMatch ? Number(stepsMatch[2]) : null;
            const resetMatch = text.match(/Reset\s*<t:(\d+):R>/i);
            const resetAt = resetMatch ? Number(resetMatch[1]) * 1000 : null;

            // Simpan sisa langkah + waktu reset agar bisa lanjut otomatis setelah restart.
            if (stepsLeft !== null) {
                const adv = this.adventureConfig();
                if (adv.stepsLeft !== stepsLeft || (resetAt && adv.resetAt !== resetAt)) {
                    this.persistAdventureState({ stepsLeft, stepsMax, resetAt: resetAt || adv.resetAt || null });
                }
                if (stepsLeft > 0 && state.adventureResetTimer) {
                    clearTimeout(state.adventureResetTimer);
                    state.adventureResetTimer = null;
                }
            }

            // Encounter sudah selesai (tidak ada fight/flee) -> batalkan fallback Kabur.
            if (state.adventureEncounter?.messageId === msg.id) {
                const stillEncounter = this.findButtonByPrefix(msg.components, 'adv:fight')
                    || this.findButtonByPrefix(msg.components, 'adv:flee');
                if (!stillEncounter) this.cancelEncounterTimer();
            }

            // Tombol Eksplor / Eksplor Lagi (custom_id: adv:explore|<uuid>)
            const exploreButton = this.findButtonByPrefix(msg.components, 'adv:explore');
            if (exploreButton) {
                if (exploreButton.disabled === true || stepsLeft === 0) {
                    this.stopTimer();
                    state.adventureActive = false;
                    this.persistAdventureState({ stepsLeft: stepsLeft === null ? 0 : stepsLeft });
                    const adv = this.adventureConfig();
                    const reset = resetAt || (Number.isFinite(adv.resetAt) ? adv.resetAt : null);
                    if (reset && reset > Date.now()) {
                        this.scheduleResetStart(reset - Date.now() + this.resetBufferMs());
                    }
                    log.warn(`${accountPrefix(state)}⛔ Adventure selesai (explore disabled / langkah habis).`);
                    return true;
                }
                if (this.clickOnce(msg, exploreButton)) {
                    log.success(`${accountPrefix(state)}🗺️ ACTION: Explore Sylvaris!`);
                }
                return true;
            }

            // Encounter: Bertarung / Kabur
            const fightButton = this.findButtonByPrefix(msg.components, 'adv:fight');
            const fleeButton = this.findButtonByPrefix(msg.components, 'adv:flee');
            if (fightButton || fleeButton) {
                if (fightButton && fightButton.disabled !== true) {
                    await this.clickFight(msg, fightButton, fleeButton);
                } else if (fleeButton) {
                    await this.clickFlee(msg, fleeButton);
                }
                return true;
            }

            // Pilihan rute (custom_id: adv:route:<uuid>:safe|bold)
            const routeButton = this.findRouteButton(msg.components, this.getSettings().route);
            if (routeButton && routeButton.disabled !== true) {
                if (this.clickOnce(msg, routeButton)) {
                    log.success(`${accountPrefix(state)}🗺️ ACTION: pilih rute ${routeButton.label || routeButton.custom_id || ''}.`);
                }
                return true;
            }

            // Hasil battle / lokasi: klik Lokasi agar kembali ke Eksplor Lagi.
            const hubButton = this.findButtonByPrefix(msg.components, 'adv:hub');
            if (hubButton && hubButton.disabled !== true) {
                if (this.clickOnce(msg, hubButton)) {
                    log.success(`${accountPrefix(state)}📍 ACTION: Lokasi (kembali ke eksplor).`);
                }
                return true;
            }

            return false;
        } catch (error) {
            log.error(`${accountPrefix(state)}Handle Adventure Error: ${error.message}`);
            return false;
        } finally {
            state.adventureProcessing = false;
            const pending = state.adventurePendingMsg;
            state.adventurePendingMsg = null;
            if (pending) {
                setImmediate(() => {
                    this.handle(pending).catch(error => log.error(`${accountPrefix(state)}Handle Adventure (pending) Error: ${error.message}`));
                });
            }
        }
    }
});
