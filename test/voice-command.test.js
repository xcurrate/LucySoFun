const test = require('node:test');
const assert = require('node:assert/strict');
const createMessageHandler = require('../src/managers/message');

function setup() {
    const joined = [];
    const left = [];
    const voiceManager = {
        join: async (channelId) => { joined.push(channelId); return true; },
        leave: (guildId) => { left.push(guildId); return true; }
    };
    const state = {
        client: { user: { id: 'self-id' } },
        config: { botStatus: {}, settings: {} }
    };
    const configManager = {
        getLucyControlCommands: () => ({ startCmd: 'lucy start', pauseCmd: 'lucy pause', allowIds: [] }),
        save: () => {}
    };
    const handler = createMessageHandler(
        state, configManager, null, null, {}, voiceManager,
        null, null, null, null, null, null, null, null
    );
    return { handler, joined, left };
}

const msg = (content, authorId) => ({
    content,
    author: { id: authorId },
    guildId: 'guild-1',
    guild: { name: 'Guild 1' },
    react: async () => {}
});

test('vjoin hanya diproses oleh akun yang mengirim perintah', async () => {
    const { handler, joined } = setup();
    await handler.handleControlCommands(msg('vjoin 123456', 'self-id'));
    assert.deepEqual(joined, ['123456']);
});

test('vjoin dari akun lain diabaikan (tidak semua akun ikut join)', async () => {
    const { handler, joined } = setup();
    await handler.handleControlCommands(msg('vjoin 123456', 'other-account'));
    assert.deepEqual(joined, []);
});

test('vleave hanya diproses oleh akun yang mengirim perintah', async () => {
    const { handler, left } = setup();
    await handler.handleControlCommands(msg('vleave', 'self-id'));
    await handler.handleControlCommands(msg('vleave', 'other-account'));
    assert.deepEqual(left, ['guild-1']);
});

test('vleave dari DM/guild lain memakai leaveCurrent (tidak butuh guildId)', async () => {
    const calls = [];
    const voiceManager = {
        join: async () => true,
        leaveCurrent: () => { calls.push('current'); return true; }
    };
    const state = { client: { user: { id: 'self-id' } }, config: { botStatus: {}, settings: {} } };
    const configManager = {
        getLucyControlCommands: () => ({ startCmd: 'lucy start', pauseCmd: 'lucy pause', allowIds: [] }),
        save: () => {}
    };
    const handler = createMessageHandler(
        state, configManager, null, null, {}, voiceManager,
        null, null, null, null, null, null, null, null
    );

    await handler.handleControlCommands({ content: 'vleave', author: { id: 'self-id' }, guildId: null, react: async () => {} });
    assert.deepEqual(calls, ['current']);

    await handler.handleControlCommands({ content: 'vleave', author: { id: 'other-account' }, guildId: null, react: async () => {} });
    assert.deepEqual(calls, ['current']);
});
