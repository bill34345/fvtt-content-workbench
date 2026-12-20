import { nativeProjectionForGame } from './nativeProjection';
import { decodeForgeEncounterPackageZip, serializeForgeEncounterPackage, encodeForgeEncounterPackageZip } from '@fvtt-json-generator/forge-browser-runtime/encounter-package';
import { renderEncounterDeliveries } from './encounterDeliveries';
import { prepareForgeEncounter, reprepareForgeEncounter, type PreparedForgeEncounter, type PreparedEncounterActor } from '@fvtt-json-generator/forge-browser-runtime/encounter-preparation';
import { actorLocalizationDisplayRows, encounterPackageLocalizationDisplayRows, approveForgeEncounterLocalization, assertForgeEncounterLocalizationDraft, draftForgeEncounterLocalization,
  reviewForgeEncounterLocalizationDraft, reviseForgeEncounterLocalizationBody, verifiedEncounterLocalizationProgress, LOCALIZATION_TERM_NOTES, LOCALIZATION_TERMS,
  type EncounterLocalizationProgress, type ForgeEncounterLocalizationDraft } from '@fvtt-json-generator/forge-browser-runtime/encounter-localization';
import { createEncounterIntakeProviders, generateEncounterFromHumanMarkdown, reviewForgeEncounterCandidate, encounterActorCandidate,
  assertEncounterSecretsAbsent, readFixedEncounterConfiguration, type EncounterIntakeReport } from '@fvtt-json-generator/forge-browser-runtime/encounter-intake';
import type { BrowserAiProviderOptions } from '@fvtt-json-generator/forge-browser-runtime/ai';
import { decodeStatusLifecycleParameters } from '@fvtt-json-generator/contracts/status-lifecycle';
import { hashSource } from '@fvtt-json-generator/forge-gateway-protocol';
import {localizationMeaningFindings} from '@fvtt-json-generator/contracts/localization';
import { configuredConditionsApi, configuredConditionsCatalog, configuredConditionSummary } from './configuredConditions';
import { encounterReviewCards, statusLifecycleSummary } from './encounterReviewCards';
import { encounterReviewNavigation } from './encounterReviewNavigation';
import { encounterNpcSheet, encounterAbilitySection } from './encounterNpcSheet';
import { actorActivityRows, actorActivityWarnings, actorRuleHandling } from './actorStatblock';
import { iconReviewPresentation } from './iconReviewPresentation';
import { decodeEncounterRecovery, serializeEncounterRecovery, IndexedDbEncounterRecoveryStore, type EncounterRecoveryStore, type EncounterRecoverySnapshot } from './encounterRecoveryStore';
import { forgeConnectionSetupMessage, isForgeSessionConnectionReady, readForgeSessionSettings, subscribeForgeSessionSettings } from './settings';
import { claimForgeAiJob, releaseForgeAiJob } from './aiJobGate';
import { assertExactRuntime, assertGm } from './runtime';
import { createEncounterAssetPort, importForgeEncounter, listForgeEncounterMacros, startForgeEncounterMacro, type EncounterImportResult } from './encounterRuntime';
import { readForgePdfInput, type ForgePdfInputReceipt } from './pdfInput';
import { loadNativeRingPreview, PdfArtEditor } from './pdfArtEditor';
import type { ForgeEncounterPackageAsset } from '@fvtt-json-generator/forge-browser-runtime/encounter-package';



