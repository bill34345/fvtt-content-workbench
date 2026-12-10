import { describe, expect, test } from 'bun:test';
import { renderMonsterIntakeMarkdown } from '../../../../src/core/intake/renderer';
import { buildRatWarlockIr } from '../../../../src/core/intake/__tests__/fixtures/rat-warlock';
import { YamlParser } from '../../../../src/core/parser/yaml';
import type { PortableSpellRef } from '../../../../src/core/spell-resolution';
import {hashManifest,type PortableSpellManifest} from '@fvtt-json-generator/spell-manifest-contracts';
import currentNaga from './fixtures/current-spirit-naga-manifest.json';
import {
  buildCastActivitySource,
  computeManagedSourceHash,
  generatedResolverDocumentId,
} from '../cast-activity';

// Locked runtime evidence (dnd5e 5.3.3): dnd5e.mjs 15579-15605 defines the
// native Cast schema; 11510-11524 defines Activity uses; 3818-3829 defines
// activityUses consumption. NumberField._cast in Foundry 14.364
// common/data/fields.mjs 1467-1502 normalizes raw "4"/"12" to 4/12 when the
// prepared DataModel is constructed. The builder contract intentionally stays
// at the raw source boundary required by the implementation plan.

function ratCases() {
  const parsed = new YamlParser().parse(renderMonsterIntakeMarkdown(buildRatWarlockIr()));
  const manifest = parsed.spellManifest!;
  const group = manifest.spellcastingGroups[0]!;
  // This helper enumerates the supported native subset. The original ten-ref
  // manifest, including its ray-limited ref, is checked separately below.
  return group.spellRefs.filter(ref=>!ref.restrictions.some(r=>r.kind==='casting')).map((ref, index) => ({
    ref,
    built: buildCastActivitySource({
      manifestId: manifest.manifestId,
      featureId: 'RatFeature000001',
      group,
      ref,
      selectedUuid: `Compendium.dnd5e.spells24.Item.${String(index).padStart(16, '0')}`,
    }),
  }));
}

test('only the native Cast enchantment row ID is transient in a cached spell', () => {
  const source = {
    type: 'spell',
    flags: { dnd5e: { cachedFor: '.Item.FeatureTransact1.Activity.ActivityTrans001' } },
    effects: [
      { _id: 'dnd5espellchange', type: 'enchantment', system: { changes: [{ _id: 'OriginalChange01', key: 'system.ability', value: 'cha' }] } },
      { _id: 'OtherSpellEffect', type: 'base', system: { changes: [{ _id: 'OriginalChange02', key: 'system.ability', value: 'cha' }] } },
    ],
  };
  const refreshed = structuredClone(source);
  refreshed.effects[0]!.system.changes[0]!._id = 'RefreshedChange1';
  const expected = computeManagedSourceHash(source);
  expect(computeManagedSourceHash(refreshed)).toBe(expected);
  refreshed.effects[1]!.system.changes[0]!._id = 'RefreshedChange2';
  expect(computeManagedSourceHash(refreshed)).not.toBe(expected);
  refreshed.effects[1]!.system.changes[0]!._id = 'OriginalChange02';
  refreshed.effects[0]!.system.changes[0]!.value = 'wis';
  expect(computeManagedSourceHash(refreshed)).not.toBe(expected);
});

test('a confirmed compendium display name labels the Cast without rewriting the source reference', () => {
  const ref: PortableSpellRef = { refId: 'light', identifier: '光亮术', originalName: '光亮术', aliases: [],
    method: 'at-will', restrictions: [], evidence: [] };
  const built = buildCastActivitySource({
    manifestId: 'display-name', featureId: 'Feature000000001',
    group: { groupId: 'innate', featureItemKey: 'innate', spellRefs: [ref] }, ref,
    selectedUuid: 'Compendium.dnd5e.spells24.Item.abcdefghijklmnop', spellDisplayName: '光亮术 Light',
  });
  expect(built.activity.name).toBe('光亮术 Light');
  expect(built.activity.spell.uuid).toBe('Compendium.dnd5e.spells24.Item.abcdefghijklmnop');
  expect(ref.originalName).toBe('光亮术');
  expect(ref.englishName).toBeUndefined();
});

