import { expect, test } from 'bun:test';
import { analyzeGearRule } from '@fvtt-json-generator/forge-browser-runtime/gear-ai';
import { compileGearDraft } from '@fvtt-json-generator/forge-browser-runtime/gear';
import type { BrowserAiProviderOptions } from '@fvtt-json-generator/forge-browser-runtime/ai';
import type { IntakeTransportRequest } from '@fvtt-json-generator/intake-ai/transport';

const options: BrowserAiProviderOptions = {
  apiKey: 'example-local-test-key', baseUrl: 'https://provider.invalid/v1', model: 'test',
  protocol: 'openai-chat', structuredOutput: 'json_schema', reasoning: 'medium', autoCorrect: true,
};
const source = '震雷 Thunderclap。你可以用一个魔法动作消耗 1 发充能，选择 60 尺内一点。半径 10 尺的球形区域内，每个生物进行 DC 15 敏捷豁免。失败受到 4d6 点雷鸣伤害并陷入倒地状态，成功则伤害减半。';
const save = {
  name: '震雷 Thunderclap', type: 'save', activation: 'action', cost: 1, target: 'creature',
  range: 60, template: { type: 'sphere', size: 10, width: null, height: null },
  ability: 'dex', dc: 15, onSave: 'half', damage: [{ type: 'thunder', formula: '4d6' }],
};
const effect = { name: '倒地 Prone', kind: 'status', value: 'prone', duration: null };
const answer = { activity: save, effects: [effect], missing: [] };
const mockHttp = (response: unknown): NonNullable<IntakeTransportRequest['httpClient']> =>
  async () => Response.json({ choices: [{ message: { content: JSON.stringify(response) } }] });
const run = (response: unknown, text = source) => analyzeGearRule(text, options, new AbortController().signal, mockHttp(response));

test('one gear rule produces one editable activity with locally bound effects and the complete source', async () => {
  let calls = 0;
  const draft = await analyzeGearRule(source, options, new AbortController().signal, async (url, req) => {
    calls++;
    expect(url).toBe(options.baseUrl + '/chat/completions');
    const body = JSON.parse(req.body);
    expect(body.messages[1].content).toBe(source);
    expect(body.reasoning_effort).toBe('medium');
    expect(body.response_format.json_schema.schema.additionalProperties).toBe(false);
    expect(req.body).not.toContain(options.apiKey);
    return mockHttp(answer)(url, req);
  });
  expect(calls).toBe(1);
  expect(Object.keys(draft).sort()).toEqual(['activities', 'effects']);
  expect(draft.activities).toHaveLength(1);
  const activity = draft.activities[0]!;
  expect(activity).toMatchObject({ ...save, template: { type: 'sphere', size: 10 }, description: source });
  expect('width' in activity.template!).toBe(false);
  expect(draft.effects[0]).toMatchObject({ kind: 'status', value: 'prone', transfer: false });
  expect(activity.effectIds).toEqual([draft.effects[0]!.id]);
  expect(activity.id).toMatch(/^[a-zA-Z0-9]{16}$/);
  expect(activity.id).not.toBe(draft.effects[0]!.id);
  expect(() => compileGearDraft(draft, {})).toThrow(/共用充能/);
  const changes = compileGearDraft(draft, { system: { uses: { max: '3', spent: 2 } } });
  expect(changes.fields).toEqual({});
  expect(changes.activities[0]).toMatchObject({
    effects: [{ _id: changes.effects[0]!._id, onSave: false }],
    consumption: { targets: [{ type: 'itemUses', value: '1' }] },
    save: { ability: ['dex'], dc: { formula: '15' } }, damage: { onSave: 'half' },
  });
});

test('gear supports attacks, damage, healing and an activity-only recharge', async () => {
  for (const [activity, text] of [
    [{ type: 'attack', attackType: 'ranged', attackBonus: 6, damage: [{ type: 'force', formula: '1d8+3' }] },
      '星光之触。动作，远程法术攻击，命中 +6，造成 1d8+3 力场伤害。'],
    [{ type: 'damage', damage: [{ type: 'fire', formula: '1d4' }] }, '焰光。动作，造成 1d4 火焰伤害。'],
    [{ type: 'heal', healing: { type: 'healing', formula: '2d6+2' } }, '晨曦。动作，恢复 2d6+2 点生命值。'],
    [{ type: 'utility', uses: { max: 1, period: 'dawn', formula: null, quote: '使用后直到次日黎明不能再次使用' }, ownCost: 1 }, '微光。动作，发光。使用后直到次日黎明不能再次使用。'],
  ] as const) {
    const draft = await run({ activity: { ...activity, name: text.split('。')[0], activation: 'action' }, effects: [], missing: [] }, text);
    expect(draft.activities[0]!.type).toBe(activity.type);
    expect(compileGearDraft(draft, {}).activities[0]!.type).toBe(activity.type);
    if (activity.type === 'utility') expect(draft.activities[0]!.uses).toEqual({ max: 1, period: 'dawn' });
  }
});

