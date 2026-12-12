import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { generateSpellArtifact, verifySavedSpellArtifact } from '@fvtt-json-generator/forge-browser-runtime/spell';

const source = readFileSync('tests/fixtures/forge-spells/sustained-echo.md', 'utf8').replace(/\r\n/gu, '\n');
const single = source.replace(/followups:[\s\S]*?(?=^gm:)/mu, '');

test('follow-ups keep the original cast stable and never recast, consume another slot or restart concentration', async () => {
  const artifact = await generateSpellArtifact(source);
  const solo = await generateSpellArtifact(single);
  expect(artifact.verification.diagnostics.map(d => d.code)).toEqual(['GEN_SPELL_GM_REVIEW']);
  expect(await generateSpellArtifact(source.replace(/\n/gu, '\r\n'))).toEqual(artifact);
  const activities = Object.values(artifact.item.system.activities);
  expect(activities).toHaveLength(4);
  expect(activities[0]).toEqual(Object.values(solo.item.system.activities)[0]!);
  expect(activities[0]).toMatchObject({
    type: 'save', damage: { onSave: 'half', parts: [{ scaling: { mode: 'whole', number: 1 } }] },
    consumption: { spellSlot: true }, duration: { override: false },
  });
  const common = {
    range: { override: false }, target: { override: false, prompt: false },
    duration: { override: true, units: 'inst', concentration: false },
    consumption: { spellSlot: false, targets: [], scaling: { allowed: false } }, effects: [],
  };
  const manual = { override: true, type: 'special', condition: '', value: null };
  const roll = { number: 1, bonus: '', custom: { enabled: false }, scaling: { mode: '', number: 0 } };
  expect(activities.slice(1)).toMatchObject([
    { ...common, name: '脉冲 Pulse', type: 'damage', activation: { ...manual, type: 'bonus' },
      damage: { parts: [{ ...roll, denomination: 6, types: ['psychic'] }] } },
    { ...common, name: '再次豁免 Repeat Save', type: 'save', activation: manual,
      save: { ability: ['wis'], dc: { calculation: 'spellcasting', formula: '' } }, damage: { onSave: 'none', parts: [] } },
    { ...common, name: '余响 Echo', type: 'damage', activation: manual,
      damage: { parts: [{ ...roll, denomination: 4, types: ['thunder'] }] } },
  ]);
  const shortened = await generateSpellArtifact(source.replace(/  - name: 脉冲[\s\S]*?(?=  - name: 再次)/u, ''));
  expect(Object.values(shortened.item.system.activities).slice(1)).toEqual(activities.slice(2));
});

test('a delayed reaction has its own condition and explicit healing growth, independent of the initial save', async () => {
  const healing = source.replace(/followups:[\s\S]*?(?=^gm:)/mu, [
    'followups:', '  - name: Healing Echo', '    type: heal', '    activation: {type: reaction, condition: When an ally is hit}',
    '    healing: {type: healing, dice: 2d4, bonus: "@mod", scaling: 1}', '',
  ].join('\n'));
  const result = await generateSpellArtifact(healing);
  expect(Object.values(result.item.system.activities)[1]).toMatchObject({
    name: 'Healing Echo', activation: { override: true, type: 'reaction', condition: 'When an ally is hit', value: null },
    healing: { types: ['healing'], number: 2, denomination: 4, bonus: '@mod', scaling: { mode: 'whole', number: 1 } },
    consumption: { spellSlot: false, targets: [] },
  });
});

