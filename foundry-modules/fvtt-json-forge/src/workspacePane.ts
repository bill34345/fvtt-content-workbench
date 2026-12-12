/** Application-owned panes reuse the existing workflows without registering child windows. */
export interface ForgePaneBinding {
  active(): boolean;
  changed(): void;
  saveStandardSource?(source: string, name: string): Promise<void>;
}

export interface ForgePaneState {
  stage: 'input' | 'review' | 'created';
  locked: boolean;
}

export interface ForgeWorkspacePane {
  mount(root: HTMLElement): void;
  suspend(): boolean;
  dispose(): Promise<unknown>;
  workspaceState(): ForgePaneState;
  _prepareContext(): Promise<Record<string, unknown>>;
}

export async function confirmDiscardDraft(foundry: any, label: '标准生物资料' | '标准物品资料' | '生物蓝图', action: '清空' | '载入文件', report: (error: string) => void): Promise<boolean> {
  const dialog = foundry?.applications?.api?.DialogV2;
  if (!dialog?.confirm) {
    report('无法确认替换，已保留未保存的' + label + '。');
    return false;
  }
  try {
    return await dialog.confirm({ window: { title: action + '？' }, modal: true,
      content: '<p>' + action + '会丢失未保存的' + label + '。如需保留，请先保存到资料库。</p>' }) === true;
  } catch { return false; }
}

/** A local controller base, never a Foundry Application or a prototype override. */
export function createForgePaneBase() {
  return class ForgePaneController {
    private paneRoot?: HTMLElement;
    get element(): HTMLElement | undefined { return this.paneRoot; }
    mount(root: HTMLElement): void {
      this.paneRoot = root;
      (this as any)._onRender({}, {});
    }
    suspend(): boolean { return (this as any).invalidateWorkspaceCandidate(); }
    async dispose(): Promise<unknown> { return (this as any).close(); }
    async close(_options?: unknown): Promise<this> { this.paneRoot = undefined; return this; }
  };
}
