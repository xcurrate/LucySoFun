const test = require('node:test');
const assert = require('node:assert/strict');

const createAdventureManager = require('../src/managers/adventure');
const CONSTANTS = require('../src/constants');

const settings = {
    enabled: true,
    targetId: 'target-id',
    channelId: 'channel-id'
};

const createManager = () => {
    const state = { config: { botStatus: { running: true, paused: false } } };
    const sent = [];
    const manager = createAdventureManager(
        state,
        { getAdventureSettings: () => settings },
        {
            send: async (...args) => { sent.push(args); return true; },
            runLucyAction: async (action) => action()
        }
    );
    return { state, sent, manager };
};

const targetMessage = (overrides = {}) => ({
    author: { id: CONSTANTS.LUCY_BOT_ID },
    channel: { id: 'channel-id' },
    guild: { id: 'guild-id' },
    content: 'Sylvaris',
    components: [],
    ...overrides
});

test('Auto Adventure only handles the configured channel', async () => {
    const { manager, state } = createManager();

    const handled = await manager.handle(targetMessage({ channel: { id: 'different-channel' } }));

    assert.equal(handled, false);
    assert.equal(state.adventureTimer, undefined);

    // Guild tidak lagi dipakai sebagai filter: channel yang cocok tetap diproses.
    const sameChannelOtherGuild = await manager.handle(targetMessage({
        guild: { id: 'another-guild' },
        components: [{ components: [{ custom_id: 'adv:explore|g', disabled: false }] }],
        clickButton: async () => {}
    }));
    assert.equal(sameChannelOtherGuild, true);
    manager.stop();
});

test('Auto Adventure explores Sylvaris with the new custom_id suffix (no ladv resend)', async () => {
    const { manager, state } = createManager();
    const clicks = [];

    const handled = await manager.handle(targetMessage({
        components: [{ components: [{ custom_id: 'adv:explore|64e802b9-8640-4c78-9f9b-371a35519432', disabled: false }] }],
        clickButton: async id => clicks.push(id)
    }));

    assert.equal(handled, true);
    assert.deepEqual(clicks, ['adv:explore|64e802b9-8640-4c78-9f9b-371a35519432']);
    assert.ok(!state.adventureTimer, 'tidak mengirim ladv lagi; menunggu update berikutnya');
    manager.stop();
});

test('Auto Adventure clicks the same explore button only once (dedupe)', async () => {
    const { manager } = createManager();
    const clicks = [];
    const msg = targetMessage({
        components: [{ components: [{ custom_id: 'adv:explore|same', disabled: false }] }],
        clickButton: async id => clicks.push(id)
    });

    await manager.handle(msg);
    await manager.handle(msg);
    assert.deepEqual(clicks, ['adv:explore|same']);
    manager.stop();
});

test('Auto Adventure memilih rute sesuai setting (safe default)', async () => {
    const { manager } = createManager();
    const clicks = [];
    const handled = await manager.handle(targetMessage({
        components: [{ components: [
            { custom_id: 'adv:route:abc:safe|tok', label: 'Rute Aman', disabled: false },
            { custom_id: 'adv:route:abc:bold|tok', label: 'Rute Berani', disabled: false }
        ] }],
        clickButton: async id => clicks.push(id)
    }));

    assert.equal(handled, true);
    assert.deepEqual(clicks, ['adv:route:abc:safe|tok']);
    manager.stop();
});

test('Auto Adventure memilih Rute Berani saat setting bold', async () => {
    const state = { config: { botStatus: { running: true, paused: false } } };
    const clicks = [];
    const manager = createAdventureManager(
        state,
        { getAdventureSettings: () => ({ ...settings, route: 'bold' }) },
        { send: async () => true, runLucyAction: async action => action() }
    );

    await manager.handle(targetMessage({
        components: [{ components: [
            { custom_id: 'adv:route:abc:safe|tok', label: 'Rute Aman', disabled: false },
            { custom_id: 'adv:route:abc:bold|tok', label: 'Rute Berani', disabled: false }
        ] }],
        clickButton: async id => clicks.push(id)
    }));

    assert.deepEqual(clicks, ['adv:route:abc:bold|tok']);
    manager.stop();
});

