import { afterEach, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { analyzeSpellText, generateSpellArtifact } from '@fvtt-json-generator/forge-browser-runtime/spell';
import type { BrowserAiProviderOptions } from '@fvtt-json-generator/forge-browser-runtime/ai';

const options: BrowserAiProviderOptions = {
  apiKey: 'example-secret-for-test', baseUrl: 'https://provider.invalid/v1', model: 'test-model',
  protocol: 'openai-chat', structuredOutput: 'json_schema', reasoning: 'high', autoCorrect: true,
};
const fixture = readFileSync('tests/fixtures/forge-spells/fireball.md', 'utf8').replaceAll('\r\n', '\n');
const header = fixture.split('---\n')[1]!.trim();
const text = '火球术 Fireball，3 环塑能，一动作，150 尺，瞬间，言语、姿势和材料（一小团蝙蝠粪和硫磺）。\n\n'
  + '20 尺半径球形内生物敏捷豁免，失败 8d6 火焰，成功减半。升环每环多 1d6。';
const originalFetch = globalThis.fetch;
const requests: RequestInit[] = [];
afterEach(() => {
  globalThis.fetch = originalFetch;
  requests.length = 0;
});

function respond(reply: unknown, status = 200) {
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    requests.push(init);
    return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] }, { status });
  }) as unknown as typeof fetch;
}

test('one shared AI request produces an editable spell header and keeps the complete GM source as the body', async () => {
  respond({ header, missing: [] });
  const draft = await analyzeSpellText(text, options, new AbortController().signal);
  expect(draft).toBe('---\n' + header + '\n---\n' + text);
  expect(requests).toHaveLength(1);
  expect(requests[0]!.redirect).toBe('error');
  const body = JSON.parse(String(requests[0]!.body));
  expect(body).toMatchObject({ model: options.model, reasoning_effort: 'high', response_format: { type: 'json_schema' } });
  expect(body.messages[0].content).toContain('followups');
  expect(body.messages[1].content).toContain('火球术');
  expect(String(requests[0]!.body)).not.toContain(options.apiKey);
  const artifact = await generateSpellArtifact(draft);
  expect(artifact.source.description).toBe(text);
  expect(Object.values(artifact.item.system.activities)[0]).toMatchObject({
    type: 'save', damage: { onSave: 'half', parts: [{ number: 8, scaling: { number: 1 } }] },
  });
});

test('a streamed response preserves followup actions without consuming another spell slot', async () => {
  const source = text + '\n下一回合可用附赠动作再造成 1d6 火焰伤害。';
  const answer = { header: header + '\nfollowups:\n  - name: 余焰\n    type: damage\n'
    + '    activation: {type: bonus}\n    damage: [{type: fire, dice: 1d6}]', missing: [] };
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    requests.push(init);
    const event = { type: 'response.completed', sequence_number: 0, response: {
      id: 'response-test', status: 'completed', output_text: JSON.stringify(answer),
    } };
    return new Response('event: response.completed\ndata: ' + JSON.stringify(event) + '\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } });
  }) as unknown as typeof fetch;
  const draft = await analyzeSpellText(source, { ...options, protocol: 'openai-responses' }, new AbortController().signal);
  expect(requests).toHaveLength(1);
  const body = JSON.parse(String(requests[0]!.body));
  expect(body.stream).toBe(true);
  expect(body.input).toMatchObject([
    { role: 'system', content: [{ type: 'input_text' }] },
    { role: 'user', content: [{ type: 'input_text', text: source }] },
  ]);
  const { item, verification } = await generateSpellArtifact(draft);
  expect(verification.status).not.toBe('failed');
  expect(Object.values(item.system.activities)).toContainEqual(expect.objectContaining({
    name: '余焰', type: 'damage', activation: expect.objectContaining({ type: 'bonus' }),
    consumption: expect.objectContaining({ spellSlot: false }),
  }));
});

