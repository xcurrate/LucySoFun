const log = require('../../logger');
const { accountPrefix } = require('../utils');

const digitsOnly = (value) => String(value || '').replace(/\D/g, '');

// Best-effort: never throws. DM harus ke akun LAIN karena Discord menolak DM
// ke akun sendiri (error 50007). Channel ID dipakai sebagai fallback.
const sendRestNotification = async (state, settings, text) => {
    const prefix = `${accountPrefix(state)}😴 `;
    const notify = settings?.notify || {};
    const userId = digitsOnly(notify.userId);
    const channelId = digitsOnly(notify.channelId);
    const client = state?.client;

    if (!client) {
        log.warn(`${prefix}Notifikasi istirahat dilewati: client Discord belum tersedia.`);
        return false;
    }

    const selfId = String(client.user?.id || '');

    if (userId) {
        if (selfId && userId === selfId) {
            log.warn(`${prefix}Notifikasi DM dilewati: User ID sama dengan akun bot (Discord tidak bisa DM diri sendiri). Isi User ID akun lain.`);
        } else {
            try {
                const user = await client.users.fetch(userId);
                if (!user || typeof user.send !== 'function') throw new Error('User tidak ditemukan');
                await user.send(text);
                log.info(`${prefix}Notifikasi istirahat dikirim via DM ke ${userId}.`);
                return true;
            } catch (error) {
                log.warn(`${prefix}Gagal kirim DM notifikasi ke ${userId}: ${error.message || error}`);
            }
        }
    }

    if (channelId) {
        try {
            const channel = client.channels?.cache?.get(channelId)
                || (typeof client.channels?.fetch === 'function' ? await client.channels.fetch(channelId) : null);
            if (!channel || typeof channel.send !== 'function') throw new Error('Channel tidak ditemukan');
            await channel.send(text);
            log.info(`${prefix}Notifikasi istirahat dikirim ke channel ${channelId}.`);
            return true;
        } catch (error) {
            log.warn(`${prefix}Gagal kirim notifikasi ke channel ${channelId}: ${error.message || error}`);
        }
    }

    log.warn(`${prefix}Notifikasi istirahat tidak dikirim: atur User ID (akun lain) atau Channel ID di tab Istirahat.`);
    return false;
};

module.exports = { sendRestNotification, digitsOnly };
