const test = require('node:test');
const assert = require('node:assert/strict');
const CONSTANTS = require('../src/constants');
const createBlackjackManager = require('../src/managers/blackjack');
const createConfigManager = require('../src/dashboard/services/configManager');
const createSettingsTabs = require('../src/dashboard/ui/settingsTabs');
const logger = require('../logger');

const {
    HIT_EMOJI,
    STAND_EMOJI,
    normalizeBlackjackSettings,
    parseBlackjackMessage,
    isBlackjackResult,
    decideAction
} = createBlackjackManager;

const makeSettings = (overrides = {}) => normalizeBlackjackSettings({
    enabled: true,
    channelId: 'chan-1',
    amount: '1000',
    cooldownMinMs: 0,
    cooldownMaxMs: 0,
    ...overrides
});

const makeMessage = ({
    id = 'bj-1',
    playerTotal = 15,
    dealer = 9,
    playerName = 'nnneozen',
    createdTimestamp = Date.now()
} = {}) => {
    const reactions = [];
    const removed = [];
    const reactionCache = new Map();
    const msg = {
        id,
        channel: { id: 'chan-1' },
        author: { id: CONSTANTS.LUCY_BOT_ID, username: 'Lucy' },
        createdTimestamp,
        embeds: [{
            author: { name: `${playerName}, kamu bertaruh 250,000 untuk bermain blackjack` },
            fields: [
                { name: `Dealer \`[${dealer}+?]\``, value: '<:card:1> <:card:2>' },
                { name: `${playerName} \`[${playerTotal}]\``, value: '<:card:3> <:card:4>' }
            ]
        }],
        reactions: { cache: reactionCache },
        react: async (emoji) => {
            reactions.push(emoji);
            reactionCache.set(emoji, {
                emoji: { name: emoji },
                me: true,
                users: {
                    cache: new Map([['self-1', {}]]),
                    remove: async (userId) => {
                        removed.push({ emoji, userId });
                        reactionCache.delete(emoji);
                    }
                }
            });
        }
    };
    return { msg, reactions, removed };
};

const waitUntil = async (predicate, timeoutMs = 1000) => {
    const startedAt = Date.now();
    while (!predicate()) {
        if (Date.now() - startedAt > timeoutMs) break;
        await new Promise(resolve => setTimeout(resolve, 5));
    }
};

const setup = ({ settings = makeSettings(), tier = 'premium', channels, deps = {} } = {}) => {
    const sent = [];
    const state = {
        client: { user: { id: 'self-1', username: 'nnneozen', tag: 'nnneozen#0001' } },
        config: { accountTier: tier, settings: { blackjack: settings } },
        accountUsername: 'nnneozen'
    };
    if (channels) state.client.channels = { cache: channels };
    const configManager = { getBlackjackSettings: () => settings };
    const commandSender = {
        send: async (command, type, channelId) => {
            sent.push({ command, type, channelId });
            return true;
        }
    };
    const manager = createBlackjackManager(state, configManager, commandSender, {
        initialDelayMs: 0,
        responseTimeoutMs: 500,
        retryDelayMs: 10,
        editCheckDelayMs: 5,
        reactionDelayMinMs: 5,
        reactionDelayMaxMs: 5,
        reactionToggleDelayMs: 0,
        ...deps
    });
    return { manager, state, sent };
};

test('Blackjack parses player total and dealer up-card from Lucy embed', () => {
    const { msg } = makeMessage({ playerTotal: 15, dealer: 9 });
    const parsed = parseBlackjackMessage(msg);
    assert.equal(parsed.dealerUp, 9);
    assert.equal(parsed.players[0].total, 15);
    assert.match(parsed.players[0].name, /^nnneozen/);
});

test('Blackjack strategy uses 👊 under 17 and 🛑 at 17+', () => {
    assert.equal(decideAction(15, 9), 'hit');
    assert.equal(decideAction(16, 6), 'stand');
    assert.equal(decideAction(12, 6), 'stand');
    assert.equal(decideAction(12, 3), 'hit');
    assert.equal(decideAction(12, 7), 'hit');
    assert.equal(decideAction(17, 10), 'stand');
    assert.equal(decideAction(22, 10), 'bust');
});

