const test = require('node:test');
const assert = require('node:assert/strict');

const { normalizeRestSettings } = require('../src/managers/rest');
const { sendRestNotification } = require('../src/managers/restNotify');

const settings = (notify) => normalizeRestSettings({ notify });

function makeClient({ selfId = '111111111111111111', dmError = null, channelError = null } = {}) {
    const dm = [];
    const ch = [];
    const client = {
        user: { id: selfId },
        users: {
            fetch: async (id) => ({
                id,
                send: async (text) => {
                    if (dmError) throw new Error(dmError);
                    dm.push([id, text]);
                }
            })
        },
        channels: {
            cache: new Map([
                ['333333333333333333', {
                    id: '333333333333333333',
                    send: async (text) => {
                        if (channelError) throw new Error(channelError);
                        ch.push(text);
                    }
                }]
            ]),
            fetch: async (id) => client.channels.cache.get(id) || null
        }
    };
    return { client, dm, ch };
}

test('normalizeRestSettings keeps notify targets and strips non-digits', () => {
    const s = normalizeRestSettings({ notify: { userId: '123-456', channelId: 'abc789' } });
    assert.deepEqual(s.notify, { userId: '123456', channelId: '789' });
});

test('rest notification is DM-ed to the configured user id', async () => {
    const { client, dm, ch } = makeClient();
    const ok = await sendRestNotification({ client }, settings({ userId: '222222222222222222' }), 'halo');
    assert.equal(ok, true);
    assert.deepEqual(dm, [['222222222222222222', 'halo']]);
    assert.deepEqual(ch, []);
});

test('rest notification never DMs the self account; it falls back to the channel', async () => {
    const { client, dm, ch } = makeClient();
    const ok = await sendRestNotification({ client }, settings({ userId: '111111111111111111', channelId: '333333333333333333' }), 'halo');
    assert.equal(ok, true);
    assert.deepEqual(dm, [], 'Discord tidak boleh DM akun sendiri');
    assert.deepEqual(ch, ['halo']);
});

test('rest notification falls back to the channel when the DM fails', async () => {
    const { client, dm, ch } = makeClient({ dmError: 'Cannot send messages to this user' });
    const ok = await sendRestNotification({ client }, settings({ userId: '222222222222222222', channelId: '333333333333333333' }), 'halo');
    assert.equal(ok, true);
    assert.deepEqual(dm, []);
    assert.deepEqual(ch, ['halo']);
});

test('rest notification without a target is skipped without throwing', async () => {
    const { client, dm, ch } = makeClient();
    const ok = await sendRestNotification({ client }, settings({}), 'halo');
    assert.equal(ok, false);
    assert.deepEqual(dm, []);
    assert.deepEqual(ch, []);
});

test('rest notification without a client is skipped without throwing', async () => {
    const ok = await sendRestNotification({}, settings({ userId: '222222222222222222' }), 'halo');
    assert.equal(ok, false);
});
