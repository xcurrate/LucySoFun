const { normalizeBoss2Settings } = require('../../managers/boss2');
const { normalizeGemsSettings } = require('../../managers/gems');
const { normalizeRestSettings } = require('../../managers/rest');
const { normalizeSettings: normalizeHuntbot2Settings } = require('../../managers/Huntbot2');
const { normalizeMonsterCatcherSettings } = require('../../managers/monsterCatcher');
const { normalizeDailySettings } = require('../../managers/daily');
const { normalizeCookieSettings } = require('../../managers/cookie');
const { normalizeBlackjackSettings } = require('../../managers/blackjack');
const { normalizeSendCount } = require('../../utils');
const { normalizeOtherCommands, normalizeFixedCommands, setSlotEnabled } = require('../../managers/commandSlots');
module.exports = function createConfigManager({ configPath, fileService, CONSTANTS }) {
    return {
    get() {
        return fileService.readJson(configPath);
    },

    save(config) {
        return fileService.writeJson(configPath, config);
    },

    // Menghapus properti khusus OwO tanpa merusak properti Lucy.
    dropOwOConfig(config) {
        const settings = config.settings || {};
        delete config.tiketandhb;
        delete config.huntbot;
        delete config.captcha;
        delete config.autosolver;
        delete config.channels;
        // Legacy dari tab "Notifikasi" / "Safety & Filter" yang sudah dihapus.
        delete settings.telegram;
        delete settings.messageFilter;
        delete config.safety;
        delete settings.twoCaptchaKey;
        delete settings.control;
        delete settings.boss;
        delete settings.huntbot;
        delete settings.channelRotation;
        delete settings.battle;
        delete settings.hunt;
        delete settings.pray;
        delete settings.custom;
        delete settings.text1;
        delete settings.text2;
        delete config.delays;
        if (Array.isArray(config.otherCommands)) {
            config.otherCommands = config.otherCommands.map(command => {
                if (!command) return command;
                const cleaned = { ...command };
                delete cleaned.captchaEnabled;
                return cleaned;
            });
        }
        return config;
    },

    ensureShape(config) {
        config.botStatus = config.botStatus || { running: false, paused: false };
        // Legacy dari tab "Kontrol & Sistem" yang sudah dihapus.
        delete config.port;
        delete config.maxLogLines;
        delete config.logFileMaxLines;
        delete config.settings?.autoResume;

        config.settings = config.settings || {};
        config.multiAccount = config.multiAccount || { enabled: true, maxAccounts: 0 };
        config.multiAccount.enabled = config.multiAccount.enabled !== false;
        config.multiAccount.maxAccounts = Math.max(0, Math.min(4, parseInt(config.multiAccount.maxAccounts, 10) || 0));

        config.settings.lucyControl = config.settings.lucyControl || { start: 'lucy start', pause: 'lucy pause', allowIds: [], dynamicChannel: false };
        if (config.settings.lucyControl.dynamicChannel === undefined) config.settings.lucyControl.dynamicChannel = false;
        config.settings.boss2 = normalizeBoss2Settings(config.settings.boss2);
        config.settings.gems = normalizeGemsSettings(config.settings.gems);
        config.settings.huntbot2 = normalizeHuntbot2Settings(config.settings.huntbot2);
        config.settings.monsterCatcher = normalizeMonsterCatcherSettings(config.settings.monsterCatcher);
        config.settings.daily = normalizeDailySettings(config.settings.daily);
        config.settings.cookie = normalizeCookieSettings(config.settings.cookie);
        config.settings.blackjack = normalizeBlackjackSettings(config.settings.blackjack);
        config.settings.rest = normalizeRestSettings(config.settings.rest);
        config.settings.adventure = config.settings.adventure || { enabled: false, channelId: '', route: 'safe' };
        if (config.settings.adventure.route !== 'bold') config.settings.adventure.route = 'safe';
        delete config.settings.adventure.guildId;
        delete config.settings.adventure.targetId;
        config.settings.messageDebug = config.settings.messageDebug || { enabled: false, targetId: '', channelId: '' };
        delete config.settings.messageDebug.guildId;
        config.settings.debug2 = config.settings.debug2 === true;
        config.settings.voice = config.settings.voice || { enabled: false, channelId: "", selfMute: true, selfDeaf: false };
        if (config.settings.voice.selfMute === undefined) config.settings.voice.selfMute = true;
        if (config.settings.voice.selfDeaf === undefined) config.settings.voice.selfDeaf = false;
        config.otherCommands = normalizeOtherCommands(config.otherCommands);
        config.fixedCommands = normalizeFixedCommands(config.fixedCommands);

        // Bersihkan properti OwO yang masih tersisa dari profile lama.
        this.dropOwOConfig(config);

        return config;
    },

    applySave(config, body) {
        config.multiAccount = config.multiAccount || {};
        config.multiAccount.enabled = true;
        config.multiAccount.maxAccounts = Math.max(0, Math.min(4, this.toInt(body.maxAccounts, config.multiAccount.maxAccounts || 0)));

        const readSeconds = (value, fallbackMs) => {
            const fallbackSec = Math.max(0, Math.floor((Number(fallbackMs) || 0) / 1000));
            return Math.max(0, this.toInt(value, fallbackSec)) * 1000;
        };

        // Form control panel tidak merender input command sama sekali, jadi body
        // hanya membawa `action`. Field yang tidak dikirim harus dipertahankan,
        // bukan dikosongkan, supaya START ALL / kontrol Lucy tidak menghapus teks
        // dan channel command yang sudah diatur di halaman profil.
        const hasField = (key) => Object.prototype.hasOwnProperty.call(body, key);

        const action = String(body.action || '');
        config.otherCommands = [0, 1, 2].map(index => {
            const current = config.otherCommands[index] || {};
            const slot = index + 1;
            const minMs = readSeconds(body[`other${slot}DelayMin`] ?? body[`other${slot}Delay`], current.delayMinMs ?? current.delayMs);
            const maxMs = readSeconds(body[`other${slot}DelayMax`] ?? body[`other${slot}Delay`], current.delayMaxMs ?? current.delayMinMs ?? current.delayMs);
            const formPresent = hasField(`other${slot}Present`)
                || hasField(`other${slot}Text`)
                || hasField(`other${slot}Channel`);
            const startAction = action === `otherCommandStart${slot}`;
            const stopAction = action === `otherCommandStop${slot}`;
            return {
                text: hasField(`other${slot}Text`) ? String(body[`other${slot}Text`] || '').trim() : (current.text ?? ''),
                delayMs: Math.min(minMs, maxMs),
                delayMinMs: Math.min(minMs, maxMs),
                delayMaxMs: Math.max(minMs, maxMs),
                count: normalizeSendCount(body[`other${slot}Count`], normalizeSendCount(current.count)),
                channelId: hasField(`other${slot}Channel`) ? String(body[`other${slot}Channel`] || '').trim() : (current.channelId ?? ''),
                enabled: startAction
                    ? true
                    : stopAction
                        ? false
                        : formPresent
                            ? this.toBool(body[`other${slot}Enabled`])
                            : current.enabled === true
            };
        });

        // Command Tetap (lb & lh) adalah SATU UNIT: teks terkunci; channel, delay,
        // count, dan enabled diatur satu set untuk unitnya.
        const previousFixed = config.fixedCommands || {};
        const configCount = normalizeSendCount(body.other4Count, normalizeSendCount(previousFixed.count));
        const min4 = readSeconds(body.other4DelayMin ?? body.other4Delay, previousFixed.delayMinMs ?? previousFixed.delayMs);
        const max4 = readSeconds(body.other4DelayMax ?? body.other4Delay, previousFixed.delayMaxMs ?? previousFixed.delayMinMs ?? previousFixed.delayMs);
        const fixedFormPresent = hasField('other4Present') || hasField('other4Channel');
        config.fixedCommands = {
            delayMs: Math.min(min4, max4),
            delayMinMs: Math.min(min4, max4),
            delayMaxMs: Math.max(min4, max4),
            count: configCount,
            channelId: hasField('other4Channel')
                ? String(body.other4Channel || '').trim()
                : String(previousFixed.channelId || ''),
            enabled: action === 'otherCommandStart4'
                ? true
                : action === 'otherCommandStop4'
                    ? false
                    : fixedFormPresent
                        ? this.toBool(body.other4Enabled)
                        : previousFixed.enabled === true
        };

        config.settings.lucyControl = {
            start: String(body.lucyCtrlStart || '').trim() || 'lucy start',
            pause: String(body.lucyCtrlPause || '').trim() || 'lucy pause',
            allowIds: this.toArray(body.lucyCtrlAllowIds),
            // Checkbox tidak terkirim saat unchecked; `lucyCtrlDynamicPresent`
            // menandai kartu benar-benar dirender agar OFF bisa tersimpan.
            dynamicChannel: hasField('lucyCtrlDynamicPresent')
                ? this.toBool(body.lucyCtrlDynamicChannel)
                : (config.settings.lucyControl?.dynamicChannel === true)
        };

        config.settings.boss2 = normalizeBoss2Settings({
            enabled: this.toBool(body.boss2Enabled),
            channelIds: this.toArray(body.boss2ChannelIds),
            globalEnabled: this.toBool(body.boss2GlobalEnabled),
            globalChannelIds: this.toArray(body.boss2GlobalChannelIds),
            appearText: body.boss2AppearText,
            defeatedText: body.boss2DefeatedText,
            buttonId: body.boss2ButtonId,
            fightsPerBoss: body.boss2FightsPerBoss,
            delayMinMs: body.boss2DelayMin,
            delayMaxMs: body.boss2DelayMax,
            ticketStatusChannelId: body.boss2TicketStatusChannelId,
            ticketStatusCommand: 'lboss t',
            rewardGate: {
                enabled: this.toBool(body.boss2RewardEnabled),
                targetMode: config.settings.boss2?.rewardGate?.targetMode || 'any',
                targets: {
                    weaponShards: body.boss2RewardWeaponShards,
                    weaponCrate: body.boss2RewardWeaponCrate,
                    bossCrate: body.boss2RewardBossCrate,
                    fabledLootbox: body.boss2RewardFabledLootbox,
                    experience: body.boss2RewardExperience
                }
            }
        });

        config.settings.gems = normalizeGemsSettings({
            ...config.settings.gems,
            enabled: this.toBool(body.gemsEnabled),
            channelId: body.gemsChannelId,
            accountName: body.gemsAccountName,
            triggerText: body.gemsTriggerText,
            inventoryCommand: body.gemsInventoryCommand,
            lootboxTypes: body.gemsLootboxTypesPresent ? (Array.isArray(body.gemsLootboxTypes) ? body.gemsLootboxTypes : (body.gemsLootboxTypes ? [body.gemsLootboxTypes] : [])) : config.settings.gems.lootboxTypes,
            lootboxPriority: body.gemsLootboxPriority || config.settings.gems.lootboxPriority,
            selectedTiers: body.gemsTierPresent ? (Array.isArray(body.gemsTier) ? body.gemsTier.filter(Boolean) : (body.gemsTier ? [body.gemsTier] : [])) : config.settings.gems.selectedTiers,
            useSpecialGems: body.gemsUseSpecialPresent ? this.toBool(body.gemsUseSpecial) : config.settings.gems.useSpecialGems,
            tierPriority: body.gemsTierPriority || config.settings.gems.tierPriority,
            lootboxItem: body.gemsLootboxItem === undefined ? config.settings.gems.lootboxItem : body.gemsLootboxItem,
            lootboxCommand: body.gemsLootboxCommand === undefined ? config.settings.gems.lootboxCommand : body.gemsLootboxCommand,
            requiredGems: body.gemsRequired === undefined ? config.settings.gems.requiredGems : body.gemsRequired,
            optionalGems: body.gemsOptional === undefined ? config.settings.gems.optionalGems : body.gemsOptional,
            useCommand: body.gemsUseCommand === undefined ? config.settings.gems.useCommand : body.gemsUseCommand,
            recheckMinutes: body.gemsRecheckMinutes,
            delayMinMs: body.gemsDelayMin,
            delayMaxMs: body.gemsDelayMax
        });

        const restHours = parseFloat(String(body.restBudgetHours ?? '').replace(',', '.'));
        config.settings.rest = normalizeRestSettings({
            schedule: {
                enabled: this.toBool(body.restScheduleEnabled),
                start: body.restScheduleStart,
                end: body.restScheduleEnd
            },
            budget: {
                enabled: this.toBool(body.restBudgetEnabled),
                maxMinutes: Number.isFinite(restHours) ? Math.round(restHours * 60) : config.settings.rest?.budget?.maxMinutes,
                minSessionMinutes: body.restBudgetMinSession,
                maxSessionMinutes: body.restBudgetMaxSession
            }
        });

        const previousAdventure = config.settings.adventure || {};
        const adventureFormPresent = hasField('adventurePresent') || hasField('adventureChannelId');
        config.settings.adventure = {
            ...previousAdventure,
            channelId: hasField('adventureChannelId')
                ? String(body.adventureChannelId || '').trim()
                : String(previousAdventure.channelId || ''),
            route: hasField('adventureRoute')
                ? (String(body.adventureRoute || '').toLowerCase() === 'bold' ? 'bold' : 'safe')
                : (previousAdventure.route === 'bold' ? 'bold' : 'safe'),
            enabled: adventureFormPresent
                ? this.toBool(body.adventureEnabled)
                : previousAdventure.enabled === true
        };

        config.settings.messageDebug.enabled = this.toBool(body.messageDebugEnabled);
        config.settings.messageDebug.targetId = String(body.messageDebugTargetId || '').trim();
        config.settings.messageDebug.channelId = String(body.messageDebugChannelId || '').trim();
        delete config.settings.messageDebug.guildId;
        config.settings.debug2 = this.toBool(body.debug2Enabled);

        config.settings.voice.enabled = this.toBool(body.voiceEnabled);
        config.settings.voice.channelId = body.voiceChannelId || '';
        config.settings.voice.selfMute = this.toBool(body.voiceSelfMute);
        config.settings.voice.selfDeaf = this.toBool(body.voiceSelfDeaf);

        config.settings.huntbot2 = normalizeHuntbot2Settings({
            ...config.settings.huntbot2,
            enabled: this.toBool(body.hb2Enabled),
            channelId: String(body.hb2ChannelId || '').trim(),
            duration: body.hb2Duration || config.settings.huntbot2?.duration || '1D',
            keepAnimals: this.toBool(body.hb2KeepAnimals),
            sellAnimals: this.toBool(body.hb2SellAnimals),
            upgradeEnabled: this.toBool(body.hb2UpgradeEnabled),
            upgradeGain: String(body.hb2UpgradeGain || '').trim()
        });
        config.settings.monsterCatcher = normalizeMonsterCatcherSettings({
            ...config.settings.monsterCatcher,
            enabled: this.toBool(body.mcEnabled),
            autoPauseLoops: this.toBool(body.mcAutoPauseLoops),
            retryWaitMs: Math.max(0, this.toInt(body.mcRetryWaitSec, 60) * 1000),
            maxRetries: Math.max(0, this.toInt(body.mcMaxRetries, 5)),
            dmChannelId: String(body.mcDmChannelId || '').trim()
        });

        config.settings.daily = normalizeDailySettings({
            ...config.settings.daily,
            enabled: this.toBool(body.dailyEnabled),
            command: String(body.dailyCommand || '').trim() || 'lucy daily'
        });

        // Send Cookie: `lucy rep` ke target terpilih (ping/no ping). Channel
        // khusus cookie (`cookieChannelId`) opsional; bila kosong, cookie ikut
        // channel command utama.
        // Mode radio: 'ping' | 'noping' (default no ping).
        const cookiePingMode = String(body.cookiePingMode || '').trim().toLowerCase();
        config.settings.cookie = normalizeCookieSettings({
            ...config.settings.cookie,
            enabled: this.toBool(body.cookieEnabled),
            channelId: hasField('cookieChannelId')
                ? String(body.cookieChannelId || '').trim()
                : (config.settings.cookie?.channelId || ''),
            targetId: String(body.cookieTargetId || '').trim(),
            ping: cookiePingMode ? cookiePingMode === 'ping' : config.settings.cookie?.ping === true,
            command: String(body.cookieCommand || '').trim() || 'lucy rep'
        });

        // Blackjack: nominal, channel, dan cooldown. Field yang tidak dikirim
        // (mis. START ALL dari control panel) tidak boleh mengosongkan config.
        // Checkbox yang tidak dicentang juga tidak dikirim, jadi form Blackjack
        // menandai dirinya lewat `blackjackPresent`.
        const previousBlackjack = config.settings.blackjack || {};
        const blackjackFormPresent = hasField('blackjackPresent')
            || hasField('blackjackEnabled')
            || hasField('blackjackChannelId')
            || hasField('blackjackAmount')
            || hasField('blackjackCooldownMin')
            || hasField('blackjackCooldownMax');
        config.settings.blackjack = normalizeBlackjackSettings({
            ...previousBlackjack,
            enabled: blackjackFormPresent ? this.toBool(body.blackjackEnabled) : previousBlackjack.enabled,
            channelId: hasField('blackjackChannelId')
                ? String(body.blackjackChannelId || '').trim()
                : previousBlackjack.channelId,
            amount: hasField('blackjackAmount') ? body.blackjackAmount : previousBlackjack.amount,
            cooldownMinMs: hasField('blackjackCooldownMin')
                ? this.toInt(body.blackjackCooldownMin, Math.floor((previousBlackjack.cooldownMinMs || 0) / 1000)) * 1000
                : previousBlackjack.cooldownMinMs,
            cooldownMaxMs: hasField('blackjackCooldownMax')
                ? this.toInt(body.blackjackCooldownMax, Math.floor((previousBlackjack.cooldownMaxMs || 0) / 1000)) * 1000
                : previousBlackjack.cooldownMaxMs,
            premiumOnly: previousBlackjack.premiumOnly !== false
        });

        return config;
    },

    applyAction(config, action) {
        switch (action) {
            case 'adventureStart':
                config.settings.adventure.enabled = true;
                break;
            case 'adventureStop':
                config.settings.adventure.enabled = false;
                break;
            case 'start':
                config.botStatus.running = true;
                config.botStatus.paused = false;
                break;
            case 'pause':
                config.botStatus.paused = true;
                config.botStatus.running = false;
                break;
            default: {
                const match = /^other(Command)?(Start|Stop)([1-5])$/.exec(String(action || ''));
                if (match) {
                    setSlotEnabled(config, Number(match[3]) - 1, match[2] === 'Start');
                }
            }
        }
        return config;
    },

    toInt(value, fallback = 0) {
        const num = parseInt(value, 10);
        return Number.isFinite(num) ? num : fallback;
    },

    toBool(value) {
        return !!value;
    },

    toArray(value) {
        if (!value) return [];
        return value.split(',').map(s => s.trim()).filter(Boolean);
    },

    computeStatus(config) {
        const isPaused = !!config.botStatus?.paused;
        const isRunning = !!config.botStatus?.running;

        let statusText = '⏹ OFFLINE';
        let statusClass = 'offline';

        if (isRunning) {
            statusText = isPaused ? '⏸ PAUSED' : '▶ RUNNING';
            statusClass = isPaused ? 'paused' : 'running';
        }

        return { statusText, statusClass };
    }
    };
};