test('Blackjack sends lbj <amount> then reacts 👊 for a low hand', async () => {
    const { manager, sent } = setup();
    try {
        assert.equal(await manager.start({ delayMs: 0 }), true);
        assert.deepEqual(sent, [{ command: 'lbj 1000', type: 'Blackjack', channelId: 'chan-1' }]);

        const { msg, reactions } = makeMessage({ playerTotal: 15, dealer: 9 });
        assert.equal(await manager.handle(msg), 'hit');
        assert.deepEqual(reactions, [HIT_EMOJI]);
    } finally {
        manager.stop();
    }
});

test('Blackjack sends lbj all when configured', async () => {
    const { manager, sent } = setup({ settings: makeSettings({ amount: 'all' }) });
    try {
        assert.equal(await manager.start({ delayMs: 0 }), true);
        assert.deepEqual(sent, [{ command: 'lbj all', type: 'Blackjack', channelId: 'chan-1' }]);
    } finally {
        manager.stop();
    }
});

test('Blackjack reacts 🛑 for a strong hand and does not react twice to the same state', async () => {
    const { manager } = setup();
    try {
        await manager.start({ delayMs: 0 });
        const { msg, reactions } = makeMessage({ playerTotal: 18, dealer: 10 });
        assert.equal(await manager.handle(msg), 'stand');
        assert.deepEqual(reactions, [STAND_EMOJI]);
        assert.equal(await manager.handle(msg), 'ignored');
        assert.deepEqual(reactions, [STAND_EMOJI]);
    } finally {
        manager.stop();
    }
});

test('Blackjack handles a Lucy edit after hit and then stands', async () => {
    const { manager } = setup();
    try {
        await manager.start({ delayMs: 0 });
        const { msg, reactions } = makeMessage({ playerTotal: 15, dealer: 9 });
        assert.equal(await manager.handle(msg), 'hit');
        const updated = makeMessage({ id: 'bj-1', playerTotal: 19, dealer: 9 });
        assert.equal(await manager.handle(updated.msg), 'stand');
        assert.deepEqual(reactions.concat(updated.reactions), [HIT_EMOJI, STAND_EMOJI]);
    } finally {
        manager.stop();
    }
});

test('Blackjack delays every reaction before reacting', async () => {
    const { manager } = setup({ deps: { reactionDelayMinMs: 80, reactionDelayMaxMs: 80 } });
    try {
        await manager.start({ delayMs: 0 });
        const { msg, reactions } = makeMessage({ id: 'bj-delay', playerTotal: 15, dealer: 9 });
        const first = manager.handle(msg);
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.deepEqual(reactions, []);
        assert.equal(await first, 'hit');
        assert.deepEqual(reactions, [HIT_EMOJI]);

        const updated = makeMessage({ id: 'bj-delay', playerTotal: 19, dealer: 9 });
        const second = manager.handle(updated.msg);
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.deepEqual(updated.reactions, []);
        assert.equal(await second, 'stand');
        assert.deepEqual(updated.reactions, [STAND_EMOJI]);
    } finally {
        manager.stop();
    }
});

test('Blackjack toggles the same reaction so a repeated hit is a new event', async () => {
    const { manager } = setup();
    try {
        await manager.start({ delayMs: 0 });
        const { msg, reactions, removed } = makeMessage({ id: 'bj-toggle', playerTotal: 13, dealer: 10 });
        assert.equal(await manager.handle(msg), 'hit');
        assert.deepEqual(reactions, [HIT_EMOJI]);

        msg.embeds[0].fields[1].name = 'nnneozen `[15]`';
        assert.equal(await manager.handle(msg), 'hit');
        assert.deepEqual(reactions, [HIT_EMOJI, HIT_EMOJI]);
        assert.equal(removed.length, 1);
        assert.equal(removed[0].emoji, HIT_EMOJI);
        assert.equal(removed[0].userId, 'self-1');
    } finally {
        manager.stop();
    }
});

