const fs = require('fs');
const path = require('path');
const CONSTANTS = require('../constants');

const LUCY_BOT_ID = '1438615298012872817';
const LUCY_TEAM_OUTPUT_PATH = path.join(__dirname, '../../lucy-team-output.txt');
const log = require('../../logger');
const { accountPrefix } = require('../utils');
const statsService = require('../services/stats');

const MESSAGE_DEBUG_LIMIT = 25;

const toJsonValue = (value) => {
    if (value === undefined || value === null) return value;
    try {
        if (typeof value.toJSON === 'function') return value.toJSON();
        return value;
    } catch {
        return '[Tidak dapat diserialisasi ke JSON]';
    }
};

module.exports = (state, configManager, emergencyHandler, loopManager, commandSender, voiceManager, adventureManager, boss2Manager, gemsManager, huntbot2Manager, monsterCatcherManager, dailyManager, cookieManager, blackjackManager) => {
    let lucyTeamAwaiting = false;
    let lucyTeamTimeout = null;
    const clearLucyTeamAwaiting = () => {
        lucyTeamAwaiting = false;
        if (lucyTeamTimeout) clearTimeout(lucyTeamTimeout);
        lucyTeamTimeout = null;
    };
    const walkTextDisplays = (nodes, collected = []) => {
        if (!Array.isArray(nodes)) return collected;
        for (const node of nodes) {
            if (!node || typeof node !== 'object') continue;
            if (node.type === 10 && typeof node.content === 'string') collected.push(node.content);
            if (Array.isArray(node.components)) walkTextDisplays(node.components, collected);
        }
        return collected;
    };
    const handleLucyTeamDebug = (msg) => {
        try {
            if (state.config.settings?.debug2 !== true) return;
            const authorId = String(msg.author?.id || '');
            const myId = String(state.client?.user?.id || '');
            if (myId && authorId === myId) {
                const command = String(msg.content || '').trim().toLowerCase();
                if (command === 'ltm' || command === 'lteam' || command === 'lucy team') {
                    if (lucyTeamTimeout) clearTimeout(lucyTeamTimeout);
                    lucyTeamAwaiting = true;
                    lucyTeamTimeout = setTimeout(() => {
                        try { lucyTeamAwaiting = false; lucyTeamTimeout = null; } catch (_) {}
                    }, 20000);
                }
                return;
            }
            if (!lucyTeamAwaiting) return;
            const isLucy = authorId === LUCY_BOT_ID ||
                (msg.author?.bot === true && String(msg.author?.username || '').toLowerCase().includes('lucy'));
            if (!isLucy) return;
            let components = [];
            try {
                const serialized = typeof msg.toJSON === 'function' ? msg.toJSON() : null;
                if (Array.isArray(serialized?.components) && serialized.components.length) components = serialized.components;
            } catch (_) {}
            if (!components.length) {
                try {
                    components = Array.isArray(msg.components) ? msg.components.map(component => {
                        try { return component?.toJSON?.() ?? component; } catch (_) { return component; }
                    }) : [];
                } catch (_) { components = []; }
            }
            const text = walkTextDisplays(components).join('\n');
            const regex = /[🔒🔓][ \t]*`([^`\r\n]+)`/g;
            const teams = [];
            let match;
            while ((match = regex.exec(text)) !== null) teams.push(`${match[0].startsWith('🔒') ? '🔒' : '🔓'} \`${match[1]}\``);
            if (!teams.length) return;
            fs.writeFileSync(LUCY_TEAM_OUTPUT_PATH, teams.join('\n') + '\n', 'utf8');
            clearLucyTeamAwaiting();
        } catch (_) {}
    };
    return ({
    async handleUpdate(msg) {
        if (!state.client?.isReady()) return;
        try {
            if (msg.partial) msg = await msg.fetch();
            // Adventure diproses lebih dulu: klik tombol harus secepat mungkin,
            // jangan tertahan handler lain yang mungkin melakukan kerja berat.
            if (adventureManager) await adventureManager.handle(msg);
            if (boss2Manager) await boss2Manager.handle(msg);
            if (blackjackManager && typeof blackjackManager.handle === 'function') {
                await blackjackManager.handle(msg);
            }
            if (monsterCatcherManager && typeof monsterCatcherManager.handle === 'function') {
                await monsterCatcherManager.handle(msg);
            }
        } catch (error) {
            log.error(`${accountPrefix(state)}Gagal memproses edit pesan: ${error.message}`);
        }
    },

    async handle(msg) {
        if (!state.client?.isReady()) return;

        // Deteksi cooldown global Lucy sebelum handler fitur memproses pesan yang sama.
        if (commandSender?.handleLucyCooldownMessage) commandSender.handleLucyCooldownMessage(msg);
        handleLucyTeamDebug(msg);
        this.captureMessageDebug(msg);

        // Adventure diproses lebih dulu agar klik tombol tidak tertahan handler lain.
        if (adventureManager) await adventureManager.handle(msg);

        // Monster Catcher: mendeteksi sensor dan respons DM dari Bot Lucy.
        if (monsterCatcherManager && typeof monsterCatcherManager.handle === 'function') {
            await monsterCatcherManager.handle(msg);
        }
        if (huntbot2Manager && typeof huntbot2Manager.handle === 'function') {
            await huntbot2Manager.handle(msg);
        }
        await this.handleControlCommands(msg);

        // Boss2 menjadi satu-satunya jalur deteksi, Fight, dan konfirmasi tiket Guild.
        if (boss2Manager) await boss2Manager.handle(msg);

        // Blackjack: pilih 👊/🛑 dari total kartu pada embed Lucy.
        if (blackjackManager && typeof blackjackManager.handle === 'function') {
            await blackjackManager.handle(msg);
        }

        if (gemsManager) await gemsManager.handle(msg);

        // Daily Lucy: menangkap balasan "streak harianmu xx hari!" dari Lucy.
        if (dailyManager && typeof dailyManager.handle === 'function') await dailyManager.handle(msg);
    },

    captureMessageDebug(msg) {
        const debug = state.config.settings?.messageDebug || {};
        if (debug.enabled !== true) return false;

        const targetId = String(debug.targetId || '').trim();
        const channelId = String(debug.channelId || '').trim();
        if ((targetId && String(msg.author?.id || '') !== targetId) ||
            (channelId && String(msg.channel?.id || msg.channelId || '') !== channelId)) {
            return false;
        }

        const hasEmbeds = Array.isArray(msg.embeds) && msg.embeds.length > 0;
        const hasComponents = Array.isArray(msg.components) && msg.components.length > 0;
        const messageType = hasComponents ? 'components' : hasEmbeds ? 'embed' : 'text';
        const entry = {
            capturedAt: new Date().toISOString(),
            messageType,
            message: {
                id: msg.id,
                content: msg.content || '',
                author: toJsonValue(msg.author),
                channelId: msg.channel?.id || msg.channelId || null,
                guildId: msg.guild?.id || msg.guildId || null,
                embeds: (msg.embeds || []).map(toJsonValue),
                components: (msg.components || []).map(toJsonValue),
                attachments: toJsonValue(msg.attachments)
            }
        };

        state.messageDebugEntries = state.messageDebugEntries || [];
        state.messageDebugEntries.unshift(entry);
        if (state.messageDebugEntries.length > MESSAGE_DEBUG_LIMIT) state.messageDebugEntries.length = MESSAGE_DEBUG_LIMIT;

        log.info(`${accountPrefix(state)}🔎 Debug pesan ditangkap: ${messageType}, message=${msg.id}, channel=${entry.message.channelId || '-'}, guild=${entry.message.guildId || '-'}`);
        return true;
    },

    async handleControlCommands(msg) {
        const text = String(msg.content || '').trim().toLowerCase();
        const isSelf = !!state.client.user && msg.author.id === state.client.user.id;

        if (text && typeof configManager.getLucyControlCommands === 'function') {
            const lucy = configManager.getLucyControlCommands();
            const isLucyController = isSelf || lucy.allowIds.includes(msg.author.id);
            if (isLucyController && (text === lucy.startCmd || text === lucy.pauseCmd)) {
                const starting = text === lucy.startCmd;
                if (starting) {
                    // Channel dinamis (session-only): start dari channel guild membuat
                    // command utama grinding (Custom Commands + lb/lh) mengirim ke
                    // channel itu, menimpa channel config. Start dari DM mengembalikan
                    // ke channel config. Toggle OFF di dashboard memaksa pakai config.
                    if (lucy.dynamicChannel !== true) {
                        state.dynamicChannelId = null;
                        log.info(`${accountPrefix(state)}📍 Channel dinamis nonaktif; memakai channel config.`);
                    } else {
                        const channelId = String(msg.channel?.id || msg.channelId || '').trim();
                        const isGuildChannel = !!(msg.guildId || msg.guild?.id) && !!channelId;
                        state.dynamicChannelId = isGuildChannel ? channelId : null;
                        if (isGuildChannel) {
                            log.info(`${accountPrefix(state)}📍 Channel grinding dinamis: ${channelId} (menimpa channel config untuk sesi ini).`);
                        } else {
                            log.info(`${accountPrefix(state)}📍 Start bukan dari channel guild; channel grinding mengikuti config.`);
                        }
                    }
                }
                this.setLucyFeatures(starting);
                return;
            }
        }

        // --- 🔊 FITUR BARU: JOIN VC ---
        if (text.startsWith("vjoin ")) {
            // Hanya akun yang mengirim perintah yang boleh join. Tanpa cek ini,
            // semua akun lain yang melihat pesan A ikut join ke channel yang sama.
            if (!isSelf) return;
            const args = text.split(" ");
            const channelId = args[1];

            if (channelId && voiceManager) {
                try {
                    const result = await voiceManager.join(channelId, { persist: true, source: 'command' });

                    if (!result) {
                        msg.react("❌").catch(()=>{});
                        return;
                    }

                    msg.react("✅").catch(()=>{});

                } catch (err) {
                    log.error(`${accountPrefix(state)}Gagal join VC: ${err.message}`);
                    msg.react("⚠️").catch(()=>{});
                }
            }
            return;
        }

        // --- 🔇 FITUR BARU: LEAVE VC ---
        if (text === "vleave") {
            // Sama seperti vjoin: hanya akun yang mengirim perintah yang keluar.
            if (!isSelf) return;
            try {
                if (!voiceManager) return;

                // Jangan syaratkan msg.guildId: vleave bisa dikirim dari DM atau
                // guild lain. leaveCurrent() mencari koneksi akun ini.
                const left = typeof voiceManager.leaveCurrent === 'function'
                    ? voiceManager.leaveCurrent()
                    : (msg.guildId ? voiceManager.leave(msg.guildId) : false);

                if (left) {
                    log.info(`${accountPrefix(state)}🔇 Keluar dari VC (${msg.guild?.name || msg.guildId || 'DM'})`);
                    msg.react("👋").catch(()=>{});
                } else {
                    msg.react("❓").catch(()=>{});
                }
            } catch (err) {
                log.error(`${accountPrefix(state)}Gagal leave VC: ${err.message}`);
            }
            return;
        }
    },

    // Lucy (Boss2, Gems, Adventure, Custom Commands Lucy, Monster Catcher) berjalan via scheduler ini.
    setLucyFeatures(enabled) {
        state.config.botStatus = state.config.botStatus || {};
        state.config.botStatus.running = enabled;
        state.config.botStatus.paused = !enabled;
        configManager.save();

        if (enabled) {
            // Control Lucy start hanya melanjutkan fitur yang ENABLED di config.
            // Jangan memaksa flag enabled, supaya fitur yang dimatikan di
            // dashboard (mis. Blackjack) tidak ikut berjalan.
            // resume() sudah memulai ulang semua slot (startAll), jadi jangan
            // memanggil startOtherCommand lagi agar command tidak terkirim ganda.
            if (typeof emergencyHandler?.resume === 'function') {
                emergencyHandler.resume();
            } else {
                loopManager?.startAll?.();
            }
            if (adventureManager) {
                adventureManager.start({ restart: true }).catch(error => log.error(`${accountPrefix(state)}❌ Auto Adventure gagal dimulai: ${error.message}`));
            }
            // Daily Lucy: jadwalkan ulang 00:00 WIB bila fitur aktif.
            try { dailyManager?.start?.(); }
            catch (error) { log.error(`${accountPrefix(state)}❌ Penjadwal Daily gagal dimulai: ${error.message}`); }
            try { cookieManager?.start?.(); }
            catch (error) { log.error(`${accountPrefix(state)}❌ Penjadwal Cookie gagal dimulai: ${error.message}`); }
            try { blackjackManager?.start?.(); }
            catch (error) { log.error(`${accountPrefix(state)}❌ Blackjack gagal dimulai: ${error.message}`); }
            log.success(`${accountPrefix(state)}▶️ Lucy start via Discord control.`);
        } else {
            // Pause hanya menghentikan timer; flag enabled tetap seperti yang
            // diatur user di dashboard agar start berikutnya melanjutkan fitur
            // yang sama. Gunakan stopAll() (hanya membersihkan timer) — JANGAN
            // stopOtherCommand(), karena itu adalah aksi STOP eksplisit yang
            // menonaktifkan slot (enabled=false) dan membuat toggle mati.
            adventureManager?.stop?.();
            loopManager?.stopAll?.();
            boss2Manager?.stop?.();
            gemsManager?.stop?.();
            huntbot2Manager?.stop?.();
            monsterCatcherManager?.stop?.();
            dailyManager?.stop?.();
            cookieManager?.stop?.();
            blackjackManager?.stop?.();
            log.warn(`${accountPrefix(state)}⏸️ Lucy pause via Discord control.`);
        }
    },

    });
};
