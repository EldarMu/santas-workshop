/**
 * Icon-led Victorian screen-space inspectors, Start Menu, Quick Guide,
 * Hall of Fame & Awards, and Christmas Morning Ending Modal.
 * 100% localized across all 9 languages with strict Cozy Workshop vs Real ML Terms separation.
 */
import { LANGUAGES, fmtNum, getLanguage, t, tm, type LocaleCode } from '../i18n';
import * as awardsMod from '../sim/awards';
import * as glossary from '../sim/glossary';
import * as lbMod from '../sim/leaderboard';
import { DIFFICULTIES, SITES, type NorthPoleSeason, type SiteStats } from '../sim/season';
import { C, groupWeightWorkspace, populated, type Simulation } from '../sim/simulation';
import type { DifficultyKey, HardwareKey, ModelKey, PrecisionKey, SiteKey } from '../sim/types';

export type PanelKind =
  | 'start'
  | 'guide'
  | 'ending'
  | 'leaderboard'
  | 'press'
  | 'tile'
  | 'build'
  | 'research'
  | 'assign'
  | 'master'
  | 'router'
  | 'cutter'
  | 'charts'
  | 'season'
  | 'order'
  | 'wrapping';

export interface UIHost {
  season: NorthPoleSeason;
  activeSite: SiteKey | 'santa' | 'village';
  selectedDifficulty: DifficultyKey;
  hasSavedCampaign(): boolean;
  isInGame(): boolean;
  workshopName(): string;
  setWorkshopName(name: string): void;
  setDifficulty(diff: DifficultyKey): void;
  setLanguage(code: LocaleCode): void;
  isTouchMode(): boolean;
  focusRoom(roomIdx: number, siteKey?: SiteKey): void;
  startFreshCampaign(startRunning: boolean, showGuide?: boolean): void;
  resumeSavedCampaign(): void;
  continueSandbox(): void;
  setSpeed(speed: number): void;
  getSpeed(): number;
  getAudioState(): { track: string; muted: boolean; volume: number; percent: number };
  toggleMute(): void;
  setMusicVolume(v: number): void;
  visitSite(key: SiteKey | 'santa'): void;
  transact(kind: string, data?: Record<string, any>): boolean;
  saveCampaign(quiet?: boolean): void;
  loadCampaign(): void;
  exportSaveJson(): void;
  triggerImportSaveJson(): void;
  playClick(): void;
  tell(msg: string): void;
  onGlossaryChanged(): void;
}

const EXPERT_COLORS = ['#d5ab5f', '#2f9658', '#c88052', '#ad4e43'];

const RESEARCH_ICONS: Record<string, string> = {
  tray: 'research_tray',
  continuous: 'research_continuous',
  paging: 'research_paging',
  prefix: 'research_prefix',
  packing: 'research_packing',
  chunking: 'research_chunking',
  compact: 'research_compact',
  tensor: 'research_tensor',
  least: 'research_least',
  affinity: 'research_affinity',
  pd: 'research_pd',
  experts: 'research_experts',
  redundant: 'research_redundant',
};

const MODEL_ICONS: Record<ModelKey, string> = {
  small: 'model_small',
  medium: 'model_medium',
  large: 'model_large',
};

const HW_ICONS: Record<HardwareKey, string> = {
  A100: 'hw_A100',
  H100: 'hw_H100',
  H200: 'hw_H200',
  B200: 'hw_B200',
};

const TOPO_ICONS: Record<string, string> = {
  replicas: 'topo_replicas',
  tensor: 'topo_tensor',
  pd: 'topo_pd',
  moe_sat: 'topo_moe',
  moe_dual: 'topo_moe',
};

const SITE_COLORS: Record<SiteKey, string> = {
  player: '#ad4e43',
  vixen: '#c88052',
  snowglobe: '#6b96a3',
};