test('Blackjack waits the full delay even when the message timestamp is old', async () => {
    const { manager } = setup({ deps: { reactionDelayMinMs: 80, reactionDelayMaxMs: 80 } });
    try {
        await manager.start({ delayMs: 0 });
        const { msg, reactions } = makeMessage({
            id: 'bj-old-ts',
            playerTotal: 13,
            dealer: 10,
            createdTimestamp: Date.now() - 60000
        });
        const run = manager.handle(msg);
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.deepEqual(reactions, []);
        assert.equal(await run, 'hit');
        assert.deepEqual(reactions, [HIT_EMOJI]);
    } finally {
        manager.stop();
    }
});

test('Blackjack ignores an older card state when a newer edit takes over', async () => {
    const { manager } = setup({ deps: { reactionDelayMinMs: 80, reactionDelayMaxMs: 80 } });
    try {
        await manager.start({ delayMs: 0 });
        const older = makeMessage({
            id: 'bj-race',
            playerTotal: 13,
            dealer: 10,
            createdTimestamp: Date.now() - 60000
        });
        const newer = makeMessage({ id: 'bj-race', playerTotal: 15, dealer: 10 });

        const olderRun = manager.handle(older.msg);
        await new Promise(resolve => setTimeout(resolve, 20));
        const newerRun = manager.handle(newer.msg);

        assert.equal(await olderRun, 'ignored');
        assert.deepEqual(older.reactions, []);
        assert.equal(await newerRun, 'hit');
        assert.deepEqual(newer.reactions, [HIT_EMOJI]);
    } finally {
        manager.stop();
    }
});

test('Blackjack skips a duplicate poll candidate and processes the updated message', async () => {
    let messages = new Map();
    const channel = { messages: { fetch: async () => messages } };
    const { manager } = setup({ channels: new Map([['chan-1', channel]]) });
    try {
        await manager.start({ delayMs: 0 });
        const first = makeMessage({ id: 'bj-dup', playerTotal: 15, dealer: 9 });
        assert.equal(await manager.handle(first.msg), 'hit');
        assert.deepEqual(first.reactions, [HIT_EMOJI]);

        const duplicate = makeMessage({ id: 'bj-dup', playerTotal: 15, dealer: 9 });
        duplicate.msg.editedTimestamp = Date.now();
        const updated = makeMessage({ id: 'bj-updated', playerTotal: 19, dealer: 9 });
        updated.msg.editedTimestamp = Date.now() - 1000;
        messages = new Map([
            [duplicate.msg.id, duplicate.msg],
            [updated.msg.id, updated.msg]
        ]);

        await waitUntil(() => updated.reactions.length > 0);
        assert.deepEqual(updated.reactions, [STAND_EMOJI]);
        assert.deepEqual(duplicate.reactions, []);
    } finally {
        manager.stop();
    }
});

test('Blackjack polls the game message by id when the channel is busy', async () => {
    const { msg: gameMsg, reactions } = makeMessage({ id: 'bj-old', playerTotal: 15, dealer: 9 });
    let currentGame = gameMsg;
    const recent = new Map();
    for (let i = 0; i < 12; i += 1) {
        recent.set(`other-${i}`, {
            id: `other-${i}`,
            channel: { id: 'chan-1' },
            author: { id: CONSTANTS.LUCY_BOT_ID },
            content: `lb ${i}`,
            embeds: []
        });
    }
    const channel = {
        messages: {
            fetch: async (options) => {
                if (options === 'bj-old') return currentGame;
                return recent;
            }
        }
    };
    const { manager } = setup({ channels: new Map([['chan-1', channel]]) });
    try {
        await manager.start({ delayMs: 0 });
        assert.equal(await manager.handle(gameMsg), 'hit');
        assert.deepEqual(reactions, [HIT_EMOJI]);

        const updated = makeMessage({ id: 'bj-old', playerTotal: 19, dealer: 9 });
        updated.msg.editedTimestamp = Date.now();
        currentGame = updated.msg;
        await waitUntil(() => updated.reactions.length > 0);
        assert.deepEqual(updated.reactions, [STAND_EMOJI]);
    } finally {
        manager.stop();
    }
});

