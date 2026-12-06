// Penjadwalan harian bersama (Lucy Daily & Send Cookie): target 00:05 WIB.
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_RESET_OFFSET_MS = 5 * 60 * 1000;

// Jarak (ms) menuju reset harian berikutnya menurut WIB, terlepas dari zona
// waktu mesin. Reset sengaja dijadwalkan 5 menit setelah tengah malam agar
// tidak menembak tepat pada 00:00 WIB ketika layanan Discord sedang padat.
const msUntilNextDailyResetWib = (now = Date.now()) => {
    const wibNow = now + WIB_OFFSET_MS;
    let nextReset = Math.floor(wibNow / DAY_MS) * DAY_MS + DAILY_RESET_OFFSET_MS;
    if (nextReset <= wibNow) nextReset += DAY_MS;
    return nextReset - wibNow;
};

// Nama lama dipertahankan sebagai alias API agar integrasi yang sudah ada
// tetap kompatibel, tetapi nilainya sekarang mengarah ke reset 00:05 WIB.
const msUntilNextMidnightWib = msUntilNextDailyResetWib;

// Tanggal WIB (YYYY-MM-DD) untuk `now`. Dipakai agar aksi harian hanya
// berjalan sekali per hari meski bot beberapa kali restart.
const wibDateKey = (now = Date.now()) => new Date(now + WIB_OFFSET_MS).toISOString().slice(0, 10);

// Arm timer harian: kirim `onFire` pada 00:05 WIB berikutnya, lalu ulangi.
// `isActive` dipakai agar timer tidak jalan saat fitur dimatikan.
const scheduleDaily = ({ onFire, isActive, state, key = 'daily', onError = () => {} }) => {
    const clear = () => {
        if (state[key]?.timer) clearTimeout(state[key].timer);
        state[key].timer = null;
    };
    clear();
    const delay = msUntilNextDailyResetWib();
    state[key].nextRunAt = Date.now() + delay;
    state[key].timer = setTimeout(async () => {
        state[key].timer = null;
        try { await onFire(); }
        catch (error) { onError(error); }
        if (isActive()) scheduleDaily({ onFire, isActive, state, key, onError });
    }, delay);
    if (typeof state[key].timer.unref === 'function') state[key].timer.unref();
    return delay;
};

module.exports = {
    WIB_OFFSET_MS,
    DAY_MS,
    DAILY_RESET_OFFSET_MS,
    msUntilDailyResetWib: msUntilNextDailyResetWib,
    msUntilNextDailyResetWib,
    msUntilNextMidnightWib,
    wibDateKey,
    scheduleDaily
};
