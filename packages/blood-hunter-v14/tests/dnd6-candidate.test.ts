import { describe, expect, test } from 'bun:test';
import { compileBloodHunterV14Package, validateNativeBloodHunterPackage } from '../src/index';
import { BLOOD_HUNTER_DND6_TARGET, addDnd6FightingStyleEligibility } from '../src/compiler';
import { projectDnd6Advancements, projectDnd6EffectKeys } from '../src/dnd6-projection';
import { sha256 } from '../src/internals';
import type { NativeBloodHunterPackage } from '../src/types';
import { makeBloodHunter2024Fixture } from './fixture';

const FIGHTING_STYLE_UUIDS = [
  'Compendium.dnd5e.feats24.Item.phbfstArchery000',
  'Compendium.dnd5e.feats24.Item.phbfstDefense000',
  'Compendium.dnd5e.feats24.Item.phbfstGreatWeapo',
  'Compendium.dnd5e.feats24.Item.phbfstTwoWeaponF',
  'Compendium.dnd-players-handbook.feats.Item.phbfstDueling000',
  'Compendium.dnd-players-handbook.feats.Item.phbfstIntercepti',
  'Compendium.dnd-players-handbook.feats.Item.phbfstBlindFight',
  'Compendium.dnd-players-handbook.feats.Item.phbfstProtection',
  'Compendium.dnd-players-handbook.feats.Item.phbfstThrownWeap',
  'Compendium.dnd-players-handbook.feats.Item.phbfstUnarmedFig',
] as const;