export function createForgeEncounterApplicationClass(environment: {
  game:any;foundry:any;ui?:any;window?:any;
  getAiOptions?:(controller:AbortController)=>BrowserAiProviderOptions;
  getRecoverySecrets?:()=>{apiKey:string;baseUrl:string;otherKeys?:string[]};
  getAiWaitPolicy?:(controller:AbortController)=>NonNullable<BrowserAiProviderOptions['waitPolicy']>;
  createEncounterIntakeProviders?:typeof createEncounterIntakeProviders;
  generateEncounterFromHumanMarkdown?:typeof generateEncounterFromHumanMarkdown;
  reviewForgeEncounterCandidate?:typeof reviewForgeEncounterCandidate;
  recoveryStore?:EncounterRecoveryStore;
  openAiConnection?:()=>void;
  initialPdfFile?:File;
  readForgePdfInput?:typeof readForgePdfInput;
}): any {
  const { game, foundry, ui } = environment;
  const Base = foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2);
  return class ForgeEncounterApplication extends Base {
    static DEFAULT_OPTIONS = { id:'fvtt-json-forge-encounter', classes:['fvtt-json-forge','forge-encounter-window'],
      position:{width:850,height:850},window:{title:'Forge 生物与召唤物',resizable:true} };
    static PARTS = { form:{template:'modules/fvtt-json-forge/templates/forge-encounter.hbs'} };
    private prepared?: PreparedForgeEncounter;
    private result?: EncounterImportResult;
    private file?: File;
    private busy = false;
    private importing = false;
    private reviewed = false;
    private moreOpen = false;
    private openNpcSheets = new Set<string>();
    private lastShownCandidate?: PreparedForgeEncounter;
    private nativePreviews = new WeakMap<PreparedEncounterActor, unknown>();
    private status = '选择生物导入文件，预览角色、召唤物和配套宏。';
    private error = '';
    private controller?: AbortController;
    private fileRevision = environment.initialPdfFile ? 1 : 0;
    private humanSource='';
    private humanLabel='多生物战斗资料';
    private pdfFile = environment.initialPdfFile;
    private pdfMonster='';
    private pdfPages='';
    private pdfReceipt?:ForgePdfInputReceipt;
    private pdfArtFile?: File;
    private readonly pdfArtEditor = new PdfArtEditor();
    private pdfArtOpen = false;
    private pdfArtPending = false;
    private pdfAttempt?:ForgePdfInputReceipt;
    private outputLanguage:'source'|'zh-CN'='source';
    private translationReport:EncounterLocalizationProgress[]=[];
    private localizationDraft?:ForgeEncounterLocalizationDraft;
    private translationReviewed=false;
    private generationReviewBinding?:{optionsHash:string;sessionRevision:number;sourceHash:string;packageHash:string};
    private sessionRevision=0;
    private sessionFingerprint?:string;
    private sessionUnsubscribe?:()=>void;
    private reviewingCandidate=false;
    private reportDownload?:{url:string;name:string;byteLength:number};
    private reportDownloadText?:string;
    private textView?:{kind:'report'|'package'|'actor';actorKey?:string;name:string;text:string};

    private aiRunning=false;
    private readingSource=false;
    private closed=false;
    private aiReport?:EncounterIntakeReport;
    private forbiddenValues:string[]=[];
    private recoveryStore?:EncounterRecoveryStore;
    private recoveryScope?:string;
    private recoveryLoadPromise?:Promise<void>;
    private recoveryReport?:EncounterIntakeReport;
    private recoveryPackage?:string;
    private recoveryUploadedHash?:string;
    private recoveryUploadedProgress?:EncounterLocalizationProgress[];
    private recoveryUploadedDraft?:ForgeEncounterLocalizationDraft;
    private recoveredReview=false;
    private recoveryCatalogHash?:string;
    private checkpointEnabled=false;
    private saveTimer?:ReturnType<typeof setTimeout>;
    private pendingSave:Promise<void>=Promise.resolve();
    private progressDetail='';
    private reviewFilter:'all'|'issues'|'gm'='all';
    private actorFilter='';
    private readonly pageGuard = (event:any) => { if(this.importing){event.preventDefault();event.returnValue='';} };

    private observeConnectionSession():void{
      if(this.sessionUnsubscribe)return;
      try{this.sessionFingerprint=sessionSettingsHash();}catch{this.sessionFingerprint=undefined;}
      this.sessionUnsubscribe=subscribeForgeSessionSettings(()=>{
        let next:string|undefined;
        try{next=sessionSettingsHash();}catch{next=undefined;}
        this.refreshConnectionNotice();
        if(next===this.sessionFingerprint)return;
        this.sessionFingerprint=next;this.sessionRevision++;this.generationReviewBinding=undefined;
        if(this.reviewingCandidate)this.controller?.abort();
        if(!this.closed)void this.render();
      });
    }

    private refreshConnectionNotice(): void {
      const root = this.element as HTMLElement | undefined;
      const notice = root?.querySelector?.<HTMLElement>('[data-encounter-ai-notice]');
      const guidance = notice?.querySelector<HTMLElement>('[data-encounter-ai-guidance]');
      if (!notice || !guidance) return;
      notice.hidden = isForgeSessionConnectionReady();
      guidance.textContent = notice.hidden ? '' : forgeConnectionSetupMessage(readForgeSessionSettings());
    }

    async _prepareContext() {
      await this.loadRecovery();
      this.refreshReportPresentation();
      const currentProgress=this.prepared?verifiedEncounterLocalizationProgress(this.prepared.bundle,this.prepared.actors,this.translationReport):[];
      const navigation=encounterReviewNavigation(this.aiReport,currentProgress,this.humanSource,!!this.prepared,this.prepared?.bundle,this.prepared?.actors);
      const localizedNames=new Map(this.prepared?.bundle.localization?this.prepared.actors.map(actor=>[actor.key,actor.name] as const):[]);
      const candidateActors=navigation.actors.length?navigation.actors.map(actor=>({...actor,label:localizedNames.get(actor.key)??actor.label}))
        :this.prepared?.actors.map(actor=>({key:actor.key,label:actor.name}))??[];
      const macroConfigurations=this.prepared?.macros.map(macro=>{
        try{return{macro,config:readFixedEncounterConfiguration(macro.command),issue:undefined};}
        catch(error){return{macro,config:undefined,issue:message(error)};}
      })??[];
      const candidateRules=macroConfigurations.flatMap(row=>row.config?.rules??[]);
      const actorPreviews=this.prepared?.actors.map(encounterActorPreview)??[];
      const manualSourceRules=actorPreviews.flatMap(actor=>actor.manualSourceRules);
      const activeReport = this.currentActorReport();
      const npcSheets = this.prepared?.actors.map((actor, index) => {
        const source = this.prepared!.bundle.actors.find(entry => entry.key === actor.key)?.source ?? '';
        const report = activeReport?.actors.find(entry => entry.key === actor.key);
        const sheet = encounterNpcSheet({actor, preview:actorPreviews[index]!,
          nativeSystem:this.nativePreview(actor), source, report, issues:navigation.issues.filter(issue=>issue.actorKey===actor.key)});
        const gaps = actorPreviews[index]!.abilities.flatMap((ability, position) => {
          const target = 'ability-' + position;
          if (!ability.warnings.length || sheet.issueRows.some(issue => issue.target === target)) return [];
          return [{ target, label: ability.name + ' · 活动配置', summary: ability.warnings.join('；') }];
        });
        const issueRows = [...sheet.issueRows, ...gaps];
        return {...actorPreviews[index], ...sheet, issueRows, knownCount:issueRows.length, open:this.openNpcSheets.has(actor.key), source:report?.source ?? source, isPrimary:actor.key===this.prepared!.bundle.primaryActorKey};
      }) ?? [];
      const selectedActor=this.actorFilter && candidateActors.some(actor=>actor.key===this.actorFilter)?this.actorFilter:'';
      const issueItems=navigation.issues.map((issue,index)=>{
        const canContinue=issue.action==='translate'?!!this.prepared&&!this.prepared.bundle.localization
          :issue.action==='resume'&&!!this.recoveryReport?.actors.some(hasRetainedActorSource)&&!this.prepared;
        return {...issue,index,canLocate:issue.locateStart!==undefined,canContinue,
          continueLabel:issue.action==='translate'?'继续翻译':'继续任务',canInspect:!canContinue};
      });
      const reviewCards=encounterReviewCards(this.prepared?this.aiReport:undefined,this.prepared?.bundle.localization,currentProgress);
      const possibleDraft=this.localizationDraft??this.aiReport?.localizationDraft;
      let currentDraft:ForgeEncounterLocalizationDraft|undefined;
      let draftPreviewError:string|undefined;
      if(this.prepared&&!this.prepared.bundle.localization&&possibleDraft){
        try{assertForgeEncounterLocalizationDraft(this.prepared,possibleDraft);currentDraft=possibleDraft;}
        catch(error){
          // Facts drafts need a complete source-bound presentation, never a residual-only preview.
          if(possibleDraft.packageText?.request?.policy==='zh-CN-facts-v1'
            ||Array.isArray(possibleDraft.actors)&&possibleDraft.actors.some(actor=>actor?.request?.policy==='zh-CN-facts-v1'))
            draftPreviewError=`完整中文预览未通过来源校验：${message(error)}`;
        }
      }
      const currentReport=this.prepared&&this.aiReport?.source===this.humanSource
        &&this.aiReport.sourceHash===hashSource(this.humanSource)&&this.aiReport.packageHash===this.prepared.hash?this.aiReport:undefined;
      const automationAuditApplicable=!!currentReport?.automation;
      const actorAuditsComplete=!!currentReport?.actors.length&&currentReport.actors.every(actor=>['accepted','needs_review'].includes(actor.generation?.modelReviewStatus??''));
      const automationAuditComplete=!automationAuditApplicable||!!currentReport?.automationReview&&'verdict'in currentReport.automationReview;
      const aiConcerns=!!currentReport&&(currentReport.automationReview&&'verdict'in currentReport.automationReview
        &&currentReport.automationReview.verdict==='needs_review'||currentReport.actors.some(actor=>['needs_review','failed'].includes(actor.generation?.modelReviewStatus??'')));
      const needsPaidReview=!!currentReport&&(!actorAuditsComplete||!automationAuditComplete||!!currentDraft);
      const draftFields=(part:ForgeEncounterLocalizationDraft['packageText'],actorKey?:string)=>{
        const translated=new Map(part.draft.texts.map(field=>[field.id,field.text]));
        return part.request.texts.map(field=>({id:field.id,partKey:actorKey??'_package',editable:field.kind==='body'&&!this.busy&&!this.result,
          kind:field.kind==='title'?'标题':'正文',source:field.source,text:translated.get(field.id)??''}));
      };
      type FactsPreviewRow={pathLabel:string;fullSource:string;assembledZh:string;
        uncoveredMechanics:ReturnType<typeof actorLocalizationDisplayRows>[number]['uncoveredMechanics'];
        fixedBlocks:Array<ReturnType<typeof actorLocalizationDisplayRows>[number]['fixedBlocks'][number]&{modeLabel:string}>;
        editableSlots:Array<{textId:string;source:string;draft:string;review:string;reviewLabel:string;partKey:string;editable:boolean}>};
      let draftPreview: {factsMode:boolean;actors:Array<{key:string;name:string;factsMode?:boolean;
        fields?:ReturnType<typeof draftFields>;factsRows?:FactsPreviewRow[]}>;
        packageFields:ReturnType<typeof draftFields>;packageFactsRows?:FactsPreviewRow[]}|undefined;
      if(currentDraft){
        try{
          draftPreview={factsMode:currentDraft.actors.some(actor=>actor.request.policy==='zh-CN-facts-v1'),
            actors:currentDraft.actors.map(actor=>{
            const preparedActor=this.prepared!.actors.find(item=>item.key===actor.key);
            const sourceActor=this.prepared!.bundle.actors.find(item=>item.key===actor.key);
            if(!preparedActor||!sourceActor)throw new TypeError('中文预览缺少当前角色来源。');
            if(actor.request.policy!=='zh-CN-facts-v1')return {key:actor.key,name:preparedActor.name,fields:draftFields(actor,actor.key)};
            if(!preparedActor.rulePresentation)throw new TypeError('中文预览缺少重新生成的规则事实。');
            const factsRows=actorLocalizationDisplayRows(preparedActor.artifact,sourceActor.source,actor.draft,preparedActor.rulePresentation)
              .map(row=>({pathLabel:Array.isArray(row.path)?row.path.join('.'):String(row.path),
                fullSource:/description|biography/u.test(row.path)?displayText(row.fullSource):row.fullSource,
                assembledZh:/description|biography/u.test(row.path)?displayText(row.assembledZh):row.assembledZh,uncoveredMechanics:row.uncoveredMechanics,
                fixedBlocks:row.fixedBlocks.map(block=>({...block,modeLabel:block.executionMode==='native'?'原生规则':'需要 GM 辅助'})),
                editableSlots:row.editableSlots.map(slot=>{
                  const field=actor.request.texts.find(entry=>entry.id===slot.textId);
                  if(!field)throw new TypeError('中文预览的剩余文本不属于当前翻译请求。');
                  return {...slot,partKey:actor.key,reviewLabel:slot.review==='gm-assisted'?'待 GM 核对':'常规文本',
                    editable:field.kind==='body'&&!this.busy&&!this.result};
                })}));
            if(!factsRows.length||factsRows.filter(row=>row.fixedBlocks.length).length!==preparedActor.rulePresentation.fields.length)
              throw new TypeError('中文预览的完整显示字段或规则字段数量不一致。');
            const displayedIds=new Set(factsRows.flatMap(row=>row.editableSlots.map(slot=>slot.textId)));
            if(actor.request.texts.some(field=>!displayedIds.has(field.id)))
              throw new TypeError('中文预览遗漏了当前请求的显示字段。');
            return {key:actor.key,name:preparedActor.name,factsMode:true,factsRows};
          }),packageFields:draftFields(currentDraft.packageText)};
          if(draftPreview.factsMode){
            const packagePart=currentDraft.packageText;
            const packageRows=encounterPackageLocalizationDisplayRows(this.prepared!,currentDraft);
            draftPreview.packageFactsRows=packageRows.map(row=>({pathLabel:String(row.path),
              fullSource:row.fullSource,assembledZh:row.assembledZh,uncoveredMechanics:row.uncoveredMechanics,
              fixedBlocks:row.fixedBlocks.map(block=>({...block,modeLabel:block.executionMode==='native'?'原生规则':'需要 GM 辅助'})),
              editableSlots:row.editableSlots.map(slot=>{
                const field=packagePart.request.texts.find(entry=>entry.id===slot.textId);
                if(!field)throw new TypeError('生物生成中文预览的剩余文本不属于当前翻译请求。');
                return {...slot,partKey:'_package',reviewLabel:slot.review==='gm-assisted'?'待 GM 核对':'常规文本',
                  editable:field.kind==='body'&&!this.busy&&!this.result};
              })}));
            const packageIds=new Set(draftPreview.packageFactsRows.flatMap(row=>row.editableSlots.map(slot=>slot.textId)));
            if(!draftPreview.packageFactsRows.length||packagePart.request.texts.some(field=>!packageIds.has(field.id)))
              throw new TypeError('生物生成中文预览遗漏了完整来源、规则或显示字段。');
            draftPreview.packageFields=[];
          }
        }catch(error){
          draftPreview=undefined;
          draftPreviewError=`完整中文预览不可用：${message(error)}`;
          currentDraft=undefined;
        }
      }
      let installed:any[]=[];
      try { installed=listForgeEncounterMacros(game); } catch(error){ this.error=message(error); }
      let configuredConditions:any[]=[];
      try { configuredConditions=configuredConditionsCatalog(game).map(definition=>({...definition,summary:configuredConditionSummary(definition)})); }
      catch(error){this.error=message(error);}
      const deliveryReport=activeReport;
      const actorDeliveries=(deliveryReport?.members??deliveryReport?.actors.map(actor=>({key:actor.key,label:actor.analysis.candidate?.label??actor.key,
        status:actor.generation?.candidateAvailable?'available':actor.analysis.status==='failed'?'failed':'pending',findings:[]}))??[]).map(member=>{
        const stateLabels:Record<string,string>={pending:'等待处理',running:'正在生成',available:'已生成',failed:'未完成',cancelled:'已暂停'};
        let candidate:ReturnType<typeof encounterActorCandidate>|undefined;
        let invalid:string|undefined;
        if(deliveryReport?.actors.some(actor=>actor.key===member.key&&actor.generation?.candidateAvailable)){
          try{candidate=encounterActorCandidate(deliveryReport,member.key);}catch(error){invalid=message(error);}
        }
        return{key:member.key,label:member.label,status:stateLabels[member.status]??'待核对',available:!!candidate,
          reusedCandidate:deliveryReport?.actors.find(actor=>actor.key===member.key)?.reusedCandidate===true,
          strictStatus:candidate?.strictStatus,findings:visibleEncounterFindings([...member.findings,...(invalid?[invalid]:[])]),source:candidate?.source};
      });
      const pdfReading=this.pdfAttempt??this.pdfReceipt;
      const canResume = !!this.recoveryReport?.actors.some(hasRetainedActorSource)
        && this.recoveryReport.source === this.humanSource && !this.pdfFile && !this.busy && !this.prepared;
      const savedFindings = [...(this.aiReport?.findings??[]), ...(this.prepared?.reviewFindings??[])];
      const diagnostics = [...new Set(savedFindings)];
      const remainingIssues = issueItems.filter(issue=>npcSheets.every(sheet=>sheet.suppressResolvedIssue(issue)));
      const remainingFindings = diagnostics.filter(finding => npcSheets.every(sheet=>sheet.suppressResolvedFinding(finding))
        && !remainingIssues.some(issue=>finding.includes(issue.kind)&&finding.includes(issue.message)));
      const reviewCount = npcSheets.reduce((count,sheet)=>count+sheet.knownCount,0);
      return {busy:this.busy, importing:this.importing, reviewed:this.reviewed, ready:!!this.prepared,
        actorDeliveries, deliveryHtml:renderEncounterDeliveries(actorDeliveries, {busy:this.busy, generating:this.aiRunning, canResume}),
        hasDeliveries:actorDeliveries.length > 0, npcSheets, moreOpen:this.moreOpen, reviewCount,
        showMore:!!this.prepared || actorDeliveries.length>0 || diagnostics.length>0 || !!this.aiReport || this.translationReport.length>0,
        hasOtherFindings:remainingFindings.length>0 || remainingIssues.length>0,
        worldTitle:game.world?.title,
        partialCandidates:!this.prepared&&actorDeliveries.some(actor=>actor.available),
        configuredConditions,canConfigureConditions:typeof game.modules?.get?.('fvtt-custom-conditions')?.api?.configuredConditions?.openEditor==='function',
        humanSource:this.humanSource,humanLabel:this.humanLabel,aiRunning:this.aiRunning,
        pdfFileName:this.pdfFile?.name,pdfMonster:this.pdfMonster,pdfPages:this.pdfPages,
        pdfReceipt:pdfReading,pdfReceiptText:pdfReading?JSON.stringify(pdfReading,null,2):undefined,
        canEditPdfArt: !!this.pdfReceipt && this.pdfReceipt.source === this.humanSource && !!this.prepared?.actors.length && !this.busy && !this.result,
        pdfArtOpen: this.pdfArtOpen,
        pdfArtPending: this.pdfArtPending,
        priorPdfArtPending: this.pdfArtPending && this.prepared?.bundle.assets.some(asset => /^pdf-(portrait|token)-/u.test(asset.key)),
        pdfSource:pdfReading?.source,pdfDoubts:[...new Set([...(pdfReading?.doubts??[]),...(pdfReading?.failures??[])])],
        chineseSelected:this.outputLanguage==='zh-CN',localized:!!this.prepared?.bundle.localization,
        terminologyNotes:LOCALIZATION_TERM_NOTES,terminologyReferences:[...new Set(LOCALIZATION_TERMS.map(term=>term.reference).filter(reference=>reference.startsWith('https:')))],
        localPage:['127.0.0.1','localhost','[::1]'].includes((globalThis as any).location?.hostname),
        hasReport:!!this.aiReport||this.translationReport.length>0||!!this.prepared?.bundle.localization,hasPackage:!!this.prepared,
        aiFindings:visibleEncounterFindings(remainingFindings),diagnostics:visibleEncounterFindings(diagnostics),
        reportDownload:this.reportDownload,
        textView:this.textView,reportViewText:this.textView?.kind==='report'?this.textView.text:undefined,
        recoveryAvailable:canResume,
        recoveryPackageAvailable:!!this.recoveryPackage&&!this.prepared&&!this.busy,
        hasLocalRecovery:!!this.recoveryStore&&(!!this.humanSource||!!this.recoveryReport||!!this.recoveryPackage||this.status.startsWith('本地任务恢复不可用')||this.status.startsWith('此前任务')),
        recoveryDraftCount:this.recoveryReport?.actors.filter(hasRetainedActorSource).length??0,
        recoveredReview:this.recoveredReview,
        progressDetail:this.progressDetail,
        draftPreview,draftPreviewError,translationReviewed:this.translationReviewed,
        iconReviewText:this.prepared?iconReviewPresentation(this.prepared.actors.map(actor=>actor.iconReview)):undefined,
        canApproveTranslation:!!currentDraft&&this.translationReviewed&&!this.busy&&!this.result,
        canReviewCandidate:false,
        aiConcerns,aiReviewFindings:aiConcerns?currentReport?.findings??[]:[],
        localizationApprovalState:this.prepared?.bundle.localization
          ?'approval'in this.prepared.bundle.localization.packageText?'中文译文由 GM 人工核对并批准；中文译文的 AI 审核未请求。'
            :'中文译文经过显式 AI 审核；仍需 GM 最终确认。':undefined,
        modelReviewState:!this.prepared?undefined:!currentReport
          ?'此包没有当前 Intake 来源与 IR 报告，不能发起付费模型审核；GM 可依据候选预览人工核对。'
          :aiConcerns?'AI 审核提出提示或未完成；候选与检查问题继续保留，请由 GM 核对具体问题后明确确认。'
          :actorAuditsComplete&&automationAuditComplete
          ?automationAuditApplicable?'角色与配套控制均已完成显式 AI 审核；结果仅供参考，仍需 GM 最终确认。'
            :'全部角色已完成显式 AI 审核；本包没有配套控制审核，仍需 GM 最终确认。'
          :!this.generationReviewBinding||this.generationReviewBinding.sessionRevision!==this.sessionRevision
            ||this.generationReviewBinding.sourceHash!==currentReport.sourceHash
            ||this.generationReviewBinding.packageHash!==this.prepared.hash
          ?'当前候选没有本会话生成连接的有效证明，不能继承付费审核权限；仍可由 GM 依据本地校验人工确认。'
          :!actorAuditsComplete?'AI 内容复核已暂时关闭；请由 GM 依据完整来源核对候选。'
          :!automationAuditComplete?'角色 AI 审核已完成；配套控制 AI 审核尚未完成。'
          :'当前记录没有 AI 审核结论；请由 GM 核对来源和规则。',
        importLabel:this.result?.failures?.length?'重试未完成项':currentDraft?'导入原语言角色':this.prepared?.macros.length?'确认导入角色与宏':'确认导入角色',
        showReviewNavigation:candidateActors.length>0||navigation.issues.length>0,
        reviewNavigation:{...navigation,blocked:remainingIssues.length,actorCount:candidateActors.length,hasRuleCounts:!!this.aiReport?.automation?.selection||candidateRules.length>0||manualSourceRules.length>0,
          gmMechanisms:this.prepared?.requirements.length??0,
          automatic:navigation.automatic||candidateRules.filter(rule=>rule.kind!=='gm-manual').length,
          manual:(navigation.manual||candidateRules.filter(rule=>rule.kind==='gm-manual').length)+manualSourceRules.length,
          actors:candidateActors.map(actor=>({...actor,selected:actor.key===selectedActor})),
          allSelected:this.reviewFilter==='all',issuesSelected:this.reviewFilter==='issues',gmSelected:this.reviewFilter==='gm',
          selectedActor,visibleIssues:this.reviewFilter==='gm'?[]:remainingIssues.filter(issue=>!selectedActor||issue.actorKey===selectedActor),
          hasIssues:remainingIssues.length>0},
        reviewCards:reviewCards.filter(card=>(!selectedActor||card.actorKey===selectedActor)
          &&(this.reviewFilter==='all'||this.reviewFilter==='gm'&&card.gmManual)),
        reviewEvidenceUnavailable:!!this.prepared&&!this.aiReport?.automation?.selection,
        status:this.status,error:this.error,fileName:this.file?.name,
        label:this.prepared?.label,packageHash:this.prepared?.hash,
        macros:macroConfigurations.map(({macro:m,config,issue})=>{
          const labels={'save-summon':'能力结算后召唤','turn-start-area':'自己的回合开始触发','staged-corruption':'腐化与力竭分支','threshold-ward':'伤害阈值守护','ward-break':'消耗次数并使守护破裂','save-failure-effect':'豁免失败状态与期限','status-lifecycle':'命中状态与再次豁免','gm-activity-lock':'GM能力可用性控制','gm-manual':'GM裁定（查看来源规则）'};
          return {...m,notes:[m.notes,issue?`配套宏未完成：${issue}；角色可继续导入。`:undefined].filter(Boolean).join('\n'),fixed:!!config,capabilities:config?.rules.map(r=>({name:labels[r.kind],actor:r.actorKey,item:r.itemName,
            summary:r.kind==='status-lifecycle'?statusLifecycleSummary(r.parameters):undefined,parameters:JSON.stringify(r.parameters,null,2)})),
            bindingsText:Object.entries(m.bindings).map(([name,key])=>`${name} → ${key}`).join('；')};
        }),
        manualSourceRules:manualSourceRules.filter(rule=>!selectedActor||rule.actorKey===selectedActor),
        requirements:this.prepared?.requirements.filter(requirement=>(!selectedActor||requirement.actorKey===selectedActor)
          &&this.reviewFilter!=='issues').map(requirement=>({...requirement,
          mode:requirement.mode==='gm-assisted'?'GM辅助处理':requirement.mode==='external-rule'?'外部规则裁定':requirement.mode,
          conditions:requirement.conditions.filter(condition=>!/^encounter-(?:staged|manual)(?::|-)/u.test(condition)),
        })),assetCount:this.prepared?.bundle.assets.length ?? 0,
        assets:this.prepared?.bundle.assets.map(a=>({fileName:a.fileName,sha256:a.sha256,
          targetsText:a.targets.map(t=>`${t.actorKey}：${t.fields.map(f=>f==='img'?'角色图':f==='prototypeToken.texture.src'?'Token 图片':'动态环主体').join('、')}`).join('；')})),
        documents:this.result?.documents.map(d=>({...d,isActor:d.kind==='Actor'})),importFailures:this.result?.failures,installed,
        canImport:this.canImport,
      };
    }
    _onRender() {
      this.observeConnectionSession();
      this.refreshConnectionNotice();
      const root=this.element as HTMLElement;
      const more = root.querySelector<HTMLDetailsElement>('[data-encounter-more]');
      if (more) more.ontoggle = () => { this.moreOpen = more.open; };
      const reviewDetails = root.querySelector<HTMLAnchorElement>('[data-encounter-review-details]');
      if (reviewDetails) reviewDetails.onclick = event => {
        event.preventDefault();
        if (more) more.open = true;
        const findings = root.querySelector<HTMLElement>('[data-candidate-findings], [aria-label="审核导航"]');
        findings?.focus();
        findings?.scrollIntoView?.({block:'nearest'});
      };
      for (const sheet of root.querySelectorAll<HTMLDetailsElement>('[data-npc-sheet]')) sheet.ontoggle = () => {
        const key = sheet.dataset.npcSheet!;
        if (sheet.open) this.openNpcSheets.add(key);
        else this.openNpcSheets.delete(key);
      };
      for (const link of root.querySelectorAll<HTMLAnchorElement>('[data-npc-jump]')) link.onclick = event => {
        event.preventDefault();
        const target = root.ownerDocument.getElementById(link.hash.slice(1));
        const sheet = target?.closest<HTMLDetailsElement>('[data-npc-sheet]');
        if (!target || !sheet || !root.contains(sheet)) return;
        sheet.open = true;
        this.openNpcSheets.add(sheet.dataset.npcSheet!);
        if (target.tagName === 'DETAILS') (target as HTMLDetailsElement).open = true;
        const focus = target.querySelector<HTMLElement>('summary') ?? target;
        focus.focus({preventScroll:true});
        focus.scrollIntoView?.({block:'center'});
      };
      if (this.prepared && !this.busy && !this.lastShownCandidate) {
        const heading = root.querySelector<HTMLElement>('[data-npc-sheet-heading]');
        heading?.focus?.({preventScroll:true});
        heading?.scrollIntoView?.({block:'start'});
      }
      if (!this.prepared) this.openNpcSheets.clear();
      if (!this.busy || !this.prepared) this.lastShownCandidate = this.prepared;
      const invalidate=(_keepDraft=false)=>{
        this.generationReviewBinding=undefined;this.reviewed=false;this.error='';this.progressDetail='';
        this.status=this.prepared||this.aiReport?'资料已修改，上次结果仍可查看。':'资料已改变，请生成或预览。';
        if(!this.prepared&&!this.aiReport)this.queueRecoverySave();
        for(const status of root.querySelectorAll('[data-encounter-status], [data-encounter-secondary-status]'))status.textContent=this.status;
        for(const prior of root.querySelectorAll('.forge-error, [data-encounter-progress]'))prior.remove();
        root.querySelector('[data-encounter-clear-control]')?.toggleAttribute('hidden',
          !this.recoveryStore||!(this.humanSource||this.recoveryReport||this.recoveryPackage));
        const reviewed=root.querySelector<HTMLInputElement>('[name="encounterReviewed"]');if(reviewed)reviewed.checked=false;
        const button=root.querySelector<HTMLButtonElement>('[data-action="encounter-import"]');if(button)button.disabled=true;
      };
      const source=root.querySelector<HTMLTextAreaElement>('[name="humanSource"]');
      if(source)source.oninput=()=>{if(this.busy)return;this.humanSource=source.value;this.resetPdfArt();root.querySelector('[data-pdf-art]')?.remove();this.pdfFile=undefined;this.pdfReceipt=undefined;this.pdfAttempt=undefined;
        root.querySelector('[data-pdf-reading]')?.remove();root.querySelector('[data-pdf-input]')?.remove();invalidate();};
      const label=root.querySelector<HTMLInputElement>('[name="humanLabel"]');
      if(label)label.oninput=()=>{if(this.busy)return;this.humanLabel=label.value;invalidate(true);};
      const language=root.querySelector<HTMLSelectElement>('[name="outputLanguage"]');
      if(language)language.onchange=()=>{if(this.busy)return;this.outputLanguage=language.value==='zh-CN'?'zh-CN':'source';invalidate(true);void this.render();};
      const sourceFile=root.querySelector<HTMLInputElement>('[name="humanSourceFile"]');
      if(sourceFile)sourceFile.onchange=()=>{if(this.busy)return;const chosen=sourceFile.files?.[0];if(!chosen)return;
        invalidate();this.resetPdfArt();const revision=++this.fileRevision;
        if(/\.pdf$/iu.test(chosen.name)){
          this.pdfFile=chosen;this.pdfReceipt=undefined;this.pdfMonster='';this.pdfPages='';this.pdfAttempt=undefined;
          this.status='已选择 PDF；填写生物名称后直接生成，读取完成后会自动继续。';void this.render();return;
        }
        this.pdfFile=undefined;this.pdfReceipt=undefined;this.pdfAttempt=undefined;
        this.humanSource='';if(source)source.value='';
        this.busy=true;this.readingSource=true;this.status='正在读取原始MD文件。';void this.render();
        void chosen.text().then(text=>{if(this.closed||revision!==this.fileRevision)return;this.humanSource=text;this.humanLabel=chosen.name.replace(/\.(md|txt)$/i,'');this.status='原始资料已读取，可以开始AI生成。';this.queueRecoverySave();})
          .catch(()=>{if(revision===this.fileRevision)this.error='无法读取原始MD文件。';})
          .finally(()=>{if(revision!==this.fileRevision)return;this.busy=false;this.readingSource=false;if(!this.closed)void this.render();});};
      const pdfMonster=root.querySelector<HTMLInputElement>('[name="pdfMonster"]');
      if(pdfMonster)pdfMonster.oninput=()=>{if(this.busy)return;this.pdfMonster=pdfMonster.value;invalidate(true);};
      const pdfPages=root.querySelector<HTMLInputElement>('[name="pdfPages"]');
      if(pdfPages)pdfPages.oninput=()=>{if(this.busy)return;this.pdfPages=pdfPages.value;invalidate(true);};
      const file=root.querySelector<HTMLInputElement>('[name="encounterFile"]');
      if(file)file.onchange=()=>{if(this.busy)return;this.clearReportPresentation();this.resetPdfArt();this.file=file.files?.[0];this.fileRevision++;this.prepared=undefined;this.generationReviewBinding=undefined;this.result=undefined;this.aiReport=undefined;this.recoveryReport=undefined;this.recoveryPackage=undefined;this.recoveryUploadedHash=undefined;this.recoveryUploadedProgress=undefined;this.recoveryUploadedDraft=undefined;this.translationReport=[];this.localizationDraft=undefined;this.translationReviewed=false;this.reviewFilter='all';this.actorFilter='';this.reviewed=false;this.error='';this.queueRecoverySave();void this.render();};
      this.mountPdfArt(root);
      const reviewed=root.querySelector<HTMLInputElement>('[name="encounterReviewed"]');
      if(reviewed)reviewed.onchange=()=>{
        this.reviewed=reviewed.checked;
        const button=root.querySelector<HTMLButtonElement>('[data-action="encounter-import"]');
        if(button)button.disabled=!this.canImport;
      };
      const translationReviewed=root.querySelector<HTMLInputElement>('[name="encounterTranslationReviewed"]');
      if(translationReviewed)translationReviewed.onchange=()=>{this.translationReviewed=translationReviewed.checked;
        const button=root.querySelector<HTMLButtonElement>('[data-action="encounter-approve-localization"]');
        if(button)button.disabled=!this.translationReviewed||this.busy||!!this.result;};
      const editPrepared=this.prepared,editDraft=this.localizationDraft??this.aiReport?.localizationDraft;
      root.querySelectorAll<HTMLButtonElement>('[data-action="encounter-save-localization-body"]').forEach(button=>{
        button.onclick=()=>{const row=button.closest<HTMLElement>('[data-localization-field]');
          const editor=row?.querySelector<HTMLTextAreaElement>('[data-localization-edit]');
          if(row&&editor)this.reviseLocalizationBody(row.dataset.localizationPart==='_package'?undefined:row.dataset.localizationPart,
            row.dataset.localizationField??'',editor.value,editPrepared,editDraft);};
      });
      const bind=(action:string,fn:()=>unknown)=>{const b=root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);if(b)b.onclick=()=>void fn();};
      bind('encounter-preview',()=>this.preview());
      bind('encounter-localize',()=>this.translatePrepared());
      bind('encounter-approve-localization',()=>this.approveLocalization());
      bind('encounter-ai',()=>this.generateFromHuman());
      bind('encounter-pdf-md-download',()=>{const receipt=this.pdfAttempt??this.pdfReceipt;if(!this.busy&&receipt?.source)download(`${receipt.requestedMonster}.md`,receipt.source,'text/markdown');});
      bind('encounter-pdf-receipt-download',()=>{const receipt=this.pdfAttempt??this.pdfReceipt;if(!this.busy&&receipt)download('forge-pdf-source.json',JSON.stringify(receipt,null,2),'application/json');});
      bind('encounter-resume',()=>this.generateFromHuman(true));
      bind('encounter-recover-preview',()=>this.previewRecovered());
      bind('encounter-clear-recovery',()=>this.clearCurrentRecovery());
      bind('encounter-ai-stop',()=>this.controller?.abort());
      bind('encounter-configure-conditions',async()=>{
        assertGm(game);assertExactRuntime(game);
        try { await game.modules?.get?.('fvtt-custom-conditions')?.api?.configuredConditions?.openEditor(); }
        catch(error){this.error=message(error);void this.render();}
      });
      bind('encounter-open-ai-connection',()=>{
        try { assertGm(game);assertExactRuntime(game);if(!environment.openAiConnection)throw new Error('当前入口没有连接设置回调；请从 Forge · AI 连接打开共享设置。');environment.openAiConnection(); }
        catch(error){this.error=message(error);void this.render();}
      });
      for(const button of root.querySelectorAll<HTMLButtonElement>('[data-review-filter]'))button.onclick=()=>{
        const filter=button.dataset.reviewFilter;
        if(filter==='all'||filter==='issues'||filter==='gm'){this.reviewFilter=filter;void this.render();}
      };
      const actorSelect=root.querySelector<HTMLSelectElement>('[data-review-actor]');
      if(actorSelect)actorSelect.onchange=()=>{this.actorFilter=actorSelect.value;void this.render();};
      for(const button of root.querySelectorAll<HTMLButtonElement>('[data-review-actor-jump]'))button.onclick=()=>{
        this.actorFilter=button.dataset.reviewActorJump??'';this.reviewFilter='all';void this.render();
      };
      for(const button of root.querySelectorAll<HTMLButtonElement>('[data-review-issue-locate]'))button.onclick=()=>{
        const current=this.prepared?verifiedEncounterLocalizationProgress(this.prepared.bundle,this.prepared.actors,this.translationReport):[];
        const issue=encounterReviewNavigation(this.aiReport,current,this.humanSource,!!this.prepared,this.prepared?.bundle,this.prepared?.actors).issues[Number(button.dataset.reviewIssueLocate)];
        const input=root.querySelector<HTMLTextAreaElement>('[name="humanSource"]');
        if(!issue||!input||issue.locateStart===undefined||issue.locateEnd===undefined
          ||this.humanSource.slice(issue.locateStart,issue.locateEnd)!==issue.source){this.error='当前来源定位已失效，请重新核对原文。';void this.render();return;}
        const inputSection = input.closest?.('details');
        if (inputSection) inputSection.open = true;
        input.focus();input.setSelectionRange(issue.locateStart,issue.locateEnd);input.scrollIntoView?.({block:'center'});
      };
      for(const button of root.querySelectorAll<HTMLButtonElement>('[data-review-issue-action]'))button.onclick=()=>{
        const current=this.prepared?verifiedEncounterLocalizationProgress(this.prepared.bundle,this.prepared.actors,this.translationReport):[];
        const issue=encounterReviewNavigation(this.aiReport,current,this.humanSource,!!this.prepared,this.prepared?.bundle,this.prepared?.actors).issues[Number(button.dataset.reviewIssueAction)];
        if(!issue)return;
        if(issue.action==='translate'&&this.prepared&&!this.prepared.bundle.localization)void this.translatePrepared();
        else if(issue.action==='resume'&&this.recoveryReport?.actors.some(hasRetainedActorSource)&&!this.prepared)void this.generateFromHuman(true);
        else this.viewReport();
      };
      bind('encounter-export',async()=>{if(this.prepared)download(`${this.prepared.bundle.id}.forge-encounter.zip`,await encodeForgeEncounterPackageZip(this.prepared.bundle),'application/zip');});
      bind('encounter-report',()=>this.exportReport());
      bind('encounter-report-view',()=>this.viewReport());
      bind('encounter-package-view',()=>this.viewPackage());
      for(const button of root.querySelectorAll<HTMLButtonElement>('[data-actor-candidate-view]'))button.onclick=()=>this.viewActorCandidate(button.dataset.actorCandidateView!);
      for(const button of root.querySelectorAll<HTMLButtonElement>('[data-actor-candidate-download]'))button.onclick=()=>this.downloadActorCandidate(button.dataset.actorCandidateDownload!);
      for(const button of root.querySelectorAll<HTMLButtonElement>('[data-export-actor]'))button.onclick=()=>{
        const actor=this.prepared?.actors.find(actor=>actor.key===button.dataset.exportActor);
        if(!actor||this.busy)return;
        const content=JSON.stringify(actor.artifact,null,2);assertEncounterSecretsAbsent(content,this.forbiddenValues);
        download(`${actor.key}.json`,content,'application/json');
      };
      bind('encounter-text-copy',()=>this.copyVisibleText());
      const reportLink=root.querySelector<HTMLAnchorElement>('[data-report-download]');
      if(reportLink)reportLink.onclick=preserveNativeDownload;
      bind('encounter-import',()=>this.apply());
      bind('encounter-refresh',()=>this.render());
      bind('encounter-refresh-conditions',()=>this.render());
      for(const button of root.querySelectorAll<HTMLButtonElement>('[data-start-macro]'))button.onclick=()=>void this.start(button.dataset.startMacro!);
      for(const button of root.querySelectorAll<HTMLButtonElement>('[data-open-macro]'))button.onclick=()=>{
        assertGm(game);assertExactRuntime(game);game.macros.get(button.dataset.openMacro)?.sheet?.render(true);
      };
      for(const button of root.querySelectorAll<HTMLButtonElement>('[data-open-actor]'))button.onclick=()=>{
        assertGm(game);assertExactRuntime(game);game.actors.get(button.dataset.openActor)?.sheet?.render(true);
      };
      const win=environment.window??(globalThis as any).window;
      win?.removeEventListener?.('beforeunload',this.pageGuard);win?.addEventListener?.('beforeunload',this.pageGuard);
    }
    private async generateFromHuman(resume=false){
      if(this.busy||this.readingSource||this.closed)return;
      await this.loadRecovery();
      if(this.pdfFile&&!this.pdfMonster.trim()){this.error='请输入 PDF 中要读取的生物名称。';void this.render();return;}
      if(!claimForgeAiJob(this)){this.error='已有Forge AI任务运行，请等待完成。';void this.render();return;}
      const controller=new AbortController();this.controller=controller;
      let source=this.humanSource;let label=this.humanLabel;const revision=this.fileRevision;
      const pdfFile=this.pdfFile;
      const prior=this.recoveryReport;
      const priorPresentation={prepared:this.prepared,recoveryPackage:this.recoveryPackage,translationReport:this.translationReport,
        localizationDraft:this.localizationDraft,recoveredReview:this.recoveredReview,aiReport:this.aiReport,recoveryReport:this.recoveryReport,result:this.result};
      let continuationPublished=false;
      this.clearReportPresentation();this.busy=true;this.aiRunning=true;this.error='';this.prepared=undefined;this.generationReviewBinding=undefined;this.recoveryPackage=undefined;this.recoveryUploadedHash=undefined;this.recoveryUploadedProgress=undefined;this.recoveryUploadedDraft=undefined;this.recoveredReview=false;this.result=undefined;this.reviewed=false;this.aiReport=undefined;this.translationReport=[];this.localizationDraft=undefined;this.translationReviewed=false;this.file=undefined;
      this.progressDetail=resume?'正在读取保存的完整提取资料并继续本地生成。':'准备识别生物与生成规则。';
      this.status='正在整理生物资料…';void this.render();
      try{
        assertGm(game);assertExactRuntime(game);
        const localResume=resume&&!!prior?.actors.length&&prior.actors.every(hasRetainedActorSource)
          &&(!prior.members||prior.members.every(member=>prior.actors.some(actor=>actor.key===member.key&&hasRetainedActorSource(actor))));
        const options=localResume?undefined:environment.getAiOptions?.(controller);
        if(!options&&!localResume)throw new Error('请先打开 AI 连接设置。');
        const generatedOptionsHash=options?connectionOptionsHash(options):'',generationSessionRevision=this.sessionRevision;
        if(options)this.rememberSecrets(options);
        if(pdfFile){
          if(!options)throw new Error('PDF 整理需要当前 Forge AI 连接。');
          this.progressDetail='正在读取 PDF 原文与版面。';
          const receipt=await (environment.readForgePdfInput??readForgePdfInput)({file:pdfFile,monster:this.pdfMonster.trim(),pages:this.pdfPages},options,controller.signal,
            progress=>{if(this.closed||this.controller!==controller||revision!==this.fileRevision)return;this.status=progress;this.progressDetail=progress;void this.render();});
          const retainedOnCancel=controller.signal.aborted&&receipt.status==='cancelled'&&!!receipt.source.trim()&&receipt.outputs.length>0;
          if(this.closed||this.controller!==controller||revision!==this.fileRevision||controller.signal.aborted&&!retainedOnCancel)throw new Error('PDF 读取已取消，原资料保留。');
          this.pdfAttempt=receipt;
          if(!receipt.source.trim()||!receipt.outputs.length)throw new Error([...receipt.failures,...receipt.doubts].join('\n')||'PDF 没有读到可生成的生物资料。');
          this.pdfReceipt=receipt;this.pdfAttempt=undefined;this.pdfFile=undefined;
          this.pdfArtFile=pdfFile;
          source=this.humanSource=receipt.source;label=this.humanLabel=receipt.requestedMonster;
          this.checkpointEnabled=true;this.queueRecoverySave();
          if(controller.signal.aborted)throw new Error('PDF 读取已取消；已取得的原语言 MD 与来源记录保留，尚未继续生成。');
        }
        assertEncounterSecretsAbsent(source,this.forbiddenValues);
        assertEncounterSecretsAbsent(label,this.forbiddenValues);
        this.checkpointEnabled=true;
        const conditionCatalog=configuredConditionsCatalog(game);
        assertEncounterSecretsAbsent(JSON.stringify(conditionCatalog),this.forbiddenValues);
        const catalogHash=hashSource(JSON.stringify(conditionCatalog));
        let drafts:NonNullable<Parameters<typeof generateEncounterFromHumanMarkdown>[0]['drafts']>|undefined;
        let draftParentHash:string|undefined;
        if(resume){
          if(!prior || prior.source!==source || prior.sourceHash!==hashSource(source))
            throw new Error('来源或自定义状态目录已改变，旧草稿不能继续；请重新生成。');
          drafts=prior.actors.filter(actor=>actor.analysis.ir||actor.analysis.sourceText||actor.analysis.canonicalSource)
            .map(actor=>({key:actor.key,source:actor.source,...(actor.analysis.ir?{ir:actor.analysis.ir}:{sourceText:actor.analysis.sourceText??actor.analysis.canonicalSource})}));
          if(!drafts.length&&!prior.actors.some(actor=>actor.generation?.candidateAvailable))throw new Error('保存的任务尚无可继续的提取资料。');
          draftParentHash=hashSource(JSON.stringify(prior));
        }
        this.recoveryCatalogHash=catalogHash;
        const providerOptions=options&&(options.waitPolicy?{...options,onRetry:(retry:Parameters<NonNullable<typeof options.onRetry>>[0])=>{
          options.onRetry?.(retry);
          if(this.closed||this.controller!==controller)return;
          this.progressDetail=`${encounterRetryLabel(retry.stage)}请求第 ${retry.attempt} 次尝试（${retry.code}）；只重试当前请求。`;
          void this.render();
        }}:options);
        const localUnavailable=async()=>{throw new Error('本次从保存资料进行本地转换，没有发起 AI 请求。');};
        const providers=providerOptions?(environment.createEncounterIntakeProviders??createEncounterIntakeProviders)(providerOptions,controller.signal):{
          provider:{providerName:'saved-intake',extractionModel:prior!.model,reviewModel:prior!.reviewModel,
            discover:localUnavailable,extract:localUnavailable,repair:localUnavailable,review:localUnavailable},
          automationProvider:{generate:localUnavailable,review:localUnavailable},requestedOptions:{...prior!.requestedOptions,
            protocol:prior!.requestedOptions?.protocol,reasoning:prior!.requestedOptions?.reasoning,autoCorrect:false}};
        const output=await (environment.generateEncounterFromHumanMarkdown??generateEncounterFromHumanMarkdown)({source,label,...providers,nativeProjection:nativeProjectionForGame(game),conditionCatalog,outputLanguage:this.outputLanguage,reviewPolicy:'deferred',drafts,draftParentHash,previousReport:resume?prior:undefined,signal:controller.signal,
          onProgress:message=>{if(this.closed||this.controller!==controller||revision!==this.fileRevision||source!==this.humanSource)return;this.status=message;this.progressDetail=message;const status=(this.element as HTMLElement)?.querySelector('[data-encounter-status]');if(status)status.textContent=message;const detail=(this.element as HTMLElement)?.querySelector('[data-encounter-progress]');if(detail)detail.textContent=message;},
          onReport:report=>{assertEncounterSecretsAbsent(JSON.stringify(report),this.forbiddenValues);if(!this.closed&&this.controller===controller&&revision===this.fileRevision&&source===this.humanSource){continuationPublished=true;this.aiReport=report;this.recoveryReport=report;this.queueRecoverySave();}}});
        if(this.closed||this.controller!==controller||revision!==this.fileRevision||source!==this.humanSource)throw new Error('原始资料已改变，请重新生成。');
        if(output.continuationRejected)throw new Error(output.continuationRejected);
        assertGm(game);assertExactRuntime(game);
        this.aiReport=output.report;this.recoveryReport=output.report;this.queueRecoverySave();
        if(!output.prepared){
          const count=output.report.actors.filter(actor=>actor.generation?.candidateAvailable).length;
          this.status=count?`已完成 ${count} 只生物，其余仍待处理。`
            :'本轮尚无可获取的 Actor 候选；失败与未处理成员及来源仍保留。';
          this.error=output.report.findings.join('\n');
          if(priorPresentation.prepared){Object.assign(this,priorPresentation);this.status+=' 上次完整角色产物仍保留。';}
          return;
        }
        assertEncounterSecretsAbsent(serializeForgeEncounterPackage(output.prepared.bundle),this.forbiddenValues);
        const artFile = this.pdfArtFile;
        this.resetPdfArt();
        this.pdfArtFile = artFile;
        this.prepared=output.prepared;
        this.translationReport=output.report.localization??[];
        this.localizationDraft=output.localizationDraft??output.report.localizationDraft;
        this.translationReviewed=false;
        this.recoveryPackage=serializeForgeEncounterPackage(output.prepared.bundle);
        if(options&&generationSessionRevision===this.sessionRevision&&output.report.status==='ready_for_gm_review'
          &&output.report.packageHash===output.prepared.hash&&output.report.conditionCatalogHash===catalogHash
          &&output.report.model===providers.provider.extractionModel&&output.report.reviewModel===providers.provider.reviewModel)
          this.generationReviewBinding={optionsHash:generatedOptionsHash,sessionRevision:generationSessionRevision,
            sourceHash:output.report.sourceHash,packageHash:output.prepared.hash};
        this.queueRecoverySave();
        this.status=this.localizationDraft
          ? '原语言包已通过本地校验；中文草稿也已生成，等待 GM 明确核对批准。AI 审核未请求。'
          :output.report.outputLanguage==='source'&&this.outputLanguage==='zh-CN'
          ? '中文草稿未完成；原语言包已通过本地校验，可单独重试翻译。AI 审核未请求。'
          : output.prepared.reviewFindings?.length
          ? '完整候选已保留；检查仍有疑点，请查看原文和问题后决定导出或确认导入。AI 审核未请求。'
          : `已生成${output.prepared.actors.length}个生物${output.prepared.bundle.macros.length?'与固定控制入口':''}，本地校验已完成；AI 审核未请求，请由 GM 核对来源和规则后最终确认。`;
        this.error=output.report.findings.join('\n');
      }catch(error){
        const retainPrior=!!priorPresentation.prepared||!!priorPresentation.aiReport||resume&&!!prior&&!continuationPublished;
        if(retainPrior){Object.assign(this,priorPresentation);if(!this.aiReport&&prior)this.aiReport=prior;if(!this.recoveryReport&&prior)this.recoveryReport=prior;}
        else if(!this.recoveryReport&&prior&&resume)this.recoveryReport=prior;
        this.error=controller.signal.aborted?'已取消AI生成，没有创建世界文档。':message(error);
        this.status=retainPrior?'本次未完成，上次结果仍可使用。':'生成未完成；已保存的有效草稿可继续。';
        if(!retainPrior)this.queueRecoverySave();
      }
      finally{releaseForgeAiJob(this);this.busy=false;this.aiRunning=false;this.queueRecoverySave();if(!this.closed)void this.render();}
    }
    private async translatePrepared(){
      if(this.busy||this.closed||!this.prepared||this.prepared.bundle.localization)return;
      if(!claimForgeAiJob(this)){this.error='已有Forge AI任务运行，请等待完成。';void this.render();return;}
      const original=this.prepared;const revision=this.fileRevision;
      const priorDrafts=[...this.translationReport],previousDraft=this.localizationDraft;
      const controller=new AbortController();this.controller=controller;
      this.clearReportDownload();if(this.textView?.kind!=='report')this.textView=undefined;
      this.busy=true;this.aiRunning=true;this.reviewed=false;this.translationReviewed=false;
      this.result=undefined;this.error='';this.translationReport=[...priorDrafts];this.localizationDraft=undefined;
      this.syncTranslationReport(original);
      this.status='正在翻译为中文…';void this.render();
      try{
        assertGm(game);assertExactRuntime(game);
        const options=environment.getAiOptions?.(controller);
        if(!options)throw new Error('请先打开 AI 连接设置。');
        if(this.generationReviewBinding&&connectionOptionsHash(options)!==this.generationReviewBinding.optionsHash)
          this.generationReviewBinding=undefined;
        this.rememberSecrets(options);
        assertEncounterSecretsAbsent(serializeForgeEncounterPackage(original.bundle),this.forbiddenValues);
        const {translationService}=(environment.createEncounterIntakeProviders??createEncounterIntakeProviders)(options,controller.signal);
        if(!translationService)throw new Error('当前连接没有翻译服务。');
        const draft=await draftForgeEncounterLocalization({prepared:original,service:translationService,signal:controller.signal,priorDrafts,
          onProgress:message=>{if(this.closed||revision!==this.fileRevision||this.prepared!==original)return;
            this.status=message;const status=(this.element as HTMLElement)?.querySelector('[data-encounter-status]');if(status)status.textContent=message;},
          onReview:entry=>{assertEncounterSecretsAbsent(JSON.stringify(entry),this.forbiddenValues);
            if(this.closed||this.controller!==controller||revision!==this.fileRevision||this.prepared!==original)return;
            const index=this.translationReport.findIndex(prior=>prior.actorKey===entry.actorKey);if(index<0)this.translationReport.push(entry);else this.translationReport[index]=entry;
            this.syncTranslationReport(original);this.refreshReportPresentation();
            const view=(this.element as HTMLElement)?.querySelector<HTMLTextAreaElement>('[data-encounter-view-text]');
            if(view&&this.textView?.kind==='report')view.value=this.textView.text;
            if(entry.status==='draft_ready'||entry.status==='needs_review')void this.render();
            this.queueRecoverySave();},
        });
        controller.signal.throwIfAborted();
        if(this.closed||revision!==this.fileRevision||this.prepared!==original)throw new Error('来源已改变，请重新生成中文草稿。');
        assertGm(game);assertExactRuntime(game);
        assertForgeEncounterLocalizationDraft(original,draft);
        assertEncounterSecretsAbsent(JSON.stringify(draft),this.forbiddenValues);
        this.localizationDraft=draft;
        this.syncTranslationReport(original);
        this.queueRecoverySave();this.status='译文已准备好，请核对后采用。';
      }catch(error){if(previousDraft&&this.prepared===original){try{assertForgeEncounterLocalizationDraft(original,previousDraft);this.localizationDraft=previousDraft;}catch{}}
        if(!this.translationReport.length)this.translationReport=priorDrafts;
        this.syncTranslationReport(original);
        this.error=controller.signal.aborted?'中文草稿生成已取消。':message(error);this.status='中文草稿未完成；原语言包仍可供 GM 核对。';this.queueRecoverySave();}
      finally{releaseForgeAiJob(this);this.busy=false;this.aiRunning=false;if(!this.closed)void this.render();}
    }
    private reviseLocalizationBody(actorKey:string|undefined,textId:string,text:string,
      expectedPrepared?:PreparedForgeEncounter,expectedDraft?:ForgeEncounterLocalizationDraft):void {
      if(this.busy||this.closed||this.result)return;
      this.translationReviewed=false;this.reviewed=false;this.error='';
      try{
        assertGm(game);assertExactRuntime(game);
        const draft=this.localizationDraft??this.aiReport?.localizationDraft;
        if(!this.prepared||!draft||this.prepared!==expectedPrepared||draft!==expectedDraft)
          throw new Error('来源或草稿已改变，请重新打开当前正文后修正。');
        const next=reviseForgeEncounterLocalizationBody({prepared:this.prepared,draft,actorKey,textId,text});
        assertEncounterSecretsAbsent(JSON.stringify(next),this.forbiddenValues);
        const part=actorKey===undefined?next.packageText:next.actors.find(actor=>actor.key===actorKey)!;
        const meaningFindings=localizationMeaningFindings(part.request,part.draft);
        const progress:EncounterLocalizationProgress={status:meaningFindings.length?'needs_review':'draft_ready',actorKey,request:part.request,draft:part.draft,findings:meaningFindings};
        const index=this.translationReport.findIndex(entry=>entry.actorKey===actorKey);
        if(index<0)this.translationReport.push(progress);else this.translationReport[index]=progress;
        this.localizationDraft=next;
        if(this.recoveryReport){this.recoveryReport={...this.recoveryReport,localizationDraft:next,localization:this.translationReport};this.aiReport=this.recoveryReport;}
        this.clearReportPresentation();this.syncTranslationReport(this.prepared);this.queueRecoverySave();
        this.status=meaningFindings.length?'修改已保存，请核对标记的内容。':'修改已保存。';
      }catch(error){this.error=message(error);this.status='正文修正未保存，原有效草稿保留；请核对来源、数值和术语。';}
      void this.render();
    }
    private async approveLocalization():Promise<void>{
      if(this.busy||this.closed||!this.translationReviewed||!this.prepared||this.prepared.bundle.localization||!this.localizationDraft)return;
      const original=this.prepared,draft=this.localizationDraft,revision=this.fileRevision,gmId=game.user?.id;
      this.translationReviewed=false;this.reviewed=false;this.busy=true;this.error='';
      this.status='正在采用中文…';void this.render();
      const controller=new AbortController();this.controller=controller;
      try{
        assertGm(game);assertExactRuntime(game);
        if(typeof gmId!=='string'||!gmId.trim())throw new Error('缺少当前 GM 身份。');
        assertForgeEncounterLocalizationDraft(original,draft);
        const prepared=await approveForgeEncounterLocalization({prepared:original,draft,gmId,signal:controller.signal});
        controller.signal.throwIfAborted();
        if(this.closed||this.controller!==controller||revision!==this.fileRevision||this.prepared!==original
          ||this.localizationDraft!==draft||game.user?.id!==gmId)throw new Error('当前来源、草稿或 GM 身份已改变。');
        assertGm(game);assertExactRuntime(game);
        assertEncounterSecretsAbsent(serializeForgeEncounterPackage(prepared.bundle),this.forbiddenValues);
        this.prepared=prepared;this.generationReviewBinding=undefined;
        this.recoveryPackage=serializeForgeEncounterPackage(prepared.bundle);
        if(this.recoveryUploadedHash)this.recoveryUploadedHash=prepared.hash;
        if(this.recoveryReport){
          this.recoveryReport={...this.recoveryReport,packageHash:prepared.hash,outputLanguage:'zh-CN',localizationDraft:draft,
            localization:this.translationReport};
          this.aiReport=this.recoveryReport;
        }
        this.queueRecoverySave();
        this.status='已采用中文，可预览并确认创建。';
      }catch(error){this.error=controller.signal.aborted?'中文批准已取消。':message(error);this.status='译文未能采用，原语言资料仍可使用。';}
      finally{this.busy=false;if(!this.closed)void this.render();}
    }
    private async reviewCurrentCandidate():Promise<void>{
      this.error='AI 内容复核已暂时关闭。请由 GM 核对来源和候选后确认。';
      if(!this.closed)void this.render();
    }
    private async preview() {
      if(this.busy||!this.file)return;
      this.clearReportPresentation();this.busy=true;this.error='';this.prepared=undefined;this.generationReviewBinding=undefined;this.localizationDraft=undefined;
      this.translationReviewed=false;this.result=undefined;this.reviewed=false;
      this.status='正在准备生物预览…';
      const revision=this.fileRevision;const file=this.file;this.controller=new AbortController();void this.render();
      try {
        assertGm(game);assertExactRuntime(game);
        if(file.size>32*1024*1024)throw new Error('生物导入文件不能超过32 MiB。');
        const bytes=new Uint8Array(await file.arrayBuffer());
        const text=bytes[0]===0x50&&bytes[1]===0x4b
          ? serializeForgeEncounterPackage(await decodeForgeEncounterPackageZip(bytes)) : new TextDecoder('utf-8',{fatal:true}).decode(bytes);
        const prepared=await prepareForgeEncounter(text,this.controller.signal,{nativeProjection:nativeProjectionForGame(game)});
        if(revision!==this.fileRevision)throw new Error('文件已改变，请重新预览。');
        assertGm(game);assertExactRuntime(game);this.prepared=prepared;
        this.recoveryPackage=serializeForgeEncounterPackage(prepared.bundle);
        this.recoveryUploadedHash=prepared.hash;
        this.recoveryReport=undefined;this.aiReport=undefined;
        this.queueRecoverySave();
        this.status=`已准备好 ${prepared.actors.length} 只生物。`;
      }catch(error){this.error=message(error);this.status='无法预览，请检查文件。';}
      finally{this.busy=false;void this.render();}
    }
    private async previewRecovered():Promise<void> {
      if(this.busy||this.closed||!this.recoveryPackage||(!this.recoveryReport&&!this.recoveryUploadedHash))return;
      const revision=this.fileRevision,serialized=this.recoveryPackage,report=this.recoveryReport,uploadedHash=this.recoveryUploadedHash;
      this.clearReportPresentation();
      this.busy=true;this.reviewed=false;this.result=undefined;this.error='';this.status='正在恢复预览…';void this.render();
      const controller=new AbortController();this.controller=controller;
      try {
        const binding=this.recoveryBinding();
        if(this.recoveryCatalogHash!==binding.catalogHash||(report&&(report.source!==this.humanSource||report.sourceHash!==hashSource(this.humanSource))))
          this.error='当前输入或状态目录与保存快照不同；正在读取原保存产物。';
        assertEncounterSecretsAbsent(serialized,this.forbiddenValues);
        const prepared=await prepareForgeEncounter(serialized,controller.signal,{nativeProjection:nativeProjectionForGame(game)});
        if(this.closed||revision!==this.fileRevision||this.controller!==controller)throw new Error('预览已取消或输入已改变；原保存记录保留。');
        if(prepared.hash!==(report?.packageHash??uploadedHash))this.error='保存记录的包指纹与当前可读内容不同；Actor 已保留，请核对来源快照。';
        assertGm(game);assertExactRuntime(game);
        let verifiedProgress=this.translationReport;
        if(uploadedHash){const saved=this.recoveryUploadedProgress??this.translationReport;
          const checked=verifiedEncounterLocalizationProgress(prepared.bundle,prepared.actors,saved);
          verifiedProgress=checked.filter((entry,index)=>entry===saved[index]);}
        let verifiedDraft=report?.localizationDraft;
        if(uploadedHash&&this.recoveryUploadedDraft){try{assertForgeEncounterLocalizationDraft(prepared,this.recoveryUploadedDraft);
          verifiedDraft=this.recoveryUploadedDraft;}catch{verifiedDraft=undefined;}}
        this.prepared=prepared;this.generationReviewBinding=undefined;this.aiReport=report;this.localizationDraft=verifiedDraft;this.translationReviewed=false;this.recoveredReview=true;
        if(uploadedHash){this.translationReport=verifiedProgress;this.recoveryUploadedProgress=undefined;this.recoveryUploadedDraft=undefined;}
        this.status='已恢复预览，请核对后再创建。';
      }catch(error){this.error=message(error);this.status='保存的候选未能通过重新预览。';}
      finally{this.busy=false;if(!this.closed)void this.render();}
    }
    private recoveryBinding():{target:string;catalogHash:string} {
      assertGm(game);assertExactRuntime(game);
      if(this.recoveryScope&&`${game.world?.id}:${game.user?.id}`!==this.recoveryScope)throw new Error('当前世界或 GM 已改变，旧任务不能继续写入。');
      return {target:`${game.version}/dnd5e/${game.system.version}/core`,catalogHash:hashSource(JSON.stringify(configuredConditionsCatalog(game)))};
    }
    private rememberSecrets(options:{apiKey:string;baseUrl:string;otherKeys?:string[]}):void {
      this.forbiddenValues=[...new Set([...this.forbiddenValues,options.apiKey,options.baseUrl,...(options.otherKeys??[])].filter(Boolean))];
    }
    private loadRecovery():Promise<void> {
      return this.recoveryLoadPromise??=this.readRecovery();
    }
    private async readRecovery():Promise<void> {
      try {
        const worldId=game.world?.id,userId=game.user?.id;
        if(!worldId||!userId)return;
        this.recoveryScope=`${worldId}:${userId}`;
        this.recoveryStore=environment.recoveryStore??new IndexedDbEncounterRecoveryStore(this.recoveryScope);
        const stored=await this.recoveryStore.load();
        const loaded=stored?decodeEncounterRecovery(serializeEncounterRecovery(stored)):undefined;
        this.checkpointEnabled=true;
        if(!loaded||this.closed||this.fileRevision!==0||this.humanSource)return;
        const binding=this.recoveryBinding();
        if(loaded.recoveryWarnings?.length)this.error=loaded.recoveryWarnings.join('\n');
        if(loaded.target!==binding.target||loaded.catalogHash!==binding.catalogHash)
          this.error='保存任务的目标版本或状态目录与当前不同；已保存内容仍可查看，创建时使用当前明确选择的目标。';
        if(loaded.version===2){
          this.recoveryPackage=loaded.package;this.recoveryUploadedHash=loaded.packageHash;
          this.recoveryUploadedProgress=loaded.translationReport;this.recoveryUploadedDraft=loaded.localizationDraft;
          this.translationReport=[];this.recoveryCatalogHash=loaded.catalogHash;
          this.generationReviewBinding=undefined;this.translationReviewed=false;this.reviewed=false;
          this.status='资料已恢复，可继续预览。';
          return;
        }
        this.humanSource=loaded.source;this.humanLabel=loaded.label;this.outputLanguage=loaded.outputLanguage;
        this.pdfReceipt=loaded.pdfReceipt;this.pdfMonster=loaded.pdfReceipt?.requestedMonster??'';
        this.recoveryReport=loaded.report;
        this.generationReviewBinding=undefined;
        this.aiReport=loaded.report;
        this.recoveryPackage=loaded.package;
        this.translationReport=loaded.translationReport??loaded.report?.localization??[];
        this.localizationDraft=loaded.report?.localizationDraft;
        this.translationReviewed=false;
        this.recoveryCatalogHash=loaded.catalogHash;
        this.checkpointEnabled=true;
        this.status=loaded.package
          ? '已恢复本地来源和候选记录；点击“重新预览”正式校验，之后仍须 GM 重新确认。'
          : loaded.report?.actors.some(hasRetainedActorSource)
          ? '已恢复本地来源与完整提取资料；点击“继续任务”进行本地转换，不会自动请求付费审核或导入。'
          : '已恢复本地来源；请确认资料后开始生成。';
      } catch(error){this.status=`本地任务恢复不可用：${message(error)}。可清除当前任务记录后重新生成。`;}
    }
    private queueRecoverySave():void {
      if(!this.checkpointEnabled||!this.recoveryStore||this.closed)return;
      if(this.saveTimer)clearTimeout(this.saveTimer);
      this.saveTimer=setTimeout(()=>{this.saveTimer=undefined;void this.saveRecovery();},250);
    }
    private async saveRecovery():Promise<void> {
      if(!this.checkpointEnabled||!this.recoveryStore||this.closed)return;
      if(this.pdfFile)return;
      try {
        this.recoveryBinding();
        if(this.recoveryUploadedHash&&this.recoveryPackage){
          const options=environment.getRecoverySecrets?.()??(()=>{const current=readForgeSessionSettings();return{apiKey:current.apiKey,baseUrl:current.endpoint,otherKeys:Object.values(current.savedApiKeys)};})();
          this.rememberSecrets(options);
          const binding=this.recoveryBinding();
          let draft=this.prepared?this.localizationDraft:this.recoveryUploadedDraft;
          if(draft&&this.prepared){try{assertForgeEncounterLocalizationDraft(this.prepared,draft);}catch{draft=undefined;}}
          const snapshot:EncounterRecoverySnapshot={version:2,kind:'uploaded-package',...binding,
            package:this.recoveryPackage,packageHash:this.recoveryUploadedHash,
            packageSha256:hashSource(this.recoveryPackage),translationReport:this.prepared?this.translationReport:this.recoveryUploadedProgress??[],
            ...(draft?{localizationDraft:draft}:{})};
          assertEncounterSecretsAbsent(JSON.stringify(snapshot),this.forbiddenValues);
          this.pendingSave=this.recoveryStore.save(snapshot);await this.pendingSave;return;
        }
        const pdfSourceCurrent=this.pdfReceipt?.source===this.humanSource;
        if(this.recoveryReport&&this.recoveryReport.source!==this.humanSource&&!pdfSourceCurrent)return;
        if(!this.humanSource.trim()||!this.humanLabel.trim()){
          if(this.recoveryReport||this.recoveryPackage)return;
          this.pendingSave=this.recoveryStore.clear();await this.pendingSave;return;
        }
        // Read the live page session, including an unpersisted key, even before AI is configured.
        const options=environment.getRecoverySecrets?.()??(()=>{const current=readForgeSessionSettings();return{apiKey:current.apiKey,baseUrl:current.endpoint,otherKeys:Object.values(current.savedApiKeys)};})();
        this.rememberSecrets(options);
        const binding=this.recoveryBinding();
        const report=this.recoveryReport&&(this.recoveryReport.source===this.humanSource&&this.recoveryReport.sourceHash===hashSource(this.humanSource)||pdfSourceCurrent)
          &&this.recoveryCatalogHash===binding.catalogHash?this.recoveryReport:undefined;
        const snapshot:EncounterRecoverySnapshot={version:1,source:this.humanSource,sourceHash:hashSource(this.humanSource),
          label:this.humanLabel,outputLanguage:this.outputLanguage,...binding,...(report?{report}:{}),
          ...(pdfSourceCurrent?{pdfReceipt:this.pdfReceipt}:{}),
          ...(report&&this.recoveryPackage?{package:this.recoveryPackage}:{}),
          ...(report&&this.translationReport.length?{translationReport:this.translationReport}:{})};
        assertEncounterSecretsAbsent(JSON.stringify(snapshot),this.forbiddenValues);
        this.pendingSave=this.recoveryStore.save(snapshot);
        await this.pendingSave;
      } catch(error){if(!this.closed){this.error=`任务尚未保存：${message(error)}`;void this.render();}}
    }
    private async clearCurrentRecovery():Promise<void> {
      if(this.busy||this.closed)return;
      this.controller?.abort();this.fileRevision++;
      if(this.saveTimer){clearTimeout(this.saveTimer);this.saveTimer=undefined;}
      this.clearReportPresentation();this.humanSource='';this.humanLabel='多生物战斗资料';this.outputLanguage='source';
      this.resetPdfArt();this.pdfFile=undefined;this.pdfReceipt=undefined;this.pdfAttempt=undefined;this.pdfMonster='';this.pdfPages='';
      this.prepared=undefined;this.generationReviewBinding=undefined;this.result=undefined;this.reviewed=false;this.aiReport=undefined;
      this.recoveryReport=undefined;this.recoveryPackage=undefined;this.recoveryUploadedHash=undefined;this.recoveryUploadedProgress=undefined;this.recoveryUploadedDraft=undefined;this.recoveredReview=false;this.translationReport=[];this.localizationDraft=undefined;this.translationReviewed=false;this.progressDetail='';
      try {if(this.recoveryStore){this.pendingSave=this.recoveryStore.clear();await this.pendingSave;}
        this.error='';this.status='已清除当前世界与 GM 的本地生物生成任务。';}
      catch(error){this.error=`本地任务清除失败：${message(error)}`;this.status='本地任务可能仍在，请核对后重试。';}
      if(!this.closed)void this.render();
    }
    private clearReportDownload() {
      const prior=this.reportDownload;
      this.reportDownload=undefined;
      this.reportDownloadText=undefined;
      if(prior)(environment.window?.URL??globalThis.URL).revokeObjectURL(prior.url);
    }
    private clearReportPresentation():void {this.clearReportDownload();this.textView=undefined;}
    private refreshReportPresentation():void {
      if(!this.textView&&!this.reportDownload)return;
      try{
        const reportText=this.textView?.kind==='report'||this.reportDownload?this.currentReportText():undefined;
        if(this.reportDownload&&this.reportDownloadText!==reportText)this.clearReportDownload();
        if(this.textView){const current=this.textView.kind==='report'?reportText!:this.textView.kind==='actor'?this.currentActorText(this.textView.actorKey!):this.currentPackageText();
          if(this.textView.text!==current)this.textView={...this.textView,text:current};}
      }catch{this.clearReportPresentation();}
    }
    private refreshKnownSecrets():void {
      const options=environment.getRecoverySecrets?.()??(()=>{const current=readForgeSessionSettings();return{apiKey:current.apiKey,baseUrl:current.endpoint,otherKeys:Object.values(current.savedApiKeys)};})();
      this.rememberSecrets(options);
    }
    private syncTranslationReport(prepared:PreparedForgeEncounter):void {
      const report=this.aiReport??this.recoveryReport;
      if(!report||report.source!==this.humanSource||report.sourceHash!==hashSource(this.humanSource)
        ||report.packageHash!==prepared.hash||this.prepared!==prepared)return;
      const next={...report,localization:[...this.translationReport],localizationDraft:this.localizationDraft};
      this.aiReport=next;this.recoveryReport=next;
    }
    private currentReportText():string {
      if(!this.aiReport&&!this.translationReport.length&&!this.prepared?.bundle.localization)throw new Error('当前没有可查看的审核记录。');
      if(this.aiReport&&(this.aiReport.source!==this.humanSource||this.aiReport.sourceHash!==hashSource(this.humanSource)))
        throw new Error('来源已改变，旧审核记录不能使用。');
      this.refreshKnownSecrets();
      const intake=this.aiReport&&this.translationReport.length?{...this.aiReport,localization:this.translationReport}:this.aiReport;
      const text=JSON.stringify(this.translationReport.length||this.prepared?.bundle.localization
        ?{intake:intake??null,localization:this.translationReport.length?this.translationReport:this.prepared?.bundle.localization,sourcePackage:this.prepared?.bundle}:intake,null,2);
      assertEncounterSecretsAbsent(text,this.forbiddenValues);
      return text;
    }
    private currentPackageText():string {
      if(!this.prepared)throw new Error('当前没有可查看的生物导入文件。');
      this.refreshKnownSecrets();
      const text=serializeForgeEncounterPackage(this.prepared.bundle);
      assertEncounterSecretsAbsent(text,this.forbiddenValues);
      return text;
    }
    private currentActorReport():EncounterIntakeReport|undefined{
      const report=this.aiReport;
      return report&&report.sourceHash===hashSource(report.source)?report:undefined;
    }
    private currentActorText(key:string):string{
      assertGm(game);assertExactRuntime(game);
      const report=this.currentActorReport();if(!report)throw new Error('生物来源已改变，旧候选不可获取。');
      this.refreshKnownSecrets();
      const text=JSON.stringify(encounterActorCandidate(report,key).artifact,null,2);
      assertEncounterSecretsAbsent(text,this.forbiddenValues);return text;
    }
    private viewActorCandidate(key:string):void{
      if(this.closed||this.busy)return;
      this.moreOpen=true;
      try{this.textView={kind:'actor',actorKey:key,name:`forge-${key}-candidate.json`,text:this.currentActorText(key)};
        this.error='';this.status='当前生物的完整候选 JSON 已展开；其检查问题仍保留，这不是完整生物导入文件。';}
      catch(error){this.textView=undefined;this.error=message(error);}
      if(!this.closed)void this.render();
    }
    private downloadActorCandidate(key:string):void{
      if(this.closed||this.busy)return;
      try{download(`forge-${key}-candidate.json`,this.currentActorText(key),'application/json');
        this.error='';this.status='生物资料已准备下载。';}
      catch(error){this.error=message(error);}
      if(!this.closed)void this.render();
    }
    private viewReport():void {
      if(this.closed||this.busy)return;
      this.moreOpen=true;
      try {this.textView={kind:'report',name:'encounter-intake-review.json',text:this.currentReportText()};this.error='';this.status='审核记录已在下方展开，可全选复制；下载仍是独立操作。';}
      catch{this.textView=undefined;this.error='审核记录未通过来源或连接安全核对。';this.status='审核记录无法显示，请检查当前来源和连接设置。';}
      if(!this.closed)void this.render();
    }
    private viewPackage():void {
      if(this.closed||this.busy||!this.prepared)return;
      this.moreOpen=true;
      try {this.textView={kind:'package',name:`${this.prepared.bundle.id}.forge-encounter.json`,text:this.currentPackageText()};this.error='';this.status='生物导入文件 JSON 已在下方展开，可全选复制。';}
      catch{this.textView=undefined;this.error='生物导入文件未通过连接安全核对。';this.status='生物导入文件 JSON 无法显示。';}
      if(!this.closed)void this.render();
    }
    private async copyVisibleText():Promise<void> {
      if(this.closed||this.busy||!this.textView)return;
      const current=this.textView,revision=this.fileRevision;
      let text:string;
      try {text=current.kind==='report'?this.currentReportText():current.kind==='actor'?this.currentActorText(current.actorKey!):this.currentPackageText();if(text!==current.text)throw new Error('可见内容已改变。');}
      catch{this.textView=undefined;this.error='可见内容已失效，请重新查看。';this.status='可见内容已失效。';if(!this.closed)void this.render();return;}
      const clipboard=(environment.window??(globalThis as any).window)?.navigator?.clipboard;
      try {if(typeof clipboard?.writeText!=='function')throw new Error('Clipboard unavailable');
        await clipboard.writeText(text);if(this.closed||revision!==this.fileRevision||this.textView!==current)return;
        this.error='';this.status='文本已复制。';}
      catch {if(this.closed||revision!==this.fileRevision||this.textView!==current)return;
        this.error='浏览器未提供剪贴板写入；下方文本仍可手动全选复制。';this.status='自动复制不可用，文本仍可手动复制。';}
      if(!this.closed)void this.render();
    }
    private exportReport() {
      if(this.closed||this.busy||(!this.aiReport&&!this.translationReport.length&&!this.prepared?.bundle.localization))return;
      this.error='';
      try {
        this.clearReportDownload();
        const text=this.currentReportText();
        const win=environment.window??globalThis;
        const urlApi=win.URL??globalThis.URL,doc=win.document??(globalThis as any).document,BlobClass=win.Blob??globalThis.Blob;
        if(!urlApi?.createObjectURL||!urlApi?.revokeObjectURL||!doc?.createElement||!doc.body)throw new Error('当前浏览器不能准备审核文件。');
        const blob=new BlobClass([text],{type:'application/json'});
        const name='encounter-intake-review.json',url=urlApi.createObjectURL(blob);
        this.reportDownload={url,name,byteLength:blob.size};
        this.reportDownloadText=text;
        const link=doc.createElement('a');link.href=url;link.download=name;link.hidden=true;link.onclick=preserveNativeDownload;doc.body.appendChild(link);
        try{link.click();}finally{link.remove();}
        this.status='审核文件已生成；如浏览器未开始下载，请点击下方“下载审核文件”链接。';
      }catch{this.textView=undefined;this.error='审核文件未通过来源或连接安全核对，或浏览器无法准备下载。';this.status='审核文件未能下载，请根据错误检查后重试。';}
      finally{if(!this.closed)void this.render();}
    }
    private resetPdfArt(): void {
      this.pdfArtEditor.close();
      this.pdfArtFile = undefined;
      this.pdfArtOpen = false;
      this.pdfArtPending = false;
    }

    private mountPdfArt(root: HTMLElement): void {
      const panel = root.querySelector<HTMLElement>('[data-pdf-art]');
      const prepared = this.prepared;
      const receipt = this.pdfReceipt;
      if (!panel || !prepared || !receipt) return;
      const actor = prepared.actors.find(entry => entry.key === prepared.bundle.primaryActorKey);
      if (!actor) return;
      panel.addEventListener('toggle', () => { this.pdfArtOpen = panel.hasAttribute('open'); });
      const fileInput = panel.querySelector<HTMLElement>('[data-art-repick]');
      if (fileInput && this.pdfArtFile) fileInput.hidden = true;
      const ownedAssets = prepared.bundle.assets.filter(asset =>
        /^pdf-(portrait|token)-/u.test(asset.key) && asset.targets.some(target => target.actorKey === actor.key));
      const token = actor.artifact.prototypeToken as { width?: number; height?: number } | undefined;
      const replaceAssets = async (assets: ForgeEncounterPackageAsset[]) => {
        if (this.prepared !== prepared || this.busy || this.result || this.pdfReceipt !== receipt)
          throw new Error('候选已变化，请重新打开配图。');
        this.busy = true;
        try {
          const bundle = { ...prepared.bundle, assets: [...prepared.bundle.assets.filter(asset => !ownedAssets.includes(asset)), ...assets] };
          const next = await reprepareForgeEncounter(prepared, bundle);
          if (this.closed || this.prepared !== prepared) return;
          let draft = this.localizationDraft;
          if (draft) {
            assertForgeEncounterLocalizationDraft(prepared, draft);
            draft = { ...draft, sourcePackageHash: next.hash };
            assertForgeEncounterLocalizationDraft(next, draft);
          }
          this.prepared = next;
          this.pdfArtPending = false;
          this.pdfArtOpen = true;
          this.generationReviewBinding = undefined;
          this.localizationDraft = draft;
          this.translationReviewed = false;
          this.reviewed = false;
          this.recoveryPackage = serializeForgeEncounterPackage(next.bundle);
          if (this.aiReport?.packageHash === prepared.hash) {
            this.aiReport = { ...this.aiReport, packageHash: next.hash, localizationDraft: draft };
            this.recoveryReport = this.aiReport;
          }
          this.status = assets.length === 2 ? '已采用此 Token。确认导入时保存角色图和 Token。'
            : assets.length ? '已选择只用角色图。确认导入时保存角色图。' : '已跳过 PDF 配图。';
          this.queueRecoverySave();
        } finally { this.busy = false; }
        if (!this.closed) {
          await this.render();
          (this.element as HTMLElement).querySelector<HTMLElement>('[data-art-decision]')?.focus();
        }
      };
      this.pdfArtEditor.mount(panel, {
        file: () => this.pdfArtFile,
        replaceFile: file => { this.pdfArtFile = file; },
        hash: receipt.sourceSha256,
        pageCount: receipt.pageCount,
        initialPage: receipt.outputs[0]?.pageNumbers[0] ?? receipt.sourcePages[0]?.pageNumber ?? 1,
        actorKey: actor.key,
        currentAssets: ownedAssets,
        pending: this.pdfArtPending,
        change: () => {
          this.pdfArtPending = true;
          this.reviewed = false;
          this.status = 'PDF 配图待确认。请在预览中选择采用、只用角色图或跳过配图。';
          for (const status of root.querySelectorAll('[data-encounter-status], [data-encounter-secondary-status]')) {
            status.textContent = this.status;
          }
          if (ownedAssets.length) root.querySelector('[data-pdf-art-prior-note]')?.removeAttribute('hidden');
          const review = root.querySelector<HTMLInputElement>('[name="encounterReviewed"]');
          if (review) review.checked = false;
          const importButton = root.querySelector<HTMLButtonElement>('[data-action="encounter-import"]');
          if (importButton) importButton.disabled = true;
          root.querySelector('[data-pdf-art-review-note]')?.removeAttribute('hidden');
        },
        ring: () => loadNativeRingPreview((globalThis as any).CONFIG.Token.ring, Math.min(token?.width ?? 1, token?.height ?? 1)),
        apply: replaceAssets,
      });
    }

    private nativePreview(actor: PreparedEncounterActor): unknown {
      if (this.nativePreviews.has(actor)) return this.nativePreviews.get(actor);
      const Actor = game.actors?.documentClass;
      let system: unknown;
      if (typeof Actor === 'function' && nativeProjectionForGame(game)) {
        try {
          const document = new Actor(JSON.parse(JSON.stringify(actor.artifact)), {strict:true});
          system = document.system;
        } catch { /* The retained candidate can still be reviewed and downloaded. */ }
      }
      this.nativePreviews.set(actor, system);
      return system;
    }

    private get canImport(): boolean {
      return !!this.prepared?.actors.length && this.reviewed && !this.pdfArtPending && !this.busy &&
        (!this.result || !!this.result.failures?.length);
    }

    private async apply() {
      if(!this.prepared||!this.canImport)return;
      this.busy=true;this.importing=true;this.error='';this.status='正在创建生物，请保持页面打开。';void this.render();
      try {
        const configurationWarnings:string[]=[];
        for(const macro of this.prepared.macros){
          try{
            const config=readFixedEncounterConfiguration(macro.command);
            for(const rule of config?.rules??[])if(rule.kind==='status-lifecycle'){
              const parameters=decodeStatusLifecycleParameters(rule.parameters);
              if(parameters.definition)configuredConditionsApi(game,parameters.definition);
            }
          }catch(error){configurationWarnings.push(`${macro.name}：${message(error)}；角色继续导入。`);}
        }
        this.result=await importForgeEncounter({game,prepared:this.prepared,reviewed:this.reviewed,assets:createEncounterAssetPort(foundry,game)});
        this.error=[...configurationWarnings,...this.result.failures.map(failure=>`${failure.key}：${failure.message}`)].join('\n');
        this.status=this.result.failures.length?`已保留 ${this.result.documents.filter(row=>row.kind==='Actor').length} 个成功角色；未完成项可重试，不重复创建成功文档。`
          :this.prepared.macros.length?'角色和宏已导入。配套宏尚未运行，请点击下方“启动战斗控制”。':'角色已导入。本包没有配套宏。';
      }catch(error){this.error=message(error);this.status='导入未完成，请根据错误检查后重试。';}
      finally{this.busy=false;this.importing=false;void this.render();}
    }
    private async start(id:string) {
      if(this.busy)return;
      this.busy=true;this.error='';void this.render();
      try {await startForgeEncounterMacro(game,id);this.status='已调用战斗控制宏，请确认它显示“已启用”。固定自动化启用后会在刷新时恢复；旧式专用宏仍需手动重启。';}
      catch(error){this.error=message(error);}
      finally{this.busy=false;void this.render();}
    }
    async close(options?:any) {
      if(this.importing){ui?.notifications?.warn('正在导入并回读，请等待当前操作完成。');return this;}
      if(this.saveTimer){clearTimeout(this.saveTimer);this.saveTimer=undefined;await this.saveRecovery();}
      await this.pendingSave.catch(()=>undefined);
      this.closed=true;this.resetPdfArt();this.generationReviewBinding=undefined;this.sessionUnsubscribe?.();this.sessionUnsubscribe=undefined;
      this.clearReportPresentation();this.controller?.abort();const win=environment.window??(globalThis as any).window;win?.removeEventListener?.('beforeunload',this.pageGuard);
      return super.close(options);
    }
  };
}
function hasRetainedActorSource(actor:EncounterIntakeReport['actors'][number]):boolean{
  return !!(actor.analysis?.ir||actor.analysis?.sourceText||actor.analysis?.canonicalSource||actor.generation?.candidateAvailable);
}