test('Blackjack polls the channel for an edited Lucy message after lbj', async () => {
    const { msg, reactions } = makeMessage({ id: 'bj-edit', playerTotal: 15, dealer: 9, createdTimestamp: Date.now() - 60000 });
    msg.editedTimestamp = Date.now();
    const channel = { messages: { fetch: async () => new Map([[msg.id, msg]]) } };
    const { manager } = setup({ channels: new Map([['chan-1', channel]]) });
    try {
        await manager.start({ delayMs: 0 });
        await waitUntil(() => reactions.length > 0);
        assert.deepEqual(reactions, [HIT_EMOJI]);
    } finally {
        manager.stop();
    }
});

test('Blackjack ignores messages without a Lucy blackjack hand', async () => {
    const { manager } = setup();
    try {
        await manager.start({ delayMs: 0 });
        const { msg, reactions } = makeMessage();
        const normal = { ...msg, embeds: [{ description: 'pesan biasa' }] };
        assert.equal(await manager.handle(normal), 'ignored');
        assert.deepEqual(reactions, []);
    } finally {
        manager.stop();
    }
});

test('Blackjack accepts a resumed game message even when its original message is older', async () => {
    const { manager } = setup();
    try {
        await manager.start({ delayMs: 0 });
        const { msg, reactions } = makeMessage({ playerTotal: 15, dealer: 9, createdTimestamp: Date.now() - 60000 });
        assert.equal(await manager.handle(msg), 'hit');
        assert.deepEqual(reactions, [HIT_EMOJI]);
    } finally {
        manager.stop();
    }
});

test('Blackjack recognizes win/lose/draw in a Lucy result footer', () => {
    const result = {
        content: '',
        embeds: [{ footer: { text: 'Kamu menang 250,000!' } }]
    };
    assert.equal(isBlackjackResult(result), true);
    assert.equal(isBlackjackResult({ embeds: [{ footer: { text: 'Kamu kalah' } }] }), true);
    assert.equal(isBlackjackResult({ content: 'Seri!' }), true);
    assert.equal(isBlackjackResult({ content: '🎲 ~ Kalian berdua bust!' }), true);
    assert.equal(isBlackjackResult({ content: 'Blackjack sedang dimulai' }), false);
});

test('Blackjack result message closes the game and allows the next lbj', async () => {
    const { manager, sent } = setup();
    try {
        await manager.start({ delayMs: 0 });
        const result = {
            id: 'bj-result',
            channel: { id: 'chan-1' },
            author: { id: CONSTANTS.LUCY_BOT_ID },
            content: '',
            embeds: [{ footer: { text: 'Kamu menang 250,000!' } }],
            react: async () => { throw new Error('result should not be reacted to'); }
        };
        assert.equal(await manager.handle(result), 'result');
        await waitUntil(() => sent.length === 2);
        assert.equal(sent.length, 2);
        assert.equal(sent[1].command, 'lbj 1000');
    } finally {
        manager.stop();
    }
});

test('Blackjack waits for the result after stand before the next lbj', async () => {
    const { manager, sent } = setup();
    try {
        await manager.start({ delayMs: 0 });
        const { msg } = makeMessage({ playerTotal: 18, dealer: 10 });
        assert.equal(await manager.handle(msg), 'stand');
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.equal(sent.length, 1);

        const result = {
            id: 'bj-result-after-stand',
            channel: { id: 'chan-1' },
            author: { id: CONSTANTS.LUCY_BOT_ID },
            content: 'Kamu menang!',
            embeds: [],
            react: async () => { throw new Error('result should not be reacted to'); }
        };
        assert.equal(await manager.handle(result), 'result');
        await waitUntil(() => sent.length === 2);
        assert.equal(sent.length, 2);
    } finally {
        manager.stop();
    }
});