describe('Blood Hunter dnd5e 6.0.2 candidate', () => {
  test('projects Advancement fields and choice pools while keeping document, advancement and grant IDs', () => {
    const legacy = compileBloodHunterV14Package(makeBloodHunter2024Fixture());
    const candidate = structuredClone(legacy) as NativeBloodHunterPackage;
    candidate.target = { ...BLOOD_HUNTER_DND6_TARGET, rules: '2024' };
    projectDnd6Advancements(candidate);
    const { logicalHash: _discard, ...withoutHash } = candidate;
    candidate.logicalHash = sha256(withoutHash);
    const oldDocs = [...legacy.classes, ...legacy.subclasses, ...legacy.features];
    const newDocs = [...candidate.classes, ...candidate.subclasses, ...candidate.features];
    expect(newDocs.map((item) => item._id)).toEqual(oldDocs.map((item) => item._id));
    expect(candidate.grantGraph).toEqual(legacy.grantGraph);
    for (const [index, item] of newDocs.entries()) {
      const before = oldDocs[index]!.system.advancement as Record<string, any> | undefined;
      const after = item.system.advancement as Record<string, any> | undefined;
      expect(Object.keys(after ?? {})).toEqual(Object.keys(before ?? {}));
      const oldHash = (oldDocs[index]!.flags as any).fvttJsonGenerator.bloodHunter2024.logicalHash;
      const newHash = (item.flags as any).fvttJsonGenerator.bloodHunter2024.logicalHash;
      if (Object.keys(after ?? {}).length > 0) expect(newHash).not.toBe(oldHash);
      else expect(newHash).toBe(oldHash);
      for (const [id, advancement] of Object.entries(after ?? {})) {
        expect(advancement.name).toBe(before![id]!.title);
        expect(advancement).not.toHaveProperty('title');
        if (advancement.type === 'ItemChoice') {
          expect(advancement.configuration.pool).toEqual(before![id]!.configuration.pool.map((uuid: string) => ({ uuid })));
        }
      }
    }
    expect(validateNativeBloodHunterPackage(candidate).findings.map((finding) => finding.code))
      .toContain('FIGHTING_STYLE_ELIGIBILITY_MISSING');
    const bad = structuredClone(candidate);
    const first = Object.values(bad.classes[0]!.system.advancement as Record<string, any>).find((a: any) => a.type === 'ItemChoice') as any;
    first.configuration.pool[0] = first.configuration.pool[0].uuid;
    expect(validateNativeBloodHunterPackage(bad).findings.map((finding) => finding.code)).toContain('ITEM_CHOICE_POOL_SHAPE_MISMATCH');
  });

  test('grants the source-backed Fighting Style prerequisite before dnd6 level 2 choices', () => {
    const source = makeBloodHunter2024Fixture();
    const legacy = compileBloodHunterV14Package(source);
    const candidate = structuredClone(legacy) as NativeBloodHunterPackage;
    candidate.target = { ...BLOOD_HUNTER_DND6_TARGET, rules: '2024' };
    addDnd6FightingStyleEligibility(candidate, source);
    projectDnd6Advancements(candidate);
    const { logicalHash: _discard, ...withoutHash } = candidate;
    candidate.logicalHash = sha256(withoutHash);
    expect(legacy.features).toHaveLength(76);
    expect(candidate.features).toHaveLength(77);
    const marker = candidate.features.find((item) => item.system.identifier === 'fighting-style');
    expect(marker).toBeDefined();
    expect(marker!.name).toBe('战斗风格 Fighting Style');
    expect((marker!.system.type as Record<string, unknown>).value).toBe('class');
    expect(String((marker!.system.description as Record<string, unknown>).value).length).toBeGreaterThan(0);
    const markerUuid = `Compendium.fvtt-blood-hunter-2024.features.Item.${marker!._id}`;
    const advancements = Object.values(candidate.classes[0]!.system.advancement as Record<string, any>);
    const grant = advancements.find((item: any) => item.type === 'ItemGrant' && item.level === 2) as any;
    const choice = advancements.find((item: any) => item.type === 'ItemChoice' && item.name === '战斗风格') as any;
    expect(grant).toBeDefined();
    expect(choice).toBeDefined();
    expect(advancements.indexOf(grant)).toBeLessThan(advancements.indexOf(choice));
    expect(grant.configuration.items).toContainEqual({ uuid: markerUuid, optional: false });
    expect(candidate.grantGraph.find((node) => node.id === grant._id)?.references.some((reference) => reference.uuid === markerUuid)).toBe(true);
    expect(choice.configuration.pool).toEqual([
      ...FIGHTING_STYLE_UUIDS.map((uuid) => ({ uuid })),
      { uuid: `Compendium.fvtt-blood-hunter-2024.features.Item.${legacy.features.find((item) => item.name === '诱变武者 Mutagenic Warrior')!._id}` },
    ]);
    expect(validateNativeBloodHunterPackage(candidate)).toEqual({ ok: true, findings: [] });

    const missingGrant = structuredClone(candidate);
    const broken = Object.values(missingGrant.classes[0]!.system.advancement as Record<string, any>)
      .find((item: any) => item.type === 'ItemGrant' && item.level === 2) as any;
    broken.configuration.items = broken.configuration.items.filter((item: any) => item.uuid !== markerUuid);
    expect(validateNativeBloodHunterPackage(missingGrant).findings.map((finding) => finding.code))
      .toContain('FIGHTING_STYLE_ELIGIBILITY_MISSING');
  });

  test('rejects any missing official PHB style and unrelated PHB references in the native choice', () => {
    const source = makeBloodHunter2024Fixture();
    const candidate = compileBloodHunterV14Package(source);
    candidate.target = { ...BLOOD_HUNTER_DND6_TARGET, rules: '2024' };
    addDnd6FightingStyleEligibility(candidate, source);
    projectDnd6Advancements(candidate);
    for (const missingUuid of FIGHTING_STYLE_UUIDS.slice(4)) {
      const broken = structuredClone(candidate);
      const choice = Object.values(broken.classes[0]!.system.advancement as Record<string, any>)
        .find((item: any) => item.type === 'ItemChoice' && item.name === '战斗风格') as any;
      choice.configuration.pool = choice.configuration.pool.filter((entry: any) => entry.uuid !== missingUuid);
      expect(validateNativeBloodHunterPackage(broken).findings.map((finding) => finding.code)).toContain('FIGHTING_STYLE_SCHEMA_MISMATCH');
    }
    const broken = structuredClone(candidate);
    const choice = Object.values(broken.classes[0]!.system.advancement as Record<string, any>)
      .find((item: any) => item.type === 'ItemChoice' && item.name === '战斗风格') as any;
    const reference = broken.grantGraph.find((node) => node.id === choice._id)!.references
      .find((entry) => entry.source === 'dnd-players-handbook')!;
    const previousUuid = reference.uuid;
    reference.uuid = reference.uuid.replace('.feats.', '.classes.');
    choice.configuration.pool.find((entry: any) => entry.uuid === previousUuid).uuid = reference.uuid;
    expect(validateNativeBloodHunterPackage(broken).findings.map((finding) => finding.code))
      .toEqual(expect.arrayContaining(['INVALID_ITEM_CHOICE_UUID', 'PHB_REFERENCE_MISMATCH']));
  });

  test('rejects cross-paired target versions before reading source bytes', () => {
    for (const [foundry, dnd5e] of [['14.364', '6.0.2'], ['14.368', '5.3.3']] as const) {
      expect(() => compileBloodHunterV14Package({ source: '{}', target: { foundry, dnd5e, effectProfile: 'modded-v14' } })).toThrow(/target/);
    }
  });

  test('migrates Dark Augmentation save bonuses and other deprecated dnd5e 5.x ActiveEffect keys without changing IDs', () => {
    const source = withSixFeatureAndDarkAugmentationSideData();
    const legacy = compileBloodHunterV14Package(source);
    const candidate = structuredClone(legacy) as NativeBloodHunterPackage;
    candidate.target = { ...BLOOD_HUNTER_DND6_TARGET, rules: '2024' };
    addDnd6FightingStyleEligibility(candidate, source);
    projectDnd6Advancements(candidate);
    projectDnd6EffectKeys(candidate);
    const { logicalHash: _discard, ...withoutHash } = candidate;
    candidate.logicalHash = sha256(withoutHash);

    expect(validateNativeBloodHunterPackage(candidate)).toEqual({ ok: true, findings: [] });

    const legacyDark = legacy.features.find((item) => item.system.identifier === 'dark-augmentation')!;
    const dark = candidate.features.find((item) => item.system.identifier === 'dark-augmentation')!;
    expect(dark._id).toBe(legacyDark._id);
    expect(dark.effects.map((effect) => effect._id)).toEqual(legacyDark.effects.map((effect) => effect._id));
    expect((dark.effects[0]!.changes as Array<{ key: string; mode: number; value: string }>)).toEqual([
      { key: 'system.attributes.movement.speeds.walk', mode: 2, value: '10' },
      { key: 'system.abilities.str.save.roll.bonus', mode: 2, value: 'max(1, @abilities.int.mod)' },
      { key: 'system.abilities.dex.save.roll.bonus', mode: 2, value: 'max(1, @abilities.int.mod)' },
      { key: 'system.abilities.con.save.roll.bonus', mode: 2, value: 'max(1, @abilities.int.mod)' },
    ]);
    expect((dark.flags as any).fvttJsonGenerator.bloodHunter2024.logicalHash)
      .not.toBe((legacyDark.flags as any).fvttJsonGenerator.bloodHunter2024.logicalHash);
    const darkLedger = candidate.coverageLedger.find((entry) => entry.canonicalDocumentId === dark._id)!;
    expect(darkLedger.effects.semantics[0]!.changes.map((change) => change.key)).toEqual([
      'system.attributes.movement.speeds.walk',
      'system.abilities.str.save.roll.bonus',
      'system.abilities.dex.save.roll.bonus',
      'system.abilities.con.save.roll.bonus',
    ]);
    expect(darkLedger.effects.semantics[0]!.boundary).toContain('system.abilities.str.save.roll.bonus');
    expect(darkLedger.effects.semantics[0]!.boundary).not.toContain('.bonuses.save');

    const hybrid = candidate.features.find((item) => item.system.identifier === 'hybrid-transformation')!;
    expect((hybrid.effects[0]!.changes as Array<{ key: string }>)[0]!.key).toBe('system.rolls.damage.mwak.bonus');
    const aetherMutagen = candidate.features.find((item) => item.system.identifier === 'aether')!;
    expect((aetherMutagen.effects[0]!.changes as Array<{ key: string }>)[0]!.key).toBe('system.attributes.movement.speeds.fly');

    const broken = structuredClone(candidate);
    const brokenDark = broken.features.find((item) => item.system.identifier === 'dark-augmentation')!;
    (brokenDark.effects[0]!.changes as Array<{ key: string }>)[1]!.key = 'system.abilities.str.bonuses.save';
    expect(validateNativeBloodHunterPackage(broken).findings.map((finding) => finding.code))
      .toContain('DEPRECATED_DND6_EFFECT_KEY');
    const brokenCheck = structuredClone(candidate);
    const brokenCheckDark = brokenCheck.features.find((item) => item.system.identifier === 'dark-augmentation')!;
    (brokenCheckDark.effects[0]!.changes as Array<{ key: string }>)[1]!.key = 'system.abilities.int.bonuses.check';
    expect(validateNativeBloodHunterPackage(brokenCheck).findings.map((finding) => finding.code))
      .toContain('DEPRECATED_DND6_EFFECT_KEY');
  });

  test('wires consumption targets for the six limited-use Blood Hunter features without consuming on Predatory Strikes', () => {
    const source = withSixFeatureAndDarkAugmentationSideData();
    const pkg = compileBloodHunterV14Package(source);
    expect(validateNativeBloodHunterPackage(pkg)).toEqual({ ok: true, findings: [] });

    const expectedActivityUses: Array<[string, string]> = [
      ['aether-walk', 'c3df3fe72f373910'],
      ['grim-psychometry', '03ca057ec17eb51a'],
      ['exalted-mutation', '73691a261c3b835c'],
      ['eldritch-arcana', '5b8647ae4bba52b6'],
      ['otherworldly-arcana', 'b95bb5c3d777a3bd'],
    ];
    for (const [identifier, activityId] of expectedActivityUses) {
      const item = pkg.features.find((candidate) => candidate.system.identifier === identifier)!;
      const activity = (item.system.activities as Record<string, any>)[activityId]!;
      expect(activity.consumption.targets).toEqual([
        { type: 'activityUses', target: '', value: '1', scaling: { mode: '', formula: '' } },
      ]);
      const ledger = pkg.coverageLedger.find((entry) => entry.canonicalDocumentId === item._id)!;
      expect((ledger.activities.semantics.find((entry) => entry.id === activityId)!.consumption as any).targets).toEqual([
        { type: 'activityUses', target: '', value: '1', scaling: { mode: '', formula: '' } },
      ]);
    }

    const hybrid = pkg.features.find((candidate) => candidate.system.identifier === 'hybrid-transformation')!;
    expect((hybrid.system.activities as Record<string, any>)['42a6357974d82a79']!.consumption.targets).toEqual([
      { type: 'itemUses', target: '', value: '1', scaling: { mode: '', formula: '' } },
    ]);
    expect((hybrid.system.activities as Record<string, any>)['58783e4ba577aa44']!.consumption.targets).toEqual([]);

    const missingActivityUse = structuredClone(pkg);
    const aetherWalk = missingActivityUse.features.find((candidate) => candidate.system.identifier === 'aether-walk')!;
    (aetherWalk.system.activities as Record<string, any>)['c3df3fe72f373910']!.consumption.targets = [];
    expect(validateNativeBloodHunterPackage(missingActivityUse).findings.map((finding) => finding.code))
      .toContain('MISSING_ACTIVITY_USES_CONSUMPTION');

    const missingHybridUse = structuredClone(pkg);
    const brokenHybrid = missingHybridUse.features.find((candidate) => candidate.system.identifier === 'hybrid-transformation')!;
    (brokenHybrid.system.activities as Record<string, any>)['42a6357974d82a79']!.consumption.targets = [];
    expect(validateNativeBloodHunterPackage(missingHybridUse).findings.map((finding) => finding.code))
      .toContain('HYBRID_TRANSFORM_CONSUMPTION_MISSING');

    const wrongStrikeUse = structuredClone(pkg);
    const brokenStrike = wrongStrikeUse.features.find((candidate) => candidate.system.identifier === 'hybrid-transformation')!;
    (brokenStrike.system.activities as Record<string, any>)['58783e4ba577aa44']!.consumption.targets = [
      { type: 'itemUses', target: '', value: '1', scaling: { mode: '', formula: '' } },
    ];
    expect(validateNativeBloodHunterPackage(wrongStrikeUse).findings.map((finding) => finding.code))
      .toContain('HYBRID_STRIKE_UNEXPECTED_CONSUMPTION');
  });
});