describe('native dnd5e 5.3.3 Cast Activity source', () => {
  const componentControl=(text:string,kind:'casting'|'target'='casting',value?:string|number|boolean)=>{
    const ref:PortableSpellRef={...structuredClone(ratCases()[0]!.ref),refId:'component-control',method:'at-will',uses:undefined,
      ignoresMaterialComponents:false,restrictions:[{kind,text,...(value===undefined?{}:{value}),evidence:[]}]};
    return{ref,built:buildCastActivitySource({manifestId:'component-control',featureId:'ComponentField01',group:{groupId:'components',featureItemKey:'components',spellRefs:[ref]},ref,
      selectedUuid:'Compendium.dnd5e.spells24.Item.abcdefghijklmnop'})};
  };
  for(const[text,expected]of [
    ['requiring no Somatic or Material components',['somatic','material']],
    ['requires no verbal component',['vocal']],
    ['require no material components',['material']],
    ['without verbal and somatic components',['vocal','somatic']],
    ['without verbal, somatic, and material components',['vocal','somatic','material']],
  ] as const)test('an exact declared component enumeration configures only its listed native properties: '+text,()=>{
    const {built,ref}=componentControl(text);expect(built.activity.spell.properties).toEqual([...expected]);expect(built.literalRestrictions).toEqual([]);
    expect(built.activity.description?.chatFlavor).toContain(ref.restrictions[0]!.text);expect(built.activity.flags['fvtt-json-generator-spell-resolver'].generatedContentHash).toBe(computeManagedSourceHash(built.activity));
  });
  for(const text of [
    'requiring Somatic or Material components','requires Somatic or Material components','requiring no Somatic or Material components while invisible',
    'requiring no Somatic or Material components except costly materials','If blessed, without somatic or material components',
    'The caster casts without somatic or material components','not requiring no somatic or material components','without some somatic or material components',
    'without verbal, somatic, or focus components','without non-somatic components','without material component costs',
  ])test('component requirements/conditions/unknown words remain complete literal notes: '+text,()=>{
    const {built}=componentControl(text);expect(built.activity.spell.properties).toEqual([]);
    expect(built.literalRestrictions).toEqual([expect.objectContaining({kind:'casting',text,status:'literal-unsupported'})]);expect(built.activity.description?.chatFlavor).toContain(text);
  });
  test('a component-looking non-casting restriction cannot grant waivers',()=>{
    const {built}=componentControl('requiring no somatic or material components','target');expect(built.activity.spell.properties).toEqual([]);expect(built.literalRestrictions).toHaveLength(1);
  });
  test('component declaration values must agree; existing generic all-components and material flag behavior remain',()=>{
    for(const text of ['requiring no somatic or material components','requiring no spell components']){
      for(const value of [false,0,'somatic'])expect(()=>componentControl(text,'casting',value)).toThrow('component');
      expect(componentControl(text,'casting',true).built.activity.spell.properties).toEqual(text.includes('spell')?['vocal','somatic','material']:['somatic','material']);
    }
    const ref:PortableSpellRef={...structuredClone(ratCases()[0]!.ref),method:'at-will',uses:undefined,ignoresMaterialComponents:true,restrictions:[]};
    const built=buildCastActivitySource({manifestId:'material-flag',featureId:'ComponentField01',group:{groupId:'material',featureItemKey:'material',spellRefs:[ref]},ref,selectedUuid:'Compendium.dnd5e.spells24.Item.abcdefghijklmnop'});
    expect(built.activity.spell.properties).toEqual(['material']);expect(built.activity.description).toBeUndefined();
  });
  test('the current native Spirit Naga manifest keeps vocal requirements and every other Cast parameter for all eight refs',()=>{
    const manifest=structuredClone(currentNaga.manifest) as PortableSpellManifest,before=structuredClone(manifest);
    expect(hashManifest(manifest)).toBe('6777894a908291f448f39b6b7a70d0879e58dc2261d98927c69bd4d5483b172f');
    expect(currentNaga.provenance.map(entry=>entry.manifestHash)).toEqual([hashManifest(manifest),hashManifest(manifest)]);
    const group=manifest.spellcastingGroups[0]!;expect(group.spellRefs).toHaveLength(8);
    for(const ref of group.spellRefs){
      const component=ref.restrictions.find(entry=>entry.kind==='casting'&&entry.text==='requiring no Somatic or Material components');expect(component).toBeDefined();
      const input={manifestId:manifest.manifestId,featureId:'NagaFeature00001',group,ref,selectedUuid:'Compendium.dnd5e.spells24.Item.abcdefghijklmnop'};
      const built=buildCastActivitySource(input);expect(built.activity.spell.properties).toEqual(['somatic','material']);expect(built.activity.spell.properties).not.toContain('vocal');
      expect(built.activity.description?.chatFlavor).toContain(component!.text);expect(built.activity.spell.ability).toBe('int');expect(built.activity.spell.challenge).toEqual({override:true,save:'14'});
      if(ref.uses){expect(built.activity.uses).toEqual({spent:0,max:'2',recovery:[{period:'day',type:'recoverAll'}]});expect(built.activity.consumption.targets).toEqual([{type:'activityUses',value:'1'}]);}
      else{expect(built.activity.uses).toBeUndefined();expect(built.activity.consumption.targets).toEqual([]);}
      if(ref.originalName==='Hold Person')expect(built.activity.spell.level).toBe(3);if(ref.originalName==='Lightning Bolt')expect(built.activity.spell.level).toBe(4);
      // Every other field, including identity, uses, level, DC and timing,
      // equals a control with only this one component restriction absent.
      const control=buildCastActivitySource({...input,ref:{...ref,restrictions:ref.restrictions.filter(entry=>entry!==component)}});
      const unchanged=structuredClone(built.activity);unchanged.spell.properties=control.activity.spell.properties;
      if(control.activity.description)unchanged.description=control.activity.description;else delete unchanged.description;
      unchanged.flags['fvtt-json-generator-spell-resolver'].generatedContentHash=control.activity.flags['fvtt-json-generator-spell-resolver'].generatedContentHash;
      expect(unchanged).toEqual(control.activity);expect(built.identity).toEqual(control.identity);
    }
    expect(manifest).toEqual(before);
  });
  test('the complete original manifest retains its ray-limited spell and reports its manual restriction',()=>{
    const parsed=new YamlParser().parse(renderMonsterIntakeMarkdown(buildRatWarlockIr())),manifest=parsed.spellManifest!,group=manifest.spellcastingGroups[0]!;
    expect(group.spellRefs).toHaveLength(10);
    const limited=group.spellRefs.filter(ref=>ref.restrictions.some(r=>r.kind==='casting'));expect(limited).toHaveLength(1);
    for(const ref of limited){const built=buildCastActivitySource({manifestId:manifest.manifestId,featureId:'RatFeature000001',group,ref,selectedUuid:'Compendium.dnd5e.spells24.Item.abcdefghijklmnop'});expect(built.literalRestrictions).toEqual([expect.objectContaining({kind:'casting',text:ref.restrictions.find(r=>r.kind==='casting')!.text,status:'literal-unsupported'})]);expect(built.activity.spell.ability).toBe(group.ability);}
    expect(ratCases().length+limited.length).toBe(10);
  });
  for(const activationType of ['action','bonus','reaction'] as const)test('ordinary Actions inherit spell timing; explicit bonus/reaction carriers retain timing: '+activationType,()=>{
    const parsed=new YamlParser().parse(renderMonsterIntakeMarkdown(buildRatWarlockIr())),manifest=parsed.spellManifest!,group=manifest.spellcastingGroups[0]!,ref=group.spellRefs.find(ref=>!ref.restrictions.length)!;
    const built=buildCastActivitySource({manifestId:manifest.manifestId,featureId:'RatFeature000001',group,ref,selectedUuid:'Compendium.dnd5e.spells24.Item.abcdefghijklmnop',activationType});
    expect(built.activity.activation).toEqual(activationType==='action'?undefined:{type:activationType,value:1,override:true});
  });
  for(const [text,value,units] of [['（持续24小时）','24','hour'],['(lasts for 7 minutes)','7','minute'],['持续2天','2','day']] as const)test('source duration restriction becomes a native Cast override: '+text,()=>{
    const base=ratCases()[0]!.ref,ref:PortableSpellRef={...base,method:'at-will',uses:undefined,restrictions:[{kind:'casting',text,evidence:[]}]};
    const built=buildCastActivitySource({manifestId:'source-variant',featureId:'VariantFeature01',group:{groupId:'variants',featureItemKey:'variants',spellRefs:[ref]},ref,selectedUuid:'Compendium.dnd5e.spells24.Item.abcdefghijklmnop'});
    expect(built.activity.duration).toEqual({value,units,concentration:false,override:true});expect(built.literalRestrictions).toEqual([]);
  });
  test('a qualified duration remains a manual note without overriding the AI parameters',()=>{
    const base=ratCases()[0]!.ref,ref:PortableSpellRef={...base,method:'at-will',uses:undefined,ignoresMaterialComponents:false,restrictions:[{kind:'casting',text:'无须任何法术成分',evidence:[]},{kind:'casting',text:'持续24小时，若目标未受伤',evidence:[]}]};
    const built=buildCastActivitySource({manifestId:'source-variant',featureId:'VariantFeature01',group:{groupId:'variants',featureItemKey:'variants',spellRefs:[ref]},ref,selectedUuid:'Compendium.dnd5e.spells24.Item.abcdefghijklmnop'});expect(built.activity.duration).toBeUndefined();expect(built.activity.spell.properties).toEqual(['vocal','somatic','material']);expect(built.literalRestrictions).toEqual([expect.objectContaining({kind:'casting',text:'持续24小时，若目标未受伤',status:'literal-unsupported'})]);
  });
  test('uses native Actor spell slots for a source-leveled prepared spell', () => {
    const base = structuredClone(ratCases()[0]!.ref);
    const ref: PortableSpellRef = {
      ...base,
      refId: 'prepared-command',
      identifier: 'command',
      originalName: '命令术command',
      englishName: 'Command',
      method: 'prepared',
      castingLevel: 1,
      restrictions: [],
      evidence: [],
    };
    delete ref.uses;
    const built = buildCastActivitySource({
      manifestId: 'prepared-priest',
      featureId: 'PriestFeature001',
      group: { groupId: 'prepared-wisdom', featureItemKey: 'prepared-wisdom', ability: 'wis', spellRefs: [ref] },
      ref,
      selectedUuid: 'Compendium.dnd5e.spells24.Item.abcdefghijklmnop',
    });

    expect(built.activity.consumption).toEqual({ spellSlot: true, targets: [] });
    expect(built.activity.uses).toBeUndefined();
    expect(built.activity.spell).toMatchObject({ ability: 'wis', level: 1, spellbook: true });
  });

  test('projects the nine supported Rat refs without hiding the separately rejected ray restriction', () => {
    const cases = ratCases();
    expect(cases).toHaveLength(9);

    for (const { built } of cases) {
      expect(built.activity).toMatchObject({
        type: 'cast',
        consumption: { spellSlot: false },
        spell: {
          ability: 'cha',
          challenge: { override: true, attack: '4', save: '12' },
        },
      });
      expect(built.activity.spell.uuid).toMatch(/^Compendium\.dnd5e\.spells24\.Item\.[A-Za-z0-9]{16}$/);
      expect(built.activity._id).toMatch(/^[A-Za-z0-9]{16}$/);
      expect(JSON.stringify(built.activity)).not.toMatch(/item.?macro|midi|dae|times.?up|runtime.?macro/i);
    }

    const atWill = cases.filter(({ ref }) => ref.uses === undefined);
    const daily = cases.filter(({ ref }) => ref.uses?.recovery === 'day');
    expect(atWill).toHaveLength(3);
    expect(daily).toHaveLength(6);
    for (const { built } of atWill) {
      expect(built.activity.uses).toBeUndefined();
      expect(built.activity.consumption.targets).toEqual([]);
    }
    for (const { built } of daily) {
      expect(built.activity.uses).toEqual({ spent: 0, max: '1', recovery: [{ period: 'day', type: 'recoverAll' }] });
      expect(built.activity.consumption.targets).toEqual([{ type: 'activityUses', value: '1' }]);
      expect(built.activity.flags['fvtt-json-generator-spell-resolver'].generatedContentHash)
        .toBe(computeManagedSourceHash(built.activity));
      const spent = structuredClone(built.activity);
      spent.uses!.spent = 1 as 0;
      expect(computeManagedSourceHash(spent)).toBe(computeManagedSourceHash(built.activity));
      const structural = structuredClone(built.activity);
      structural.spell.ability = 'wis';
      expect(computeManagedSourceHash(structural)).not.toBe(computeManagedSourceHash(built.activity));
    }

    expect(cases.every(({ built }) => built.activity.spell.properties?.includes('material'))).toBe(true);
    const mageArmor = cases.find(({ ref }) => ref.identifier === 'mage-armor')!;
    expect(mageArmor.built.activity.target).toMatchObject({ override: true, affects: { type: 'self' } });
    expect(cases.flatMap(({ built }) => built.literalRestrictions).map((entry) => entry.text)).toEqual(
      expect.arrayContaining([
        cases.find(({ ref }) => ref.identifier === 'conjure-animals')!.ref.restrictions[0]!.text,
      ]),
    );

    // A Compendium UUID remains the Cast destination. Cached embedded UUIDs
    // are never substituted here and the Compendium source is never edited.
    for (const { built } of cases) expect(built.activity.spell.uuid).toStartWith('Compendium.');
  });

  test('uses source-derived self restrictions, not spell or creature names', () => {
    const base = ratCases()[0]!.ref;
    const build = (ref: PortableSpellRef) => buildCastActivitySource({
      manifestId: 'generalization-manifest',
      featureId: 'FeatureGeneral01',
      group: { groupId: 'general', featureItemKey: 'general', ability: 'cha', spellRefs: [ref] },
      ref,
      selectedUuid: 'Compendium.dnd5e.spells24.Item.abcdefghijklmnop',
    });
    const withRestriction = (text: string, value?: string | number | boolean): PortableSpellRef => ({
      ...structuredClone(base),
      refId: `ref-${text}`,
      identifier: `not-mage-armor-${text}`,
      originalName: `Unrelated ${text}`,
      restrictions: [{ kind: 'target', text, ...(value === undefined ? {} : { value }), evidence: [] }],
    });

    expect(build(withRestriction('self', 'self')).activity.target?.affects.type).toBe('self');
    expect(build(withRestriction('仅自身')).activity.target?.affects.type).toBe('self');
    expect(build(withRestriction('self or one ally')).activity.target).toBeUndefined();
    expect(build(withRestriction('one willing creature', true)).activity.target).toBeUndefined();
    expect(build({ ...structuredClone(base), refId: 'unrelated', identifier: 'mage-armor', restrictions: [] }).activity.target)
      .toBeUndefined();
  });

  test('derives stable 16-character IDs from manifest/group/ref/feature identity, never display names', () => {
    const identity = { manifestId: 'manifest-a', groupId: 'group-a', refId: 'ref-a', featureId: 'FeatureGeneral01' };
    expect(generatedResolverDocumentId(identity, 'activity')).toBe(generatedResolverDocumentId(identity, 'activity'));
    expect(generatedResolverDocumentId(identity, 'activity')).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(generatedResolverDocumentId(identity, 'activity')).not.toBe(generatedResolverDocumentId({ ...identity, refId: 'ref-b' }, 'activity'));
    expect(generatedResolverDocumentId(identity, 'activity')).not.toBe(generatedResolverDocumentId(identity, 'spell'));
    expect(() => generatedResolverDocumentId({ ...identity, featureId: 'short' }, 'activity')).toThrow(/16-character/i);
  });
});