test('Blackjack treats an edited result message with old cards as finished', async () => {
    const { manager, sent } = setup();
    try {
        await manager.start({ delayMs: 0 });
        const { msg, reactions } = makeMessage({ id: 'bj-result-edit', playerTotal: 18, dealer: 10 });
        msg.embeds[0].footer = { text: 'Kamu kalah' };
        assert.equal(await manager.handle(msg), 'result');
        assert.deepEqual(reactions, []);
        await waitUntil(() => sent.length === 2);
        assert.equal(sent.length, 2);
    } finally {
        manager.stop();
    }
});

test('Blackjack finishes a bust hand without waiting for another result', async () => {
    const { manager, sent } = setup();
    try {
        await manager.start({ delayMs: 0 });
        const { msg, reactions } = makeMessage({ id: 'bj-bust-hand', playerTotal: 15, dealer: 10 });
        msg.embeds[0].fields[1].name = 'nnneozen `[BUST]`';
        assert.equal(await manager.handle(msg), 'bust');
        assert.deepEqual(reactions, []);
        await waitUntil(() => sent.length === 2, 100);
        assert.equal(sent.length, 2);
    } finally {
        manager.stop();
    }
});

test('Blackjack treats "Kalian berdua bust" on an edited game as finished', async () => {
    const { manager, sent } = setup();
    try {
        await manager.start({ delayMs: 0 });
        const { msg, reactions } = makeMessage({ id: 'bj-both-bust', playerTotal: 22, dealer: 10 });
        msg.content = '🎲 ~ Kalian berdua bust!';
        assert.equal(await manager.handle(msg), 'result');
        assert.deepEqual(reactions, []);
        await waitUntil(() => sent.length === 2);
        assert.equal(sent.length, 2);
    } finally {
        manager.stop();
    }
});

test('Blackjack polling recognizes a result edit and starts the next game', async () => {
    const result = {
        id: 'bj-result-poll',
        channel: { id: 'chan-1' },
        author: { id: CONSTANTS.LUCY_BOT_ID },
        content: 'Seri!',
        embeds: [],
        react: async () => { throw new Error('result should not be reacted to'); }
    };
    const channel = { messages: { fetch: async () => new Map([[result.id, result]]) } };
    const { manager, sent } = setup({ channels: new Map([['chan-1', channel]]) });
    try {
        await manager.start({ delayMs: 0 });
        result.editedTimestamp = Date.now();
        await waitUntil(() => sent.length === 2);
        assert.equal(sent.length, 2);
    } finally {
        manager.stop();
    }
});

test('Blackjack does not crash when the result arrives during an edit check', async () => {
    const warnings = [];
    const originalWarn = logger.warn;
    let releaseFetch;
    let fetchStarted = false;
    const gate = new Promise(resolve => { releaseFetch = resolve; });
    const channel = {
        messages: {
            fetch: async () => {
                fetchStarted = true;
                await gate;
                return new Map();
            }
        }
    };
    const { manager, sent } = setup({ channels: new Map([['chan-1', channel]]) });
    logger.warn = message => warnings.push(String(message));
    try {
        await manager.start({ delayMs: 0 });
        await waitUntil(() => fetchStarted);
        const result = {
            id: 'bj-result-race',
            channel: { id: 'chan-1' },
            author: { id: CONSTANTS.LUCY_BOT_ID },
            content: 'Kamu menang!',
            embeds: [],
            react: async () => { throw new Error('result should not be reacted to'); }
        };
        assert.equal(await manager.handle(result), 'result');
        releaseFetch();
        await waitUntil(() => sent.length === 2);
        assert.equal(sent.length, 2);
        assert.equal(warnings.some(message => message.includes('cek pesan edit gagal')), false);
    } finally {
        logger.warn = originalWarn;
        manager.stop();
    }
});