function withSixFeatureAndDarkAugmentationSideData() {
  const source = makeBloodHunter2024Fixture();
  const baseActivity = (id: string, name: string, type: string, activationType: string, usesMax = '') => ({
    _id: id,
    name,
    type,
    activation: { type: activationType, value: activationType === 'special' ? null : 1, condition: '', override: false },
    consumption: { targets: [], scaling: { allowed: false, max: '' }, spellSlot: false },
    description: { chatFlavor: `${name} fixture activity.` },
    duration: { value: '', units: 'inst', concentration: false, override: false },
    range: { value: '', units: 'self', special: '', override: false },
    target: { template: {}, affects: { count: '1', type: 'self', choice: false, special: '' }, prompt: false, override: false },
    uses: { spent: 0, max: usesMax, recovery: usesMax ? [{ period: 'lr', type: 'recoverAll' }] : [] },
  });
  source.foundryClassFeature!.push(
    {
      name: '黑暗增幅', source: 'BloodHunter2024', className: '血猎手', classSource: 'BloodHunter2024', level: 10,
      effects: [{
        foundryId: '41c6328f0382bad6', name: '黑暗增幅', type: 'base', disabled: false, transfer: true,
        changes: [
          { key: 'system.attributes.movement.walk', mode: 'ADD', value: '10' },
          { key: 'system.abilities.str.bonuses.save', mode: 'ADD', value: 'max(1, @abilities.int.mod)' },
          { key: 'system.abilities.dex.bonuses.save', mode: 'ADD', value: 'max(1, @abilities.int.mod)' },
          { key: 'system.abilities.con.bonuses.save', mode: 'ADD', value: 'max(1, @abilities.int.mod)' },
        ],
      }],
    },
    {
      name: '阴暗灵卜', source: 'BloodHunter2024', className: '血猎手', classSource: 'BloodHunter2024', level: 9,
      activities: [baseActivity('03ca057ec17eb51a', '附赠动作施放鉴定术', 'utility', 'bonus', '2')],
    },
  );
  source.foundrySubclassFeature!.push(
    {
      name: '升腾走', source: 'BloodHunter2024', className: '血猎手', classSource: 'BloodHunter2024', subclassShortName: '弑灵', level: 7,
      activities: [baseActivity('c3df3fe72f373910', '升腾走', 'utility', 'special', '2 + floor(@classes.blood-hunter.levels / 15)')],
    },
    {
      name: '混种变形', source: 'BloodHunter2024', className: '血猎手', classSource: 'BloodHunter2024', subclassShortName: '化狼', level: 3,
      activities: [
        baseActivity('42a6357974d82a79', '进入混种形态', 'utility', 'bonus'),
        baseActivity('58783e4ba577aa44', '掠食打击', 'damage', 'action'),
      ],
      effects: [{
        foundryId: '205608815a19d99a', name: '混种形态', type: 'base', disabled: true, transfer: false,
        changes: [{ key: 'system.bonuses.mwak.damage', mode: 'ADD', value: '1 + floor(@classes.blood-hunter.levels / 11)' }],
      }],
    },
    {
      name: '高等突变', source: 'BloodHunter2024', className: '血猎手', classSource: 'BloodHunter2024', subclassShortName: '突变', level: 18,
      activities: [baseActivity('73691a261c3b835c', '高等突变', 'utility', 'special', 'max(1, @abilities.int.mod)')],
    },
    {
      name: '诡秘奥秘', source: 'BloodHunter2024', className: '血猎手', classSource: 'BloodHunter2024', subclassShortName: '渎魂', level: 15,
      activities: [baseActivity('5b8647ae4bba52b6', '无须法术位施放奥秘法术', 'utility', 'action', '1')],
    },
    {
      name: '异界奥秘', source: 'BloodHunter2024', className: '血猎手', classSource: 'BloodHunter2024', subclassShortName: '渎魂', level: 7,
      activities: [baseActivity('b95bb5c3d777a3bd', '无须法术位施放同调法术', 'utility', 'action', '1')],
    },
  );
  source.foundryOptionalfeature!.push({
    name: '升腾', source: 'BloodHunter2024',
    effects: [{
      foundryId: '97524cb955b75285', name: '诱变剂：升腾', type: 'base', disabled: false, transfer: false,
      changes: [{ key: 'system.attributes.movement.fly', mode: 'OVERRIDE', value: '30' }],
    }],
  });
  return source;
}