test('Auto Adventure berhenti saat langkah habis atau explore disabled', async () => {
    const { manager, state } = createManager();
    const clicks = [];

    const zeroSteps = await manager.handle(targetMessage({
        content: 'Sylvaris — Sisa langkah **0/100**',
        components: [{ components: [{ custom_id: 'adv:explore|last', disabled: false }] }],
        clickButton: async id => clicks.push(id)
    }));
    assert.equal(zeroSteps, true);
    assert.deepEqual(clicks, []);
    assert.equal(state.adventureActive, false);

    const disabled = createManager();
    const disabledClicks = [];
    await disabled.manager.handle(targetMessage({
        components: [{ components: [{ custom_id: 'adv:explore|off', disabled: true }] }],
        clickButton: async id => disabledClicks.push(id)
    }));
    assert.deepEqual(disabledClicks, []);
    assert.equal(disabled.state.adventureActive, false);
    manager.stop();
    disabled.manager.stop();
});

test('Auto Adventure pauses until manually restarted when Adventure Map is shown', async () => {
    const { manager, state } = createManager();

    const handled = await manager.handle(targetMessage({ content: '🗺️ Adventure Map' }));

    assert.equal(handled, true);
    assert.equal(state.adventurePaused, true);
    assert.equal(state.adventureTimer, null);
});

test('Auto Adventure starts by sending Ladv to its configured channel', async () => {
    const { manager, sent } = createManager();

    const started = await manager.start();

    assert.equal(started, true);
    assert.deepEqual(sent, [['ladv', 'Adventure', 'channel-id']]);
    manager.stop();
});

const createMessageHandler = require('../src/managers/message');

test('handleUpdate meneruskan pesan edit ke Adventure', async () => {
    const calls = [];
    const state = { client: { isReady: () => true } };
    const adventureManager = { handle: async msg => { calls.push(msg.id); } };
    const handler = createMessageHandler(
        state, {}, null, null, {}, null, adventureManager,
        null, null, null, null, null, null, null
    );

    await handler.handleUpdate({ id: 'edit-1', partial: false });
    assert.deepEqual(calls, ['edit-1']);
});

test('Auto Adventure memakai runLucyClick (antrian klik cepat) bila tersedia', async () => {
    const state = { config: { botStatus: { running: true, paused: false } } };
    const clicks = [];
    let usedClickQueue = false;
    const manager = createAdventureManager(
        state,
        { getAdventureSettings: () => settings },
        {
            send: async () => true,
            runLucyAction: async () => { throw new Error('runLucyAction tidak boleh dipakai'); },
            runLucyClick: async action => { usedClickQueue = true; return action(); }
        }
    );

    await manager.handle(targetMessage({
        components: [{ components: [{ custom_id: 'adv:explore|fast', disabled: false }] }],
        clickButton: async id => clicks.push(id)
    }));

    assert.equal(usedClickQueue, true);
    assert.deepEqual(clicks, ['adv:explore|fast']);
    manager.stop();
});

test('Auto Adventure memilih Bertarung saat bertemu lawan', async () => {
    const { manager } = createManager();
    const clicks = [];
    const handled = await manager.handle(targetMessage({
        components: [{ components: [
            { custom_id: 'adv:fight|enc', label: 'Bertarung', disabled: false },
            { custom_id: 'adv:flee|enc', label: 'Kabur', disabled: false }
        ] }],
        clickButton: async id => { clicks.push(id); return { content: '' }; }
    }));

    assert.equal(handled, true);
    assert.deepEqual(clicks, ['adv:fight|enc']);
    manager.stop();
});

test('Auto Adventure memilih Kabur saat lawan sudah pindah/pergi', async () => {
    const { manager } = createManager();
    const clicks = [];
    await manager.handle(targetMessage({
        components: [{ components: [
            { custom_id: 'adv:fight|enc', label: 'Bertarung', disabled: false },
            { custom_id: 'adv:flee|enc', label: 'Kabur', disabled: false }
        ] }],
        clickButton: async id => {
            clicks.push(id);
            return id.startsWith('adv:fight')
                ? { content: '🚫 **|** Lawan sudah pindah lokasi atau pergi!' }
                : undefined;
        }
    }));

    assert.deepEqual(clicks, ['adv:fight|enc', 'adv:flee|enc']);
    manager.stop();
});