test('Blackjack does not start for a Regular tier account', async () => {
    const { manager, sent } = setup({ tier: 'regular' });
    assert.equal(await manager.start({ delayMs: 0 }), false);
    assert.deepEqual(sent, []);
    manager.stop();
});

test('Blackjack does not start without a channel', async () => {
    const { manager, sent } = setup({ settings: makeSettings({ channelId: '' }) });
    assert.equal(await manager.start({ delayMs: 0 }), false);
    assert.deepEqual(sent, []);
    manager.stop();
});

test('Blackjack settings normalize amount and cooldown range', () => {
    const settings = normalizeBlackjackSettings({
        enabled: true,
        channelId: ' 123 ',
        amount: '250,000',
        cooldownMinMs: 90000,
        cooldownMaxMs: 30000
    });
    assert.equal(settings.channelId, '123');
    assert.equal(settings.amount, '250000');
    assert.equal(settings.cooldownMinMs, 30000);
    assert.equal(settings.cooldownMaxMs, 90000);
    assert.equal(settings.premiumOnly, true);
});

test('dashboard renders the Money/Blackjack tab with its config values', () => {
    const tabs = createSettingsTabs({ escapeHtml: value => String(value) });
    const html = tabs.renderMoneySettings({
        config: {
            settings: {
                blackjack: {
                    enabled: true,
                    channelId: 'chan-bj',
                    amount: 'all',
                    cooldownMinMs: 30000,
                    cooldownMaxMs: 60000
                }
            }
        }
    });
    assert.match(html, /id="tab-money-blackjack"/);
    assert.match(html, /name="blackjackChannelId" value="chan-bj"/);
    assert.match(html, /name="blackjackAmount" value="all"/);
    assert.match(html, /name="blackjackCooldownMin" value="30"/);
    assert.match(html, /name="blackjackCooldownMax" value="60"/);
    assert.match(html, /name="blackjackPresent" value="true"/);
});

test('dashboard save can disable Blackjack when the checkbox is unchecked', () => {
    const configManager = createConfigManager({
        configPath: 'unused.json',
        fileService: { readJson: () => ({}), writeJson: () => true },
        CONSTANTS
    });
    let config = configManager.ensureShape({ token: '', settings: { blackjack: { enabled: true, channelId: 'chan-bj' } } });

    config = configManager.applySave(config, {
        blackjackPresent: 'true',
        blackjackChannelId: 'chan-bj',
        blackjackAmount: '1000',
        blackjackCooldownMin: '60',
        blackjackCooldownMax: '120'
    });
    assert.equal(config.settings.blackjack.enabled, false);

    config = configManager.applySave(config, { action: 'start' });
    assert.equal(config.settings.blackjack.enabled, false);
});

test('dashboard save persists Blackjack config and preserves it when fields are absent', () => {
    const configManager = createConfigManager({
        configPath: 'unused.json',
        fileService: { readJson: () => ({}), writeJson: () => true },
        CONSTANTS
    });
    let config = configManager.ensureShape({ token: '', settings: {} });
    config = configManager.applySave(config, {
        blackjackEnabled: 'on',
        blackjackChannelId: 'chan-bj',
        blackjackAmount: 'all',
        blackjackCooldownMin: '30',
        blackjackCooldownMax: '60'
    });
    assert.equal(config.settings.blackjack.enabled, true);
    assert.equal(config.settings.blackjack.channelId, 'chan-bj');
    assert.equal(config.settings.blackjack.amount, 'all');
    assert.equal(config.settings.blackjack.cooldownMinMs, 30000);
    assert.equal(config.settings.blackjack.cooldownMaxMs, 60000);

    config = configManager.applySave(config, { action: 'start' });
    assert.equal(config.settings.blackjack.channelId, 'chan-bj');
    assert.equal(config.settings.blackjack.amount, 'all');
    assert.equal(config.settings.blackjack.enabled, true);
});