/** Saved candidates remain downloadable even when their fields cannot form a complete card. */
function encounterActorPreview(actor:PreparedForgeEncounter['actors'][number]){
  const record=(value:unknown):Record<string,any>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,any>:{};
  const artifact=actor.artifact,system=record(artifact.system),attributes=record(system.attributes),details=record(system.details);
  const previewIssues:string[]=[];
  const scalar=(value:unknown,label:string)=>{
    if(typeof value==='string'&&value.trim()||typeof value==='number'&&Number.isFinite(value))return value;
    previewIssues.push(`${label}未提供可显示的值。`);return'未提供';
  };
  const armor=record(attributes.ac);
  const hp=scalar(record(attributes.hp).max,'生命值'),ac=scalar(armor.value??armor.override??armor.flat
    ??(Array.isArray(armor.formulas)?armor.formulas.map(entry=>record(entry).formula).filter(Boolean).join('；')||undefined:undefined),'护甲等级'),cr=scalar(details.cr,'挑战等级');
  const abilities:Array<{name:string;description:string;section:string;manual:boolean;handling:string;configuration:string[];warnings:string[]}>=[];
  const manualSourceRules:Array<{actorKey:string;actorName:string;name:string;sourceText:string}>=[];
  if(!Array.isArray(artifact.items))previewIssues.push('能力列表无法预览。');
  for(const[index,value]of(Array.isArray(artifact.items)?artifact.items:[]).entries()){
    if(!value||typeof value!=='object'||Array.isArray(value)){
      previewIssues.push(`第 ${index+1} 项能力无法预览；原记录仍在 Actor JSON 中。`);continue;
    }
    const item=record(value),itemSystem=record(item.system),manual=record(record(record(item.flags).fvttJsonGenerator).manualRule);
    const name=typeof item.name==='string'&&item.name.trim()?item.name:`未命名能力 ${index+1}`;
    const configuration = Object.values(record(itemSystem.activities)).flatMap((activity, position) => {
      const rows = actorActivityRows(activity, item);
      if (!rows.length) return [];
      const label = record(activity).name;
      const prefix = typeof label === 'string' && label.trim() ? label : '活动 ' + (position + 1);
      return [prefix === name ? rows.join(' · ') : prefix + ' · ' + rows.join(' · ')];
    });
    const { label: handling, manual: adjudicated } = actorRuleHandling(item);
    abilities.push({name, configuration, handling, warnings:actorActivityWarnings(item),
      description:displayText(typeof itemSystem.description==='string'?itemSystem.description:record(itemSystem.description).value),
      section:encounterAbilitySection(record(itemSystem.activation).type,itemSystem.activities), manual:adjudicated});
    if(manual.mode==='gm-manual' && typeof manual.sourceText!=='string')previewIssues.push(`${name}的手工规则原文无法预览。`);
    if(adjudicated){
      manualSourceRules.push({actorKey:actor.key,actorName:actor.name,name,sourceText:typeof manual.sourceText==='string'?manual.sourceText:''});
    }
  }
  return{key:actor.key,name:actor.name,assisted:actor.status==='needs_review',hp,ac,cr,
    biography:displayText(record(details.biography).value),abilities,manualSourceRules,previewIssues};
}