test('linked activities leave the actual document choice to the GM, including streamed Responses', async () => {
  for (const type of ['cast', 'summon'] as const) {
    const draft = await analyzeGearRule(type === 'cast' ? '引路。以一个动作施放光亮术。' : '引路。以一个动作召唤猫头鹰。',
      { ...options, protocol: 'openai-responses' },
      new AbortController().signal, async (_url, req) => {
        expect(JSON.parse(req.body).stream).toBe(true);
        const content = JSON.stringify({ activity: { name: '引路', type, activation: 'action' }, effects: [], missing: [] });
        const event = { type: 'response.completed', sequence_number: 0, response: { status: 'completed', output_text: content } };
        return new Response('event: response.completed\ndata: ' + JSON.stringify(event) + '\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
      });
    expect(draft.activities[0]!.type).toBe(type);
    expect(draft.activities[0]).not.toHaveProperty('spellUuid');
    expect(draft.activities[0]).not.toHaveProperty('actorUuid');
    expect(() => compileGearDraft(draft, {})).toThrow(/请选择/);
  }
});

test('rejects untrusted fields, unsafe markup, unknown rules and invented pools even in fallback JSON', async () => {
  for (const patch of [
    { pool: { max: 10 } }, { flags: {} }, { replaceActivityIds: ['x'] },
    { activity: [save] }, { activity: { ...save, id: 'preset' } }, { activity: { ...save, type: 'forward' } },
    { activity: { ...save, actorUuid: 'Actor.secret' } }, { activity: { ...save, name: '@Macro[Start]' } },
    { activity: { ...save, name: options.apiKey } }, { activity: { ...save, name: '<img src=x>' } },
    { activity: { ...save, uses: { max: 5, period: 'lr' }, ownCost: 1 } },
    { activity: { ...save, dc: -1 } }, { activity: { ...save, type: 'heal' } },
    { activity: { ...save, onSave: 'partial' } }, { activity: { ...save, template: { type: 'sphere', size: 10, uuid: 'x' } } },
    { activity: { ...save, damage: [{ type: 'fire', formula: 'eval(script)' }] } },
    { activity: { ...save, damage: [] } }, { activity: { ...save, damage: [{ type: 'fire', formula: '99999d6' }] } },
    { activity: { ...save, name: '@Embed[secret]' } },
    { activity: { name: '微光', type: 'utility', activation: 'action', damage: [] } },
    { effects: [{ ...effect, transfer: true }] }, { effects: [{ ...effect, changes: [] }] },
  ]) await expect(run({ ...answer, ...patch })).rejects.toThrow();
  await expect(run({ activity: null, effects: [], missing: ['dc'] })).rejects.toThrow(/豁免 DC/);
});

test('no network on invalid inputs or pre-cancel, no provider payloads in errors, no retries', async () => {
  let calls = 0;
  const errorClient = async () => { calls++; return Response.json({ error: options.apiKey }, { status: 401 }); };
  for (const text of ['', 'a'.repeat(200001), options.apiKey, '<script>bad()</script>', '[[/macro test]]', 'Authorization: Bearer aaaabbbb']) {
    await expect(analyzeGearRule(text, options, new AbortController().signal, errorClient)).rejects.toThrow();
  }
  await expect(analyzeGearRule(source, { ...options, baseUrl: 'http://example.invalid' }, new AbortController().signal, errorClient)).rejects.toThrow();
  await expect(analyzeGearRule(source, options, AbortSignal.abort(), errorClient)).rejects.toMatchObject({ name: 'AbortError' });
  expect(calls).toBe(0);
  try {
    await analyzeGearRule(source, options, new AbortController().signal, errorClient);
    throw new Error('Expected request failure');
  } catch (error) {
    expect(String(error)).toContain('401');
    expect(String(error)).not.toContain(options.apiKey);
  }
  expect(calls).toBe(1);
});

test('gear stops the current transport without accepting a late answer', async () => {
  const controller = new AbortController();
  await expect(analyzeGearRule(source, options, controller.signal, async (url, req) => {
    controller.abort();
    return mockHttp(answer)(url, req);
  })).rejects.toMatchObject({ name: 'AbortError' });
});

test('gear explicit costs and cooldowns cannot be inferred from a save count or item capacity', async () => {
  const free = '微光 Glimmer。动作，指定一个生物进行一次豁免。';
  const rule = { name: '微光 Glimmer', type: 'utility', activation: 'action' };
  const wrongUses = { ...rule, uses: { max: 1, period: '', quote: free }, ownCost: 1 };
  await expect(run({ activity: wrongUses, missing: [], effects: [] }, free)).rejects.toThrow(/独立次数/);
  for (const [text, cost] of [
    ['物品共有 2 发充能。魔法动作，花费 1 发充能发光。', 2],
    ['消耗 1 发充能，令目标发出微光。', 9],
    ['不消耗 1 发充能。', 1],
  ] as const) {
    await expect(run({ activity: { ...rule, cost }, missing: [], effects: [] }, text)).rejects.toThrow(/充能/);
  }
  for (const text of ['消耗 2 发充能', 'Spend 2 charges', 'expend two charges']) {
    await expect(run({ activity: { ...rule, cost: 2 }, missing: [], effects: [] }, text + ' to glow.')).resolves.toBeDefined();
  }
});

test('request deadlines and explicit stop are not silently retried', async () => {
  let calls = 0;
  const wait: NonNullable<IntakeTransportRequest['httpClient']> = async (_url, init) => {
    calls++;
    return new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));
  };
  const signal = new AbortController().signal;
  await expect(analyzeGearRule(source, { ...options, waitPolicy: {
    cycleMs: 2, cyclesBeforeDecision: 1, onDecision: async () => 'stop',
  } }, signal, wait)).rejects.toMatchObject({ name: 'AbortError' });
  await expect(analyzeGearRule(source, { ...options, timeoutMs: 5 }, signal, wait)).rejects.toThrow(/超时/);
  expect(calls).toBe(2);
});
