const test = require('node:test');
const assert = require('node:assert/strict');

const CONSTANTS = require('../src/constants');
const createConfigManager = require('../src/dashboard/services/configManager');
const createSettingsTabs = require('../src/dashboard/ui/settingsTabs');

const createConfig = () => {
    const configManager = createConfigManager({
        configPath: 'unused.json',
        fileService: { readJson: () => ({}), writeJson: () => true },
        CONSTANTS
    });
    const config = configManager.ensureShape({
        token: '',
        settings: {},
        otherCommands: [{ text: '!a', channelId: '1', enabled: false }],
        fixedCommands: { channelId: '2', enabled: false }
    });
    return { configManager, config };
};

test('Custom Commands and fixed lb/lh have on/off checkboxes', () => {
    const settingsTabs = createSettingsTabs({ escapeHtml: value => String(value ?? '') });
    const config = {
        viewingProfileId: '100000000000000001',
        otherCommands: [{ text: '!a', channelId: '1', delayMinMs: 3000, delayMaxMs: 3000, count: 0, enabled: true }],
        fixedCommands: { channelId: '2', delayMinMs: 3000, delayMaxMs: 3000, count: 0, enabled: true }
    };

    const customHtml = settingsTabs.renderLucyCommandCards({ config });
    assert.match(customHtml, /name="other1Present" value="true"/);
    assert.match(customHtml, /name="other1Enabled" checked/);

    const fixedHtml = settingsTabs.renderFixedCommandCard({ config });
    assert.match(fixedHtml, /name="other4Present" value="true"/);
    assert.match(fixedHtml, /name="other4Enabled" checked/);
});

test('dashboard save persists Custom Command and fixed lb/lh toggles', () => {
    const { configManager, config } = createConfig();

    configManager.applySave(config, {
        other1Present: 'true',
        other1Text: '!a',
        other1Channel: '1',
        other1Enabled: 'on',
        other4Present: 'true',
        other4Channel: '2',
        other4Enabled: 'on'
    });
    assert.equal(config.otherCommands[0].enabled, true);
    assert.equal(config.fixedCommands.enabled, true);

    configManager.applySave(config, {
        other1Present: 'true',
        other1Text: '!a',
        other1Channel: '1',
        other4Present: 'true',
        other4Channel: '2'
    });
    assert.equal(config.otherCommands[0].enabled, false);
    assert.equal(config.fixedCommands.enabled, false);

    configManager.applySave(config, { action: 'otherCommandStart1', other1Present: 'true', other1Text: '!a', other1Channel: '1' });
    assert.equal(config.otherCommands[0].enabled, true);
    configManager.applySave(config, { action: 'otherCommandStop1', other1Present: 'true', other1Text: '!a', other1Channel: '1' });
    assert.equal(config.otherCommands[0].enabled, false);

    configManager.applySave(config, { action: 'otherCommandStart4', other4Present: 'true', other4Channel: '2' });
    assert.equal(config.fixedCommands.enabled, true);
    configManager.applySave(config, { action: 'otherCommandStop4', other4Present: 'true', other4Channel: '2' });
    assert.equal(config.fixedCommands.enabled, false);

    config.otherCommands[0].enabled = true;
    config.fixedCommands.enabled = true;
    configManager.applySave(config, { action: 'start' });
    assert.equal(config.otherCommands[0].enabled, true);
    assert.equal(config.fixedCommands.enabled, true);
});
