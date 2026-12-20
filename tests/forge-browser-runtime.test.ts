import { describe, expect, test } from 'bun:test';
import assert from 'node:assert/strict';
import { createBundledIconResolutionSession } from '@fvtt-json-generator/assets-icons/icon-browser';
import { iconWorkflowAdapter } from '@fvtt-json-generator/assets-icons/icon-adapter';
import { readFileSync } from 'node:fs';
import { NATIVE_RECEIVER_CAPTURE, NATIVE_RECEIVER_V14_ACTOR_CAPTURE } from './helpers/forge-native-receiver';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { load as loadYaml } from 'js-yaml';
import {
  attachForgeSourceId,
  decodeForgeActorRequest,
  decodeForgeActorResponse,
  hashArtifact,
  hashSource,
  type ForgeActorRequest,
  type ForgeActorResponse,
  type ForgeSourceId,
  type JsonObject,
} from '@fvtt-json-generator/forge-gateway-protocol';
import {
  buildForgeActorRequest,
  convertFinalActorSource,
  FORGE_NATIVE_606_TARGET,
  resolveFoundrySpellUuid,
  resolveLegacySpellUuid,
} from '@fvtt-json-generator/forge-browser-runtime';
import { projectNativeDocument } from '@fvtt-json-generator/workflows/native-projection';
import { LEGACY_BROWSER_SPELLS } from '../packages/forge-browser-runtime/src/browser-legacy-spell-data';
import { LOCKED_DND5E_V14_SPELLS } from '../packages/forge-browser-runtime/src/browser-v14-spell-data';
import {
  buildV14SpellSnapshot,
  renderV14SpellSnapshot,
} from '../packages/forge-browser-runtime/scripts/generate-v14-spell-data';
import { SpellsMapper } from '@fvtt-json-generator/generation/spells-mapper';
import { resolveLockedDnd5eV14Spell as resolveNodeV14Spell } from '@fvtt-json-generator/generation/v14-spell-catalog';
import {
  analyzeBrowserActorSourceWithAi,
  createBrowserAiProvider,
  convertRawActorSourceWithAi,
  generateBrowserActorIntakeCandidate,
  reviewBrowserActorIntakeCandidate,
  approveBrowserActorIntakeCandidateForGm,
  generateAndReviewBrowserActorIntake,
  repairBrowserActorIntake,
  type BrowserActorIntakeInput,
} from '@fvtt-json-generator/forge-browser-runtime/ai';
import type {
  DiscoveryResult,
  MonsterIntakeAiProvider,
  MonsterIntakeIR,
} from '@fvtt-json-generator/intake-ai/types';
import { auditMonsterIntakeSource } from '@fvtt-json-generator/intake-ai/validator';
import { OpenAICompatibleMonsterIntakeProvider } from '@fvtt-json-generator/intake-ai/provider';
import { conversionApplication } from '../src/core/application/conversion';
import { RAT_WARLOCK_SOURCE, buildRatWarlockIr } from '../src/core/intake/__tests__/fixtures/rat-warlock';
import { LURKER_SOURCE, buildValidLurkerIr } from '../src/core/intake/__tests__/fixtures/lurker';
import { buildBrowserBundle } from '../foundry-modules/fvtt-json-forge/build';
import { resolveActorIntakeStatus } from '../packages/forge-browser-runtime/src/status';
import { normalizeForgeActorArtifact } from '../packages/forge-browser-runtime/src/artifact';
import {
  BROWSER_AI_REPAIR_TIMEOUT_MS,
  BROWSER_AI_STAGE_TIMEOUT_MS,
  BROWSER_AI_WAIT_CYCLE_MS,
  BROWSER_AI_WAIT_CYCLES_BEFORE_DECISION,
} from '../packages/forge-browser-runtime/src/providerTiming';

const SOURCE_ID = 'actor:v1:123e4567-e89b-42d3-a456-426614174000' as ForgeSourceId;
const NIGHTGAUNT_SOURCE = readFileSync(resolve('obsidian/dnd数据转fvttjson/input/nightgaunt__夜魇.md'), 'utf8');
const BOLBARA_SOURCE = readFileSync(resolve('obsidian/dnd数据转fvttjson/input/bolbara.md'), 'utf8');
const GUARD_HEADING_SOURCE = readFileSync(resolve('tests/fixtures/forge-heading-coverage/guard.md'), 'utf8');
const GUARD_HEADING_IR = JSON.parse(readFileSync(resolve('tests/fixtures/forge-heading-coverage/guard-ir.json'), 'utf8')) as MonsterIntakeIR;
const GUARD_R2_IR = JSON.parse(readFileSync(resolve('tests/fixtures/forge-heading-coverage/guard-ir-r2.json'), 'utf8')) as MonsterIntakeIR;
const ENGLISH_SOURCE = [
  '---',
  'layout: creature',
  `forge-source-id: ${SOURCE_ID}`,
  'name: Forge English Actor',
  'type: aberration',
  'size: Medium',
  'armor_class: 12',
  'hit_points: 10',
  'challenge: 1',
  'speed: 30',
  '---',
  '### Actions',
  '- Bite. Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 5 (1d6+2) piercing damage.',
].join('\n');
const NIGHTGAUNT_CASTER_SOURCE = NIGHTGAUNT_SOURCE.replace('背景: |-', '施法属性: int\n施法:\n  - "随意: Fireball"\n背景: |-');