function message(error:unknown):string{return error instanceof Error?error.message:String(error);}
const emptyFieldLabels: Record<string, string> = {
  saves:'豁免', skills:'技能', defenses:'防御', 'defenses/resistances':'伤害抗性', 'defenses/immunities':'伤害免疫',
  'defenses/vulnerabilities':'伤害易伤', 'defenses/conditionImmunities':'状态免疫', senses:'感官', languages:'语言',
  'languages/values':'语言列表', traits:'特性', actions:'动作', bonusActions:'附赠动作', reactions:'反应', legendaryActions:'传奇动作',
};
function visibleEncounterFindings(findings:readonly string[]):string[]{
  return [...new Set(findings.map(finding => {
    const normalized = /^(.*?)(?:EMPTY_FIELD_NORMALIZED[：:]\s*)(?:\/creature\/([^：:]+)[：:]\s*)?(.+)$/u.exec(finding);
    if (!normalized) return finding.replace(/^[A-Z][A-Z0-9_]+[：:]\s*/u,'');
    const [, actor, field, message] = normalized;
    return field ? `${actor}${emptyFieldLabels[field] ?? field} · 提取结果未填写，请核对原文。` : actor! + message!;
  }))];
}
function connectionOptionsHash(options:BrowserAiProviderOptions):string{
  return hashSource(JSON.stringify({apiKey:options.apiKey,baseUrl:options.baseUrl,providerId:options.providerId,
    model:options.model,reviewModel:options.reviewModel,protocol:options.protocol,authScheme:options.authScheme,
    region:options.region,reasoning:options.reasoning,reasoningEffort:options.reasoningEffort,
    structuredOutput:options.structuredOutput,autoCorrect:options.autoCorrect===true,timeoutMs:options.timeoutMs,repairTimeoutMs:options.repairTimeoutMs,
    encounterRetryBudgetMs:options.encounterRetryBudgetMs,
    waitCycleMs:options.waitPolicy?.cycleMs,waitCyclesBeforeDecision:options.waitPolicy?.cyclesBeforeDecision}));
}
function sessionSettingsHash():string{
  const settings=readForgeSessionSettings();
  return hashSource(JSON.stringify({apiKey:settings.apiKey,endpoint:settings.endpoint,providerId:settings.providerId,
    model:settings.model,reviewModel:settings.reviewModel,protocol:settings.protocol,authScheme:settings.authScheme,
    region:settings.region,reasoning:settings.reasoning,structuredOutput:settings.structuredOutput,autoCorrect:settings.autoCorrect}));
}
function encounterRetryLabel(stage:string):string{
  return ({discover:'识别生物',extract:'提取规则',review:'来源审核',repair:'修正草稿',
    'automation-generate':'固定能力提取','automation-review':'自动化简要复核'} as Record<string,string>)[stage]??'当前阶段';
}
// Core 14.368 promotes document-level hyperlinks to new tabs, including downloads.
function preserveNativeDownload(event:Event):void{event.stopPropagation();}
function displayText(value:unknown):string{
  if(typeof value!=='string')return '';
  // Decode once after removing generated markup. Authored escaped tags remain
  // visible text and are escaped by Handlebars, never interpreted as HTML.
  const entities:Record<string,string>={nbsp:' ',amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
  return value.replace(/<\/(?:p|li|div|aside|h[1-6])>|<br\s*\/?\s*>/giu,'\n').replace(/<[^>]*>/gu,'')
    .replace(/&(?:nbsp|amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/giu,entity=>{
      const key=entity.slice(1,-1).toLowerCase();if(entities[key]!==undefined)return entities[key];
      const code=key.startsWith('#x')?Number.parseInt(key.slice(2),16):Number.parseInt(key.slice(1),10);
      return [34,38,39,60,62,160].includes(code)?String.fromCodePoint(code):entity;
    }).trim();
}
function download(name:string,content:string|Uint8Array,type:string){
  const url=URL.createObjectURL(new Blob([content as any],{type}));const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