test('Auto Adventure klik Lokasi setelah hasil battle', async () => {
    const { manager } = createManager();
    const clicks = [];
    await manager.handle(targetMessage({
        components: [{ components: [
            { custom_id: 'adv:hub|res', label: 'Lokasi', disabled: false },
            { custom_id: 'adv:map|res', label: 'Peta', disabled: false }
        ] }],
        clickButton: async id => clicks.push(id)
    }));

    assert.deepEqual(clicks, ['adv:hub|res']);
    manager.stop();
});

test('Auto Adventure menyimpan sisa langkah dan waktu reset', async () => {
    const { manager, state } = createManager();
    await manager.handle(targetMessage({
        content: 'Sylvaris\n🧭 Sisa langkah **57/100**\nReset <t:1797008400:R>'
    }));

    assert.equal(state.config.settings.adventure.stepsLeft, 57);
    assert.equal(state.config.settings.adventure.stepsMax, 100);
    assert.equal(state.config.settings.adventure.resetAt, 1797008400 * 1000);
    manager.stop();
});

test('Auto Adventure lanjut otomatis setelah restart bila langkah tersisa', async () => {
    const { manager, state, sent } = createManager();
    state.config.settings = { adventure: { enabled: true, channelId: 'channel-id', route: 'safe', stepsLeft: 57, resetAt: Date.now() + 60000 } };

    const started = await manager.start();

    assert.equal(started, true);
    assert.ok(sent.some(args => args[0] === 'ladv'));
    manager.stop();
});

test('Auto Adventure menunggu reset lalu mulai otomatis bila langkah habis', async () => {
    const { manager, state, sent } = createManager();
    state.config.settings = { adventure: { enabled: true, channelId: 'channel-id', route: 'safe', stepsLeft: 0, resetAt: Date.now() + 60 } };
    state.adventureResetBufferMs = 0;

    const started = await manager.start();

    assert.equal(started, false);
    assert.deepEqual(sent, []);
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.ok(sent.some(args => args[0] === 'ladv'), 'harus mulai lagi setelah reset');
    manager.stop();
});

test('update Eksplor Lagi yang datang saat klik Kabur tetap diproses', async () => {
    const { manager } = createManager();
    const clicks = [];
    let releaseFlee;
    const encounter = targetMessage({
        id: 'enc-1',
        components: [{ components: [
            { custom_id: 'adv:fight|e', label: 'Bertarung', disabled: false },
            { custom_id: 'adv:flee|e', label: 'Kabur', disabled: false }
        ] }],
        clickButton: async id => {
            clicks.push(id);
            if (id.startsWith('adv:fight')) {
                return { content: '🚫 | Lawan sudah pindah lokasi atau pergi!' };
            }
            return new Promise(resolve => { releaseFlee = resolve; });
        }
    });

    const encounterHandle = manager.handle(encounter);
    await new Promise(resolve => setTimeout(resolve, 5));

    const exploreUpdate = targetMessage({
        id: 'enc-1',
        components: [{ components: [{ custom_id: 'adv:explore|e', disabled: false }] }],
        clickButton: async id => clicks.push(id)
    });
    await manager.handle(exploreUpdate); // harus di-queue, bukan dibuang

    releaseFlee({ content: '' });
    await encounterHandle;
    await new Promise(resolve => setTimeout(resolve, 20));

    assert.deepEqual(clicks, ['adv:fight|e', 'adv:flee|e', 'adv:explore|e']);
    manager.stop();
});

test('hasil battle tanpa teks Sylvaris tetap klik Lokasi', async () => {
    const { manager } = createManager();
    const clicks = [];
    const handled = await manager.handle(targetMessage({
        content: '## pa bertarung!\nPertarungan terlalu panjang! Seri!',
        components: [{ components: [
            { custom_id: 'adv:hub|res', label: 'Lokasi', disabled: false },
            { custom_id: 'adv:map|res', label: 'Peta', disabled: false }
        ] }],
        clickButton: async id => clicks.push(id)
    }));

    assert.equal(handled, true);
    assert.deepEqual(clicks, ['adv:hub|res']);
    manager.stop();
});