describe('browser Forge Actor runtime', () => {
  test.each(NATIVE_RECEIVER_V14_ACTOR_CAPTURE.cases)('round-trips the complete captured Foundry 14.371 / dnd5e 6.1.2 native receiver Actor $key through the closed response codec',async(captured)=>{
    expect(String(hashArtifact(captured.input))).toBe(captured.inputHash);
    expect(String(hashArtifact(captured.output))).toBe(captured.outputHash);
    let observedInputHash: string | undefined;
    const runtime=NATIVE_RECEIVER_V14_ACTOR_CAPTURE.provenance;
    const response=await convertFinalActorSource(buildForgeActorRequest({content:captured.source,displayName:captured.key,requestId:`captured-${captured.key}`,fvttVersion:runtime.core,systemVersion:runtime.systemVersion}),{
      nativeProjection:{target:FORGE_NATIVE_606_TARGET,runtime:{coreVersion:runtime.core,systemId:runtime.systemId,systemVersion:runtime.systemVersion},project(kind,input){
        expect(kind).toBe('Actor');
        observedInputHash=String(hashArtifact(input));
        return structuredClone(captured.output);
      }},
    });
    expect(decodeForgeActorResponse(response)).toMatchObject({ok:true});
    if(!('result' in response)||!response.result.artifact)throw Error(JSON.stringify(response));
    expect(response.result.status).toBe(captured.key==='sentinel'?'needs_review':'accepted');
    expect(response.result.diagnostics.map(diagnostic=>diagnostic.code)).toEqual(captured.key==='sentinel'?['GEN_V14_SPELLCAST_PENDING']:[]);
    expect(response.result.artifact).toEqual(normalizeForgeActorArtifact(captured.output,'14'));
    expect(response.result.artifactHash).toBe(hashArtifact(response.result.artifact));
    expect(observedInputHash).toBe(captured.inputHash);
    expect(response.result.actorVerification.actor.ac).toMatchObject((captured.output.system as Record<string,any>).attributes.ac);
    expect(response.result.actorVerification.actor.hp).toMatchObject((captured.output.system as Record<string,any>).attributes.hp);
  });

  test.each(NATIVE_RECEIVER_CAPTURE.cases.filter(entry=>entry.kind==='Actor'))('preserves historical native receiver projection for Actor $key',async(captured)=>{
    expect(String(hashArtifact(captured.input))).toBe(captured.inputHash);expect(String(hashArtifact(captured.output))).toBe(captured.outputHash);
    const runtime=NATIVE_RECEIVER_CAPTURE.provenance;
    const historicalProjected = await projectNativeDocument(
      { target: FORGE_NATIVE_606_TARGET, runtime: { coreVersion: runtime.core, systemId: runtime.systemId, systemVersion: runtime.systemVersion }, project(kind) { expect(kind).toBe('Actor'); return structuredClone(captured.output); } },
      'Actor',
      structuredClone(captured.input),
    );
    expect(String(hashArtifact(historicalProjected))).toBe(captured.outputHash);
  });

  test.each([
    [{spell:{dc:''}}, 'accepted'],
    [{spell:{dc:''},mwak:{attack:'+2'}}, 'failed'],
  ] as const)('preserves native receiver bonuses and rejects legacy siblings: %j',async(bonuses,status)=>{
    const response=await convertFinalActorSource(buildForgeActorRequest({content:ENGLISH_SOURCE,displayName:'Receiver bonus schema',requestId:'native-bonuses',fvttVersion:'14.370',systemVersion:'6.0.6+local.3'}),{
      nativeProjection:{target:FORGE_NATIVE_606_TARGET,runtime:{coreVersion:'14.370',systemId:'dnd5e',systemVersion:'6.0.6+local.3'},project(_kind,source){
        const output=structuredClone(source) as Record<string,any>;output.system.bonuses=structuredClone(bonuses);return output;
      }},
    });
    expect('result' in response).toBe(true);if(!('result' in response)||!response.result.artifact)throw Error('Expected a retained formal candidate.');
    const artifact=response.result.artifact as Record<string,any>|undefined;
    expect(response.result.status).toBe(status);expect(artifact?.system.bonuses).toEqual(bonuses);
    expect(response.result.artifactHash).toBe(hashArtifact(response.result.artifact));
    const legacy=response.result.diagnostics.filter(diagnostic=>diagnostic.code==='GEN_DND6_LEGACY_ACTOR_FIELD');
    expect(legacy).toHaveLength(status==='failed'?1:0);
    if(status==='failed')expect(legacy[0]!.message).toContain('system.bonuses.mwak');
  });

  test('uses 180-second browser observation cycles and asks after four cycles', () => {
    expect(BROWSER_AI_STAGE_TIMEOUT_MS).toBe(180_000);
    expect(BROWSER_AI_REPAIR_TIMEOUT_MS).toBe(180_000);
    expect(BROWSER_AI_WAIT_CYCLE_MS).toBe(180_000);
    expect(BROWSER_AI_WAIT_CYCLES_BEFORE_DECISION).toBe(4);
  });

  test.each([
    ['12.331', '12', '4.3.9'],
    ['13.340', '12', '4.3.9'],
    ['14.370', '14', '6.0.6'],
  ] as const)('matches the formal Node artifact hash for FVTT %s', async (fvttVersion, workflowTarget, systemVersion) => {
    const finalSource = attachForgeSourceId(NIGHTGAUNT_SOURCE, SOURCE_ID).content;
    const request = buildForgeActorRequest({
      content: NIGHTGAUNT_SOURCE,
      sourceId: SOURCE_ID,
      displayName: 'Forge Actor',
      requestId: `browser-${fvttVersion}`,
      fvttVersion,
      systemVersion,
    });
    expect(request.source.content).toBe(finalSource);
    expect(request.source.utf8Sha256).toBe(hashSource(finalSource));

    const browserResponse = await (await browserRuntime()).convertFinalActorSource(request);
    const decoded = decodeForgeActorResponse(browserResponse);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok || !('result' in decoded.value) || decoded.value.result.status !== 'accepted') {
      throw new Error(`Expected accepted browser response: ${JSON.stringify(browserResponse)}`);
    }

    const nodeResult = await conversionApplication.convertContent({
      content: finalSource,
      fvttVersion: workflowTarget,
      effectProfile: 'core',
      iconOptions: { mode: request.resolvedTarget.iconMode },
      iconWorkflow: { ...iconWorkflowAdapter, createResolutionSession: createBundledIconResolutionSession },
    });
    expect(nodeResult.status).toBe('accepted');
    const normalizedNodeArtifact = normalizeForgeActorArtifact(nodeResult.rawJson, workflowTarget);
    expect(decoded.value.result.sourceIdentity.sourceHash).toBe(hashSource(finalSource));
    expect(decoded.value.result.artifact).toEqual(normalizedNodeArtifact);
    expect(decoded.value.result.artifactHash).toBe(hashArtifact(normalizedNodeArtifact));
    expect((nodeResult.rawJson as Record<string, any>)._stats?.createdTime).toEqual(expect.any(Number));
    expect((normalizedNodeArtifact._stats as Record<string, any>)?.createdTime).toBeNull();
    expect((normalizedNodeArtifact._stats as Record<string, any>)?.modifiedTime).toBeNull();
    expect(decoded.value.result.target.fvttRuntimeVersion).toBe(fvttVersion);
    expect(decoded.value.result.target.systemVersionObserved).toBe(systemVersion);
    expect(JSON.stringify(browserResponse)).not.toMatch(/sourcePath|actorPath|localCache|dnd5eRepo|reference/u);
  });

  test('the actual browser bundle returns one stable Forge artifact for repeated conversion of identical final bytes', async () => {
    const request = buildForgeActorRequest({
      content: NIGHTGAUNT_SOURCE,
      sourceId: SOURCE_ID,
      displayName: 'Stable Nightgaunt',
      requestId: 'stable-browser-artifact',
      fvttVersion: '14.370',
      systemVersion: '6.0.6',
    });
    const runtime = await browserRuntime();
    const first = await runtime.convertFinalActorSource(request);
    await Bun.sleep(25);
    const second = await runtime.convertFinalActorSource(request);
    if (!('result' in first) || first.result.status !== 'accepted' || !('artifact' in first.result)) {
      throw new Error(`Expected first accepted response: ${JSON.stringify(first)}`);
    }
    if (!('result' in second) || second.result.status !== 'accepted' || !('artifact' in second.result)) {
      throw new Error(`Expected second accepted response: ${JSON.stringify(second)}`);
    }
    expect(second.result.artifactHash).toBe(first.result.artifactHash);
    expect(second.result.artifact).toEqual(first.result.artifact);
    expect((second.result.artifact._stats as Record<string, any>)?.createdTime).toBeNull();
    expect((second.result.artifact._stats as Record<string, any>)?.modifiedTime).toBeNull();
  });

  test('browser legacy spell snapshot is exactly the final Node mapper output', () => {
    expect(LEGACY_BROWSER_SPELLS).toEqual(new SpellsMapper().entries());
    expect(LEGACY_BROWSER_SPELLS).toHaveLength(205);
    expect(LEGACY_BROWSER_SPELLS.find((spell) => spell.name === 'Fireball')).toEqual({
      name: 'Fireball',
      uuid: '23af52db33017be0',
      sourceId: 'Compendium.dnd5e.spells.Item.23af52db33017be0',
    });
  });

  test('classifies every legacy spell reference as uniquely mapped or explicitly unresolved for dnd5e 6.0.6', () => {
    const mapped = LEGACY_BROWSER_SPELLS.filter((spell) => resolveFoundrySpellUuid(spell.uuid));
    const unresolved = LEGACY_BROWSER_SPELLS.filter((spell) => !resolveFoundrySpellUuid(spell.uuid));
    expect(mapped).toHaveLength(171);
    expect(unresolved).toHaveLength(34);
    for (const spell of mapped) {
      const foundryUuid = resolveFoundrySpellUuid(spell.uuid);
      expect(foundryUuid).toBeTruthy();
      expect(resolveLegacySpellUuid(foundryUuid!)).toBe(spell.uuid);
    }
    expect(resolveFoundrySpellUuid('e2de216f26943e8b')).toBe('Compendium.dnd5e.spells24.Item.phbsplAlterSelf0');
    expect(resolveFoundrySpellUuid('23af52db33017be0')).toBe('Compendium.dnd5e.spells24.Item.phbsplFireball00');
  });

  test('checked-in v14 spell data is a deterministic full snapshot of the locked dnd5e 6.0.6 cache', async () => {
    const referenceCacheRoot = process.env.FVTT_REFERENCE_CACHE_ROOT?.trim();
    if (!referenceCacheRoot) throw new Error('FVTT_REFERENCE_CACHE_ROOT is required for v14 spell snapshot parity.');
    const snapshot = await buildV14SpellSnapshot(referenceCacheRoot);
    expect(snapshot.entries).toEqual([...LOCKED_DND5E_V14_SPELLS]);
    expect(snapshot.entries).toHaveLength(340);
    expect(renderV14SpellSnapshot(snapshot)).toBe(readFileSync(
      'packages/forge-browser-runtime/src/browser-v14-spell-data.ts',
      'utf8',
    ));
  });

  test('the actual browser-built v14 adapter matches the Node resolver for all 340 locked spells', async () => {
    const runtime = await browserRuntime();
    for (const spell of LOCKED_DND5E_V14_SPELLS) {
      expect(runtime.resolveLockedDnd5eV14Spell(spell.identifier, spell.name)).toEqual(spell);
      expect(runtime.resolveLockedDnd5eV14SpellByName(spell.name)).toEqual(spell);
      expect(resolveNodeV14Spell(spell.identifier, spell.name)).toEqual(spell);
    }
  });

  test.each([
    ['Shield','1st-level/shield.yml','reaction',1],
    ['Misty Step','2nd-level/misty-step.yml','bonus',2],
    ['Animate Dead','3rd-level/animate-dead.yml','minute',3],
  ] as const)('uses the official parent casting time for %s instead of its inherited child action',async(name,path,castingTime,level)=>{
    const cache=process.env.FVTT_REFERENCE_CACHE_ROOT?.trim();
    if(!cache)throw Error('FVTT_REFERENCE_CACHE_ROOT is required for casting-time source verification.');
    const source=loadYaml(readFileSync(resolve(cache,'dnd5e/6.0.6/repo/packs/_source/spells24',path),'utf8')) as any;
    expect(source.system.activation.type).toBe(castingTime);
    expect(Object.values<any>(source.system.activities).some(activity=>activity.activation.type==='action'&&activity.activation.override===false)).toBe(true);
    const expectedActivation=castingTime==='minute'?undefined:castingTime;
    const spell=LOCKED_DND5E_V14_SPELLS.find(entry=>entry.name===name)!;
    expect(spell).toMatchObject({level});expect(spell.activation).toBe(expectedActivation);
    expect((spell as any).castingTime).toEqual({type:castingTime,value:source.system.activation.value??null});
    const runtime=await browserRuntime();expect(runtime.resolveLockedDnd5eV14SpellByName(name)).toEqual(spell);
    const request=buildForgeActorRequest({content:NIGHTGAUNT_CASTER_SOURCE.replace('Fireball',name),displayName:`Casting-time ${name}`,
      requestId:`casting-time-${spell.identifier}`,fvttVersion:'14.370',systemVersion:'6.0.6'});
    const response=await runtime.convertFinalActorSource(request);
    if(!('result'in response)||!response.result.artifact)throw Error('Expected the complete casting-time candidate.');
    const feature=(response.result.artifact.items as any[]).find(item=>item.name==='施法 Spellcasting');
    const activities=Object.values<any>(feature.system.activities);
    if(expectedActivation){expect(activities).toHaveLength(1);expect(activities[0].activation).toMatchObject({type:expectedActivation,value:source.system.activation.value??null});expect(activities[0].spell).toMatchObject({level,ability:'int',uuid:spell.uuid});}
    else{expect(activities).toHaveLength(0);expect(feature.flags.fvttJsonGenerator.pendingSpells).toContainEqual(expect.objectContaining({name}));expect(feature.system.description.value).toContain(name);}
  });

  test.each([
    ['accepted', 'accepted', 'accepted', 'accepted'],
    ['needs_review', 'accepted', 'accepted', 'needs_review'],
    ['accepted', 'needs_review', 'accepted', 'needs_review'],
    ['accepted', 'accepted', 'needs_review', 'needs_review'],
    ['failed', 'accepted', 'accepted', 'failed'],
  ] as const)('AI outer status never becomes more optimistic (%s/%s/%s)', (formal, review, intake, expected) => {
    expect(resolveActorIntakeStatus(formal, review, intake)).toBe(expected);
  });

  test('browser-built v12 caster preserves legacy spell Activity linkage and artifact hash', async () => {
    const request = buildForgeActorRequest({
      content: NIGHTGAUNT_CASTER_SOURCE,
      displayName: 'Nightgaunt Caster',
      requestId: 'browser-caster-v12',
      fvttVersion: '12.331',
      systemVersion: '4.3.9',
    });
    const nodeResponse = await convertFinalActorSource(request);
    const browserResponse = await browserRuntime().then((runtime) => runtime.convertFinalActorSource(request));
    if (!('result' in nodeResponse) || nodeResponse.result.status !== 'accepted' || !('artifact' in nodeResponse.result)) {
      throw new Error(`Expected accepted Node caster response: ${JSON.stringify(nodeResponse)}`);
    }
    if (!('result' in browserResponse) || browserResponse.result.status !== 'accepted' || !('artifact' in browserResponse.result)) {
      throw new Error(`Expected accepted browser caster response: ${JSON.stringify(browserResponse)}`);
    }
    const nodeSpellcasting = (nodeResponse.result.artifact.items as Array<Record<string, any>>).find((item) => item.name === '施法');
    const browserSpellcasting = (browserResponse.result.artifact.items as Array<Record<string, any>>).find((item) => item.name === '施法');
    const nodeActivity = Object.values(nodeSpellcasting?.system?.activities ?? {})[0] as Record<string, any> | undefined;
    expect(nodeActivity).toMatchObject({ type: 'cast', spell: { uuid: '23af52db33017be0' } });
    expect(browserSpellcasting?.system?.activities).toEqual(nodeSpellcasting?.system?.activities);
    expect(browserResponse.result.artifactHash).toBe(nodeResponse.result.artifactHash);
  });

  test('browser-built v14 caster preserves locked Fireball Activity linkage and artifact hash', async () => {
    const request = buildForgeActorRequest({
      content: NIGHTGAUNT_CASTER_SOURCE,
      displayName: 'Nightgaunt V14 Caster',
      requestId: 'browser-caster-v14',
      fvttVersion: '14.370',
      systemVersion: '6.0.6',
    });
    const nodeResponse = await convertFinalActorSource(request);
    const browserResponse = await browserRuntime().then((runtime) => runtime.convertFinalActorSource(request));
    if (!('result' in nodeResponse) || nodeResponse.result.status !== 'accepted' || !('artifact' in nodeResponse.result)) {
      throw new Error(`Expected accepted Node v14 caster response: ${JSON.stringify(nodeResponse)}`);
    }
    if (!('result' in browserResponse) || browserResponse.result.status !== 'accepted' || !('artifact' in browserResponse.result)) {
      throw new Error(`Expected accepted browser v14 caster response: ${JSON.stringify(browserResponse)}`);
    }
    const nodeSpellcasting = (nodeResponse.result.artifact.items as Array<Record<string, any>>).find((item) => item.name === '施法 Spellcasting');
    const browserSpellcasting = (browserResponse.result.artifact.items as Array<Record<string, any>>).find((item) => item.name === '施法 Spellcasting');
    const nodeActivity = Object.values(nodeSpellcasting?.system?.activities ?? {})[0] as Record<string, any> | undefined;
    expect(nodeActivity).toMatchObject({ type: 'cast', spell: { uuid: 'Compendium.dnd5e.spells24.Item.phbsplFireball00',ability:'int',level:3 },consumption:{targets:[],spellSlot:false} });
    expect(browserSpellcasting?.system?.activities).toEqual(nodeSpellcasting?.system?.activities);
    expect(browserResponse.result.artifactHash).toBe(nodeResponse.result.artifactHash);
  });

  test('browser-built runtime preserves an unresolved 2024 spell as a GM-owned source without a guessed spell Item', async () => {
    const unresolvedCaster = NIGHTGAUNT_SOURCE.replace('背景: |-', '施法属性: int\n施法:\n  - "随意: ArcaneGate"\n背景: |-');
    const response = await (await browserRuntime()).convertFinalActorSource(buildForgeActorRequest({
      content: unresolvedCaster,
      displayName: 'Nightgaunt Unresolved Caster',
      requestId: 'browser-unresolved-caster-v14',
      fvttVersion: '14.370',
      systemVersion: '6.0.6',
    }));
    const decoded = decodeForgeActorResponse(response);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok || !('result' in decoded.value)) throw new Error('Expected a decoded unresolved caster response.');
    expect(decoded.value.result.status).toBe('needs_review');
    expect(decoded.value.result.diagnostics).toContainEqual(expect.objectContaining({
      code: 'GEN_V14_SPELLCAST_PENDING',
      severity: 'warning',
    }));
    expect(decoded.value.result.artifactHash).toBe(hashArtifact(decoded.value.result.artifact!));
    expect((decoded.value.result.artifact!.items as any[]).some(item=>item.type==='spell')).toBe(false);
  });

  test('parses an English source with Forge metadata and keeps the output applyable', async () => {
    const response = await convertFinalActorSource(buildForgeActorRequest({
      content: ENGLISH_SOURCE,
      sourceId: SOURCE_ID,
      displayName: 'Forge English Actor',
      requestId: 'english-browser',
      fvttVersion: '14.370',
      systemVersion: '6.0.6',
    }));
    const decoded = decodeForgeActorResponse(response);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok || !('result' in decoded.value)) throw new Error('Expected a decoded English Actor response.');
    expect(decoded.value.result.status).toBe('accepted');
    expect(decoded.value.result.actorVerification.actor.name).toBe('Forge English Actor');
    expect(decoded.value.result.diagnostics).toEqual([]);
  });

  test('generates a Forge ID when structured input does not already carry one', () => {
    const request = buildForgeActorRequest({
      content: NIGHTGAUNT_SOURCE,
      displayName: 'generated-id',
      requestId: 'generated-id',
      fvttVersion: '14.370',
      systemVersion: '6.0.6',
    });
    expect(request.source.content).toMatch(/forge-source-id:\s*actor:v1:[0-9a-f-]{36}/u);
    expect(request.source.sourceId).toBeTruthy();
    expect(request.source.utf8Sha256).toBe(hashSource(request.source.content));
  });

  test('preserves a formal needs-review result and never projects it as accepted', async () => {
    const response = await convertFinalActorSource(buildForgeActorRequest({
      content: BOLBARA_SOURCE,
      sourceId: SOURCE_ID,
      displayName: 'Bolbara',
      requestId: 'needs-review-browser',
      fvttVersion: '14.370',
      systemVersion: '6.0.6',
    }));
    const decoded = decodeForgeActorResponse(response);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok || !('result' in decoded.value)) throw new Error('Expected a decoded Bolbara response.');
    expect(decoded.value.result.status).toBe('needs_review');
    expect(decoded.value.result.diagnostics.some((diagnostic) => diagnostic.severity === 'warning')).toBe(true);
    expect(decoded.value.result.artifactHash).toBe(hashArtifact(decoded.value.result.artifact!));
  });

  test('rejects empty input and locally converts Actor sources beyond the old byte boundary', () => {
    expect(() => buildForgeActorRequest({
      content: ' \n\t ',
      sourceId: SOURCE_ID,
      displayName: 'empty',
      requestId: 'empty',
      fvttVersion: '14.370',
      systemVersion: '6.0.6',
    })).toThrow(/empty/u);

    const exact = boundarySource(200_000);
    const exactDecoded = decodeForgeActorRequest(makeRequest(exact));
    expect(exactDecoded.ok).toBe(true);

    const oversized = boundarySource(200_001);
    const oversizedResponsePromise = convertFinalActorSource(makeRequest(oversized));
    return oversizedResponsePromise.then((response) => {
      expect('result' in response).toBe(true);
      if ('result' in response) expect(response.result.artifact).toBeDefined();
    });
  });

  test('legacy AI conversion repairs only on explicit opt-in and keeps formal output without a paid model audit', async () => {
    const valid = buildRatWarlockIr();
    const invalid = {
      ...valid,
      source: { ...valid.source, sha256: 'not-the-source-hash' },
    } as MonsterIntakeIR;
    const calls = { discover: 0, extract: 0, repair: 0, review: 0 };
    const provider: MonsterIntakeAiProvider = {
      providerName: 'fake-browser-provider',
      extractionModel: 'fake-extract',
      reviewModel: 'fake-review',
      discover: async (): Promise<DiscoveryResult> => {
        calls.discover += 1;
        return {
          schemaVersion: 1,
          candidates: [{ id: 'rat-warlock', label: '鼠神邪术师', start: 0, end: RAT_WARLOCK_SOURCE.length, quote: RAT_WARLOCK_SOURCE }],
        };
      },
      extract: async () => {
        calls.extract += 1;
        return invalid;
      },
      repair: async () => {
        calls.repair += 1;
        return valid;
      },
      review: async () => {
        calls.review += 1;
        return { schemaVersion: 1, verdict: 'accepted', findings: [] };
      },
    };

    const stageEvents: string[] = [];
    const result = await convertRawActorSourceWithAi({
      source: RAT_WARLOCK_SOURCE,
      sourceName: 'rat-warlock.raw.txt',
      displayName: '鼠神邪术师',
      requestId: 'fake-ai-browser',
      fvttVersion: '14.370',
      systemVersion: '6.0.6',
      sourceId: SOURCE_ID,
      autoCorrect: true,
      onStage: (stage) => stageEvents.push(`${stage.stage}:${stage.status}`),
    }, provider);

    expect(calls).toEqual({ discover: 1, extract: 1, repair: 1, review: 0 });
    expect(result.status).toBe('needs_review');
    expect(result.rawSourceHash).toBe(hashSource(RAT_WARLOCK_SOURCE));
    expect(result.finalSource).toContain(`forge-source-id: ${SOURCE_ID}`);
    expect(result.finalSourceHash).toBe(hashSource(result.finalSource!));
    expect(result.response).toBeDefined();
    expect(result.findings.map(finding => finding.code)).toContain('GM_CONFIRMATION_REQUIRED');
    expect(result.findings.filter((finding) => finding.blocking)).toEqual([]);
    expect(result.findings.map((finding) => finding.code)).not.toContain('SOURCE_HASH_MISMATCH');
    expect(result.findings.map((finding) => finding.code)).not.toContain('INVALID_SOURCE_SHA256');
    expect(result.stages.map((stage) => stage.stage)).toEqual(['discover', 'extract', 'validate', 'repair', 'generate', 'review', 'finalize']);
    expect(stageEvents[0]).toBe('discover:running');
    expect(stageEvents.at(-1)).toBe('finalize:completed');
    expect(result.evidence).toMatchObject({
      candidate: { start: 0, end: RAT_WARLOCK_SOURCE.length },
      source: { sha256: hashSource(RAT_WARLOCK_SOURCE), length: RAT_WARLOCK_SOURCE.length },
      claims: expect.any(Array),
      coverage: expect.any(Array),
    });
    expect(JSON.stringify(result)).not.toContain('fake-api-key');
  });

  test('legacy AI conversion keeps the complete candidate and supplied source-record notice with zero implicit corrections', async () => {
    const invalid=buildRatWarlockIr();invalid.source.sha256='0'.repeat(64);
    let repairs=0,reviews=0;
    const provider=ratWarlockProvider({extract:async()=>invalid,
      repair:async()=>{repairs++;return buildRatWarlockIr();},
      review:async()=>{reviews++;return{schemaVersion:1,verdict:'accepted',findings:[]};}});
    const result=await convertRawActorSourceWithAi(actorAiInput('legacy-default-no-correction'),provider);
    expect(repairs).toBe(0);expect(reviews).toBe(0);
    expect(result.status).toBe('needs_review');expect(result.response).toBeDefined();
    expect(result.findings).toContainEqual(expect.objectContaining({code:'FIELD_PROJECTION_INCOMPLETE',path:'/source',blocking:false}));
    expect('result' in result.response! && result.response!.result.artifact).toBeDefined();
    expect(result.stages.find(stage=>stage.stage==='repair')?.status).toBe('skipped');
  });

  test('pauses AI Monster Intake after evidence-first analysis with provider and prompt identity', async () => {
    const provider = ratWarlockProvider();
    const input = actorAiInput('staged-analysis');
    const analysis = await analyzeBrowserActorSourceWithAi(input, provider, undefined, 'staged-analysis:attempt-7');

    expect(analysis.status).toBe('ready_to_generate');
    expect(analysis.attemptId).toBe('staged-analysis:attempt-7');
    expect(analysis.calls).toEqual({ discovery: 1, extraction: 1, repair: 0, review: 0 });
    expect(analysis.provider).toMatchObject({
      providerName: 'fake-staged-provider',
      extractionModel: 'fake-extract',
      reviewModel: 'fake-review',
      promptVersions: {
        discover: expect.stringContaining('monster-intake-discover'),
        extract: expect.stringContaining('monster-intake-extract'),
        review: expect.stringContaining('monster-intake-review'),
        repair: expect.stringContaining('monster-intake-repair'),
      },
    });
    expect(analysis.evidence?.candidate).toMatchObject({ start: 0, end: RAT_WARLOCK_SOURCE.length });
    expect(analysis).not.toHaveProperty('response');
    expect(JSON.stringify(analysis)).not.toMatch(/artifactHash|api-key|authorization/iu);
  });

  test('disabled Actor review preserves the candidate for explicit current GM approval [review disabled]', async () => {
    let reviews = 0;
    const provider = ratWarlockProvider({ review: async () => {
      reviews += 1;
      return { schemaVersion: 1, verdict: 'accepted', findings: [] };
    } });
    const input = actorAiInput('optional-actor-review');
    const analysis = await analyzeBrowserActorSourceWithAi(input, provider);
    const candidate = await generateBrowserActorIntakeCandidate(input, analysis, provider);
    expect(candidate.status).toBe('ready_for_gm_review');
    expect(candidate.modelReviewStatus).toBe('not_requested');
    expect(candidate.calls.review).toBe(0);
    expect(reviews).toBe(0);
    expect(candidate.response).toBeUndefined();
    expect(candidate.candidateResponse && 'result' in candidate.candidateResponse
      ? candidate.candidateResponse.result.status : 'failed').toBe('accepted');
    const manual = approveBrowserActorIntakeCandidateForGm(input, candidate, 'gm');
    expect(manual.gmApproval?.modelReviewStatus).toBe('not_requested');
    expect(reviews).toBe(0);
    expect(() => approveBrowserActorIntakeCandidateForGm(input,
      { ...candidate, finalSource: `${candidate.finalSource}changed` }, 'gm')).toThrow(/变化/u);
    const saved=structuredClone(candidate);
    await expect(reviewBrowserActorIntakeCandidate(input,candidate,provider)).rejects.toThrow('AI 内容复核已暂时关闭');
    expect(reviews).toBe(0);expect(candidate).toEqual(saved);
    expect(manual.status).toBe('accepted');expect(manual.response).toEqual(candidate.candidateResponse);
  });

  test('materializes omitted claim evidence quotes before browser validation and after bounded repair [review disabled]', async () => {
    const withoutClaimQuotes = (): MonsterIntakeIR => {
      const ir = buildValidLurkerIr();
      for (const claim of ir.claims) {
        for (const evidence of claim.evidence) delete (evidence as Partial<typeof evidence>).quote;
      }
      return ir;
    };
    let reviewCalls = 0;
    const actual=new OpenAICompatibleMonsterIntakeProvider({authMode:'api-key',baseUrl:'https://offline.invalid/v1',apiKey:'fake-only',model:'frozen',reviewModel:'disabled',maxAttempts:1,timeoutMs:1000,repairTimeoutMs:1000,
      httpClient:async()=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(withoutClaimQuotes())}}]}))});
    const provider = ratWarlockProvider({
      extract: request => actual.extract(request),
      repair: request => actual.repair(request),
      review: async () => {
        reviewCalls += 1;
        return reviewCalls === 1
          ? {
              schemaVersion: 1,
              verdict: 'revise',
              findings: [{
                id: 'request-one-repair', code: 'REQUEST_ONE_REPAIR', path: '/creature',
                message: 'Exercise one bounded repair.', blocking: true, origin: 'ai-review',
              }],
            }
          : { schemaVersion: 1, verdict: 'accepted', findings: [] };
      },
    });
    const input = {...actorAiInput('omitted-claim-quotes'),source:LURKER_SOURCE,sourceScope:'single' as const};
    const analysis = await analyzeBrowserActorSourceWithAi(input, provider);

    expect(analysis.status,JSON.stringify(analysis.findings)).toBe('ready_to_generate');
    expect(analysis.findings).not.toContainEqual(expect.objectContaining({ code: 'EVIDENCE_MISMATCH' }));
    expect(analysis.ir?.claims.every((claim) => claim.evidence.every((ref) => (
      input.source.slice(ref.start, ref.end) === ref.quote
    )))).toBe(true);

    const first = await generateAndReviewBrowserActorIntake(input, analysis, provider);
    expect(first.status).toBe('ready_for_gm_review');expect(first.calls.review).toBe(0);expect(reviewCalls).toBe(0);
    const repaired = await repairBrowserActorIntake(input, analysis, provider);
    expect(repaired.status).toBe('ready_to_generate');
    expect(repaired.repairCount).toBe(1);
    expect(repaired.ir?.claims.every((claim) => claim.evidence.every((ref) => (
      input.source.slice(ref.start, ref.end) === ref.quote
    )))).toBe(true);
  });

  test('completes omitted feature containers while preserving supplied model coverage and abilities', async () => {
    const drifted = buildRatWarlockIr();
    delete (drifted.creature as Partial<typeof drifted.creature>).reactions;
    delete (drifted.creature as Partial<typeof drifted.creature>).legendaryActions;
    for (const entry of drifted.coverage) {
      entry.claimPaths = [...new Set(entry.claimPaths.map((path) => (
        path.replace(/^(\/creature\/(?:traits|actions|bonusActions))\/\d+$/u, '$1')
      )))];
    }

    const analysis = await analyzeBrowserActorSourceWithAi(
      actorAiInput('optional-feature-and-coverage-drift'),
      ratWarlockProvider({ extract: async () => drifted }),
    );

    expect(analysis.status).toBe('needs_review');
    expect(analysis.ir?.creature.reactions).toEqual([]);
    expect(analysis.ir?.creature.legendaryActions).toEqual([]);
    expect(analysis.findings).toContainEqual(expect.objectContaining({ code: 'EMPTY_FIELD_NORMALIZED', path: '/creature/reactions', blocking: false }));
    expect(analysis.findings).toContainEqual(expect.objectContaining({ code: 'EMPTY_FIELD_NORMALIZED', path: '/creature/legendaryActions', blocking: false }));
    expect(analysis.ir?.coverage).toEqual(drifted.coverage);
    expect(analysis.ir?.creature.actions).toEqual(drifted.creature.actions);
    expect(analysis.calls).toEqual({ discovery: 1, extraction: 1, repair: 0, review: 0 });
  });

  test('preserves the historical bare heading and normal empty custom type without another call', async () => {
    const calls = { repair: 0, review: 0 };
    const provider = ratWarlockProvider({
      discover: async () => ({ schemaVersion: 1, candidates: [{
        id: 'guard', label: 'Guard', start: 0, end: GUARD_HEADING_SOURCE.length, quote: GUARD_HEADING_SOURCE,
      }] }),
      extract: async () => structuredClone(GUARD_HEADING_IR),
      repair: async () => { calls.repair += 1; return structuredClone(GUARD_HEADING_IR); },
      review: async () => { calls.review += 1; return { schemaVersion: 1, verdict: 'accepted', findings: [] }; },
    });
    const analysis = await analyzeBrowserActorSourceWithAi({
      ...actorAiInput('bare-heading-guard'), source: GUARD_HEADING_SOURCE,
    }, provider);

    expect(GUARD_HEADING_IR.source.sha256).toBe(hashSource(GUARD_HEADING_SOURCE));
    expect(analysis.status).toBe('ready_to_generate');
    expect(analysis.findings).not.toContainEqual(expect.objectContaining({code:'INVALID_STRUCTURE',path:'/creature/identity/creatureTypeCustom'}));
    expect(analysis.findings).not.toContainEqual(expect.objectContaining({ code: 'UNCLAIMED_MECHANICAL_COVERAGE' }));
    expect(analysis.ir?.coverage.find(entry => entry.start === 277)).toMatchObject({
      end: 285, quote: 'Actions\n', classification: 'mechanical', claimPaths: [],
    });
    expect(analysis.ir?.coverage).toEqual(GUARD_HEADING_IR.coverage);
    expect(analysis.calls).toEqual({ discovery: 0, extraction: 1, repair: 0, review: 0 });
    expect(calls).toEqual({ repair: 0, review: 0 });
  });

  test.each(['Reactions\n', 'Bonus Actions\n', '### Actions\n', '传奇动作\n'])(
    'preserves a standalone %s section label and its exact shifted model evidence', async (heading) => {
      const { source, ir } = guardWithHeading(heading);
      const analysis = await analyzeBrowserActorSourceWithAi({
        ...actorAiInput('other-bare-heading'), source,
      }, guardHeadingProvider(source, ir));
      expect(analysis.findings).not.toContainEqual(expect.objectContaining({ code: 'UNCLAIMED_MECHANICAL_COVERAGE' }));
      expect(analysis.ir?.coverage.find(entry => entry.start === 277)).toMatchObject({
        quote: heading, classification: 'mechanical', claimPaths: [],
      });
      expect(analysis.ir?.coverage).toEqual(ir.coverage);
      expect(analysis.calls).toEqual({ discovery: 0, extraction: 1, repair: 0, review: 0 });
    },
  );

  test.each([
    ['numbered heading', 'Actions 3/Day\n'],
    ['mechanical text on heading line', 'Actions. Recharge 5–6\n'],
  ])('retains unclaimed mechanics in a %s for explicit SourceAudit without a default grammar verdict', async (_label, heading) => {
    const { source, ir } = guardWithHeading(heading);
    const analysis = await analyzeBrowserActorSourceWithAi({
      ...actorAiInput('mechanical-heading'), source,
    }, guardHeadingProvider(source, ir));
    expect(analysis.status).toBe('ready_to_generate');
    expect(analysis.findings).not.toContainEqual(expect.objectContaining({ code: 'UNCLAIMED_MECHANICAL_COVERAGE' }));
    expect(analysis.ir?.coverage.find(entry => entry.start === 277)?.classification).toBe('mechanical');
    expect(analysis.ir?.coverage).toEqual(ir.coverage);
    expect(auditMonsterIntakeSource(source, analysis.ir).findings).toContainEqual(
      expect.objectContaining({ code: 'UNCLAIMED_MECHANICAL_COVERAGE', blocking: true }),
    );
    expect(analysis.calls).toEqual({ discovery: 0, extraction: 1, repair: 0, review: 0 });
  });

  test('does not normalize a heading with a stale source range', async () => {
    const ir = structuredClone(GUARD_HEADING_IR);
    const heading = ir.coverage.find(entry => entry.start === 277)!;
    heading.start += 1;
    const analysis = await analyzeBrowserActorSourceWithAi({
      ...actorAiInput('stale-heading-range'), source: GUARD_HEADING_SOURCE,
    }, guardHeadingProvider(GUARD_HEADING_SOURCE, ir));
    expect(analysis.status).toBe('needs_review');
    expect(analysis.findings).toContainEqual(expect.objectContaining({ code: 'EVIDENCE_MISMATCH', blocking: true }));
    expect(analysis.ir?.coverage.find(entry => entry.end === 285)?.classification).toBe('mechanical');
    expect(analysis.ir?.coverage).toEqual(ir.coverage);
  });

  test.each(['', ' \t '])('takes the saved R2 Guard IR with blank display name %j through local Generate and GM confirmation', async (displayName) => {
    const { sourceId: _unusedSourceId, ...withoutSourceId } = actorAiInput('guard-r2-generate');
    const input = { ...withoutSourceId, source: GUARD_HEADING_SOURCE, displayName, fvttVersion: '14.368' };
    const provider = guardHeadingProvider(input.source, GUARD_R2_IR);
    const analysis = await analyzeBrowserActorSourceWithAi(input, provider);
    expect(analysis.status).toBe('ready_to_generate');
    const candidate = await generateBrowserActorIntakeCandidate(input, analysis, provider);
    if (candidate.status !== 'ready_for_gm_review') {
      throw new Error(`R2 Guard Generate: ${JSON.stringify({
        status: candidate.status, findings: candidate.findings.map(f => ({ code: f.code, message: f.message })),
        stages: candidate.stages, calls: candidate.calls,
      })}`);
    }
    expect(candidate.modelReviewStatus).toBe('not_requested');
    expect(candidate.calls).toEqual({ discovery: 0, extraction: 1, repair: 0, review: 0 });
    const formal = candidate.candidateResponse;
    if (!formal || !('result' in formal) || formal.result.status !== 'accepted') {
      throw new Error('R2 Guard is missing an accepted formal response.');
    }
    const bundledResponse = await (await browserRuntime()).convertFinalActorSource(buildForgeActorRequest({
      content: candidate.finalSource!, displayName: 'Guard', requestId: input.requestId,
      fvttVersion: input.fvttVersion, systemVersion: input.systemVersion,
      sourceId: formal.result.sourceIdentity.sourceId,
    }));
    expect('result' in bundledResponse ? bundledResponse.result.status : 'failed').toBe('accepted');
    if ('result' in bundledResponse && bundledResponse.result.status === 'accepted') {
      expect(bundledResponse.result.artifactHash).toBe(formal.result.artifactHash);
    }
    const approved = approveBrowserActorIntakeCandidateForGm(input, candidate, 'gm');
    expect(approved.status).toBe('accepted');
    expect(approved.response && 'result' in approved.response ? approved.response.result.status : 'failed').toBe('accepted');
  });

  test('takes the saved R2 Guard IR through the browser-target AI bundle', async () => {
    const outdir = await mkdtemp(resolve(tmpdir(), 'forge-r2-guard-bundle-'));
    try {
      const bundlePath = await buildBrowserBundle({
        entrypoint: resolve('tests/fixtures/forge-heading-coverage/browser-ai-entry.ts'),
        outdir, naming: 'browser-ai.js',
      });
      const bundled = await import(pathToFileURL(bundlePath).href) as {
        analyzeBrowserActorSourceWithAi: typeof analyzeBrowserActorSourceWithAi;
        generateBrowserActorIntakeCandidate: typeof generateBrowserActorIntakeCandidate;
      };
      const input: BrowserActorIntakeInput = {
        ...actorAiInput('guard-r2-bundle'), source: GUARD_HEADING_SOURCE, sourceId: undefined,
        displayName: '', fvttVersion: '14.368',
      };
      const provider = guardHeadingProvider(input.source, GUARD_R2_IR);
      const analysis = await bundled.analyzeBrowserActorSourceWithAi(input, provider);
      expect(analysis.status).toBe('ready_to_generate');
      const candidate = await bundled.generateBrowserActorIntakeCandidate(input, analysis, provider);
      expect(candidate.status).toBe('ready_for_gm_review');
      expect(candidate.calls).toEqual({ discovery: 0, extraction: 1, repair: 0, review: 0 });
    } finally {
      await rm(outdir, { recursive: true });
    }
  });

  test('uses the generated Actor when both display and source labels are blank', async () => {
    const input = {
      ...actorAiInput('guard-no-name'), source: GUARD_HEADING_SOURCE,
      displayName: ' ', sourceName: '', fvttVersion: '14.368',
    };
    const provider = guardHeadingProvider(input.source, GUARD_R2_IR);
    const analysis = await analyzeBrowserActorSourceWithAi(input, provider);
    expect(analysis.status).toBe('ready_to_generate');
    const candidate = await generateBrowserActorIntakeCandidate(input, analysis, provider);
    expect(candidate.status).toBe('ready_for_gm_review');
    expect(candidate.candidateAvailable).toBe(true);expect(candidate.candidateResponse).toBeDefined();
    expect(candidate.calls).toEqual({ discovery: 0, extraction: 1, repair: 0, review: 0 });
  });

  test('keeps an absent feature section and parent coverage as diagnostics without losing the Actor', async () => {
    const invalid = buildRatWarlockIr();
    delete (invalid.creature as Partial<typeof invalid.creature>).reactions;
    invalid.coverage[0]!.classification = 'mechanical';
    invalid.coverage[0]!.claimPaths = ['/creature/reactions'];

    const analysis = await analyzeBrowserActorSourceWithAi(
      actorAiInput('unproven-empty-feature-section'),
      ratWarlockProvider({ extract: async () => invalid }),
    );

    expect(analysis.status).toBe('needs_review');
    expect(analysis.findings).toContainEqual(expect.objectContaining({ code: 'EMPTY_FIELD_NORMALIZED', path: '/creature/reactions', blocking: false }));
    const audit = auditMonsterIntakeSource(RAT_WARLOCK_SOURCE, invalid);
    expect(audit.findings).toContainEqual(expect.objectContaining({ code: 'INVALID_FEATURE_SECTION', path: '/creature/reactions' }));
    expect(audit.findings).toContainEqual(expect.objectContaining({ code: 'UNKNOWN_COVERAGE_CLAIM' }));
    expect(analysis.ir?.coverage).toEqual(invalid.coverage);
  });

  test.each([
    {
      label: 'non-empty wrong quote',
      mutate: (ir: MonsterIntakeIR) => { ir.claims[0]!.evidence[0]!.quote = 'not the submitted source slice'; },
      code: 'EVIDENCE_MISMATCH',
    },
    {
      label: 'missing quote with out-of-range offsets',
      mutate: (ir: MonsterIntakeIR) => {
        const ref = ir.claims[0]!.evidence[0]!;
        ref.start = RAT_WARLOCK_SOURCE.length + 1;
        ref.end = RAT_WARLOCK_SOURCE.length + 2;
        delete (ref as Partial<typeof ref>).quote;
      },
      code: 'EVIDENCE_OUT_OF_RANGE',
    },
  ])('keeps $label fail-closed in browser analysis', async ({ mutate, code }) => {
    const invalid = buildRatWarlockIr();
    mutate(invalid);
    const analysis = await analyzeBrowserActorSourceWithAi(
      actorAiInput(`claim-evidence-${code.toLocaleLowerCase('en-US')}`),
      ratWarlockProvider({ extract: async () => invalid }),
    );

    expect(analysis.status).toBe('needs_review');
    expect(analysis.findings).toContainEqual(expect.objectContaining({ code, blocking: true }));
    expect(analysis.calls).toEqual({ discovery: 1, extraction: 1, repair: 0, review: 0 });
  });

  test('rebuilds supplied source metadata, retains its original value and delivers the existing creature', async () => {
    const invalid = buildRatWarlockIr();
    invalid.source = { ...invalid.source, sha256: '0'.repeat(64) };
    const provider = ratWarlockProvider({ extract: async () => invalid });
    const analysis = await analyzeBrowserActorSourceWithAi(actorAiInput('evidence-drift'), provider);
    expect(analysis.status).toBe('needs_review');
    expect(analysis.findings).toContainEqual(expect.objectContaining({code:'FIELD_PROJECTION_INCOMPLETE',path:'/source',blocking:false}));
    expect(analysis.ir?.source.sha256).toBe(hashSource(RAT_WARLOCK_SOURCE));
    expect(JSON.stringify(analysis.ir)).toContain('0'.repeat(64));
    const generated=await generateBrowserActorIntakeCandidate(actorAiInput('evidence-drift'),analysis,provider);
    expect(generated.candidateAvailable).toBe(true);
    expect(analysis.calls.review).toBe(0);
    expect(JSON.stringify(analysis)).not.toContain('artifactHash');
  });

  test('never turns multiple discovery candidates or cancellation into an Actor response', async () => {
    let extractionCalls = 0;
    const provider: MonsterIntakeAiProvider = {
      providerName: 'fake-boundary-provider',
      extractionModel: 'fake',
      reviewModel: 'fake',
      discover: async () => ({
        schemaVersion: 1,
        candidates: [
          { id: 'a', label: 'a', start: 0, end: 1, quote: RAT_WARLOCK_SOURCE.slice(0, 1) },
          { id: 'b', label: 'b', start: 1, end: 2, quote: RAT_WARLOCK_SOURCE.slice(1, 2) },
        ],
      }),
      extract: async () => {
        extractionCalls += 1;
        return buildRatWarlockIr();
      },
      repair: async () => buildRatWarlockIr(),
      review: async () => ({ schemaVersion: 1, verdict: 'accepted', findings: [] }),
    };
    const multiple = await convertRawActorSourceWithAi({
      source: RAT_WARLOCK_SOURCE,
      sourceName: 'multiple',
      requestId: 'multiple',
      fvttVersion: '14.370',
      systemVersion: '6.0.6',
    }, provider);
    expect(multiple.status).toBe('needs_review');
    expect(multiple.errorCode).toBe('multiple_entities');
    expect(multiple.response).toBeUndefined();
    expect(extractionCalls).toBe(0);

    const controller = new AbortController();
    controller.abort();
    const cancelled = await convertRawActorSourceWithAi({
      source: RAT_WARLOCK_SOURCE,
      sourceName: 'cancelled',
      requestId: 'cancelled',
      fvttVersion: '14.370',
      systemVersion: '6.0.6',
    }, provider, controller.signal);
    expect(cancelled.status).toBe('failed');
    expect(cancelled.errorCode).toBe('cancelled');
    expect(cancelled.response).toBeUndefined();
  });

  test('keeps unresolved overlapping discoveries visible without silently choosing a creature', async () => {
    const longSource = `${RAT_WARLOCK_SOURCE}\n${'x'.repeat(24_500 - RAT_WARLOCK_SOURCE.length - 1)}`;
    let extractionCalls = 0;
    const provider: MonsterIntakeAiProvider = {
      providerName: 'fake-overlap-provider',
      extractionModel: 'fake',
      reviewModel: 'fake',
      discover: async (request) => request.chunkStart === 0
        ? { schemaVersion: 1, candidates: [{ id: 'same-actor', label: 'same', start: 0, end: 24_000, quote: longSource.slice(0, 24_000) }] }
        : { schemaVersion: 1, candidates: [{ id: 'same-actor', label: 'same', start: 23_000, end: longSource.length, quote: longSource.slice(23_000) }] },
      extract: async () => {
        extractionCalls += 1;
        return buildRatWarlockIr();
      },
      repair: async () => buildRatWarlockIr(),
      review: async () => ({ schemaVersion: 1, verdict: 'accepted', findings: [] }),
    };

    const result = await convertRawActorSourceWithAi({
      source: longSource,
      sourceName: 'overlap',
      requestId: 'overlap',
      fvttVersion: '14.370',
      systemVersion: '6.0.6',
    }, provider);

    expect(extractionCalls).toBe(0);
    expect(result.findings).toContainEqual(expect.objectContaining({code:'DISCOVERY_OVERLAP_UNRESOLVED',blocking:false}));
  });

  test('empty legendary metadata uses the normal empty-container policy without losing the complete candidate [review disabled]', async () => {
    let reviewCalls = 0;
    const provider = ratWarlockProvider({
      review: async () => {
        reviewCalls += 1;
        return { schemaVersion: 1, verdict: 'accepted', findings: [] };
      },
    });
    const input = actorAiInput('real-empty-legendary-placeholder');
    const analysis = await analyzeBrowserActorSourceWithAi(input, provider);
    if (!analysis.ir) throw new Error('Expected a validated test IR.');
    analysis.ir.creature.legendary = [] as unknown as NonNullable<MonsterIntakeIR['creature']['legendary']>;

    const result = await generateAndReviewBrowserActorIntake(input, analysis, provider);

    expect(result.status).toBe('ready_for_gm_review');
    expect(result.candidateAvailable).toBe(true);
    expect(result.actorProjection).toBeDefined();
    expect(result.findings).not.toContainEqual(expect.objectContaining({code:'INVALID_STRUCTURE',path:'/creature/legendary'}));
    const actorProjection = result.actorProjection;
    assert.ok(actorProjection && typeof actorProjection === 'object' && 'items' in actorProjection);
    assert.ok(Array.isArray(actorProjection.items));
    expect(actorProjection.items.length).toBeGreaterThan(0);
    expect(reviewCalls).toBe(0);expect(result.modelReviewStatus).toBe('not_requested');
  });

  test('retains an independently located Actor when a different discovery member is unlocatable', async () => {
    let extractionCalls = 0;
    const provider: MonsterIntakeAiProvider = {
      providerName: 'fake-invalid-candidate-provider',
      extractionModel: 'fake',
      reviewModel: 'fake',
      discover: async () => ({
        schemaVersion: 1,
        candidates: [
          { id: 'first', label: 'first', start: 0, end: 1, quote: RAT_WARLOCK_SOURCE.slice(0, 1) },
          { id: 'second', label: 'second', start: 99_999, end: 100_000, quote: '\u0000-not-in-source' },
        ],
      }),
      extract: async () => {
        extractionCalls += 1;
        return buildRatWarlockIr();
      },
      repair: async () => buildRatWarlockIr(),
      review: async () => ({ schemaVersion: 1, verdict: 'accepted', findings: [] }),
    };

    const result = await convertRawActorSourceWithAi({
      source: RAT_WARLOCK_SOURCE,
      sourceName: 'invalid-second-candidate',
      requestId: 'invalid-second-candidate',
      fvttVersion: '14.370',
      systemVersion: '6.0.6',
    }, provider);

    expect(result.status).toBe('needs_review');
    expect(result.response).toBeDefined();
    expect(result.findings).toContainEqual(expect.objectContaining({code:'DISCOVERY_CANDIDATE_UNLOCATED',blocking:false}));
    expect(extractionCalls).toBe(1);
  });

  test('rejects empty raw input while allowing long saved sources through local generation', async () => {
    const unusedProvider = {} as MonsterIntakeAiProvider;
    const empty = await convertRawActorSourceWithAi({
      source: ' \n\t ',
      sourceName: 'empty',
      requestId: 'empty-ai',
      fvttVersion: '14.370',
      systemVersion: '6.0.6',
    }, unusedProvider);
    expect(empty.status).toBe('failed');
    expect(empty.errorCode).toBe('input_empty');
    expect(empty.rawSourceHash).toBeUndefined();

    const tooLarge = await convertRawActorSourceWithAi({
      source: '中'.repeat(100_001),
      sourceName: 'large',
      sourceScope:'single',
      requestId: 'large-ai',
      fvttVersion: '14.370',
      systemVersion: '6.0.6',
    }, ratWarlockProvider());
    expect(tooLarge.status).toBe('needs_review');
    expect(tooLarge.errorCode).not.toBe('input_too_large');
    expect(tooLarge.rawSourceHash).toBe(hashSource('中'.repeat(100_001)));
    expect(tooLarge.response).toBeDefined();
  });

  test('reports HTTPS, auth, rate-limit, timeout, invalid-response, and honest browser transport failures safely', async () => {
    expect(() => createBrowserAiProvider({
      apiKey: 'secret-key',
      baseUrl: 'http://insecure.example/v1',
      model: 'extractor',
    })).toThrow(/HTTPS/u);

    const originalFetch = globalThis.fetch;
    try {
      const cases = [
        { name: '401', status: 401, errorCode: 'http_error', message: /HTTP 401/u },
        { name: '403', status: 403, errorCode: 'http_error', message: /HTTP 403/u },
        { name: '429', status: 429, errorCode: 'rate_limited', message: /rate limited/u },
      ] as const;
      for (const scenario of cases) {
        globalThis.fetch = (async () => new Response('', { status: scenario.status })) as unknown as typeof fetch;
        const result = await convertRawActorSourceWithAi({
          source: RAT_WARLOCK_SOURCE,
          sourceName: scenario.name,
          requestId: `provider-${scenario.name}`,
          fvttVersion: '14.370',
          systemVersion: '6.0.6',
        }, createBrowserAiProvider({
          apiKey: 'secret-key',
          baseUrl: 'https://provider.example/v1',
          model: 'extractor',
        }));
        expect(result.status).toBe('failed');
        expect(result.errorCode).toBe(scenario.errorCode);
        expect(result.stages.at(-1)?.message).toMatch(scenario.message);
        expect(JSON.stringify(result)).not.toContain('secret-key');
      }

      globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;
      const invalid = await convertRawActorSourceWithAi({
        source: RAT_WARLOCK_SOURCE,
        sourceName: 'invalid-response',
        requestId: 'provider-invalid-response',
        fvttVersion: '14.370',
        systemVersion: '6.0.6',
      }, createBrowserAiProvider({
        apiKey: 'secret-key',
        baseUrl: 'https://provider.example/v1',
        model: 'extractor',
      }));
      expect(invalid.status).toBe('failed');
      expect(invalid.errorCode).toBe('invalid_response');
      expect(invalid.stages.at(-1)?.message).toMatch(/no answer content/u);

      let transportCalls = 0;
      globalThis.fetch = (async () => {
        transportCalls += 1;
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof fetch;
      const transport = await convertRawActorSourceWithAi({
        source: RAT_WARLOCK_SOURCE,
        sourceName: 'browser-transport',
        requestId: 'provider-browser-transport',
        fvttVersion: '14.370',
        systemVersion: '6.0.6',
      }, createBrowserAiProvider({
        apiKey: 'secret-key',
        baseUrl: 'https://provider.example/v1',
        model: 'extractor',
      }));
      expect(transport.status).toBe('failed');
      expect(transport.errorCode).toBe('browser_transport');
      expect(transport.stages.at(-1)?.message).toMatch(/unreachable or blocked by CORS/u);
      expect(transportCalls).toBe(1);
      expect(JSON.stringify(transport)).not.toContain('secret-key');

      globalThis.fetch = ((_request: RequestInfo | URL, init?: RequestInit) => new Promise<never>((_resolve, reject) => {
        const signal = init?.signal;
        const rejectAborted = () => reject(new DOMException('The operation was aborted.', 'AbortError'));
        if (signal?.aborted) rejectAborted();
        else signal?.addEventListener('abort', rejectAborted, { once: true });
      })) as unknown as typeof fetch;
      const timeout = await convertRawActorSourceWithAi({
        source: RAT_WARLOCK_SOURCE,
        sourceName: 'timeout',
        requestId: 'provider-timeout',
        fvttVersion: '14.370',
        systemVersion: '6.0.6',
      }, createBrowserAiProvider({
        apiKey: 'secret-key',
        baseUrl: 'https://provider.example/v1',
        model: 'extractor',
        timeoutMs: 1,
        repairTimeoutMs: 1,
      }));
      expect(timeout.status).toBe('failed');
      expect(timeout.errorCode).toBe('timeout');
      expect(timeout.stages.at(-1)?.message).toMatch(/timed out/u);
      expect(JSON.stringify(timeout)).not.toContain('secret-key');

      globalThis.fetch = ((_request: RequestInfo | URL, init?: RequestInit) => Promise.resolve({
        ok: true,
        status: 200,
        json: () => new Promise((resolveBody, rejectBody) => {
          const complete = setTimeout(() => resolveBody({
            choices: [{ message: { content: JSON.stringify({ schemaVersion: 1, candidates: [] }) } }],
          }), 40);
          const abortBody = () => {
            clearTimeout(complete);
            rejectBody(new DOMException('The response body was aborted.', 'AbortError'));
          };
          if (init?.signal?.aborted) abortBody();
          else init?.signal?.addEventListener('abort', abortBody, { once: true });
        }),
      } as Response)) as unknown as typeof fetch;
      const bodyTimeoutProvider = createBrowserAiProvider({
        apiKey: 'secret-key',
        baseUrl: 'https://provider.example/v1',
        model: 'extractor',
        timeoutMs: 5,
      });
      await expect(bodyTimeoutProvider.discover({
        source: RAT_WARLOCK_SOURCE,
        sourceSha256: hashSource(RAT_WARLOCK_SOURCE),
        chunkStart: 0,
        chunkEnd: RAT_WARLOCK_SOURCE.length,
      })).rejects.toMatchObject({ code: 'timeout' });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
  test('stops a cancelled browser provider request without starting a retry', async () => {
    const originalFetch = globalThis.fetch;
    const controller = new AbortController();
    let calls = 0;
    let bodyAborted = false;
    let markBodyStarted!: () => void;
    const bodyStarted = new Promise<void>(resolve => { markBodyStarted = resolve; });
    try {
      globalThis.fetch = ((_request: RequestInfo | URL, init?: RequestInit) => {
        calls += 1;
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => new Promise((_resolve, reject) => {
            markBodyStarted();
            const rejectAborted = () => {
              bodyAborted = true;
              reject(new DOMException('The response body was aborted.', 'AbortError'));
            };
            if (init?.signal?.aborted) rejectAborted();
            else init?.signal?.addEventListener('abort', rejectAborted, { once: true });
          }),
        } as Response);
      }) as unknown as typeof fetch;

      const provider = createBrowserAiProvider({
        apiKey: 'secret-key',
        baseUrl: 'https://provider.example/v1',
        model: 'extractor',
      }, controller.signal);
      const pending = provider.discover({
        source: RAT_WARLOCK_SOURCE,
        sourceSha256: hashSource(RAT_WARLOCK_SOURCE),
        chunkStart: 0,
        chunkEnd: RAT_WARLOCK_SOURCE.length,
      });
      await bodyStarted;
      controller.abort();
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(calls).toBe(1);
      expect(bodyAborted).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('keeps an interactive Actor request open past the legacy stage timeout without reposting', async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    let decisions = 0;
    let resolveBody!: (value: unknown) => void;
    try {
      globalThis.fetch = (() => {
        calls += 1;
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => new Promise((resolve) => { resolveBody = resolve; }),
        } as Response);
      }) as unknown as typeof fetch;
      const provider = createBrowserAiProvider({
        apiKey: 'secret-key',
        baseUrl: 'https://provider.example/v1',
        model: 'extractor',
        timeoutMs: 1,
        waitPolicy: {
          cycleMs: 2,
          cyclesBeforeDecision: 4,
          onDecision: async () => {
            decisions += 1;
            resolveBody({ choices: [{ message: { content: JSON.stringify({ schemaVersion: 1, candidates: [] }) } }] });
            return 'continue';
          },
        },
      });
      await expect(provider.discover({
        source: RAT_WARLOCK_SOURCE,
        sourceSha256: hashSource(RAT_WARLOCK_SOURCE),
        chunkStart: 0,
        chunkEnd: RAT_WARLOCK_SOURCE.length,
      })).resolves.toMatchObject({ schemaVersion: 1, candidates: [] });
      expect(calls).toBe(1);
      expect(decisions).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('never automatically retries a completed failed POST in interactive Actor mode', async () => {
    const originalFetch = globalThis.fetch;
    try {
      const cases: Array<() => Promise<Response>> = [
        async () => { throw new TypeError('network failed'); },
        async () => ({ ok: false, status: 500, json: async () => ({}) } as Response),
        async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'not-json' } }] }) } as Response),
      ];
      for (const response of cases) {
        let calls = 0;
        globalThis.fetch = (() => { calls += 1; return response(); }) as unknown as typeof fetch;
        const provider = createBrowserAiProvider({
          apiKey: 'secret-key', baseUrl: 'https://provider.example/v1', model: 'extractor',
          waitPolicy: { cycleMs: 2, cyclesBeforeDecision: 4, onDecision: async () => 'continue' },
        });
        await expect(provider.discover({
          source: RAT_WARLOCK_SOURCE,
          sourceSha256: hashSource(RAT_WARLOCK_SOURCE),
          chunkStart: 0,
          chunkEnd: RAT_WARLOCK_SOURCE.length,
        })).rejects.toBeDefined();
        expect(calls).toBe(1);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

function actorAiInput(requestId: string): BrowserActorIntakeInput {
  return {
    source: RAT_WARLOCK_SOURCE,
    sourceName: `${requestId}.raw.txt`,
    displayName: '鼠神邪术师',
    requestId,
    fvttVersion: '14.370',
    systemVersion: '6.0.6',
    sourceId: SOURCE_ID,
  };
}

function guardWithHeading(heading: string): { source: string; ir: MonsterIntakeIR } {
  const originalHeading = 'Actions\n';
  const start = GUARD_HEADING_SOURCE.indexOf(originalHeading);
  const end = start + originalHeading.length;
  const source = GUARD_HEADING_SOURCE.slice(0, start) + heading + GUARD_HEADING_SOURCE.slice(end);
  const offset = heading.length - originalHeading.length;
  const ir = structuredClone(GUARD_HEADING_IR);
  // Keep the frozen original (tested above) intact; this authored variation
  // isolates heading responsibility from its unrelated empty optional string.
  delete ir.creature.identity.creatureTypeCustom;
  ir.source = { sha256: hashSource(source), length: source.length };
  const refs = [...ir.claims.flatMap(claim => claim.evidence), ...ir.coverage];
  for (const ref of refs) {
    if (ref.start === start && ref.end === end && ref.quote === originalHeading) {
      ref.end += offset;
      ref.quote = heading;
    } else if (ref.start >= end) {
      ref.start += offset;
      ref.end += offset;
    }
  }
  return { source, ir };
}

function guardHeadingProvider(source: string, ir: MonsterIntakeIR): MonsterIntakeAiProvider {
  return ratWarlockProvider({
    discover: async () => ({ schemaVersion: 1, candidates: [{
      id: 'guard', label: 'Guard', start: 0, end: source.length, quote: source,
    }] }),
    extract: async () => structuredClone(ir),
  });
}

function ratWarlockProvider(overrides: Partial<MonsterIntakeAiProvider> = {}): MonsterIntakeAiProvider {
  const provider: MonsterIntakeAiProvider = {
    providerName: 'fake-staged-provider',
    extractionModel: 'fake-extract',
    reviewModel: 'fake-review',
    discover: async () => ({
      schemaVersion: 1,
      candidates: [{
        id: 'rat-warlock', label: '鼠神邪术师', start: 0, end: RAT_WARLOCK_SOURCE.length,
        quote: RAT_WARLOCK_SOURCE,
      }],
    }),
    extract: async () => buildRatWarlockIr(),
    repair: async () => buildRatWarlockIr(),
    review: async () => ({ schemaVersion: 1, verdict: 'accepted', findings: [] }),
  };
  return { ...provider, ...overrides };
}

function makeRequest(content: string): ForgeActorRequest {
  return {
    protocolVersion: 1,
    capabilityId: 'actor.standard.generate.v1',
    requestId: 'boundary',
    source: {
      displayName: 'Boundary Actor',
      content,
      sourceId: SOURCE_ID,
      utf8Sha256: hashSource(content),
    },
    foundryRuntime: { fvttVersion: '14.370', systemId: 'dnd5e', systemVersion: '6.0.6' },
    resolvedTarget: { generatorProfile: 'v14', effectProfile: 'core', iconMode: 'off' },
  };
}

function boundarySource(byteLength: number): string {
  const prefix = `---\nforge-source-id: ${SOURCE_ID}\n名称: Boundary\n---\n`;
  const remaining = byteLength - new TextEncoder().encode(prefix).byteLength;
  if (remaining < 0) throw new Error('Boundary fixture prefix is larger than the requested byte length.');
  return prefix + '中'.repeat(Math.floor(remaining / 3)) + 'x'.repeat(remaining % 3);
}

let builtBrowserRuntime: Promise<{
  convertFinalActorSource: (request: ForgeActorRequest) => Promise<ForgeActorResponse>;
  resolveLockedDnd5eV14SpellByName: (name:string) => { identifier:string; name:string; uuid:string; level?:number; activation?:string } | undefined;
  resolveLockedDnd5eV14Spell: (identifier: string, name: string) => { identifier: string; name: string; uuid: string } | undefined;
}> | undefined;

async function browserRuntime(): Promise<{
  convertFinalActorSource: (request: ForgeActorRequest) => Promise<ForgeActorResponse>;
  resolveLockedDnd5eV14SpellByName: (name:string) => { identifier:string; name:string; uuid:string; level?:number; activation?:string } | undefined;
  resolveLockedDnd5eV14Spell: (identifier: string, name: string) => { identifier: string; name: string; uuid: string } | undefined;
}> {
  if (!builtBrowserRuntime) {
    builtBrowserRuntime = (async () => {
      const outdir = await mkdtemp(resolve(tmpdir(), 'fvtt-json-forge-browser-'));
      try {
        const entrypoint = resolve('foundry-modules/fvtt-json-forge/tests/fixtures/browser-runtime-entry.ts');
        const bundlePath = await buildBrowserBundle({ entrypoint, outdir, naming: 'runtime.js' });
        const bundle = await readFile(bundlePath, 'utf8');
        expect(bundle).not.toMatch(/process\.env|\bBun\.|(?:from|require)\s*\(?\s*["'](?:node:|fs|path|sharp|crawlee)/iu);
        return await import(pathToFileURL(bundlePath).href) as {
          convertFinalActorSource: (request: ForgeActorRequest) => Promise<ForgeActorResponse>;
          resolveLockedDnd5eV14SpellByName: (name:string) => { identifier:string; name:string; uuid:string; level?:number; activation?:string } | undefined;
  resolveLockedDnd5eV14Spell: (identifier: string, name: string) => { identifier: string; name: string; uuid: string } | undefined;
        };
      } finally {
        await rm(outdir, { recursive: true });
      }
    })();
  }
  return builtBrowserRuntime;
}