test('spell AI checks real parser paths, missing facts and envelope before a draft reaches the UI', async () => {
  for (const [reply, message] of [
    [{ header: header.replace('onSave: half', 'onSave: magic'), missing: [] }, /activity.onSave/],
    [{ header: '', missing: ['level', 'range'] }, /环阶.*射程/],
    [{ header: header + '\n---\n替换原文', missing: [] }, /格式/],
    [{ header, missing: [], extra: true }, /格式/],
    [{ header: header.replace('rules: 2024', 'rules: 2014'), missing: [] }, /2024/],
  ] as const) {
    respond(reply);
    await expect(analyzeSpellText(text, options, new AbortController().signal)).rejects.toThrow(message);
  }
  expect(requests).toHaveLength(5);
});

test('ordinary spell prose can refer to a bearer, but connection credentials and decoded macros stay out', async () => {
  respond({ header, missing: [] });
  const source = text + '\nThe bearer of the focus is immune.';
  await expect(analyzeSpellText(source, options, new AbortController().signal)).resolves.toContain(source);
  await expect(analyzeSpellText(text + '\nAuthorization: Bearer private-value', options, new AbortController().signal))
    .rejects.toThrow(/安全/);
  respond({ header: header.replace('火球术 Fireball', '"\\u0040Macro[hidden]"'), missing: [] });
  await expect(analyzeSpellText(text, options, new AbortController().signal)).rejects.toThrow(/安全/);
  expect(requests).toHaveLength(2);
});

test('spell AI rejects credentials and executable content in input or response and never prints transport bodies', async () => {
  respond({ header, missing: [] });
  for (const input of ['', 'a'.repeat(200_001), text + options.apiKey, text + '<script>alert(1)</script>']) {
    await expect(analyzeSpellText(input, options, new AbortController().signal)).rejects.toThrow();
  }
  for (const baseUrl of ['http://example.invalid', 'https://secret@example.invalid', options.baseUrl + '?key=private']) {
    await expect(analyzeSpellText(text, { ...options, baseUrl }, new AbortController().signal)).rejects.toThrow();
  }
  expect(requests).toHaveLength(0);
  for (const value of [options.apiKey, options.baseUrl, '<script>alert(1)</script>', '@Macro[abc]', '[[/macro Test]]']) {
    respond({ header: header.replace('火球术 Fireball', value), missing: [] });
    await expect(analyzeSpellText(text, options, new AbortController().signal)).rejects.toThrow(/安全/);
  }
  respond({ header: options.apiKey, missing: [] }, 429);
  await expect(analyzeSpellText(text, options, new AbortController().signal)).rejects.toThrow(/429/);
  expect(requests).toHaveLength(6);
});

test('spell AI respects cancellation before and during transport without retries or leaking abort reasons', async () => {
  const controller = new AbortController();
  controller.abort(options.apiKey);
  respond({ header, missing: [] });
  await expect(analyzeSpellText(text, options, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(requests).toHaveLength(0);
  const active = new AbortController();
  globalThis.fetch = ((_url: unknown, init: RequestInit) => {
    requests.push(init);
    active.abort(options.apiKey);
    return Promise.resolve(Response.json({ choices: [] }));
  }) as unknown as typeof fetch;
  await expect(analyzeSpellText(text, options, active.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(requests).toHaveLength(1);
  expect(requests[0]!.signal?.aborted).toBe(true);
});

test('explicitly stopping a wait and a request timeout do not start a second model call', async () => {
  globalThis.fetch = ((_url: unknown, init: RequestInit) => {
    requests.push(init);
    return new Promise<Response>((_, reject) => {
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
    });
  }) as unknown as typeof fetch;
  await expect(analyzeSpellText(text, { ...options, waitPolicy: {
    cycleMs: 2, cyclesBeforeDecision: 1, onDecision: async () => 'stop',
  } }, new AbortController().signal)).rejects.toMatchObject({ name: 'AbortError' });
  await expect(analyzeSpellText(text, { ...options, timeoutMs: 5 }, new AbortController().signal)).rejects.toThrow(/超时/);
  expect(requests).toHaveLength(2);
});