function esc(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function nl2br(s: string): string {
  return esc(s).replace(/\n/g, '<br/>');
}

function iconHtml(name: string, cls = ''): string {
  return `<img src="./assets/icons/${name}.png" alt="" class="${cls}" />`;
}

function expertNames(): string[] {
  return [t('symbols.star'), t('symbols.fir'), t('symbols.bell'), t('symbols.heart')];
}

function statBarHtml(label: string, value: number, maximum: number, color: string, suffix = ''): string {
  const frac = Math.max(0, Math.min(1, value / Math.max(1e-6, maximum))) * 100;
  return `
    <div class="stat-bar-wrap">
      <div class="stat-bar-head">
        <span>${esc(label)}</span>
        <b>${esc(String(value))}${esc(suffix)}</b>
      </div>
      <div class="stat-bar-track">
        <div class="stat-bar-fill" style="width:${frac.toFixed(1)}%;background:${color}"></div>
      </div>
    </div>`;
}

function localizePageKind(kind: string, tech: boolean): string {
  const cozyKey = `tile.kind${kind}`;
  const techKey = `tile.kind${kind}Tech`;
  const val = tm(tech, cozyKey, techKey);
  return val === cozyKey || val === techKey ? kind.replace(/_/g, ' ') : val;
}

function localizeOrderPhase(phase: string, tech: boolean): string {
  const cozyKey = `order.phase${phase}`;
  const techKey = `order.phase${phase}Tech`;
  const val = tm(tech, cozyKey, techKey);
  return val === cozyKey || val === techKey ? phase.replace(/_/g, ' ') : val;
}

export class WorkshopUI {
  kind: PanelKind | null = null;
  data: any = null;
  siteKey: SiteKey = 'player';
  readOnly = false;

  // Deployment selection state (mirrors WorkshopApp.selected_*)
  selectedRooms = new Set<number>([0]);
  selectedModel: ModelKey = 'small';
  selectedPrecision: PrecisionKey = 'compact';
  selectedMode: 'replicas' | 'tensor' | 'pd' | 'moe_sat' | 'moe_dual' = 'replicas';
  selectedPrefillCount: number | null = null;
  selectedExtraExperts: number[] = [];

  private showFineTuning = false;
  private showSlotGrid = false;
  private confirmUninstallGpu: number | null = null;
  private lbDiff: DifficultyKey | 'all' = 'all';
  private lbSort: 'score' | 'first_toy' | 'between_toys' = 'score';
  private lbReturn: 'start' | 'ending' | null = null;
  private guideReturn: 'start' | null = null;

  private host: UIHost;
  private inspectorEl: HTMLElement;
  private modalBackdrop: HTMLElement;
  private modalBox: HTMLElement;
  private lastRefresh = 0;
  private pointerDownInInspector = false;
  private isPeriodicRefresh = false;
  private lastPanelHtmlSig = '';

  constructor(host: UIHost) {
    this.host = host;
    this.inspectorEl = document.getElementById('inspector-panel')!;
    this.modalBackdrop = document.getElementById('modal-backdrop')!;
    this.modalBox = document.getElementById('modal-box')!;
    this.inspectorEl.addEventListener('pointerdown', () => {
      this.pointerDownInInspector = true;
    });
    const clearDown = () => {
      this.pointerDownInInspector = false;
    };
    window.addEventListener('pointerup', clearDown);
    window.addEventListener('pointercancel', clearDown);
    this.modalBackdrop.addEventListener('click', (e) => {
      if (e.target === this.modalBackdrop && this.kind !== 'start') {
        this.host.playClick();
        this.close();
      }
    });
  }

  get sim(): Simulation {
    return this.host.season.factories[this.siteKey];
  }

  isModal(): boolean {
    return this.kind === 'start' || this.kind === 'guide' || this.kind === 'ending' || this.kind === 'leaderboard';
  }

  isOpen(): boolean {
    return this.kind !== null;
  }

  open(kind: PanelKind, data: any = null, siteKey: SiteKey = 'player'): void {
    this.kind = kind;
    this.data = data;
    this.siteKey = siteKey;
    this.readOnly = siteKey !== 'player';
    this.confirmUninstallGpu = null;
    this.lastPanelHtmlSig = '';
    if (kind === 'guide' && data === 'start') this.guideReturn = 'start';
    else if (kind === 'guide') this.guideReturn = null;
    if (kind === 'assign') {
      const owned = this.sim.gpus.filter((g) => g.status !== 'EMPTY').map((g) => g.id);
      const valid = Array.from(this.selectedRooms).filter((r) => owned.includes(r));
      this.selectedRooms = new Set(valid);
      if (this.selectedRooms.size === 0 && owned.length === 1) {
        this.selectedRooms.add(owned[0]);
        this.syncAssignFromRoom(owned[0]);
      } else if (this.selectedRooms.size > 0) {
        this.syncAssignFromRoom(valid[0]);
      }
    }
    this.render();
  }

  close(): void {
    if (this.kind === 'guide' && this.guideReturn === 'start') {
      this.guideReturn = null;
      this.open('start');
      return;
    }
    if (this.kind === 'leaderboard' && this.lbReturn) {
      const ret = this.lbReturn;
      this.lbReturn = null;
      this.open(ret);
      return;
    }
    this.kind = null;
    this.data = null;
    this.confirmUninstallGpu = null;
    this.lastPanelHtmlSig = '';
    this.inspectorEl.classList.add('hidden');
    this.modalBackdrop.classList.add('hidden');
    document.documentElement.classList.remove('inspector-open');
  }

  update(nowSec: number): void {
    if (!this.kind || this.isModal()) return;
    if (this.pointerDownInInspector) return;
    if (nowSec - this.lastRefresh < 0.65) return;
    this.lastRefresh = nowSec;
    if (this.kind === 'assign') return;
    this.isPeriodicRefresh = true;
    try {
      this.render(true);
    } finally {
      this.isPeriodicRefresh = false;
    }
  }

  render(preserveScroll = false): void {
    if (!this.kind) return;
    if (this.isModal()) {
      this.inspectorEl.classList.add('hidden');
      this.modalBackdrop.classList.remove('hidden');
      document.documentElement.classList.remove('inspector-open');
      if (this.kind === 'start') this.renderStartModal();
      else if (this.kind === 'guide') this.renderGuideModal();
      else if (this.kind === 'ending') this.renderEndingModal();
      else if (this.kind === 'leaderboard') this.renderLeaderboardModal();
      return;
    }

    this.modalBackdrop.classList.add('hidden');
    this.inspectorEl.classList.remove('hidden');
    document.documentElement.classList.add('inspector-open');
    const prevScroll = preserveScroll ? this.inspectorEl.querySelector('.insp-body')?.scrollTop ?? 0 : 0;

    if (this.readOnly && ['build', 'research', 'assign', 'master', 'router', 'cutter'].includes(this.kind)) {
      this.renderReferencePanel();
    } else if (this.kind === 'press') this.renderPressPanel();
    else if (this.kind === 'tile') this.renderTilePanel();
    else if (this.kind === 'build') this.renderBuildPanel();
    else if (this.kind === 'research') this.renderResearchPanel();
    else if (this.kind === 'assign') this.renderAssignPanel();
    else if (this.kind === 'master') this.renderMasterPanel();
    else if (this.kind === 'router') this.renderRouterPanel();
    else if (this.kind === 'cutter') this.renderCutterPanel();
    else if (this.kind === 'charts') this.renderChartsPanel();
    else if (this.kind === 'season') this.renderSeasonPanel();
    else if (this.kind === 'order') this.renderOrderPanel();
    else if (this.kind === 'wrapping') this.renderWrappingPanel();

    if (preserveScroll) {
      const body = this.inspectorEl.querySelector('.insp-body');
      if (body) body.scrollTop = prevScroll;
    }
  }

  private setInspector(title: string, icon: string, bodyHtml: string, footerHtml = ''): HTMLElement {
    this.inspectorEl.innerHTML = `
      <div class="insp-header">
        <div class="insp-title-wrap">
          ${iconHtml(icon)}
          <div class="insp-title">${esc(title)}</div>
        </div>
        <button class="insp-close" id="insp-close-btn" title="${esc(t('panels.closeTooltip'))}">×</button>
      </div>
      <div class="insp-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="insp-footer">${footerHtml}</div>` : ''}
    `;
    this.inspectorEl.querySelector('#insp-close-btn')!.addEventListener('click', () => {
      this.host.playClick();
      this.close();
    });
    return this.inspectorEl;
  }

  // =========================================================================
  // MODALS
  // =========================================================================

  private renderStartModal(): void {
    const tech = glossary.isTechnical();
    const curLang = getLanguage();
    const inGame = this.host.isInGame();
    const hasSave = this.host.hasSavedCampaign();
    const diff = this.host.selectedDifficulty;
    const name = this.host.workshopName();
    const audio = this.host.getAudioState();
    const rivalSub = tm(tech, 'start.rivalSub', 'start.rivalSubTech');

    const s = this.host.season.player;
    const gpusN = s.gpus.filter((g) => g.status !== 'EMPTY').length;
    const svDiff = DIFFICULTIES[this.host.season.difficulty]?.name ?? this.host.season.difficulty;
    const saveSub = tm(tech, 'start.continueSub', 'start.continueSubTech', {
      diff: svDiff,
      days: this.host.season.days_left,
      bucks: fmtNum(Math.floor(s.cash / 10000)),
      count: gpusN,
    });

    if (inGame) {
      this.modalBox.style.width = 'min(540px, 94vw)';
      this.modalBox.innerHTML = `
        <div class="modal-hero" style="justify-content:space-between;text-align:left;gap:10px">
          ${iconHtml('hud_trophy')}
          <div style="flex:1;min-width:0">
            <h2 style="color:var(--gold-bright);letter-spacing:0.03em">${esc(name.toUpperCase())}</h2>
            <div class="sub" style="color:var(--cream)">${esc(saveSub)}</div>
          </div>
          <button id="btn-close-x" class="insp-close" title="${esc(t('start.close'))}" aria-label="${esc(t('start.close'))}">×</button>
        </div>
        <div class="modal-body">
          <button id="btn-close-start" class="vbtn sel" style="height:48px;width:100%;font-size:15px;font-weight:700;color:var(--gold-bright)">
            ${esc(t('start.close'))}
          </button>

          <div class="btn-row">
            <button id="btn-save-now" class="vbtn sel" style="height:42px;font-size:13.5px">${esc(t('start.saveNow'))}</button>
            <button id="btn-open-guide" class="vbtn gold-txt" style="height:42px;font-size:13.5px">${esc(t('start.quickGuide'))}</button>
            <button id="btn-open-lb" class="vbtn gold-txt" style="height:42px;font-size:13.5px">${esc(t('start.hallOfFame'))}</button>
          </div>

          <div class="card">
            <div class="card-row" style="gap:10px;flex-wrap:wrap">
              <span style="font-size:12.5px;color:var(--cream);font-weight:600">${esc(t('start.musicLabel', { track: audio.track }))}</span>
              <div style="display:flex;align-items:center;gap:8px">
                <button id="btn-start-mute" class="vbtn" style="height:28px;padding:0 8px">${audio.muted ? '🔇' : '🔊'}</button>
                <input id="inp-start-vol" type="range" min="0" max="50" value="${audio.muted ? 0 : Math.round(audio.volume * 100)}" style="width:110px;accent-color:var(--gold)" />
                <span id="lbl-start-vol" style="font-size:12px;color:${audio.muted ? '#9cb3a3' : 'var(--gold-bright)'};min-width:44px;text-align:right">${audio.muted ? esc(t('start.muted')) : `${audio.percent}${t('units.pct')}`}</span>
              </div>
            </div>
          </div>

          <div class="card pause-secondary">
            <div class="card-row" style="gap:8px">
              <span class="section-label" style="margin:0;white-space:nowrap">${esc(t('start.languageLabel'))}</span>
              <select id="sel-pause-lang" class="vbtn lang-select" style="flex:1" aria-label="${esc(t('start.languageLabel'))}">
                ${LANGUAGES.map(
                  (l) => `<option value="${l.code}" ${curLang === l.code ? 'selected' : ''}>${esc(l.nativeName)}</option>`,
                ).join('')}
              </select>
            </div>
            <div class="card-row" style="gap:8px">
              <span class="section-label" style="margin:0;white-space:nowrap">${esc(t('start.workshopNameLabel'))}</span>
              <input id="inp-workshop-name" class="text-input" maxlength="24" value="${esc(name)}" placeholder="${esc(t('start.workshopPlaceholder'))}" style="flex:1;padding:6px 10px" />
              <button id="btn-apply-name" class="vbtn gold-txt">${esc(t('start.apply'))}</button>
            </div>
            <div class="btn-row">
              <button id="btn-export-save" class="vbtn" style="height:30px;font-size:11.5px">${esc(t('start.exportSave'))}</button>
              <button id="btn-import-save" class="vbtn" style="height:30px;font-size:11.5px">${esc(t('start.importSave'))}</button>
            </div>
          </div>

          <details class="pause-danger">
            <summary class="pause-danger-summary">${esc(t('start.startFresh', { diff: DIFFICULTIES[diff].name.toUpperCase() }))}</summary>
            <div class="pause-danger-body">
              <div class="card-row" style="gap:8px">
                <span class="section-label" style="margin:0;white-space:nowrap">${esc(t('start.difficultyLabel'))}</span>
                <div class="btn-row" style="flex:1">
                  ${(['easy', 'medium', 'hard'] as DifficultyKey[])
                    .map(
                      (d) =>
                        `<button class="vbtn ${diff === d ? 'sel' : ''}" data-diff="${d}">${esc(DIFFICULTIES[d].name)}</button>`,
                    )
                    .join('')}
                </div>
              </div>
              <button id="btn-new-run" class="vbtn red-btn" style="height:auto;min-height:48px;width:100%;justify-content:flex-start;padding:8px 14px;gap:12px">
                ${iconHtml('hw_A100')}
                <div style="text-align:left">
                  <div style="font-size:13.5px;font-weight:700;color:var(--cream)">${esc(t('start.startFresh', { diff: DIFFICULTIES[diff].name.toUpperCase() }))}</div>
                  <div style="font-size:11px;color:var(--gold-bright);font-weight:400">${esc(DIFFICULTIES[diff].desc)}</div>
                </div>
              </button>
            </div>
          </details>
        </div>
      `;
    } else {
      this.modalBox.style.width = 'min(660px, 94vw)';
      this.modalBox.innerHTML = `
        <div class="modal-hero" style="justify-content:space-between;text-align:center">
          ${iconHtml('hud_trophy')}
          <div style="flex:1">
            <h2 style="color:var(--gold-bright);letter-spacing:0.04em">${esc(t('meta.gameTitle').toUpperCase())}</h2>
            <div class="sub" style="color:var(--cream)">${esc(t('meta.gameSubtitle').toUpperCase())}</div>
          </div>
          ${iconHtml('topo_moe')}
        </div>
        <div class="modal-body">
          <div class="card-desc" style="text-align:center;color:#d0e0cf;font-size:13px">${esc(rivalSub)}</div>

          ${
            hasSave
              ? `<button id="btn-resume" class="vbtn sel" style="height:56px;width:100%;justify-content:flex-start;padding:0 16px;gap:14px">
                  ${iconHtml('hud_calendar')}
                  <div style="text-align:left">
                    <div style="font-size:14.5px;font-weight:700;color:var(--gold-bright)">${esc(t('start.continueTitle'))}</div>
                    <div style="font-size:11.5px;color:var(--cream);font-weight:400">${esc(saveSub)}</div>
                  </div>
                </button>`
              : ''
          }

          <div class="card">
            <div class="card-row" style="gap:8px">
              <span class="section-label" style="margin:0;white-space:nowrap">${esc(t('start.difficultyLabel'))}</span>
              <div class="btn-row" style="flex:1">
                ${(['easy', 'medium', 'hard'] as DifficultyKey[])
                  .map(
                    (d) =>
                      `<button class="vbtn ${diff === d ? 'sel' : ''}" data-diff="${d}">${esc(DIFFICULTIES[d].name)}</button>`,
                  )
                  .join('')}
              </div>
            </div>
          </div>

          <button id="btn-new-run" class="vbtn ${hasSave ? 'red-btn' : 'sel'}" style="height:auto;min-height:56px;width:100%;justify-content:flex-start;padding:8px 16px;gap:14px">
            ${iconHtml('hw_A100')}
            <div style="text-align:left">
              <div style="font-size:14px;font-weight:700;color:${hasSave ? 'var(--cream)' : 'var(--gold-bright)'}">${esc(t('start.startFresh', { diff: DIFFICULTIES[diff].name.toUpperCase() }))}</div>
              <div style="font-size:11.5px;color:${hasSave ? 'var(--gold-bright)' : 'var(--cream)'};font-weight:400">${esc(DIFFICULTIES[diff].desc)}</div>
            </div>
          </button>

          <div class="btn-row">
            <button id="btn-open-guide" class="vbtn gold-txt">${esc(hasSave ? t('start.quickGuide') : t('start.howToPlay'))}</button>
            <button id="btn-open-lb" class="vbtn gold-txt">${esc(hasSave ? t('start.hallOfFame') : t('start.hallOfFameAwards'))}</button>
          </div>

          <div class="card">
            <div class="card-row" style="gap:8px;align-items:flex-start;flex-wrap:wrap">
              <span class="section-label" style="margin:4px 0 0;white-space:nowrap">${esc(t('start.languageLabel'))}</span>
              <div class="lang-pills">
                ${LANGUAGES.map(
                  (l) =>
                    `<button class="vbtn lang-pill ${curLang === l.code ? 'sel' : ''}" data-lang="${l.code}">${esc(l.nativeName)}</button>`,
                ).join('')}
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-row" style="gap:8px">
              <span class="section-label" style="margin:0;white-space:nowrap">${esc(t('start.workshopNameLabel'))}</span>
              <input id="inp-workshop-name" class="text-input" maxlength="24" value="${esc(name)}" placeholder="${esc(t('start.workshopPlaceholder'))}" style="flex:1;padding:6px 10px" />
              <button id="btn-apply-name" class="vbtn gold-txt">${esc(t('start.apply'))}</button>
            </div>
          </div>

          <div class="card">
            <div class="card-row" style="gap:10px;flex-wrap:wrap">
              <span style="font-size:12.5px;color:var(--cream);font-weight:600">${esc(t('start.musicLabel', { track: audio.track }))}</span>
              <div style="display:flex;align-items:center;gap:8px">
                <button id="btn-start-mute" class="vbtn" style="height:28px;padding:0 8px">${audio.muted ? '🔇' : '🔊'}</button>
                <input id="inp-start-vol" type="range" min="0" max="50" value="${audio.muted ? 0 : Math.round(audio.volume * 100)}" style="width:110px;accent-color:var(--gold)" />
                <span id="lbl-start-vol" style="font-size:12px;color:${audio.muted ? '#9cb3a3' : 'var(--gold-bright)'};min-width:44px;text-align:right">${audio.muted ? esc(t('start.muted')) : `${audio.percent}${t('units.pct')}`}</span>
              </div>
            </div>
          </div>

          <div class="btn-row">
            <button id="btn-export-save" class="vbtn" style="height:28px;font-size:11.5px">${esc(t('start.exportSave'))}</button>
            <button id="btn-import-save" class="vbtn" style="height:28px;font-size:11.5px">${esc(t('start.importSave'))}</button>
          </div>
        </div>
      `;
    }

    const nameInp = this.modalBox.querySelector('#inp-workshop-name') as HTMLInputElement;
    const commitName = () => this.host.setWorkshopName(nameInp.value);
    nameInp.addEventListener('change', commitName);
    this.modalBox.querySelector('#btn-apply-name')!.addEventListener('click', () => {
      this.host.playClick();
      commitName();
      this.host.tell(t('notices.workshopNamed', { name: this.host.workshopName() }));
    });

    this.modalBox.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.host.playClick();
        commitName();
        this.host.setLanguage(btn.dataset.lang as LocaleCode);
      });
    });
    this.modalBox.querySelector('#sel-pause-lang')?.addEventListener('change', (e) => {
      this.host.playClick();
      commitName();
      this.host.setLanguage((e.target as HTMLSelectElement).value as LocaleCode);
    });

    this.modalBox.querySelectorAll<HTMLButtonElement>('[data-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.host.playClick();
        commitName();
        this.host.setDifficulty(btn.dataset.diff as DifficultyKey);
        this.renderStartModal();
        const det = this.modalBox.querySelector('details.pause-danger') as HTMLDetailsElement | null;
        if (det) det.open = true;
      });
    });

    this.modalBox.querySelector('#btn-resume')?.addEventListener('click', () => {
      this.host.playClick();
      commitName();
      this.host.resumeSavedCampaign();
    });
    this.modalBox.querySelector('#btn-new-run')!.addEventListener('click', () => {
      this.host.playClick();
      commitName();
      this.host.startFreshCampaign(true, true);
    });
    this.modalBox.querySelector('#btn-start-mute')!.addEventListener('click', () => {
      this.host.toggleMute();
      this.renderStartModal();
    });
    const volInp = this.modalBox.querySelector('#inp-start-vol') as HTMLInputElement;
    volInp.addEventListener('input', () => {
      this.host.setMusicVolume(Number(volInp.value) / 100);
      const st = this.host.getAudioState();
      const lbl = this.modalBox.querySelector('#lbl-start-vol');
      if (lbl) lbl.textContent = st.muted ? t('start.muted') : `${st.percent}${t('units.pct')}`;
    });
    this.modalBox.querySelector('#btn-open-guide')!.addEventListener('click', () => {
      this.host.playClick();
      commitName();
      this.open('guide', 'start');
    });
    this.modalBox.querySelector('#btn-save-now')?.addEventListener('click', () => {
      this.host.playClick();
      commitName();
      this.host.saveCampaign();
    });
    this.modalBox.querySelector('#btn-open-lb')!.addEventListener('click', () => {
      this.host.playClick();
      commitName();
      this.lbReturn = 'start';
      this.open('leaderboard');
    });
    const closePause = () => {
      this.host.playClick();
      commitName();
      this.close();
    };
    this.modalBox.querySelector('#btn-close-start')?.addEventListener('click', closePause);
    this.modalBox.querySelector('#btn-close-x')?.addEventListener('click', closePause);
    this.modalBox.querySelector('#btn-export-save')!.addEventListener('click', () => {
      this.host.playClick();
      this.host.exportSaveJson();
    });
    this.modalBox.querySelector('#btn-import-save')!.addEventListener('click', () => {
      this.host.playClick();
      this.host.triggerImportSaveJson();
    });
  }

  private renderGuideModal(): void {
    const techOn = glossary.isTechnical();
    const curLang = getLanguage();
    const fromMenu = this.guideReturn === 'start';

    const steps: Array<[string, string, string]> = [
      ['hud_coin', t('guide.step1Title'), t('guide.step1Desc')],
      ['hw_A100', t('guide.step2Title'), t('guide.step2Desc')],
      ['research_tray', t('guide.step3Title'), t('guide.step3Desc')],
      ['topo_moe', t('guide.step4Title'), t('guide.step4Desc')],
    ];

    this.modalBox.style.width = 'min(740px, 94vw)';
    this.modalBox.innerHTML = `
      <div class="modal-hero" style="justify-content:space-between;text-align:center">
        ${iconHtml('hud_calendar')}
        <div style="flex:1">
          <h2 style="color:var(--gold-bright)">${esc(t('guide.title'))}</h2>
          <div class="sub" style="color:var(--cream)">${esc(t('guide.subtitle'))}</div>
        </div>
        ${iconHtml('hud_trophy')}
      </div>
      <div class="modal-body">
        ${steps
          .map(
            ([ic, title, desc]) => `
          <div class="card" style="flex-direction:row;align-items:center;gap:14px">
            <img src="./assets/icons/${ic}.png" alt="" style="width:42px;height:42px;object-fit:contain;flex-shrink:0" />
            <div>
              <div class="card-head" style="color:var(--gold-bright);font-size:13px">${esc(title)}</div>
              <div class="card-desc" style="color:var(--cream);margin-top:3px">${esc(desc)}</div>
            </div>
          </div>`,
          )
          .join('')}

        <div class="card" style="background:rgba(17,44,39,0.92)">
          <div class="section-label" style="margin:0 0 4px">${esc(t('guide.controlsHeading'))}</div>
          <div class="card-desc" style="color:var(--cream);line-height:1.55">
            ${esc(this.host.isTouchMode() ? t('guide.controlsTouchCamera') : t('guide.controlsCamera'))}<br/>
            ${esc(this.host.isTouchMode() ? t('guide.controlsTouchWorkshop') : t('guide.controlsWorkshop'))}
          </div>
        </div>

        <div class="card-row" style="margin-top:4px;gap:10px;flex-wrap:wrap">
          <button id="btn-guide-go" class="vbtn ${fromMenu ? '' : 'sel'}" style="flex:1;height:42px;font-size:13.5px;min-width:200px">
            ${esc(fromMenu ? t('guide.backToMenu') : t('guide.openWorkshop'))}
          </button>
          <select id="sel-guide-lang" class="vbtn lang-select" aria-label="${esc(t('start.languageLabel'))}">
            ${LANGUAGES.map(
              (l) => `<option value="${l.code}" ${curLang === l.code ? 'selected' : ''}>${esc(l.nativeName)}</option>`,
            ).join('')}
          </select>
          <button id="btn-toggle-tech" class="vbtn ${techOn ? 'sel' : ''}" style="height:34px;font-size:11.5px;color:${techOn ? 'var(--gold-bright)' : '#9cb3a3'}">
            ${esc(techOn ? t('guide.realTermsOn') : t('guide.realTermsOff'))}
          </button>
        </div>
      </div>
    `;

    this.modalBox.querySelector('#btn-guide-go')!.addEventListener('click', () => {
      this.host.playClick();
      if (fromMenu) {
        this.guideReturn = null;
        this.open('start');
      } else {
        this.close();
        if (this.host.getSpeed() === 0 && !this.host.season.finished) {
          this.host.setSpeed(1);
        }
      }
    });
    this.modalBox.querySelector('#sel-guide-lang')!.addEventListener('change', (e) => {
      this.host.playClick();
      this.host.setLanguage((e.target as HTMLSelectElement).value as LocaleCode);
    });
    this.modalBox.querySelector('#btn-toggle-tech')!.addEventListener('click', () => {
      this.host.playClick();
      glossary.toggleTechnical();
      this.host.onGlossaryChanged();
      this.renderGuideModal();
    });
  }

  private renderEndingModal(): void {
    const season = this.host.season;
    const tech = glossary.isTechnical();
    const keys: SiteKey[] = ['player', 'vixen', 'snowglobe'];
    const stats = {
      player: season.officialStats('player'),
      vixen: season.officialStats('vixen'),
      snowglobe: season.officialStats('snowglobe'),
    };
    const ranked = keys.slice().sort((a, b) => stats[b].score - stats[a].score);
    const place = ranked.indexOf('player') + 1;
    const diffLbl = (DIFFICULTIES[season.difficulty]?.name ?? season.difficulty).toUpperCase();
    const placeTitle = t(`ending.place${place}`, { diff: diffLbl });

    let playerTopo = glossary.label('replicas');
    const colHtml = ranked
      .map((key, idx) => {
        const st = stats[key];
        const sim = season.factories[key];
        const isPlayer = key === 'player';
        const sname = isPlayer ? this.host.workshopName() : SITES[key].name;
        const roles = new Set(Object.values(sim.groups).map((g) => g.role));
        let topoIcon = 'topo_replicas';
        let topoTxt = glossary.label('replicas');
        if (Array.from(roles).some((r) => r.startsWith('moe_'))) {
          topoIcon = 'topo_moe';
          topoTxt = glossary.label('moe');
        } else if (roles.has('prefill')) {
          topoIcon = 'topo_pd';
          topoTxt = glossary.label('pd');
        } else if (Object.values(sim.groups).some((g) => g.members.length > 1)) {
          topoIcon = 'topo_tensor';
          topoTxt = glossary.label('tensor');
        }
        if (isPlayer) playerTopo = topoTxt;

        const gpusN = sim.gpus.filter((g) => g.status !== 'EMPTY').length;
        const secUnit = t('units.sec');
        const srvTtft = st.serve_first_p95 !== null ? `${st.serve_first_p95.toFixed(1)}${secUnit}` : '—';
        const gap95 = st.gap_p95 !== null ? `${st.gap_p95.toFixed(2)}${secUnit}` : '—';
        const sat = `${(st.season_satisfaction ?? st.satisfaction ?? 100).toFixed(0)}${t('units.pct')}`;
        const can = sim.metrics.rollouts_canary_caught ?? 0;
        const exSum = (sim.metrics.expert_activations ?? [0, 0, 0, 0]).reduce((a, b) => a + b, 0);
        const badge = isPlayer
          ? `<div style="font-size:11px;color:var(--gold-bright);text-align:center;margin-top:4px">${esc(
              t('ending.canaryCatches', { n: can }) + (exSum ? t('ending.specialistHops', { n: fmtNum(exSum) }) : ''),
            )}</div>`
          : '';

        const rows: Array<[string, string]> = [
          [t('ending.toysDelivered'), fmtNum(st.delivered)],
          [t('ending.completePartial'), `${fmtNum(st.sleds)} / ${fmtNum(st.failed)}`],
          [glossary.label('first_toy'), srvTtft],
          [glossary.label('between_toys'), gap95],
          [glossary.label('satisfied'), sat],
          [tm(tech, 'ending.workshopSetup', 'ending.workshopSetupTech'), `${gpusN}× · ${topoTxt}`],
        ];
        return `
          <div class="card ${isPlayer ? 'selected' : ''}" style="flex:1;min-width:210px;padding:10px">
            <div style="background:${SITE_COLORS[key]};color:var(--cream);font-weight:700;font-size:12px;text-align:center;padding:4px 6px;border-radius:6px">#${idx + 1}  ${esc(sname.toUpperCase())}</div>
            <div style="display:flex;align-items:center;justify-content:center;gap:10px;margin:8px 0 4px">
              <img src="./assets/icons/${topoIcon}.png" alt="" style="width:34px;height:34px;object-fit:contain" />
              <div>
                <div style="font-size:24px;font-weight:700;color:var(--gold-bright);line-height:1">${fmtNum(Math.round(st.score))}</div>
                <div style="font-size:10px;color:#c6d6c8;letter-spacing:0.05em">${esc(t('ending.qualityPoints'))}</div>
              </div>
            </div>
            ${rows
              .map(
                ([k, v]) =>
                  `<div class="card-row" style="font-size:11.5px;border-top:1px solid rgba(213,171,95,0.14);padding-top:3px"><span style="color:#c3d6c4">${esc(k)}</span><b style="color:var(--cream)">${esc(v)}</b></div>`,
              )
              .join('')}
            ${badge}
          </div>`;
      })
      .join('');

    const pSt = stats.player;
    const bestRival = Math.max(stats.vixen.score, stats.snowglobe.score);
    const margin = pSt.score - bestRival;
    const earned = awardsMod.evaluateSeason(season);
    const honorsLine =
      earned.length > 0
        ? t('ending.awardsEarned', {
            list:
              earned
                .slice(0, 4)
                .map((aid) => awardsMod.awardTitle(aid))
                .join('  ·  ') + (earned.length > 4 ? t('ending.awardsMore', { n: earned.length - 4 }) : ''),
          })
        : t('ending.awardsNone');
    const santaNote =
      place === 1
        ? t('ending.santaWin', { layout: playerTopo, delivered: fmtNum(pSt.delivered), margin: fmtNum(Math.round(margin)) })
        : place === 2
          ? t('ending.santaSecond', { layout: playerTopo, delivered: fmtNum(pSt.delivered), margin: fmtNum(Math.round(Math.abs(margin))) })
          : t('ending.santaThird', { layout: playerTopo, delivered: fmtNum(pSt.delivered) });

    this.modalBox.style.width = 'min(820px, 95vw)';
    this.modalBox.innerHTML = `
      <div class="modal-hero" style="justify-content:space-between;text-align:center">
        ${iconHtml('hud_trophy')}
        <div style="flex:1">
          <h2 style="color:var(--gold-bright)">${esc(t('ending.title'))}</h2>
          <div class="sub" style="color:var(--cream)">${esc(placeTitle)}</div>
        </div>
        ${iconHtml('hud_trophy')}
      </div>
      <div class="modal-body">
        <div style="display:flex;gap:10px;flex-wrap:wrap">${colHtml}</div>
        <div class="card">
          <div style="font-size:12px;font-weight:700;color:var(--gold-bright)">${esc(honorsLine)}</div>
          <div class="card-desc" style="color:var(--cream)">${esc(santaNote)}</div>
        </div>
        <div class="btn-row">
          <button id="btn-overtime" class="vbtn sel" style="height:40px">${esc(t('ending.continueSandbox'))}</button>
          <button id="btn-end-lb" class="vbtn gold-txt" style="height:40px">${iconHtml('hud_trophy')} ${esc(t('ending.hallOfFameAwards'))}</button>
          <button id="btn-end-new" class="vbtn red-btn" style="height:40px">${esc(t('ending.newSeason'))}</button>
        </div>
      </div>
    `;

    this.modalBox.querySelector('#btn-overtime')!.addEventListener('click', () => {
      this.host.playClick();
      this.host.continueSandbox();
    });
    this.modalBox.querySelector('#btn-end-lb')!.addEventListener('click', () => {
      this.host.playClick();
      this.lbReturn = 'ending';
      this.open('leaderboard');
    });
    this.modalBox.querySelector('#btn-end-new')!.addEventListener('click', () => {
      this.host.playClick();
      this.host.startFreshCampaign(true, false);
    });
  }

  private renderLeaderboardModal(): void {
    const entries = lbMod.queryBoard(this.lbDiff, this.lbSort);
    const unlocked = new Set(Object.keys(awardsMod.loadTrophyCase()));

    this.modalBox.style.width = 'min(740px, 94vw)';
    this.modalBox.innerHTML = `
      <div class="modal-hero">
        <div>
          <h2>${esc(t('leaderboard.title'))}</h2>
          <div class="sub">${esc(t('leaderboard.subtitle', { unlocked: unlocked.size, total: awardsMod.AWARDS.length }))}</div>
        </div>
        <button id="btn-lb-close" class="vbtn">${esc(this.lbReturn ? t('leaderboard.back') : t('leaderboard.close'))}</button>
      </div>
      <div class="modal-body">
        <div class="btn-row">
          ${(['all', 'easy', 'medium', 'hard'] as const)
            .map(
              (d) =>
                `<button class="vbtn ${this.lbDiff === d ? 'sel' : ''}" data-lb-diff="${d}">${esc(d === 'all' ? t('difficulties.all') : DIFFICULTIES[d].name)}</button>`,
            )
            .join('')}
        </div>
        <div class="btn-row">
          ${([
            ['score', t('leaderboard.sortScore')],
            ['first_toy', t('leaderboard.sortMetric', { metric: glossary.label('first_toy') })],
            ['between_toys', t('leaderboard.sortMetric', { metric: glossary.label('between_toys') })],
          ] as const)
            .map(([k, lbl]) => `<button class="vbtn ${this.lbSort === k ? 'sel' : ''}" data-lb-sort="${k}">${esc(lbl)}</button>`)
            .join('')}
        </div>

        <div class="section-label">${esc(t('leaderboard.localTitle'))}</div>
        ${
          entries.length === 0
            ? `<div class="card"><div class="card-desc">${esc(t('leaderboard.empty'))}</div></div>`
            : entries
                .slice(0, 10)
                .map((e, idx) => {
                  const diffLabel = DIFFICULTIES[e.difficulty]?.name ?? e.difficulty;
                  const archLabel = glossary.archName(e.architecture);
                  return `
              <div class="card">
                <div class="card-row">
                  <div class="card-head">#${idx + 1} · ${esc(e.player_name)} <span class="badge">${esc(diffLabel)}</span></div>
                  <span class="badge ok">${fmtNum(Math.round(e.score))} ${esc(t('units.pts'))}</span>
                </div>
                <div class="card-desc">${esc(
                  t('leaderboard.entryDesc', {
                    delivered: fmtNum(e.delivered),
                    sat: e.season_satisfaction.toFixed(0),
                    arch: archLabel,
                    awards: e.awards.length,
                  }),
                )}</div>
              </div>`;
                })
                .join('')
        }

        <div class="section-label">${esc(t('leaderboard.trophyTitle'))}</div>
        <div class="award-grid">
          ${awardsMod.AWARDS.map((a) => {
            const has = unlocked.has(a.id);
            return `
              <div class="award-card ${has ? '' : 'locked'}">
                ${iconHtml(a.icon)}
                <div>
                  <div class="award-name">${esc(awardsMod.awardTitle(a.id))}</div>
                  <div class="award-hint">${esc(awardsMod.awardHint(a.id))}</div>
                </div>
              </div>`;
          }).join('')}
        </div>
      </div>
    `;

    this.modalBox.querySelector('#btn-lb-close')!.addEventListener('click', () => {
      this.host.playClick();
      this.close();
    });
    this.modalBox.querySelectorAll<HTMLButtonElement>('[data-lb-diff]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        this.lbDiff = b.dataset.lbDiff as any;
        this.renderLeaderboardModal();
      });
    });
    this.modalBox.querySelectorAll<HTMLButtonElement>('[data-lb-sort]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        this.lbSort = b.dataset.lbSort as any;
        this.renderLeaderboardModal();
      });
    });
  }

  // =========================================================================
  // RIGHT-SIDE SCREEN-SPACE INSPECTORS
  // =========================================================================

  private renderReferencePanel(): void {
    const s = this.sim;
    const pd = s.router === 'affinity';
    const tech = glossary.isTechnical();
    const sname = SITES[this.siteKey].name;
    const headTxt = pd ? tm(tech, 'ref.pdHead', 'ref.pdHeadTech') : tm(tech, 'ref.vllmHead', 'ref.vllmHeadTech');
    const bodyTxt = pd ? tm(tech, 'ref.pdBody', 'ref.pdBodyTech') : tm(tech, 'ref.vllmBody', 'ref.vllmBodyTech');
    const html = `
      <div class="section-label">${esc(sname.toUpperCase())}</div>
      <div class="card">
        <div class="card-head" style="color:var(--gold-bright)">${esc(headTxt)}</div>
        <div class="card-desc">${nl2br(bodyTxt)}</div>
      </div>
      <button id="btn-ref-charts" class="vbtn" style="width:100%">${iconHtml('hud_calendar')} ${esc(t('ref.viewCharts'))}</button>
    `;
    const el = this.setInspector(sname.toUpperCase(), 'hud_trophy', html);
    el.querySelector('#btn-ref-charts')!.addEventListener('click', () => {
      this.host.playClick();
      this.open('charts', null, this.siteKey);
    });
  }

  private renderPressPanel(): void {
    const tech = glossary.isTechnical();
    const gpuId = Number(this.data ?? 0);
    const s = this.sim;
    const gpu = s.gpus[gpuId];
    const exNames = expertNames();
    if (!gpu || gpu.status === 'EMPTY') {
      const html = `
        <div class="card-desc">${esc(tm(tech, 'press.emptyRoom', 'press.emptyRoomTech'))}</div>
        <button id="btn-empty-build" class="vbtn sel" style="width:100%">${iconHtml('hw_H100')} ${esc(tm(tech, 'press.buildNew', 'press.buildNewTech'))}</button>`;
      const el = this.setInspector(tm(tech, 'panels.pressTitle', 'panels.pressTitleTech'), 'hw_H100', html);
      el.querySelector('#btn-empty-build')!.addEventListener('click', () => {
        this.host.playClick();
        this.open('build', gpuId, this.siteKey);
      });
      return;
    }

    const g = s.groups[gpu.group];
    const m = s.memory(gpuId);
    const settings = g.settings;
    const T = g.members.length;
    const hw = C.hardware[gpu.hardware];
    const roleTags: Record<string, string> = {
      whole: tm(tech, 'press.roleWhole', 'press.roleWholeTech'),
      prefill: tm(tech, 'press.rolePrefill', 'press.rolePrefillTech'),
      decode: tm(tech, 'press.roleDecode', 'press.roleDecodeTech'),
      moe_main: tm(tech, 'press.roleMoeMain', 'press.roleMoeMainTech'),
      moe_dual: tm(tech, 'press.roleMoeDual', 'press.roleMoeDualTech'),
      moe_expert: tm(tech, 'press.roleMoeExpert', 'press.roleMoeExpertTech'),
    };
    let roleStr = T > 1 ? tm(tech, 'press.roleTp', 'press.roleTpTech', { t: T }) : roleTags[g.role] ?? g.role;
    if (g.experts && g.experts.length > 0) {
      roleStr += ' · ' + g.experts.map((e) => (tech ? `E${e}` : exNames[e])).join('/');
    }
    const precLbl =
      g.precision === 'compact'
        ? tm(tech, 'press.precCompact', 'press.precCompactTech')
        : tm(tech, 'press.precBase', 'press.precBaseTech');
    const statusMap: Record<string, string> = {
      READY: t('press.statusReady'),
      COMPUTING: tm(tech, 'press.statusComputing', 'press.statusComputingTech'),
      INSTALLING: tm(tech, 'press.statusInstalling', 'press.statusInstallingTech'),
      REPAIRING: tm(tech, 'press.statusRepairing', 'press.statusRepairingTech'),
    };
    const statusWord = statusMap[gpu.status] ?? gpu.status;

    const segments: Array<[string, number, string]> = [
      [tm(tech, 'press.segBlueprint', 'press.segBlueprintTech'), m.WEIGHT, '#b88652'],
      [tm(tech, 'press.segExchange', 'press.segExchangeTech'), m.FEATURE_WORKSPACE ?? 0, '#c88052'],
      [tm(tech, 'press.segActive', 'press.segActiveTech'), m.LIVE_KV, '#d65e36'],
      [tm(tech, 'press.segReserved', 'press.segReservedTech'), m.RESERVED_KV, '#e8b638'],
      [tm(tech, 'press.segSaved', 'press.segSavedTech'), m.IDLE_PREFIX, '#2f9658'],
      [tm(tech, 'press.segFree', 'press.segFreeTech'), m.FREE, '#c8c2b0'],
    ];

    const hasTray = g.features.includes('tray');
    const trayReason = hasTray ? null : tm(tech, 'press.needTray', 'press.needTrayTech');
    const contReason = g.features.includes('continuous') ? null : tm(tech, 'press.needCont', 'press.needContTech');
    const pageReason = g.features.includes('paging') ? null : tm(tech, 'press.needPage', 'press.needPageTech');
    const chunkReason = g.features.includes('chunking') ? null : tm(tech, 'press.needChunk', 'press.needChunkTech');
    const nextChunk = settings.mixed_budget === 1 ? 2 : settings.mixed_budget === 2 ? 4 : settings.mixed_budget === 4 ? 8 : 1;

    const upgrades = (Object.entries(C.hardware) as [HardwareKey, (typeof C.hardware)[HardwareKey]][]).filter(
      ([, h]) => h.price - hw.price > 0,
    );

    const modeName =
      settings.mode === 'CONTINUOUS'
        ? tm(tech, 'press.modeContinuous', 'press.modeContinuousTech')
        : tm(tech, 'press.modeStatic', 'press.modeStaticTech');
    const resName =
      settings.reservation === 'ELASTIC'
        ? tm(tech, 'press.slotElastic', 'press.slotElasticTech')
        : tm(tech, 'press.slotBounded', 'press.slotBoundedTech');

    // Quick Room Switcher across all built rooms (1-thumb jump without closing Press Drawer!)
    const builtIds = s.gpus.filter((gp) => gp.status !== 'EMPTY').map((gp) => gp.id);
    const curPos = builtIds.indexOf(gpuId);
    const prevRoomId = builtIds.length > 1 ? builtIds[(curPos - 1 + builtIds.length) % builtIds.length] : null;
    const nextRoomId = builtIds.length > 1 ? builtIds[(curPos + 1) % builtIds.length] : null;

    // Physical Cabinet Slot Grid (exact 8-column map matching the 3D press cabinet!)
    const [W, WS] = groupWeightWorkspace(g.model, g.precision, g.role, T, g.experts ?? [], hw.capacity);
    const slotGlyphs = [
      '<svg class="slot-sym" viewBox="0 0 16 16" aria-hidden="true"><polygon points="8,1 10.2,5.6 15.2,6.2 11.5,9.7 12.5,14.8 8,12.3 3.5,14.8 4.5,9.7 0.8,6.2 5.8,5.6" fill="currentColor"/></svg>',
      '<svg class="slot-sym" viewBox="0 0 16 16" aria-hidden="true"><polygon points="8,1 3,6.8 5.5,6.8 2,11.6 6.5,11.6 6.5,15 9.5,15 9.5,11.6 14,11.6 10.5,6.8 13,6.8" fill="currentColor"/></svg>',
      '<svg class="slot-sym" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5C5.2 1.5 3.6 4.2 3.3 8.5L1.8 11.5V13H14.2V11.5L12.7 8.5C12.4 4.2 10.8 1.5 8 1.5ZM6.5 13.8A1.5 1.5 0 0 0 9.5 13.8Z" fill="currentColor"/></svg>',
      '<svg class="slot-sym" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 14.3L6.9 13.3C3.1 9.8 1 7.9 1 5.4C1 3.4 2.6 1.8 4.6 1.8C5.8 1.8 7 2.4 8 3.4C9 2.4 10.2 1.8 11.4 1.8C13.4 1.8 15 3.4 15 5.4C15 7.9 12.9 9.8 9.1 13.3L8 14.3Z" fill="currentColor"/></svg>',
    ];
    const slotCellsHtml = this.showSlotGrid
      ? Array.from({ length: hw.capacity }, (_, slotIdx) => {
          let bg = '#536b61';
          let freeCls = 'free';
          let symHtml = '';
          if (slotIdx < W) {
            bg = '#b88652';
            freeCls = '';
          } else if (slotIdx < W + WS) {
            bg = '#c88052';
            freeCls = '';
          } else {
            const kvI = slotIdx - W - WS;
            const p = g.pages[kvI * T];
            if (p?.kind === 'LIVE_KV') {
              bg = '#d65e36';
              freeCls = 'kv-filled';
            } else if (p?.kind === 'RESERVED_KV') {
              bg = '#e8b638';
              freeCls = '';
            } else if (p?.kind === 'IDLE_PREFIX') {
              bg = '#2f9658';
              freeCls = 'kv-filled';
            }
            if (p?.values && p.values.length > 0) {
              symHtml = p.values.map((v) => slotGlyphs[((v % 4) + 4) % 4]).join('');
            }
          }
          return `<button class="slot-cell ${freeCls}" data-slot="${slotIdx}" style="background:${bg}">${symHtml ? `<span class="slot-syms">${symHtml}</span>` : slotIdx + 1}</button>`;
        }).join('')
      : '';

    const html = `
      ${
        builtIds.length > 1
          ? `<div class="room-switcher">
              <button id="btn-prev-room" class="vbtn" title="${esc(t('press.prevRoom'))}">◀</button>
              <div class="room-switcher-label">${esc(tm(tech, 'press.roomHeader', 'press.roomHeaderTech', { r: gpuId + 1, hw: glossary.hwName(gpu.hardware) }))} (${curPos + 1}/${builtIds.length})</div>
              <button id="btn-next-room" class="vbtn" title="${esc(t('press.nextRoom'))}">▶</button>
            </div>`
          : ''
      }
      <div class="card" style="flex-direction:row;align-items:center;gap:10px">
        <img src="./assets/icons/${HW_ICONS[gpu.hardware]}.png" alt="" style="width:40px;height:40px;object-fit:contain" />
        <div style="flex:1;min-width:0">
          <div style="font-size:14px;font-weight:700;color:var(--gold-bright)">${esc(tm(tech, 'press.roomHeader', 'press.roomHeaderTech', { r: gpuId + 1, hw: glossary.hwName(gpu.hardware) }))}</div>
          <div style="font-size:12px;color:var(--cream)">${esc(glossary.modelName(g.model))} (${esc(precLbl)}) · ${esc(roleStr)}</div>
          <div style="font-size:11.5px;color:#b4c7b6">${esc(tm(tech, 'press.activeLetters', 'press.activeLettersTech', { status: statusWord, cur: g.executions.length, max: settings.B }))}</div>
        </div>
        <img src="./assets/icons/${MODEL_ICONS[g.model]}.png" alt="" style="width:36px;height:36px;object-fit:contain" />
      </div>

      <div class="section-label">${esc(t('press.slotsHeader', { label: glossary.label('slots').toUpperCase(), cap: hw.capacity }))}</div>
      <div class="mem-bar">
        ${segments
          .filter(([, cnt]) => cnt > 0)
          .map(
            ([lbl, cnt, col]) =>
              `<div class="mem-seg" style="width:${(cnt / hw.capacity) * 100}%;background:${col}" title="${esc(lbl)}: ${cnt}"></div>`,
          )
          .join('')}
      </div>
      <div class="card-desc" style="font-size:11.5px">
        ${segments
          .filter(([, cnt]) => cnt > 0)
          .map(([lbl, cnt]) => `${esc(lbl)} ${Math.round(cnt)}`)
          .join(' · ')}
      </div>

      <button id="btn-slot-grid-toggle" class="vbtn ${this.showSlotGrid ? 'sel' : ''}" style="width:100%">
        ${esc(
          this.showSlotGrid
            ? tm(tech, 'press.slotGridOpen', 'press.slotGridOpenTech', { cap: hw.capacity })
            : tm(tech, 'press.slotGridClosed', 'press.slotGridClosedTech', { cap: hw.capacity }),
        )}
      </button>
      ${
        this.showSlotGrid
          ? `<div class="card" style="gap:6px">
              <div class="card-desc" style="font-size:11px">${esc(tm(tech, 'press.slotGridHint', 'press.slotGridHintTech'))}</div>
              <div class="slot-grid">${slotCellsHtml}</div>
            </div>`
          : ''
      }

      ${
        this.readOnly
          ? `
        <div class="section-label">${esc(t('press.fixedPreset'))}</div>
        <div class="card-desc">
          ${nl2br(
            tm(tech, 'press.fixedPresetBody', 'press.fixedPresetBodyTech', {
              b: settings.B,
              dec: settings.decode_limit,
              chunk: settings.mixed_budget,
              mode: modeName,
              res: resName,
              router: glossary.label('router_' + s.router),
            }),
          )}
        </div>
        <button id="btn-ro-charts" class="vbtn" style="width:100%">${iconHtml('hud_calendar')} ${esc(t('ref.viewCharts'))}</button>`
          : `
        <div class="section-label">${esc(tm(tech, 'press.controlsHeader', 'press.controlsHeaderTech'))}</div>
        <button id="btn-auto-tune" class="vbtn ${settings.automatic ? 'sel' : ''}" style="width:100%">
          ${esc(settings.automatic ? t('press.autoOn') : t('press.autoRestore'))}
        </button>
        ${
          settings.automatic && (tech ? g.tune_note_tech : g.tune_note)
            ? `<div class="card-desc" style="color:#d9e8cb;font-size:11.5px;background:rgba(213,171,95,0.10);border:1px solid rgba(213,171,95,0.28);border-radius:7px;padding:5px 8px">${esc((tech ? g.tune_note_tech : g.tune_note)!)}</div>`
            : ''
        }
        <div class="btn-row">
          <button id="btn-b-plus" class="vbtn" ${trayReason ? 'disabled' : ''}>${esc(tm(tech, 'press.trayPlus', 'press.trayPlusTech'))}</button>
          ${hasTray ? `<button id="btn-b-minus" class="vbtn">${esc(tm(tech, 'press.trayMinus', 'press.trayMinusTech'))}</button>` : ''}
        </div>
        ${trayReason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(trayReason)}</div>` : ''}

        ${
          hasTray
            ? `
          <button id="btn-fine-toggle" class="vbtn ${this.showFineTuning ? 'sel' : ''}" style="width:100%">
            ${esc(this.showFineTuning ? t('press.fineOpen') : t('press.fineClosed'))}
          </button>
          ${
            this.showFineTuning
              ? `
            <div class="card" style="gap:6px">
              <div class="card-desc" style="color:#c6d6c8">
                ${esc(tm(tech, 'press.fineSummary', 'press.fineSummaryTech', { dec: settings.decode_limit, chunk: settings.mixed_budget }))}
              </div>
              <div class="btn-row">
                <button id="btn-dec-plus" class="vbtn">${esc(tm(tech, 'press.craftPlus', 'press.craftPlusTech'))}</button>
                <button id="btn-dec-minus" class="vbtn">${esc(tm(tech, 'press.craftMinus', 'press.craftMinusTech'))}</button>
              </div>
              <button id="btn-mode-toggle" class="vbtn" style="width:100%" ${contReason ? 'disabled' : ''}>
                ${iconHtml('research_continuous')}
                ${esc(
                  settings.mode === 'STATIC'
                    ? tm(tech, 'press.modeToCont', 'press.modeToContTech')
                    : tm(tech, 'press.modeToWave', 'press.modeToWaveTech'),
                )}
              </button>
              ${contReason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(contReason)}</div>` : ''}
              <button id="btn-res-toggle" class="vbtn" style="width:100%" ${pageReason ? 'disabled' : ''}>
                ${iconHtml('research_paging')}
                ${esc(
                  settings.reservation === 'BOUNDED'
                    ? tm(tech, 'press.resToDemand', 'press.resToDemandTech')
                    : tm(tech, 'press.resToUpfront', 'press.resToUpfrontTech'),
                )}
              </button>
              ${pageReason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(pageReason)}</div>` : ''}
              <button id="btn-chunk-step" class="vbtn" style="width:100%" ${chunkReason ? 'disabled' : ''}>
                ${iconHtml('research_chunking')}
                ${esc(tm(tech, 'press.biteStep', 'press.biteStepTech', { cur: settings.mixed_budget, next: nextChunk }))}
              </button>
              ${chunkReason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(chunkReason)}</div>` : ''}
            </div>`
              : ''
          }`
            : ''
        }

        <button id="btn-accepting" class="vbtn" style="width:100%">
          ${esc(
            g.accepting
              ? tm(tech, 'press.pauseIntake', 'press.pauseIntakeTech')
              : tm(tech, 'press.resumeIntake', 'press.resumeIntakeTech'),
          )}
        </button>
        <button id="btn-goto-assign" class="vbtn" style="width:100%">
          ${iconHtml('topo_moe')} ${esc(tm(tech, 'press.changeLayout', 'press.changeLayoutTech'))}
        </button>

        ${
          upgrades.length > 0
            ? `
          <div class="section-label">${esc(tm(tech, 'press.upgradeHeader', 'press.upgradeHeaderTech'))}</div>
          ${
            g.members.length > 1
              ? `<div class="card-desc" style="color:#b8cbb8;font-size:11px">${esc(tm(tech, 'press.linkedUpgradeHint', 'press.linkedUpgradeHintTech'))}</div>`
              : ''
          }
          ${upgrades
            .map(([hwKey, h]) => {
              const cost = h.price - hw.price;
              const inActiveRo = Boolean(s.rollout && s.rollout.active_gids?.includes(g.id));
              const reason =
                !s.ready(g) || inActiveRo
                  ? tm(tech, 'press.busyReason', 'press.busyReasonTech')
                  : s.cash < cost * 10000
                    ? t('press.needsBucks', { cost })
                    : null;
              return `
                <button class="vbtn" data-upgrade="${hwKey}" style="width:100%;justify-content:flex-start" ${reason ? 'disabled' : ''}>
                  ${iconHtml(HW_ICONS[hwKey])} ${esc(t('press.upgradeBtn', { hw: glossary.hwName(hwKey), cost }))}
                </button>
                ${reason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(reason)}</div>` : ''}`;
            })
            .join('')}`
            : ''
        }

        <div class="section-label">${esc(tm(tech, 'press.removeHeader', 'press.removeHeaderTech'))}</div>
        ${
          this.confirmUninstallGpu === gpuId
            ? `<div class="card-desc" style="color:var(--gold-bright)">${esc(tm(tech, 'press.removeWarn', 'press.removeWarnTech'))}</div>
               <div class="btn-row">
                 <button id="btn-confirm-rm" class="vbtn red-btn">${esc(t('press.confirmRemove'))}</button>
                 <button id="btn-cancel-rm" class="vbtn">${esc(t('press.cancel'))}</button>
               </div>`
            : `<button id="btn-ask-rm" class="vbtn" style="width:100%">${esc(tm(tech, 'press.uninstallBtn', 'press.uninstallBtnTech'))}</button>`
        }`
      }
    `;

    const el = this.setInspector(tm(tech, 'panels.pressTitle', 'panels.pressTitleTech'), 'hw_H200', html);

    el.querySelector('#btn-prev-room')?.addEventListener('click', () => {
      if (prevRoomId === null) return;
      this.host.playClick();
      this.open('press', prevRoomId, this.siteKey);
      if (this.host.isTouchMode()) this.host.focusRoom(prevRoomId, this.siteKey);
    });
    el.querySelector('#btn-next-room')?.addEventListener('click', () => {
      if (nextRoomId === null) return;
      this.host.playClick();
      this.open('press', nextRoomId, this.siteKey);
      if (this.host.isTouchMode()) this.host.focusRoom(nextRoomId, this.siteKey);
    });
    el.querySelector('#btn-slot-grid-toggle')?.addEventListener('click', () => {
      this.host.playClick();
      this.showSlotGrid = !this.showSlotGrid;
      this.render(true);
      if (this.showSlotGrid) {
        this.inspectorEl.querySelector('.slot-grid')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
    el.querySelectorAll<HTMLButtonElement>('[data-slot]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        this.showSlotGrid = true;
        this.open('tile', [gpuId, Number(b.dataset.slot)], this.siteKey);
      });
    });

    el.querySelector('#btn-ro-charts')?.addEventListener('click', () => {
      this.host.playClick();
      this.open('charts', null, this.siteKey);
    });
    el.querySelector('#btn-auto-tune')?.addEventListener('click', () => {
      this.host.playClick();
      this.host.transact('settings', { group: g.id, settings: { automatic: true } });
      this.render(true);
    });
    el.querySelector('#btn-b-plus')?.addEventListener('click', () => {
      this.host.playClick();
      this.host.transact('settings', { group: g.id, settings: { B: Math.min(64, settings.B + 1) } });
      this.render(true);
    });
    el.querySelector('#btn-b-minus')?.addEventListener('click', () => {
      this.host.playClick();
      this.host.transact('settings', { group: g.id, settings: { B: Math.max(1, settings.B - 1) } });
      this.render(true);
    });
    el.querySelector('#btn-fine-toggle')?.addEventListener('click', () => {
      this.host.playClick();
      this.showFineTuning = !this.showFineTuning;
      this.render(true);
    });
    el.querySelector('#btn-dec-plus')?.addEventListener('click', () => {
      this.host.playClick();
      this.host.transact('settings', { group: g.id, settings: { decode_limit: Math.min(32, settings.decode_limit + 1) } });
      this.render(true);
    });
    el.querySelector('#btn-dec-minus')?.addEventListener('click', () => {
      this.host.playClick();
      this.host.transact('settings', { group: g.id, settings: { decode_limit: Math.max(1, settings.decode_limit - 1) } });
      this.render(true);
    });
    el.querySelector('#btn-mode-toggle')?.addEventListener('click', () => {
      this.host.playClick();
      this.host.transact('settings', { group: g.id, settings: { mode: settings.mode === 'STATIC' ? 'CONTINUOUS' : 'STATIC' } });
      this.render(true);
    });
    el.querySelector('#btn-res-toggle')?.addEventListener('click', () => {
      this.host.playClick();
      this.host.transact('settings', { group: g.id, settings: { reservation: settings.reservation === 'BOUNDED' ? 'ELASTIC' : 'BOUNDED' } });
      this.render(true);
    });
    el.querySelector('#btn-chunk-step')?.addEventListener('click', () => {
      this.host.playClick();
      this.host.transact('settings', { group: g.id, settings: { mixed_budget: nextChunk } });
      this.render(true);
    });
    el.querySelector('#btn-accepting')?.addEventListener('click', () => {
      this.host.playClick();
      this.host.transact('accepting', { group: g.id, value: !g.accepting });
      this.render(true);
    });
    el.querySelector('#btn-goto-assign')?.addEventListener('click', () => {
      this.host.playClick();
      this.selectedRooms = new Set(g.members);
      this.open('assign', null, this.siteKey);
    });
    el.querySelectorAll<HTMLButtonElement>('[data-upgrade]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        if (this.host.transact('upgrade', { gpu: gpuId, hardware: b.dataset.upgrade })) this.render(true);
      });
    });
    el.querySelector('#btn-ask-rm')?.addEventListener('click', () => {
      this.host.playClick();
      this.confirmUninstallGpu = gpuId;
      this.render(true);
    });
    el.querySelector('#btn-cancel-rm')?.addEventListener('click', () => {
      this.host.playClick();
      this.confirmUninstallGpu = null;
      this.render(true);
    });
    el.querySelector('#btn-confirm-rm')?.addEventListener('click', () => {
      this.host.playClick();
      if (this.host.transact('uninstall', { gpu: gpuId })) this.close();
    });
  }

  private renderTilePanel(): void {
    const [gpuId, index] = this.data as [number, number];
    const s = this.sim;
    const tech = glossary.isTechnical();
    const exNames = expertNames();
    const gpu = s.gpus[gpuId];
    if (!gpu) return;
    const g = s.groups[gpu.group];
    const T = g.members.length;
    const [W, WS] = groupWeightWorkspace(g.model, g.precision, g.role, T, g.experts ?? [], C.hardware[gpu.hardware].capacity);

    let body = '';
    if (index < W) {
      body = `<div class="card"><div class="card-desc">${esc(tm(tech, 'tile.blueprintDesc', 'tile.blueprintDescTech'))}</div></div>`;
    } else if (index < W + WS) {
      body = `<div class="card"><div class="card-desc" style="color:var(--gold-bright)">${esc(tm(tech, 'tile.exchangeDesc', 'tile.exchangeDescTech'))}</div></div>`;
    } else {
      const kvI = index - W - WS;
      const pages = g.pages.slice(kvI * T, (kvI + 1) * T);
      body = pages
        .map(
          (p) => `
          <div class="card">
            <div class="card-head">${esc(localizePageKind(p.kind, tech))}</div>
            <div class="card-desc">
              ${esc(t('tile.owners', { list: p.owners.join(', ') || t('tile.ownersNone') }))}<br/>
              ${esc(tm(tech, 'tile.catches', 'tile.catchesTech', { n: p.pins }))}<br/>
              ${esc(
                tm(tech, 'tile.symbols', 'tile.symbolsTech', {
                  list: p.values && p.values.length ? p.values.map((v) => exNames[v % 4]).join(', ') : t('tile.blank'),
                }),
              )}
            </div>
          </div>`,
        )
        .join('');
    }

    const html = `
      <button id="btn-back-press" class="vbtn" style="width:100%;justify-content:flex-start">
        ${iconHtml(HW_ICONS[gpu.hardware])} ${esc(tm(tech, 'tile.backToPress', 'tile.backToPressTech', { r: gpuId + 1 }))}
      </button>
      <div style="font-size:14px;font-weight:700;color:var(--gold-bright)">${esc(tm(tech, 'tile.heading', 'tile.headingTech', { r: gpuId + 1, slot: index + 1 }))}</div>
      ${body}
    `;
    const el = this.setInspector(tm(tech, 'panels.tileTitle', 'panels.tileTitleTech'), 'research_paging', html);
    el.querySelector('#btn-back-press')!.addEventListener('click', () => {
      this.host.playClick();
      this.open('press', gpuId, this.siteKey);
    });
  }

  private renderBuildPanel(): void {
    const s = this.sim;
    const tech = glossary.isTechnical();
    const room = Number(this.data ?? 0);
    if (room >= 0 && room < s.gpus.length && s.gpus[room].status !== 'EMPTY') {
      this.kind = 'press';
      this.data = room;
      this.renderPressPanel();
      return;
    }

    const html = `
      <div style="font-size:14px;font-weight:700;color:var(--gold-bright)">
        ${esc(tm(tech, 'build.heading', 'build.headingTech', { r: room + 1 }))}
      </div>
      ${(['A100', 'H100', 'H200', 'B200'] as HardwareKey[])
        .map((hw) => {
          const h = C.hardware[hw];
          const hname = glossary.hwName(hw);
          const reason = s.cash < h.price * 10000 ? t('press.needsBucks', { cost: h.price }) : null;
          return `
            <div class="section-label">${esc(hname.toUpperCase())}</div>
            <div class="card">
              <div class="card-desc" style="color:#b8cbb8">${esc(glossary.hwDesc(hw))}</div>
              ${statBarHtml(glossary.label('slots'), h.capacity, 56, '#d5ab5f')}
              ${statBarHtml(tm(tech, 'build.statSpeed', 'build.statSpeedTech'), h.compute, 4.0, '#2f9658', '×')}
              ${statBarHtml(tm(tech, 'build.statBw', 'build.statBwTech'), h.bandwidth, 3.9, '#6b96a3', '×')}
              <button class="vbtn ${reason ? '' : 'sel'}" data-buy-hw="${hw}" style="width:100%;justify-content:flex-start" ${reason ? 'disabled' : ''}>
                ${iconHtml(HW_ICONS[hw])} ${esc(tm(tech, 'build.buildBtn', 'build.buildBtnTech', { hw: hname, price: h.price }))}
              </button>
              ${reason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(reason)}</div>` : ''}
            </div>`;
        })
        .join('')}
    `;

    const el = this.setInspector(tm(tech, 'panels.buildTitle', 'panels.buildTitleTech'), 'hw_B200', html);
    el.querySelectorAll<HTMLButtonElement>('[data-buy-hw]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.host.playClick();
        if (this.host.transact('buy_gpu', { hardware: btn.dataset.buyHw, room })) this.close();
      });
    });
  }

  private renderResearchPanel(): void {
    const s = this.sim;
    const tech = glossary.isTechnical();
    const units = s.rolloutUnits();
    let topHtml = '';

    if (s.pending_rollouts.length > 0) {
      const feat = s.pending_rollouts[0];
      const canReason = units.length < 2 ? t('research.needTwoLines') : s.rollout ? t('research.waitRollout') : null;
      const fleetReason = s.rollout ? t('research.waitRollout') : null;
      topHtml += `
        <div class="section-label">${esc(tm(tech, 'research.readyHeader', 'research.readyHeaderTech'))}</div>
        <div class="card selected">
          <div style="font-weight:700;color:var(--gold-bright)">${esc(t('research.readyPrompt', { name: glossary.researchName(feat) }))}</div>
          <button class="vbtn sel" data-rollout="canary" style="width:100%;justify-content:flex-start;height:auto;padding:6px 10px;text-align:left" ${canReason ? 'disabled' : ''}>
            ${iconHtml('rollout_canary')} ${esc(tm(tech, 'research.canaryBtn', 'research.canaryBtnTech'))}
          </button>
          ${canReason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(canReason)}</div>` : ''}
          <button class="vbtn" data-rollout="rolling" style="width:100%;justify-content:flex-start;height:auto;padding:6px 10px;text-align:left" ${canReason ? 'disabled' : ''}>
            ${iconHtml('rollout_rolling')} ${esc(t('research.rollingBtn'))}
          </button>
          <button class="vbtn red-btn" data-rollout="fleet" style="width:100%;justify-content:flex-start;height:auto;padding:6px 10px;text-align:left" ${fleetReason ? 'disabled' : ''}>
            ${iconHtml('rollout_fleet')} ${esc(tm(tech, 'research.fleetBtn', 'research.fleetBtnTech'))}
          </button>
        </div>`;
    }

    if (s.research_job) {
      const prog = Math.max(0, Math.min(20, s.now - s.research_job.start));
      const su = t('units.sec');
      topHtml += `
        <div class="section-label">${esc(tm(tech, 'research.benchHeader', 'research.benchHeaderTech'))}</div>
        <div class="card">${statBarHtml(glossary.researchName(s.research_job.feature), Number(prog.toFixed(1)), 20, '#d5ab5f', `${su} / 20${su}`)}</div>`;
    }

    if (s.rollout) {
      const ro = s.rollout;
      const stageMap: Record<string, string> = {
        canary: t('research.stageCanary'),
        soaking: t('research.stageSoaking'),
        promote: t('research.stagePromote'),
        rolling: t('research.stageRolling'),
        fleet: t('research.stageFleet'),
        rollback: tm(tech, 'research.stageRollback', 'research.stageRollbackTech'),
      };
      const remS = Math.max(0, (ro.end ?? s.now) - s.now);
      topHtml += `
        <div class="section-label">${esc(t('research.activeRolloutHeader'))}</div>
        <div class="card">
          ${statBarHtml(`${glossary.researchName(ro.feature)} (${stageMap[ro.stage] ?? ro.stage})`, ro.done_gids, Math.max(1, ro.total_gids), '#d5ab5f', ` / ${ro.total_gids}`)}
          <div class="card-desc" style="color:#b8cbb8">${esc(tm(tech, 'research.stepRem', 'research.stepRemTech', { s: remS.toFixed(1) }))}</div>
        </div>`;
    }

    const modeHtml = `
      <div class="section-label">${esc(t('research.prefHeader'))}</div>
      <button id="btn-ro-mode" class="vbtn ${s.manual_rollout ? 'sel' : ''}" style="width:100%;justify-content:flex-start">
        ${iconHtml('rollout_canary')} ${esc(s.manual_rollout ? t('research.prefManual') : t('research.prefAuto'))}
      </button>
      <div class="section-label">${esc(tm(tech, 'research.listHeader', 'research.listHeaderTech'))}</div>`;

    const itemsHtml = Object.entries(C.research)
      .map(([feature, r]) => {
        const owned = s.researched.includes(feature);
        const groups = Object.values(s.groups);
        const installed = owned && groups.length > 0 && groups.every((g) => g.features.includes(feature));
        const rollingNow = s.rollout?.feature === feature;
        const rebuildingNow = (s.rebuilding_rollouts ?? []).includes(feature);
        const rname = glossary.researchName(feature);
        const tag = glossary.researchTag(feature);
        const ic = RESEARCH_ICONS[feature] ?? 'research_tray';
        if (installed) {
          return `
            <div class="card">
              <div class="card-row">
                <div class="card-head">${iconHtml(ic)} ${esc(rname)}</div>
                <span class="badge ok">${esc(t('research.badgeActive'))}</span>
              </div>
              <div class="card-desc" style="color:#9fb8a5">${esc(tag)}</div>
            </div>`;
        }
        if (rollingNow) {
          return `
            <div class="card selected">
              <div class="card-row">
                <div class="card-head">${iconHtml(ic)} ${esc(rname)}</div>
                <span class="badge">${esc(t('research.badgeRolling'))}</span>
              </div>
              <div class="card-desc" style="color:#d9e8cb">${esc(tag)}</div>
            </div>`;
        }
        if (rebuildingNow) {
          return `
            <div class="card selected">
              <div class="card-row">
                <div class="card-head">${iconHtml(ic)} ${esc(rname)}</div>
                <span class="badge">${esc(t('research.badgeRebuilding'))}</span>
              </div>
              <div class="card-desc" style="color:#f4b08e">${esc(tag)}</div>
            </div>`;
        }
        if (owned) {
          return `
            <div class="card selected">
              <button class="vbtn sel" data-start-ro="${feature}" style="width:100%;justify-content:flex-start" ${s.rollout ? 'disabled' : ''}>
                ${iconHtml(ic)} ${esc(t('research.awaitingRollout', { name: rname }))}
              </button>
              <div class="card-desc" style="color:#a5baa8">${esc(tag)}</div>
            </div>`;
        }
        const reason = glossary.translateReason(s.researchReason(feature));
        return `
          <div class="card">
            <button class="vbtn" data-res-key="${feature}" style="width:100%;justify-content:flex-start" ${reason ? 'disabled' : ''}>
              ${iconHtml(ic)} ${esc(t('research.buyBtn', { name: rname, price: r.price }))}
            </button>
            ${reason ? `<div class="card-desc" style="color:#f4b08e;font-size:11px">${esc(reason)}</div>` : ''}
            <div class="card-desc" style="color:#a5baa8">${esc(tag)}</div>
          </div>`;
      })
      .join('');

    const fullBody = topHtml + modeHtml + itemsHtml;
    const panelTitle = tm(tech, 'panels.researchTitle', 'panels.researchTitleTech');
    const sig = `research|${getLanguage()}|${panelTitle}|${fullBody}`;
    if (this.isPeriodicRefresh && sig === this.lastPanelHtmlSig) return;
    this.lastPanelHtmlSig = sig;
    const el = this.setInspector(panelTitle, 'research_tray', fullBody);
    el.querySelectorAll<HTMLButtonElement>('[data-rollout]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.host.playClick();
        this.host.transact('start_rollout', { feature: s.pending_rollouts[0], strategy: btn.dataset.rollout });
        this.render(true);
      });
    });
    el.querySelector('#btn-ro-mode')?.addEventListener('click', () => {
      this.host.playClick();
      this.host.transact('rollout_mode', { manual: !s.manual_rollout, strategy: s.rollout_strategy });
      this.render(true);
    });
    el.querySelectorAll<HTMLButtonElement>('[data-start-ro]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.host.playClick();
        this.host.transact('start_rollout', { feature: btn.dataset.startRo, strategy: units.length >= 2 ? 'canary' : 'fleet' });
        this.render(true);
      });
    });
    el.querySelectorAll<HTMLButtonElement>('[data-res-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.host.playClick();
        this.host.transact('research', { feature: btn.dataset.resKey });
        this.render(true);
      });
    });
  }

  private syncAssignFromRoom(gpuId: number): void {
    const s = this.sim;
    const gpu = s.gpus[gpuId];
    if (!gpu || gpu.status === 'EMPTY') return;
    const g = s.groups[gpu.group];
    if (!g) return;
    this.selectedModel = g.model;
    this.selectedPrecision = g.precision;
    if (g.role === 'prefill' || g.role === 'decode') {
      this.selectedMode = 'pd';
      const pCount = Object.values(s.groups).filter((q) => q.role === 'prefill').length;
      this.selectedPrefillCount = Math.max(1, pCount);
      this.selectedExtraExperts = [];
    } else if (g.role === 'moe_dual' || g.role === 'moe_main' || g.role === 'moe_expert') {
      this.selectedMode = g.role === 'moe_dual' ? 'moe_dual' : 'moe_sat';
      const counts = [0, 0, 0, 0];
      for (const q of Object.values(s.groups)) {
        if (q.moe_unit && q.moe_unit === g.moe_unit && q.experts) {
          for (const eid of q.experts) {
            if (eid >= 0 && eid < 4) counts[eid] += 1;
          }
        }
      }
      this.selectedExtraExperts = [0, 1, 2, 3].filter((eid) => counts[eid] > 1);
    } else if (g.members.length > 1) {
      this.selectedMode = 'tensor';
      this.selectedExtraExperts = [];
    } else {
      this.selectedMode = 'replicas';
      this.selectedExtraExperts = [];
    }
  }

  private renderAssignPanel(): void {
    const s = this.sim;
    const tech = glossary.isTechnical();
    const exNames = expertNames();
    const slotUnit = tm(tech, 'units.slots', 'units.pages');

    const ownedGpus = s.gpus.filter((g) => g.status !== 'EMPTY');
    const nextEmpty = [0, 1, 2, 3, 4, 5, 6, 7].find((i) => i >= s.gpus.length || s.gpus[i].status === 'EMPTY');
    const members = Array.from(this.selectedRooms)
      .filter((i) => i < s.gpus.length && s.gpus[i].status !== 'EMPTY')
      .sort((a, b) => a - b);
    const count =
      this.selectedPrefillCount === null
        ? Math.max(1, members.length - 1)
        : Math.max(1, Math.min(this.selectedPrefillCount, Math.max(1, members.length - 1)));

    const compactLbl =
      this.selectedModel === 'small'
        ? tm(tech, 'assign.compactSmall', 'assign.compactSmallTech')
        : tm(tech, 'assign.compactOther', 'assign.compactOtherTech');
    const baseLbl = tm(tech, 'assign.fullBlueprint', 'assign.fullBlueprintTech');
    const compactReasonTxt = tm(tech, 'assign.needCompact', 'assign.needCompactTech');

    const choices: Array<[typeof this.selectedMode, string, string | null, string]> = [
      [
        'replicas',
        tm(tech, 'assign.modeReplicas', 'assign.modeReplicasTech'),
        null,
        tm(tech, 'assign.modeReplicasDesc', 'assign.modeReplicasDescTech'),
      ],
      [
        'tensor',
        tm(tech, 'assign.modeTensor', 'assign.modeTensorTech'),
        s.researched.includes('tensor') ? null : tm(tech, 'assign.needTensor', 'assign.needTensorTech'),
        tm(tech, 'assign.modeTensorDesc', 'assign.modeTensorDescTech'),
      ],
      [
        'pd',
        tm(tech, 'assign.modePd', 'assign.modePdTech'),
        s.researched.includes('pd') ? null : tm(tech, 'assign.needPd', 'assign.needPdTech'),
        tm(tech, 'assign.modePdDesc', 'assign.modePdDescTech'),
      ],
      [
        'moe_sat',
        tm(tech, 'assign.modeMoeSat', 'assign.modeMoeSatTech'),
        s.researched.includes('experts') ? null : tm(tech, 'assign.needExperts', 'assign.needExpertsTech'),
        tm(tech, 'assign.modeMoeSatDesc', 'assign.modeMoeSatDescTech'),
      ],
      [
        'moe_dual',
        tm(tech, 'assign.modeMoeDual', 'assign.modeMoeDualTech'),
        s.researched.includes('experts') ? null : tm(tech, 'assign.needExperts', 'assign.needExpertsTech'),
        tm(tech, 'assign.modeMoeDualDesc', 'assign.modeMoeDualDescTech'),
      ],
    ];

    let deployReason: string | null = null;
    try {
      s.deploymentPlan(
        members,
        this.selectedModel,
        this.selectedPrecision,
        this.selectedMode,
        this.selectedMode === 'pd' ? count : null,
        this.selectedExtraExperts.length > 0 ? this.selectedExtraExperts : null,
      );
    } catch (e: any) {
      deployReason = glossary.translateReason(e?.message ?? String(e));
    }

    const acts = s.metrics.expert_activations ?? [0, 0, 0, 0];
    const redReason = s.researched.includes('redundant') ? null : tm(tech, 'assign.needRedundant', 'assign.needRedundantTech');

    const html = `
      <div class="section-label">${esc(tm(tech, 'assign.step1', 'assign.step1Tech'))}</div>
      ${ownedGpus
        .map((gpu) => {
          const i = gpu.id;
          const sel = this.selectedRooms.has(i);
          const g = s.groups[gpu.group];
          return `<button class="vbtn ${sel ? 'sel' : ''}" data-room="${i}" style="width:100%;justify-content:flex-start">
            ${iconHtml(HW_ICONS[gpu.hardware])} ${esc(
              tm(tech, 'assign.roomRow', 'assign.roomRowTech', {
                chk: sel ? '[x]' : '[ ]',
                r: i + 1,
                hw: glossary.hwName(gpu.hardware),
                model: glossary.modelName(g.model),
              }),
            )}
          </button>`;
        })
        .join('')}
      ${
        nextEmpty !== undefined
          ? `<button id="btn-build-next" class="vbtn" style="width:100%;justify-content:flex-start;border-color:#68b384">
              ${iconHtml('hw_A100')} ${esc(tm(tech, 'assign.addRoom', 'assign.addRoomTech', { r: nextEmpty + 1 }))}
            </button>`
          : ''
      }

      <div class="section-label">${esc(tm(tech, 'assign.step2', 'assign.step2Tech'))}</div>
      ${(['small', 'medium', 'large'] as ModelKey[])
        .map((mk) => {
          const m = C.models[mk];
          const owned = s.masters.includes(mk);
          const mname = glossary.modelName(mk);
          if (owned) {
            return `<button class="vbtn ${this.selectedModel === mk ? 'sel' : ''}" data-model="${mk}" style="width:100%;justify-content:flex-start">
              ${iconHtml(MODEL_ICONS[mk])} ${esc(t('assign.modelBtn', { name: mname, n: m[this.selectedPrecision], unit: slotUnit }))}
            </button>`;
          }
          const reason =
            s.completed < m.gate
              ? tm(tech, 'assign.needLetters', 'assign.needLettersTech', { gate: m.gate, cur: s.completed })
              : s.cash < m.price * 10000
                ? t('press.needsBucks', { cost: m.price })
                : null;
          return `
            <button class="vbtn" data-unlock-model="${mk}" style="width:100%;justify-content:flex-start" ${reason ? 'disabled' : ''}>
              ${iconHtml(MODEL_ICONS[mk])} ${esc(t('assign.unlockModel', { name: mname, price: m.price }))}
            </button>
            ${reason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(reason)}</div>` : ''}`;
        })
        .join('')}
      ${(
        [
          ['compact', compactLbl],
          ['base', baseLbl],
        ] as [PrecisionKey, string][]
      )
        .map(([prec, lbl]) => {
          const reason = prec === 'compact' && this.selectedModel !== 'small' && !s.researched.includes('compact') ? compactReasonTxt : null;
          return `
            <button class="vbtn ${this.selectedPrecision === prec ? 'sel' : ''}" data-prec="${prec}" style="width:100%;justify-content:flex-start;height:auto;padding:7px 10px;text-align:left" ${reason ? 'disabled' : ''}>
              ${esc(lbl)}
            </button>
            ${reason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(reason)}</div>` : ''}`;
        })
        .join('')}

      <div class="section-label">${esc(tm(tech, 'assign.step3', 'assign.step3Tech'))}</div>
      ${choices
        .map(
          ([mode, title, reason, tip]) => `
        <button class="vbtn ${this.selectedMode === mode ? 'sel' : ''}" data-mode="${mode}" style="width:100%;justify-content:flex-start" ${reason ? 'disabled' : ''}>
          ${iconHtml(TOPO_ICONS[mode])} ${esc(title)}
        </button>
        ${reason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(reason)}</div>` : ''}
        <div class="card-desc" style="color:#a5baa8;margin-bottom:4px">${esc(tip)}</div>`,
        )
        .join('')}

      ${
        this.selectedMode === 'pd' && members.length > 1
          ? `
        <div class="section-label">${esc(tm(tech, 'assign.pdSplitHeader', 'assign.pdSplitHeaderTech'))}</div>
        <div class="btn-row" style="flex-wrap:wrap">
          ${Array.from({ length: members.length - 1 }, (_, k) => k + 1)
            .map(
              (n) =>
                `<button class="vbtn ${count === n ? 'sel' : ''}" data-pdsplit="${n}">${esc(
                  tm(tech, 'assign.pdSplitBtn', 'assign.pdSplitBtnTech', { p: n, d: members.length - n }),
                )}</button>`,
            )
            .join('')}
        </div>`
          : ''
      }

      ${
        this.selectedMode === 'moe_sat' || this.selectedMode === 'moe_dual'
          ? `
        <div class="section-label">${esc(tm(tech, 'assign.hotHeader', 'assign.hotHeaderTech'))}</div>
        <div class="card-desc" style="color:#c6d6c8">
          ${esc(
            tm(tech, 'assign.hotLoad', 'assign.hotLoadTech', {
              s0: exNames[0],
              n0: acts[0],
              s1: exNames[1],
              n1: acts[1],
              s2: exNames[2],
              n2: acts[2],
              s3: exNames[3],
              n3: acts[3],
            }),
          )}
        </div>
        ${exNames
          .map((en, eid) => {
            const on = this.selectedExtraExperts.includes(eid);
            const lbl = tm(tech, 'assign.dupSpec', 'assign.dupSpecTech', { chk: on ? '[x]' : '[+]', sym: en, id: eid });
            return `<button class="vbtn ${on ? 'sel' : ''}" data-ex="${eid}" style="width:100%;justify-content:flex-start" ${redReason ? 'disabled' : ''}>
            ${iconHtml('research_redundant')} ${esc(lbl)}
          </button>`;
          })
          .join('')}
        ${redReason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(redReason)}</div>` : ''}`
          : ''
      }

    `;

    const footerHtml = `
      <button id="btn-deploy" class="vbtn sel" style="width:100%;height:40px;justify-content:flex-start" ${deployReason ? 'disabled' : ''}>
        ${iconHtml('hud_wrench')} ${esc(tm(tech, 'assign.deployBtn', 'assign.deployBtnTech'))}
      </button>
      ${deployReason ? `<div class="card-desc" style="color:#f4b08e;font-size:11.5px;line-height:1.3">${esc(deployReason)}</div>` : ''}
    `;

    const el = this.setInspector(tm(tech, 'panels.assignTitle', 'panels.assignTitleTech'), 'topo_moe', html, footerHtml);

    el.querySelectorAll<HTMLButtonElement>('[data-room]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        const r = Number(b.dataset.room);
        if (this.selectedRooms.has(r)) {
          this.selectedRooms.delete(r);
        } else {
          const wasEmpty = this.selectedRooms.size === 0;
          this.selectedRooms.add(r);
          if (wasEmpty) this.syncAssignFromRoom(r);
        }
        this.render(true);
      });
    });
    el.querySelector('#btn-build-next')?.addEventListener('click', () => {
      this.host.playClick();
      if (nextEmpty !== undefined) this.open('build', nextEmpty, this.siteKey);
    });
    el.querySelectorAll<HTMLButtonElement>('[data-model]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        this.selectedModel = b.dataset.model as ModelKey;
        this.render(true);
      });
    });
    el.querySelectorAll<HTMLButtonElement>('[data-unlock-model]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        if (this.host.transact('master', { model: b.dataset.unlockModel })) this.render(true);
      });
    });
    el.querySelectorAll<HTMLButtonElement>('[data-prec]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        this.selectedPrecision = b.dataset.prec as PrecisionKey;
        this.render(true);
      });
    });
    el.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        this.selectedMode = b.dataset.mode as any;
        this.render(true);
      });
    });
    el.querySelectorAll<HTMLButtonElement>('[data-pdsplit]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        this.selectedPrefillCount = Number(b.dataset.pdsplit);
        this.render(true);
      });
    });
    el.querySelectorAll<HTMLButtonElement>('[data-ex]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        const eid = Number(b.dataset.ex);
        if (this.selectedExtraExperts.includes(eid)) {
          this.selectedExtraExperts = this.selectedExtraExperts.filter((x) => x !== eid);
        } else {
          this.selectedExtraExperts = [...this.selectedExtraExperts, eid].sort((a, b2) => a - b2);
        }
        this.render(true);
      });
    });
    el.querySelector('#btn-deploy')?.addEventListener('click', () => {
      this.host.playClick();
      if (
        this.host.transact('deploy', {
          members,
          model: this.selectedModel,
          precision: this.selectedPrecision,
          mode: this.selectedMode,
          prefill_count: this.selectedMode === 'pd' ? count : null,
          extra_experts: this.selectedExtraExperts.length > 0 ? this.selectedExtraExperts : null,
        })
      ) {
        this.selectedRooms.clear();
        this.close();
      }
    });
  }

  private renderMasterPanel(): void {
    const s = this.sim;
    const tech = glossary.isTechnical();
    const baseM = Math.max(1, C.multipliers[3]);

    const html = `
      <div class="card-desc" style="color:#c6d6c8">${esc(tm(tech, 'master.intro', 'master.introTech'))}</div>
      ${(['small', 'medium', 'large'] as ModelKey[])
        .map((model) => {
          const m = C.models[model];
          const mname = glossary.modelName(model);
          const expC = m.quality.compact.reduce((acc, p, idx) => acc + (p * C.multipliers[idx]) / baseM, 0);
          const expB = m.quality.base.reduce((acc, p, idx) => acc + (p * C.multipliers[idx]) / baseM, 0);
          const owned = s.masters.includes(model);
          const reason =
            s.completed < m.gate
              ? tm(tech, 'assign.needLetters', 'assign.needLettersTech', { gate: m.gate, cur: s.completed })
              : s.cash < m.price * 10000
                ? t('press.needsBucks', { cost: m.price })
                : null;
          return `
            <div class="section-label">${esc(mname.toUpperCase())}</div>
            <div class="card">
              ${statBarHtml(tm(tech, 'master.avgQuality', 'master.avgQualityTech'), Number(expB.toFixed(2)), 1.6, '#d5ab5f', '×')}
              <div class="card-desc" style="color:#b4c7b6">
                ${esc(tm(tech, 'master.slotSummary', 'master.slotSummaryTech', { base: m.base, compact: m.compact, mult: expC.toFixed(2) }))}
              </div>
              ${
                owned
                  ? `<button class="vbtn sel" data-assign-model="${model}" style="width:100%;justify-content:flex-start">${iconHtml(MODEL_ICONS[model])} ${esc(tm(tech, 'master.assignBtn', 'master.assignBtnTech', { name: mname }))}</button>`
                  : `<button class="vbtn" data-buy-model="${model}" style="width:100%;justify-content:flex-start" ${reason ? 'disabled' : ''}>${iconHtml(MODEL_ICONS[model])} ${esc(tm(tech, 'master.unlockBtn', 'master.unlockBtnTech', { price: m.price }))}</button>
                     ${reason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(reason)}</div>` : ''}`
              }
            </div>`;
        })
        .join('')}
    `;
    const el = this.setInspector(tm(tech, 'panels.masterTitle', 'panels.masterTitleTech'), 'model_large', html);
    el.querySelectorAll<HTMLButtonElement>('[data-assign-model]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        this.selectedModel = b.dataset.assignModel as ModelKey;
        this.open('assign', null, this.siteKey);
      });
    });
    el.querySelectorAll<HTMLButtonElement>('[data-buy-model]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        if (this.host.transact('master', { model: b.dataset.buyModel })) this.render(true);
      });
    });
  }

  private renderRouterPanel(): void {
    const s = this.sim;
    const tech = glossary.isTechnical();
    const policies: Array<['round' | 'least' | 'affinity', string, string, string]> = [
      ['round', glossary.label('router_round'), 'topo_replicas', tm(tech, 'router.roundDesc', 'router.roundDescTech')],
      ['least', glossary.label('router_least'), 'research_least', tm(tech, 'router.leastDesc', 'router.leastDescTech')],
      ['affinity', glossary.label('router_affinity'), 'research_affinity', tm(tech, 'router.affinityDesc', 'router.affinityDescTech')],
    ];
    const html = `
      <div class="section-label">${esc(tm(tech, 'router.header', 'router.headerTech'))}</div>
      ${policies
        .map(([pol, name, ic, desc]) => {
          const reason =
            pol === 'round' || s.researched.includes(pol) ? null : tm(tech, 'router.needCassette', 'router.needCassetteTech');
          return `
            <div class="card ${s.router === pol ? 'selected' : ''}">
              <button class="vbtn ${s.router === pol ? 'sel' : ''}" data-pol="${pol}" style="width:100%;justify-content:flex-start" ${reason ? 'disabled' : ''}>
                ${iconHtml(ic)} ${esc(name)}
              </button>
              ${reason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(reason)}</div>` : ''}
              <div class="card-desc" style="color:#a5baa8">${esc(desc)}</div>
            </div>`;
        })
        .join('')}
    `;
    const el = this.setInspector(tm(tech, 'panels.routerTitle', 'panels.routerTitleTech'), 'research_affinity', html);
    el.querySelectorAll<HTMLButtonElement>('[data-pol]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        if (this.host.transact('router', { policy: b.dataset.pol })) this.render(true);
      });
    });
  }

  private renderCutterPanel(): void {
    const s = this.sim;
    const n = s.tokenizers.length;
    const tech = glossary.isTechnical();
    const reason =
      n >= 3
        ? tm(tech, 'cutter.allFull', 'cutter.allFullTech')
        : s.cash < C.tokenizerPrice * 10000
          ? t('press.needsBucks', { cost: C.tokenizerPrice })
          : null;
    const html = `
      <div class="section-label">${esc(tm(tech, 'panels.cutterTitle', 'panels.cutterTitleTech'))}</div>
      <div class="card">
        ${statBarHtml(tm(tech, 'cutter.installed', 'cutter.installedTech'), n, 3, '#d5ab5f', ' / 3')}
        <button id="btn-add-cut" class="vbtn ${reason ? '' : 'sel'}" style="width:100%;justify-content:flex-start" ${reason ? 'disabled' : ''}>
          ${iconHtml('hud_wrench')} ${esc(tm(tech, 'cutter.addBtn', 'cutter.addBtnTech', { price: C.tokenizerPrice }))}
        </button>
        ${reason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(reason)}</div>` : ''}
      </div>
    `;
    const el = this.setInspector(tm(tech, 'panels.cutterTitle', 'panels.cutterTitleTech'), 'hud_wrench', html);
    el.querySelector('#btn-add-cut')?.addEventListener('click', () => {
      this.host.playClick();
      if (this.host.transact('tokenizer')) this.render(true);
    });
  }

  private renderOrderPanel(): void {
    const tech = glossary.isTechnical();
    const exNames = expertNames();
    const o = this.sim.orders[String(this.data)];
    if (!o) {
      this.setInspector(
        tm(tech, 'panels.orderTitle', 'panels.orderTitleTech'),
        'hud_calendar',
        `<div class="card-desc">${esc(tm(tech, 'order.departed', 'order.departedTech'))}</div>`,
      );
      return;
    }
    const syms = o.symbols.map((v) => exNames[v % 4]).join(' · ');
    const rem = Math.max(0, o.overall_deadline - this.sim.now);
    const barCol = rem > 65 ? '#2f9658' : rem > 28 ? '#d5ab5f' : '#ad4e43';
    const html = `
      <div class="section-label">${esc(tm(tech, 'order.heading', 'order.headingTech', { num: o.number }))}</div>
      <div class="card">
        <div class="card-desc" style="color:var(--cream)">
          ${esc(tm(tech, 'order.symbols', 'order.symbolsTech', { list: syms }))}<br/>
          ${esc(tm(tech, 'order.collected', 'order.collectedTech', { done: populated(o.delivered), req: o.required }))}<br/>
          ${esc(t('order.stage', { stage: localizeOrderPhase(o.phase, tech) }))}
        </div>
        ${statBarHtml(tm(tech, 'order.patience', 'order.patienceTech'), Number(rem.toFixed(1)), 225, barCol, t('units.sec'))}
      </div>
    `;
    this.setInspector(tm(tech, 'panels.orderTitle', 'panels.orderTitleTech'), 'hud_calendar', html);
  }

  private renderChartsPanel(): void {
    const season = this.host.season;
    const tech = glossary.isTechnical();
    const exNames = expertNames();
    const st = season.stats(this.siteKey);
    const sim = season.factories[this.siteKey];
    const sname = this.siteKey === 'player' ? this.host.workshopName() : SITES[this.siteKey].name;
    const secUnit = t('units.sec');
    const perSecUnit = t('units.perSec');
    const pctUnit = t('units.pct');
    const srv = st.serve_first_p95 !== null ? `${st.serve_first_p95.toFixed(2)}${secUnit}` : '—';
    const tot = st.first_p95 !== null ? `${st.first_p95.toFixed(2)}${secUnit}` : '—';
    const gap = st.gap_p95 !== null ? `${st.gap_p95.toFixed(2)}${secUnit}` : '—';
    const satStr = `${(st.season_satisfaction ?? st.satisfaction ?? 100).toFixed(0)}${pctUnit}`;
    const acts = sim.metrics.expert_activations ?? [0, 0, 0, 0];
    const maxAct = Math.max(1, ...acts);

    const plots: Array<[string, keyof SiteStats, string, string]> = [
      [t('charts.plotDelivered'), 'delivered', '', '#f4c76b'],
      [glossary.label('first_toy'), 'serve_first_p95', secUnit, '#5ce09e'],
      [glossary.label('between_toys'), 'gap_p95', secUnit, '#78ccf0'],
      [tm(tech, 'charts.plotFullLetter', 'charts.plotFullLetterTech'), 'bundle_p95', secUnit, '#ff8c7a'],
      [tm(tech, 'charts.plotRate', 'charts.plotRateTech'), 'throughput', perSecUnit, '#6ee8a8'],
      [tm(tech, 'charts.plotQueue', 'charts.plotQueueTech'), 'queue', '', '#f7a563'],
      [glossary.label('satisfied'), 'satisfaction', pctUnit, '#78ccf0'],
    ];

    const html = `
      <div class="section-label">${esc(sname.toUpperCase())}</div>
      <div class="card">
        <div class="card-desc" style="color:var(--cream);line-height:1.5">
          ${esc(t('charts.summaryLine1', { pts: `${fmtNum(Math.round(st.score))} ${t('units.pts')}`, deliv: fmtNum(st.delivered) }))}<br/>
          ${esc(t('charts.summaryLine2', { firstLbl: glossary.label('first_toy'), srv, tot }))}<br/>
          ${esc(t('charts.summaryLine3', { gapLbl: glossary.label('between_toys'), gap, satLbl: glossary.label('satisfied'), sat: satStr }))}
        </div>
      </div>

      ${
        acts.some((x) => x > 0)
          ? `
        <div class="section-label">${esc(tm(tech, 'charts.specialistLoad', 'charts.specialistLoadTech'))}</div>
        <div class="card">
          ${exNames.map((en, eid) => statBarHtml(en, acts[eid], maxAct, EXPERT_COLORS[eid])).join('')}
        </div>`
          : ''
      }

      <div class="section-label">${esc(t('charts.trendsHeader'))}</div>
      ${plots
        .map(([title, key, unit, color], i) => {
          const curVal = st[key];
          const fmtVal = typeof curVal === 'number' ? `${curVal.toFixed(unit === '' ? 0 : 1)}${unit}` : '—';
          return `
        <div class="card" style="padding:8px 10px;gap:5px">
          <div style="display:flex;justify-content:space-between;align-items:baseline">
            <span style="font-size:12px;font-weight:700;color:var(--gold-bright)">${esc(title)}</span>
            <span style="font-size:13px;font-weight:800;color:${color}">${esc(fmtVal)}</span>
          </div>
          <canvas class="chart-canvas" id="insp-chart-${i}" width="330" height="90"></canvas>
        </div>`;
        })
        .join('')}

      <button id="btn-ch-season" class="vbtn" style="width:100%;justify-content:flex-start">${iconHtml('hud_trophy')} ${esc(t('charts.openSeason'))}</button>
      ${!this.readOnly ? `<button id="btn-ch-save" class="vbtn" style="width:100%">${esc(t('charts.saveSeason'))}</button>` : ''}
    `;

    const el = this.setInspector(t('panels.chartsTitle'), 'hud_calendar', html);

    const hist = season.history;
    plots.forEach(([, key, unit, color], idx) => {
      const canvas = el.querySelector(`#insp-chart-${idx}`) as HTMLCanvasElement | null;
      if (!canvas) return;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#0d2520';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const series = hist.map((h) => h.factories[this.siteKey][key]).filter((v): v is number => typeof v === 'number');
      const padL = 40;
      const padR = 10;
      const padT = 10;
      const padB = 12;
      const plotW = canvas.width - padL - padR;
      const plotH = canvas.height - padT - padB;
      const maxV = unit === pctUnit ? 100 : Math.max(1, ...series, 1);

      if (series.length > 1) {
        ctx.strokeStyle = 'rgba(213, 171, 95, 0.24)';
        ctx.lineWidth = 1;
        ctx.fillStyle = '#c5d8c5';
        ctx.font = '600 10px "Segoe UI", "PingFang SC", "Hiragino Sans", "Malgun Gothic", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (const frac of [0, 0.5, 1]) {
          const y = padT + (1 - frac) * plotH;
          ctx.beginPath();
          ctx.moveTo(padL, y);
          ctx.lineTo(canvas.width - padR, y);
          ctx.stroke();
          const tick = frac * maxV;
          const lbl = tick >= 100 ? Math.round(tick).toString() : tick.toFixed(unit === '' && maxV > 5 ? 0 : 1);
          ctx.fillText(`${lbl}${unit}`, padL - 5, y);
        }
        ctx.beginPath();
        for (let i = 0; i < series.length; i++) {
          const x = padL + (i / (series.length - 1)) * plotW;
          const y = padT + (1 - Math.min(1, series[i] / maxV)) * plotH;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.6;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.lineTo(padL + plotW, padT + plotH);
        ctx.lineTo(padL, padT + plotH);
        ctx.closePath();
        ctx.fillStyle = color + '2a';
        ctx.fill();
      } else {
        ctx.strokeStyle = 'rgba(213, 171, 95, 0.16)';
        ctx.lineWidth = 1;
        ctx.strokeRect(10.5, 10.5, canvas.width - 21, canvas.height - 21);
        ctx.fillStyle = '#9fb3a5';
        ctx.font = '12px "Segoe UI", "PingFang SC", "Hiragino Sans", "Malgun Gothic", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(t('charts.collecting'), canvas.width * 0.5, canvas.height * 0.5);
      }
    });

    el.querySelector('#btn-ch-season')!.addEventListener('click', () => {
      this.host.playClick();
      this.host.visitSite('santa');
      this.open('season', null, 'player');
    });
    el.querySelector('#btn-ch-save')?.addEventListener('click', () => {
      this.host.playClick();
      this.host.saveCampaign();
    });
  }

  private renderSeasonPanel(): void {
    const season = this.host.season;
    const keys: SiteKey[] = ['player', 'vixen', 'snowglobe'];
    const stats = {
      player: season.stats('player'),
      vixen: season.stats('vixen'),
      snowglobe: season.stats('snowglobe'),
    };
    const ranked = keys.slice().sort((a, b) => stats[b].score - stats[a].score);
    const topScore = Math.max(100, ...keys.map((k) => stats[k].score));

    const html = `
      <div class="section-label">${esc(season.finished ? t('season.finishedHeader') : t('units.daysUntilChristmas', { n: season.days_left }))}</div>
      <div class="card-desc" style="color:#c6d6c8">${esc(t('season.rankDesc'))}</div>
      ${ranked
        .map((k, idx) => {
          const st = stats[k];
          const sname = k === 'player' ? this.host.workshopName() : SITES[k].name;
          return `
            <div class="card ${k === 'player' ? 'selected' : ''}">
              <button class="vbtn ${k === 'player' ? 'sel' : ''}" data-visit="${k}" style="width:100%;justify-content:flex-start">
                ${iconHtml(idx === 0 ? 'hud_trophy' : 'hud_calendar')} ${esc(t('season.inspectSite', { rank: idx + 1, name: sname }))}
              </button>
              ${statBarHtml(sname, Math.round(st.score), topScore, SITE_COLORS[k], ` ${t('units.pts')}`)}
              <div class="card-desc" style="color:#b4c7b6">${esc(
                t('season.siteStats', {
                  deliv: fmtNum(st.delivered),
                  done: fmtNum(st.sleds),
                  part: fmtNum(st.failed),
                }),
              )}</div>
            </div>`;
        })
        .join('')}
      ${
        season.finished
          ? `<button id="btn-s-ending" class="vbtn red-btn" style="width:100%;justify-content:flex-start">${iconHtml('hud_trophy')} ${esc(t('season.openEnding'))}</button>`
          : ''
      }
      <button id="btn-s-lb" class="vbtn" style="width:100%;justify-content:flex-start">${iconHtml('hud_trophy')} ${esc(t('season.openLb'))}</button>
      <button id="btn-s-save" class="vbtn" style="width:100%">${esc(t('season.saveSeason'))}</button>
    `;
    const el = this.setInspector(t('panels.seasonTitle'), 'hud_trophy', html);
    el.querySelectorAll<HTMLButtonElement>('[data-visit]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        const k = b.dataset.visit as SiteKey;
        this.host.visitSite(k);
        this.open('charts', null, k);
      });
    });
    el.querySelector('#btn-s-ending')?.addEventListener('click', () => {
      this.host.playClick();
      this.open('ending');
    });
    el.querySelector('#btn-s-lb')!.addEventListener('click', () => {
      this.host.playClick();
      this.lbReturn = null;
      this.open('leaderboard');
    });
    el.querySelector('#btn-s-save')!.addEventListener('click', () => {
      this.host.playClick();
      this.host.saveCampaign();
    });
  }

  private renderWrappingPanel(): void {
    const tech = glossary.isTechnical();
    const title = tm(tech, 'panels.wrappingTitle', 'panels.wrappingTitleTech');
    const html = `
      <div class="section-label">${esc(title)}</div>
      <div class="card">
        <div class="card-desc" style="color:var(--cream)">${esc(tm(tech, 'wrapping.body', 'wrapping.bodyTech'))}</div>
      </div>
    `;
    this.setInspector(title, 'hud_trophy', html);
  }
}
