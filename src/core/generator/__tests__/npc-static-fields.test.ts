import { describe, expect, it } from 'bun:test';
import type { ParsedNPC } from '@fvtt-json-generator/parser/mapping';
import { ActorGenerator, actorGenerationDiagnostics } from '@fvtt-json-generator/generation/actor';

function source(changes: Partial<ParsedNPC> = {}): ParsedNPC {
  return {
    name: '重甲观察者 Watcher, Iron', type: 'npc', abilities: { dex: 20, wis: 12 },
    attributes: { ac: { value: 11, calc: 'flat' } }, details: {}, traits: {},
    skills: { prc: 2 }, saves: [], items: [], ...changes,
  };
}

describe('dnd5e 6 NPC source fields', () => {
  it.each([8, 11, 20])('keeps AC %i independent of Dexterity without bypassing AC bonuses', value => {
    // A competing unarmored formula would silently raise the first two to 15.
    const npc = new ActorGenerator().generate(source({ attributes: { ac: { value, calc: 'flat' } } }));
    expect(npc.system.attributes.ac).toEqual({
      flat: value, calcs: [], override: null,
      formulas: [{ formula: '@attributes.ac.flat', label: 'AC', armored: null, shielded: null }],
    });
    expect(npc.system.abilities.dex.value).toBe(20);
  });

  it('keeps explicit natural armor, missing AC and pre-v14 calculations distinct', () => {
    const gen = new ActorGenerator();
    expect(gen.generate(source({ attributes: { ac: { value: 13, calc: 'natural' } } })).system.attributes.ac)
      .toEqual({ flat: 13, calcs: ['natural'], formulas: [], override: null });
    expect(gen.generate(source({ attributes: {} })).system.attributes.ac)
      .toEqual({ calcs: ['unarmored', 'armored'], formulas: [], override: null });
    const legacy = new ActorGenerator({ fvttVersion: '12' }).generate(source());
    expect(legacy.system.attributes.ac).toMatchObject({ flat: 11, calc: 'flat' });
    expect(legacy.system.identifier).toBeUndefined();
  });

  it('drops the legacy template value entry without losing proficiency, perceptive senses or skill bonuses', () => {
    const npc = new ActorGenerator().generate(source({
      skillBonuses: { prc: 2 }, traits: { senses: { darkvision: 60, blindsight: 15, tremorsense: 20 } },
    }));
    expect(Object.keys(npc.system.skills)).toHaveLength(18);
    expect(npc.system.skills).not.toHaveProperty('value');
    expect(npc.system.skills.prc).toMatchObject({ ability: 'wis', value: 2, roll: { bonus: '+2' } });
    expect(npc.system.attributes.senses.ranges).toEqual({ darkvision: 60, blindsight: 15, tremorsense: 20, truesight: 0 });
  });

  it('flags source skill metadata instead of turning it into a made-up skill', () => {
    const npc = new ActorGenerator({ resources: { goldenMasterPath: null } })
      .generate(source({ skills: { value: 1, ath: 1, ste: 2, lore: 1 } }));
    expect(npc.system.skills).not.toHaveProperty('value');
    expect(npc.system.skills.ath).toMatchObject({ value: 1, ability: 'str' });
    expect(npc.system.skills.ste.value).toBe(2);
    expect(npc.system.skills.lore.value).toBe(1); // A world-defined skill is still source data.
    expect(actorGenerationDiagnostics(npc).some(entry => entry.message.includes('skills.value'))).toBe(true);
  });

  it('assigns stable identifiers before localization and disambiguates collisions without renaming documents', async () => {
    const names = ['沙尘 Dust Burst', '扬尘 Dust-Burst', '扬尘 Dust Burst 2', '唤潮', '唤潮'];
    const parsed = source({ structuredActions: { 动作: names.map(name => ({
      name, type: 'utility', describe: 'Raise a cloud of dust.', activation: { type: 'action' },
    })) } });
    const generator = new ActorGenerator();
    const first = generator.generate(parsed);
    expect(first.system.identifier).toBe('watcher-iron');
    const identifiers = (actor: any) => actor.items.map((item: any) => item.system.identifier);
    expect(first.items.map((item: any) => item.name)).toEqual(names);
    const ids = identifiers(first);
    expect(ids[0]).toBe('dust-burst');
    expect(new Set(ids).size).toBe(names.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(identifiers(generator.generate(parsed))).toEqual(ids);
    const english = await generator.generateForRoute(source({ name: 'Adult Red Dragon' }), 'english');
    expect(english.system.identifier).toBe('adult-red-dragon');
    const local = generator.generate(source({ name: '俯瞰者' }));
    expect(local.system.identifier).toMatch(/^npc-[a-f0-9]{16}$/);
    // YAML can pass a numeric scalar through as a name. Identifier generation
    // must not prevent delivery of the remaining source material.
    const numbered = generator.generate(source({ name: 7 as unknown as string }));
    expect(numbered.system.identifier).toMatch(/^npc-[a-f0-9]{16}$/);
    expect(numbered.system.attributes.ac.flat).toBe(11);
  });

  it('reserves the native resistance identifier for a source-bound counter, regardless of item order', () => {
    const npc = new ActorGenerator().generate(source({
      attributes: { legres: { value: 3, max: 3 } },
      structuredActions: { 特性: [
        { name: '同名说明 Legendary Resistance', type: 'utility', describe: 'Only a description.' },
        { name: '坚定 Resolve', type: 'utility', describe: 'Succeed instead.', actorResource: 'legres' },
      ] },
    }));
    expect(npc.items[0].system.identifier).not.toBe('legendary-resistance');
    expect(npc.items[1].system.identifier).toBe('legendary-resistance');
    const [activity] = Object.values<any>(npc.items[1].system.activities);
    expect(activity.consumption.targets).toMatchObject([{ type: 'attribute', target: 'resources.legres.value', value: '1' }]);
  });
});