// Locked ServerNext dnd5e 6.0.2 Cast schema; the 6.0.5 release diff leaves
// this schema unchanged and retains its type contract. It uses
// deterministic FormulaField for challenge attack/save; FormulaField is a
// StringField (4548-4566). Base Activity consumption 19979-19985, UsesField
// 14245-14260, ConsumptionTargetData 4665-4676, and TargetField 16659-16664
// retain the raw fields emitted below. This tests source projection only;
// prepared-model hydration and native spell use require a separate live gate.
describe('source-shaped dnd5e 6.0.2/6.0.5 Cast candidate', () => {
  test('retains deterministic challenge formulas and at-will/innate consumption', () => {
    const cases = ratCases();
    const atWill = cases.find(({ ref }) => ref.method === 'at-will')!;
    const innate = cases.find(({ ref }) => ref.method === 'innate')!;

    for (const { built } of [atWill, innate]) {
      expect(built.activity.spell).toMatchObject({
        uuid: expect.stringMatching(/^Compendium\.dnd5e\.spells24\.Item\.[A-Za-z0-9]{16}$/),
        ability: 'cha',
        challenge: { override: true, attack: '4', save: '12' },
        spellbook: true,
      });
      expect(typeof built.activity.spell.challenge.attack).toBe('string');
      expect(typeof built.activity.spell.challenge.save).toBe('string');
      expect(built.activity.spell.properties).toEqual(['material']);
      expect(built.activity.consumption.spellSlot).toBe(false);
      expect(built.activity.spell.level).toBeUndefined();
    }
    expect(atWill.built.activity.consumption.targets).toEqual([]);
    expect(atWill.built.activity.uses).toBeUndefined();
    expect(innate.built.activity.consumption.targets).toEqual([{ type: 'activityUses', value: '1' }]);
    expect(innate.built.activity.uses).toEqual({
      spent: 0, max: '1', recovery: [{ period: 'day', type: 'recoverAll' }],
    });
  });

  test('prepared casting keeps source level and native spell-slot consumption', () => {
    const base = structuredClone(ratCases()[0]!.ref);
    const ref: PortableSpellRef = {
      ...base,
      refId: 'server-next-prepared',
      method: 'prepared',
      castingLevel: 3,
      restrictions: [],
    };
    delete ref.uses;
    const { activity } = buildCastActivitySource({
      manifestId: 'server-next-source-shaped',
      featureId: 'PreparedFeature1',
      group: { groupId: 'prepared', featureItemKey: 'prepared', ability: 'wis', attackBonus: 7, saveDc: 15, spellRefs: [ref] },
      ref,
      selectedUuid: 'Compendium.dnd5e.spells24.Item.abcdefghijklmnop',
    });

    expect(activity.consumption).toEqual({ spellSlot: true, targets: [] });
    expect(activity.uses).toBeUndefined();
    expect(activity.spell).toMatchObject({
      uuid: 'Compendium.dnd5e.spells24.Item.abcdefghijklmnop',
      ability: 'wis', level: 3,
      challenge: { override: true, attack: '7', save: '15' },
      spellbook: true,
    });
  });
});
