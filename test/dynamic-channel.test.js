const test = require('node:test');
const assert = require('node:assert/strict');

const {
    normalizeOtherCommands,
    normalizeFixedCommands,
    resolveCommandChannel
} = require('../src/managers/commandSlots');
const createLoopManager = require('../src/managers/loop');
const createMessageHandler = require('../src/managers/message');

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const makeState = (overrides = {}) => ({
    config: {
        otherCommands: normalizeOtherCommands([
            { text: '!c1', channelId: 'cfg-1', delayMinMs: 20, delayMaxMs: 20, count: 1, enabled: true },
            { text: '', channelId: '', enabled: false },
            { text: '', channelId: '', enabled: false }
        ]),
        fixedCommands: normalizeFixedCommands({
            channelId: 'cfg-fixed', delayMinMs: 20, delayMaxMs: 20, count: 1, enabled: true
        }),
        botStatus: { running: true, paused: false },
        settings: { lucyControl: { dynamicChannel: true } }
    },
    loops: {}, nextAt: {}, otherCommandDelays: {}, rest: { active: false },
    ...overrides
});

test('resolveCommandChannel: channel dinamis ON menimpa channel config', () => {
    const on = { dynamicChannelId: 'dyn', config: { settings: { lucyControl: { dynamicChannel: true } } } };
    assert.equal(resolveCommandChannel(on, { channelId: 'cfg' }), 'dyn');
    assert.equal(resolveCommandChannel({ ...on, dynamicChannelId: '  ' }, { channelId: ' cfg ' }), 'cfg');
    assert.equal(resolveCommandChannel(on, {}), 'dyn');
});

test('resolveCommandChannel: default OFF memakai channel config', () => {
    assert.equal(resolveCommandChannel({ dynamicChannelId: 'dyn' }, { channelId: 'cfg' }), 'cfg');
    assert.equal(resolveCommandChannel({ dynamicChannelId: 'dyn', config: { settings: {} } }, { channelId: 'cfg' }), 'cfg');
});

test('startAll mengirim command utama grinding ke channel dinamis', async () => {
    const sent = [];
    const state = makeState({ dynamicChannelId: 'dyn-chan' });
    const loopManager = createLoopManager(state, {
        async send(cmd, type, channelId) { sent.push([cmd, channelId]); return true; }
    });

    loopManager.startAll();
    await wait(1600);
    loopManager.stopAll();

    assert.deepEqual(
        sent.map(([cmd]) => cmd).sort(),
        ['!c1', 'lb', 'lh'],
        'custom + unit lb/lh harus terkirim'
    );
    assert.ok(sent.every(([, channelId]) => channelId === 'dyn-chan'), `semua harus ke channel dinamis: ${JSON.stringify(sent)}`);
});

test('tanpa channel dinamis, startAll memakai channel config', async () => {
    const sent = [];
    const state = makeState();
    const loopManager = createLoopManager(state, {
        async send(cmd, type, channelId) { sent.push([cmd, channelId]); return true; }
    });

    loopManager.startAll();
    await wait(1600);
    loopManager.stopAll();

    assert.ok(sent.length >= 3);
    assert.ok(sent.every(([, channelId]) => channelId === 'cfg-1' || channelId === 'cfg-fixed'), JSON.stringify(sent));
});

test('channel dinamis bekerja walau channel config kosong', async () => {
    const sent = [];
    const state = makeState({ dynamicChannelId: 'dyn-chan' });
    state.config.otherCommands[0].channelId = '';
    state.config.fixedCommands.channelId = '';
    const loopManager = createLoopManager(state, {
        async send(cmd, type, channelId) { sent.push([cmd, channelId]); return true; }
    });

    loopManager.startAll();
    await wait(1600);
    loopManager.stopAll();

    assert.deepEqual(sent.map(([cmd]) => cmd).sort(), ['!c1', 'lb', 'lh']);
    assert.ok(sent.every(([, channelId]) => channelId === 'dyn-chan'), JSON.stringify(sent));
});

