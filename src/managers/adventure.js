const CONSTANTS = require('../constants');
const log = require('../../logger');
const { accountPrefix, randomInt } = require('../utils');

const ADVENTURE_COMMAND = 'ladv';
const NEXT_ADVENTURE_DELAY_MIN_MS = 1000;
const NEXT_ADVENTURE_DELAY_MAX_MS = 3000;
const TOO_FAST_WAIT_MS = 4000;
const CLICK_DEDUPE_MS = 5000;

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

module.exports = (state, configManager, commandSender) => ({
    getSettings() {
        const settings = configManager.getAdventureSettings() || {};
        return {
            enabled: settings.enabled === true,
            channelId: String(settings.channelId || '').trim(),
            route: settings.route === 'bold' ? 'bold' : 'safe'
        };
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

        this.stopTimer();
        state.adventurePaused = false;
        state.adventureActive = true;
        const sent = await this.sendAdventureCommand();
        if (!sent) state.adventureActive = false;
        return sent;
    },

    stopTimer() {
        if (state.adventureTimer) clearTimeout(state.adventureTimer);
        state.adventureTimer = null;
    },

    stop() {
        this.stopTimer();
        state.adventureResumeAfterRest = false;
        state.adventurePaused = false;
        state.adventureProcessing = false;
        state.adventureActive = false;
        state.adventureLastClick = null;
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
        const run = typeof commandSender.runLucyClick === 'function'
            ? commandSender.runLucyClick.bind(commandSender)
            : commandSender.runLucyAction.bind(commandSender);
        run(async () => {
            const waited = Date.now() - now;
            if (waited > 250) log.info(`${accountPrefix(state)}⏱️ Adventure click tertunda ${waited}ms (antrian).`);
            await msg.clickButton(buttonId);
        }).catch(error => {
            log.error(`${accountPrefix(state)}Adventure click error: ${error.message}`);
        });
        return true;
    },

    async handle(msg) {
        if (!this.matchesTarget(msg) || state.adventurePaused || state.adventureProcessing || state.rest?.active) {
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

            // Sylvaris terdeteksi dari teks komponen
            if (!text.includes('Sylvaris')) {
                return false;
            }

            const stepsMatch = text.match(/Sisa langkah\s*\*{0,2}\s*(\d+)\s*\/\s*(\d+)/i);
            const stepsLeft = stepsMatch ? Number(stepsMatch[1]) : null;

            // Tombol Eksplor / Eksplor Lagi (custom_id: adv:explore|<uuid>)
            const exploreButton = this.findButtonByPrefix(msg.components, 'adv:explore');
            if (exploreButton) {
                if (exploreButton.disabled === true || stepsLeft === 0) {
                    this.stopTimer();
                    state.adventureActive = false;
                    log.warn(`${accountPrefix(state)}⛔ Adventure selesai (explore disabled / langkah habis).`);
                    return true;
                }
                if (this.clickOnce(msg, exploreButton)) {
                    log.success(`${accountPrefix(state)}🗺️ ACTION: Explore Sylvaris!`);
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

            return false;
        } catch (error) {
            log.error(`${accountPrefix(state)}Handle Adventure Error: ${error.message}`);
            return false;
        } finally {
            state.adventureProcessing = false;
        }
    }
});