test('the initial spell prompts for its area once; manual damage uses the existing area', async () => {
  const area = [
    '---', 'kind: spell', 'rules: 2024', 'name: Winter Haze', 'identifier: winter-haze', 'level: 2', 'school: con',
    'activation: {type: action}', 'duration: {units: minute, value: 1}', 'range: {units: ft, value: 60}',
    'components: [somatic, concentration]', 'target: {type: creature, template: {type: sphere, size: 10}}',
    'activity: {type: damage, damage: [{type: cold, dice: 1d6}]}',
    'followups:', '  - name: End of Turn', '    type: save', '    save: con', '    onSave: half',
    '    damage: [{type: cold, dice: 2d6}]', '---',
    'Creatures in the sphere immediately take 1d6 cold damage. A creature ending its turn there takes 2d6 cold damage,',
    'or half as much on a successful Constitution save.',
  ].join('\n');
  const result = await generateSpellArtifact(area);
  expect(result.verification.status).toBe('accepted');
  expect(result.item.system.target.template).toMatchObject({ type: 'sphere', size: '10' });
  const [first, next] = Object.values(result.item.system.activities);
  expect(first).toMatchObject({ target: { prompt: true }, duration: { override: false }, consumption: { spellSlot: true } });
  expect(next).toMatchObject({
    target: { override: false, prompt: false }, duration: { override: true, units: 'inst', concentration: false },
    activation: { type: 'special', override: true }, consumption: { spellSlot: false, targets: [] },
    save: { ability: ['con'] }, damage: { onSave: 'half', parts: [{ number: 2, denomination: 6, types: ['cold'] }] },
  });
  const projected = await generateSpellArtifact(area, {
    target: result.verification.target,
    project(_kind, doc) {
      doc.system.activities[next!._id].consumption.spellSlot = true;
      return doc;
    },
  });
  expect(projected.verification.status).toBe('failed');
  expect(projected.verification.diagnostics.map(entry => entry.path))
    .toContain('spell/system/activities/' + next!._id + '/consumption/spellSlot');
});

test('malformed or ambiguous follow-ups are rejected at the offending field', async () => {
  for (const [from, to, path] of [
    ['name: 脉冲 Pulse', 'name: 余响 Echo', 'followups.2.name'],
    ['name: 脉冲 Pulse', 'name: ""', 'followups.0.name'],
    ['type: bonus', 'type: reaction', 'followups.0.activation.condition'],
    ['type: bonus', 'type: hour', 'followups.0.activation.value'],
    ['type: bonus', 'type: bonus, spellSlot: true', 'followups.0.activation.spellSlot'],
    ['dice: 1d4', 'dice: 1d3', 'followups.2.damage.0.dice'],
    ['name: 余响 Echo', 'name: 余响 Echo\n    consumption: {}', 'followups.2.consumption'],
    ['onSave: none', 'onSave: half', 'followups.1.damage'],
  ] as const) await expect(generateSpellArtifact(source.replace(from, to))).rejects.toThrow(path);
  await expect(generateSpellArtifact(source.replace(/^gm:.*\n/mu, ''))).rejects.toThrow('gm');
  await expect(generateSpellArtifact(single.replace('gm:', 'followups: {}\ngm:'))).rejects.toThrow('followups');
});

test('readback permits empty native uses, detects added restrictions, missing follow-ups and a second spell slot', async () => {
  const result = await generateSpellArtifact(source);
  const saved = JSON.parse(JSON.stringify(result.item));
  const ids = Object.keys(saved.system.activities);
  const extra = saved.system.activities[ids[1]!];
  saved.system.uses = { spent: 0, recovery: [] };
  extra.uses = { spent: 0, max: '', recovery: [] };
  const errors = () => verifySavedSpellArtifact(result, saved).diagnostics.filter(d => d.severity === 'error').map(d => d.path);
  expect(errors()).toEqual([]);
  saved.system.uses.spent = 2;
  expect(errors()).toEqual(['spell/system/uses']);
  saved.system.uses.spent = 0;
  saved.system.uses.max = '1';
  extra.uses.recovery.push({ period: 'dawn', type: 'recoverAll' });
  extra.consumption.spellSlot = true;
  delete saved.system.activities[ids[2]!];
  expect(errors()).toEqual(expect.arrayContaining([
    'spell/system/uses', 'spell/system/activities/' + ids[1] + '/uses',
    'spell/system/activities/' + ids[1] + '/consumption/spellSlot', 'system/activities',
  ]));
  await expect(generateSpellArtifact(source, {
    target: result.verification.target,
    project(_kind, doc) {
      doc.system.activities[ids[3]!].duration.override = false;
      return doc;
    },
  })).rejects.toThrow('Item/activities/' + ids[3] + '/duration/override');
});

test('a previously valid single spell fails readback if a uses pool is added', async () => {
  const artifact = await generateSpellArtifact(readFileSync('tests/fixtures/forge-spells/fire-bolt.md', 'utf8'));
  expect(artifact.verification.status).toBe('needs_review');
  const saved = JSON.parse(JSON.stringify(artifact.item));
  saved.system.uses = { spent: 0, max: '1', recovery: [{ period: 'dawn', type: 'recoverAll' }] };
  expect(verifySavedSpellArtifact(artifact, saved).status).toBe('failed');
});