function createControlHarness({ dynamicChannel = false } = {}) {
    const state = {
        client: { isReady: () => true, user: { id: 'self' } },
        config: {
            botStatus: { running: false, paused: true },
            settings: { boss2: {}, gems: {}, adventure: {}, blackjack: {} },
            otherCommands: [],
            fixedCommands: {}
        },
        dynamicChannelId: null
    };
    const configManager = {
        getLucyControlCommands: () => ({ startCmd: 'lucy start', pauseCmd: 'lucy pause', allowIds: [], dynamicChannel }),
        save: () => {}
    };
    const loopManager = {
        startAll: () => {}, stopAll: () => {},
        startOtherCommand: () => {}, stopOtherCommand: () => {}
    };
    const emergencyHandler = {
        resume: () => { state.config.botStatus = { running: true, paused: false }; loopManager.startAll(); }
    };
    const handler = createMessageHandler(
        state,
        configManager,
        emergencyHandler,
        loopManager,
        {},
        null,
        { start: async () => true, stop: () => {} },
        { stop: () => {} },
        { stop: () => {} },
        null,
        null,
        null,
        null,
        { stop: () => {} }
    );
    return { state, handler };
}

test('start Kontrol Lucy di channel guild mengikat channel dinamis', async () => {
    const { state, handler } = createControlHarness({ dynamicChannel: true });
    await handler.handleControlCommands({
        content: 'lucy start',
        author: { id: 'self' },
        channel: { id: 'chan-A' },
        guildId: 'guild-1'
    });
    assert.equal(state.dynamicChannelId, 'chan-A');
});

test('start Kontrol Lucy dari DM mengembalikan ke channel config', async () => {
    const { state, handler } = createControlHarness({ dynamicChannel: true });
    state.dynamicChannelId = 'chan-A';
    await handler.handleControlCommands({
        content: 'lucy start',
        author: { id: 'self' },
        channel: { id: 'dm-1' },
        guildId: null
    });
    assert.equal(state.dynamicChannelId, null);
});

test('pause Kontrol Lucy tidak mengubah binding channel dinamis', async () => {
    const { state, handler } = createControlHarness({ dynamicChannel: true });
    state.dynamicChannelId = 'chan-B';
    await handler.handleControlCommands({
        content: 'lucy pause',
        author: { id: 'self' },
        channel: { id: 'chan-C' },
        guildId: 'guild-1'
    });
    assert.equal(state.dynamicChannelId, 'chan-B', 'pause tidak boleh rebind/clear');
});

test('resolveCommandChannel: toggle OFF selalu memakai channel config', () => {
    const state = {
        dynamicChannelId: 'dyn-chan',
        config: { settings: { lucyControl: { dynamicChannel: false } } }
    };
    assert.equal(resolveCommandChannel(state, { channelId: 'cfg-chan' }), 'cfg-chan');
});

test('toggle OFF: startAll memakai channel config walau dynamicChannelId tersisa', async () => {
    const sent = [];
    const state = makeState({ dynamicChannelId: 'dyn-chan' });
    state.config.settings = { lucyControl: { dynamicChannel: false } };
    const loopManager = createLoopManager(state, {
        async send(cmd, type, channelId) { sent.push([cmd, channelId]); return true; }
    });

    loopManager.startAll();
    await wait(1600);
    loopManager.stopAll();

    assert.ok(sent.length >= 3);
    assert.ok(sent.every(([, channelId]) => channelId === 'cfg-1' || channelId === 'cfg-fixed'), JSON.stringify(sent));
});

test('start Kontrol Lucy saat channel dinamis OFF tidak mengikat channel', async () => {
    const { state, handler } = createControlHarness({ dynamicChannel: false });
    state.dynamicChannelId = 'chan-A';
    await handler.handleControlCommands({
        content: 'lucy start',
        author: { id: 'self' },
        channel: { id: 'chan-D' },
        guildId: 'guild-1'
    });
    assert.equal(state.dynamicChannelId, null, 'toggle OFF harus melepas binding dan pakai config');
});
