/**
 * Icon-led Victorian screen-space inspectors, Start Menu, Quick Guide,
 * Hall of Fame & Awards, and Christmas Morning Ending Modal.
 * Faithful 1:1 port of `game/interface.py` with strict Cozy-Lore vs Real-Terms separation.
 */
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
  workshopName(): string;
  setWorkshopName(name: string): void;
  setDifficulty(diff: DifficultyKey): void;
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

const EXPERT_NAMES = ['Star', 'Fir', 'Bell', 'Heart'];
const EXPERT_COLORS = ['#d5ab5f', '#2f9658', '#c88052', '#ad4e43'];

/** Exact Cozy Lore descriptions from game/interface.py:16-30. */
const RESEARCH_TAGS: Record<string, string> = {
  tray: 'Press Disk · Hold several wish letters on one press at once',
  continuous: 'Press Disk · Slide a new letter in as soon as one finishes (no wave stall)',
  paging: 'Press Disk · Place wish symbols in any free cabinet slots (no wasted gaps)',
  prefix: 'Press Disk · Reuse matching wish-letter openings across letters without recarving',
  packing: 'Press Disk · Tuck 2 wish symbols per cabinet slot (doubles room; 2-symbol openings; slight finish softness)',
  chunking: 'Press Disk · Slice new letters into tiny bites between toy stamps so sleds stay smooth',
  compact: 'Mould Plan (Instant) · Slimmer Rudolph & Kringle moulds leave more free cabinet slots',
  tensor: 'Setup Plan (Instant) · Link 2+ presses together to share one giant toy mould',
  least: 'Router Cassette (Instant) · Send letters to the press with the lightest work & shortest ride',
  affinity: 'Router Cassette (Instant) · Send letters to presses that already hold the same saved opening',
  pd: 'Setup Plan (Instant) · Dedicate rooms to prepping letters vs smooth toy stamping',
  experts: 'Setup Plan (Instant) · Split Kringle-MoE’s 4 Star/Fir/Bell/Heart specialists across rooms',
  redundant: 'Setup Plan (Instant) · Duplicate the busiest Star & Fir specialists to clear hot-symbol jams',
};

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

function iconHtml(name: string, cls = ''): string {
  return `<img src="./assets/icons/${name}.png" alt="" class="${cls}" />`;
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
      if (owned.length > 0 && Array.from(this.selectedRooms).every((r) => !owned.includes(r))) {
        this.selectedRooms = new Set(owned);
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
      if (this.kind === 'start') this.renderStartModal();
      else if (this.kind === 'guide') this.renderGuideModal();
      else if (this.kind === 'ending') this.renderEndingModal();
      else if (this.kind === 'leaderboard') this.renderLeaderboardModal();
      return;
    }

    this.modalBackdrop.classList.add('hidden');
    this.inspectorEl.classList.remove('hidden');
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

  private setInspector(title: string, icon: string, bodyHtml: string): HTMLElement {
    this.inspectorEl.innerHTML = `
      <div class="insp-header">
        <div class="insp-title-wrap">
          ${iconHtml(icon)}
          <div class="insp-title">${esc(title)}</div>
        </div>
        <button class="insp-close" id="insp-close-btn" title="Close [Esc]">×</button>
      </div>
      <div class="insp-body">${bodyHtml}</div>
    `;
    this.inspectorEl.querySelector('#insp-close-btn')!.addEventListener('click', () => {
      this.host.playClick();
      this.close();
    });
    return this.inspectorEl;
  }

  // =========================================================================
  // MODALS (1:1 Port of game/interface.py:279-890)
  // =========================================================================

  private renderStartModal(): void {
    const tech = glossary.isTechnical();
    const hasSave = this.host.hasSavedCampaign();
    const diff = this.host.selectedDifficulty;
    const name = this.host.workshopName();
    const audio = this.host.getAudioState();
    const rivalSub = tech
      ? '90 days to grow from 1 toy press and out-deliver Vixen’s Mill (vLLM) & Snowglobe Works (SGLang).'
      : '90 days to grow from 1 toy press and out-deliver Vixen’s Mill & Snowglobe Works before Christmas.';

    const s = this.host.season.player;
    const gpusN = s.gpus.filter((g) => g.status !== 'EMPTY').length;
    const svDiff = this.host.season.difficulty.charAt(0).toUpperCase() + this.host.season.difficulty.slice(1);
    const saveSub = `${svDiff} · ${this.host.season.days_left}d left · ${Math.floor(s.cash / 10000).toLocaleString()} Bucks · ${gpusN} press${gpusN !== 1 ? 'es' : ''}`;

    this.modalBox.style.width = 'min(640px, 94vw)';
    this.modalBox.innerHTML = `
      <div class="modal-hero" style="justify-content:space-between;text-align:center">
        ${iconHtml('hud_trophy')}
        <div style="flex:1">
          <h2 style="color:var(--gold-bright);letter-spacing:0.04em">SANTA’S WORKSHOP</h2>
          <div class="sub" style="color:var(--cream)">A LITTLE INFERENCE MAGIC</div>
        </div>
        ${iconHtml('topo_moe')}
      </div>
      <div class="modal-body">
        <div class="card-desc" style="text-align:center;color:#d0e0cf;font-size:13px">${esc(rivalSub)}</div>

        <div class="card">
          <div class="card-row" style="gap:8px">
            <span class="section-label" style="margin:0;white-space:nowrap">WORKSHOP NAME:</span>
            <input id="inp-workshop-name" class="text-input" maxlength="24" value="${esc(name)}" placeholder="Your Workshop" style="flex:1;padding:6px 10px" />
            <button id="btn-apply-name" class="vbtn gold-txt">Apply</button>
          </div>
        </div>

        ${
          hasSave
            ? `<button id="btn-resume" class="vbtn sel" style="height:56px;width:100%;justify-content:flex-start;padding:0 16px;gap:14px">
                ${iconHtml('hud_calendar')}
                <div style="text-align:left">
                  <div style="font-size:14.5px;font-weight:700;color:var(--gold-bright)">CONTINUE SAVED SEASON</div>
                  <div style="font-size:11.5px;color:var(--cream);font-weight:400">${esc(saveSub)}</div>
                </div>
              </button>`
            : ''
        }

        <div class="card">
          <div class="card-row" style="gap:8px">
            <span class="section-label" style="margin:0;white-space:nowrap">DIFFICULTY:</span>
            <div class="btn-row" style="flex:1">
              ${(['easy', 'medium', 'hard'] as DifficultyKey[])
                .map(
                  (d) =>
                    `<button class="vbtn ${diff === d ? 'sel' : ''}" data-diff="${d}">${DIFFICULTIES[d].name}</button>`,
                )
                .join('')}
            </div>
          </div>
        </div>

        <button id="btn-new-run" class="vbtn red-btn" style="height:56px;width:100%;justify-content:flex-start;padding:0 16px;gap:14px">
          ${iconHtml('hw_A100')}
          <div style="text-align:left">
            <div style="font-size:14px;font-weight:700;color:var(--cream)">START FRESH 90-MINUTE SEASON (${DIFFICULTIES[diff].name.toUpperCase()})</div>
            <div style="font-size:11.5px;color:var(--gold-bright);font-weight:400">${esc(DIFFICULTIES[diff].desc)}</div>
          </div>
        </button>

        <div class="card">
          <div class="card-row" style="gap:10px">
            <span style="font-size:12.5px;color:var(--cream);font-weight:600">MUSIC: ${esc(audio.track)}</span>
            <div style="display:flex;align-items:center;gap:8px">
              <button id="btn-start-mute" class="vbtn" style="height:28px;padding:0 8px">${audio.muted ? '🔇' : '🔊'}</button>
              <input id="inp-start-vol" type="range" min="0" max="50" value="${audio.muted ? 0 : Math.round(audio.volume * 100)}" style="width:110px;accent-color:var(--gold)" />
              <span id="lbl-start-vol" style="font-size:12px;color:${audio.muted ? '#9cb3a3' : 'var(--gold-bright)'};min-width:44px;text-align:right">${audio.muted ? 'Muted' : `${audio.percent}%`}</span>
            </div>
          </div>
        </div>

        <div class="btn-row">
          <button id="btn-open-guide" class="vbtn gold-txt">${hasSave ? 'Quick Guide' : 'How to Play (Quick Guide)'}</button>
          ${hasSave ? `<button id="btn-save-now" class="vbtn sel">Save Now</button>` : ''}
          <button id="btn-open-lb" class="vbtn gold-txt">${hasSave ? 'Hall of Fame' : 'Hall of Fame & Awards'}</button>
          ${hasSave ? `<button id="btn-close-start" class="vbtn">Close</button>` : ''}
        </div>

        <div class="btn-row">
          <button id="btn-export-save" class="vbtn" style="height:28px;font-size:11.5px">Export Save JSON</button>
          <button id="btn-import-save" class="vbtn" style="height:28px;font-size:11.5px">Import Save JSON</button>
        </div>
      </div>
    `;

    const nameInp = this.modalBox.querySelector('#inp-workshop-name') as HTMLInputElement;
    const commitName = () => this.host.setWorkshopName(nameInp.value);
    nameInp.addEventListener('change', commitName);
    this.modalBox.querySelector('#btn-apply-name')!.addEventListener('click', () => {
      this.host.playClick();
      commitName();
      this.host.tell(`Workshop named "${this.host.workshopName()}"`);
    });

    this.modalBox.querySelectorAll<HTMLButtonElement>('[data-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.host.playClick();
        commitName();
        this.host.setDifficulty(btn.dataset.diff as DifficultyKey);
        this.renderStartModal();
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
      if (lbl) lbl.textContent = st.muted ? 'Muted' : `${st.percent}%`;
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
    this.modalBox.querySelector('#btn-close-start')?.addEventListener('click', () => {
      this.host.playClick();
      commitName();
      this.close();
    });
    this.modalBox.querySelector('#btn-export-save')!.addEventListener('click', () => {
      this.host.playClick();
      this.host.exportSaveJson();
    });
    this.modalBox.querySelector('#btn-import-save')!.addEventListener('click', () => {
      this.host.playClick();
      this.host.triggerImportSaveJson();
    });
  }

  /** Exact 1:1 port of game/interface.py:476-570 (build_guide_modal) — ZERO leaked ML jargon! */
  private renderGuideModal(): void {
    const techOn = glossary.isTechnical();
    const fromMenu = this.guideReturn === 'start';

    const steps: Array<[string, string, string]> = [
      [
        'hud_coin',
        '1. LETTERS → TOYS → WISH BUCKS',
        'Mail elves bring children’s wish letters to Reception. Cutters slice each letter into pieces, Toy Presses craft presents, and delivery elves haul loaded sleds to Santa — paying you Wish Bucks!',
      ],
      [
        'hw_A100',
        '2. GROW YOUR FLOOR  (Click Empty Room or Press B)',
        'You start with 1 Snowflake press in Room 1. Save 90 Wish Bucks and click ANY empty room (2–8) or the Build button [B] to add presses and serve more sleds at once.',
      ],
      [
        'research_tray',
        '3. RESEARCH & SAFE ROLLOUTS  (Press R)',
        'Unlock bigger trays, non-stop refills, smarter routing, and storm-proof lines. Try Canary Probe to test new updates on 1 room first so bugs never halt your whole workshop!',
      ],
      [
        'topo_moe',
        '4. BETTER BLUEPRINTS & SPECIALIST SETUPS  (Press P)',
        'Unlock Rudolph-70B and Kringle-MoE for higher-grade gifts worth way more Quality Points. Try Prepare → Make pools for ultra-smooth toy pacing, or split Kringle’s 4 Specialists across rooms for huge output!',
      ],
    ];

    this.modalBox.style.width = 'min(740px, 94vw)';
    this.modalBox.innerHTML = `
      <div class="modal-hero" style="justify-content:space-between;text-align:center">
        ${iconHtml('hud_calendar')}
        <div style="flex:1">
          <h2 style="color:var(--gold-bright)">HOW YOUR WORKSHOP WORKS</h2>
          <div class="sub" style="color:var(--cream)">Four easy steps to beat Vixen’s Mill &amp; Snowglobe Works before Christmas (90 days)</div>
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
          <div class="section-label" style="margin:0 0 4px">CONTROLS &amp; SHORTCUTS</div>
          <div class="card-desc" style="color:var(--cream);line-height:1.55">
            <b>Camera:</b> WASD / Drag Pan · Mouse Wheel Zoom &amp; Scroll · Q/E Rotate · T Tilt · V Walls · F1–F4 Sites · HOME Map<br/>
            <b>Workshop:</b> B Build · R Research · P (or M) Blueprints · C Performance · L Season · SPACE Pause · 1/2/3 Speed · X Mute · F5 Save
          </div>
        </div>

        <div class="card-row" style="margin-top:4px;gap:12px">
          <button id="btn-guide-go" class="vbtn ${fromMenu ? '' : 'sel'}" style="flex:1;height:42px;font-size:13.5px">
            ${fromMenu ? '← BACK TO MENU' : 'OPEN THE WORKSHOP!  (1× SPEED)'}
          </button>
          <button id="btn-toggle-tech" class="vbtn ${techOn ? 'sel' : ''}" style="height:34px;font-size:11.5px;color:${techOn ? 'var(--gold-bright)' : '#9cb3a3'}">
            ${techOn ? 'Real Terms: ON' : 'Real Terms: OFF'}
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
    this.modalBox.querySelector('#btn-toggle-tech')!.addEventListener('click', () => {
      this.host.playClick();
      glossary.toggleTechnical();
      this.host.onGlossaryChanged();
      this.renderGuideModal();
    });
  }

  /** Exact 1:1 port of game/interface.py:574-709 (build_ending_modal). */
  private renderEndingModal(): void {
    const season = this.host.season;
    const keys: SiteKey[] = ['player', 'vixen', 'snowglobe'];
    const stats = {
      player: season.officialStats('player'),
      vixen: season.officialStats('vixen'),
      snowglobe: season.officialStats('snowglobe'),
    };
    const ranked = keys.slice().sort((a, b) => stats[b].score - stats[a].score);
    const place = ranked.indexOf('player') + 1;
    const diffLbl = season.difficulty.toUpperCase();
    const placeTitle = {
      1: `1ST PLACE — CHRISTMAS CHAMPION!  (${diffLbl})`,
      2: `2ND PLACE — PHOTO FINISH!  (${diffLbl})`,
      3: `3RD PLACE — GRAND WORKSHOP SEASON!  (${diffLbl})`,
    }[place]!;

    let playerTopo = 'Independent Presses';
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
        const srvTtft = st.serve_first_p95 !== null ? `${st.serve_first_p95.toFixed(1)}s` : '—';
        const gap95 = st.gap_p95 !== null ? `${st.gap_p95.toFixed(2)}s` : '—';
        const sat = `${(st.season_satisfaction ?? st.satisfaction ?? 100).toFixed(0)}%`;
        const can = sim.metrics.rollouts_canary_caught ?? 0;
        const exSum = (sim.metrics.expert_activations ?? [0, 0, 0, 0]).reduce((a, b) => a + b, 0);
        const badge = isPlayer
          ? `<div style="font-size:11px;color:var(--gold-bright);text-align:center;margin-top:4px">Canary catches: ${can}${exSum ? ` · Specialist hops: ${exSum.toLocaleString()}` : ''}</div>`
          : '';

        const rows: Array<[string, string]> = [
          ['Toys Delivered', st.delivered.toLocaleString()],
          ['Complete / Partial', `${st.sleds.toLocaleString()} / ${st.failed.toLocaleString()}`],
          [glossary.label('first_toy'), srvTtft],
          [glossary.label('between_toys'), gap95],
          [glossary.label('satisfied'), sat],
          ['Workshop Setup', `${gpusN}× · ${topoTxt}`],
        ];
        return `
          <div class="card ${isPlayer ? 'selected' : ''}" style="flex:1;min-width:210px;padding:10px">
            <div style="background:${SITE_COLORS[key]};color:var(--cream);font-weight:700;font-size:12px;text-align:center;padding:4px 6px;border-radius:6px">#${idx + 1}  ${esc(sname.toUpperCase())}</div>
            <div style="display:flex;align-items:center;justify-content:center;gap:10px;margin:8px 0 4px">
              <img src="./assets/icons/${topoIcon}.png" alt="" style="width:34px;height:34px;object-fit:contain" />
              <div>
                <div style="font-size:24px;font-weight:700;color:var(--gold-bright);line-height:1">${Math.round(st.score).toLocaleString()}</div>
                <div style="font-size:10px;color:#c6d6c8;letter-spacing:0.05em">QUALITY POINTS</div>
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
        ? 'AWARDS EARNED:  ' +
          earned
            .slice(0, 4)
            .map((aid) => awardsMod.awardTitle(aid))
            .join('  ·  ') +
          (earned.length > 4 ? `  ·  +${earned.length - 4} more` : '')
        : 'WORKSHOP NOTE:  Check the Trophy Case in Hall of Fame for 12 playstyle challenges!';
    const santaNote =
      place === 1
        ? `“Splendid craftsmanship, Head Elf! From a single Snowflake press to ${playerTopo}, you delivered ${pSt.delivered.toLocaleString()} toys and beat both rival workshops by ${Math.round(margin).toLocaleString()} pts. The reindeer are fed and hot cocoa is waiting!”  — Santa`
        : place === 2
          ? `“What a thrilling North Pole race! Your ${playerTopo} delivered ${pSt.delivered.toLocaleString()} gifts and finished just ${Math.round(Math.abs(margin)).toLocaleString()} pts shy of first — one more upgrade next season takes the crown!”  — Santa`
          : `“Every gift counts on Christmas Eve! Your ${playerTopo} sent ${pSt.delivered.toLocaleString()} toys to the sleigh. Try adding presses early and testing Prepare → Make or Kringle-MoE next season!”  — Santa`;

    this.modalBox.style.width = 'min(820px, 95vw)';
    this.modalBox.innerHTML = `
      <div class="modal-hero" style="justify-content:space-between;text-align:center">
        ${iconHtml('hud_trophy')}
        <div style="flex:1">
          <h2 style="color:var(--gold-bright)">CHRISTMAS MORNING</h2>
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
          <button id="btn-overtime" class="vbtn sel" style="height:40px">CONTINUE SANDBOX</button>
          <button id="btn-end-lb" class="vbtn gold-txt" style="height:40px">${iconHtml('hud_trophy')} HALL OF FAME &amp; AWARDS</button>
          <button id="btn-end-new" class="vbtn red-btn" style="height:40px">NEW 90-MIN SEASON</button>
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
          <h2>Hall of Fame &amp; Trophy Case</h2>
          <div class="sub">Local Season Runs &amp; 12 Playstyle Awards (${unlocked.size} / ${awardsMod.AWARDS.length} unlocked)</div>
        </div>
        <button id="btn-lb-close" class="vbtn">← ${this.lbReturn ? 'Back' : 'Close'}</button>
      </div>
      <div class="modal-body">
        <div class="btn-row">
          ${(['all', 'easy', 'medium', 'hard'] as const)
            .map((d) => `<button class="vbtn ${this.lbDiff === d ? 'sel' : ''}" data-lb-diff="${d}">${d === 'all' ? 'All Difficulties' : DIFFICULTIES[d].name}</button>`)
            .join('')}
        </div>
        <div class="btn-row">
          ${([
            ['score', 'Sort: Quality Points'],
            ['first_toy', `Sort: ${glossary.label('first_toy')}`],
            ['between_toys', `Sort: ${glossary.label('between_toys')}`],
          ] as const)
            .map(([k, lbl]) => `<button class="vbtn ${this.lbSort === k ? 'sel' : ''}" data-lb-sort="${k}">${esc(lbl)}</button>`)
            .join('')}
        </div>

        <div class="section-label">Local Hall of Fame</div>
        ${
          entries.length === 0
            ? `<div class="card"><div class="card-desc">Complete a 90-day season to record your first official Hall of Fame entry!</div></div>`
            : entries
                .slice(0, 10)
                .map(
                  (e, idx) => `
              <div class="card">
                <div class="card-row">
                  <div class="card-head">#${idx + 1} · ${esc(e.player_name)} <span class="badge">${e.difficulty}</span></div>
                  <span class="badge ok">${Math.round(e.score).toLocaleString()} pts</span>
                </div>
                <div class="card-desc">${e.delivered.toLocaleString()} toys · ${e.season_satisfaction.toFixed(0)}% satisfied · ${esc(e.architecture)} · ${e.awards.length} awards</div>
              </div>`,
                )
                .join('')
        }

        <div class="section-label">Trophy Case (12 Playstyle Awards)</div>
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
  // RIGHT-SIDE SCREEN-SPACE INSPECTORS (1:1 Port of game/interface.py:906-1448)
  // =========================================================================

  private renderReferencePanel(): void {
    const s = this.sim;
    const pd = s.router === 'affinity';
    const tech = glossary.isTechnical();
    const sname = SITES[this.siteKey].name;
    const html = `
      <div class="section-label">${esc(sname.toUpperCase())}</div>
      <div class="card">
        <div class="card-head" style="color:var(--gold-bright)">
          ${esc(pd ? (tech ? 'SGLang-inspired 5P : 3D Disaggregated Pool' : '5 Prepare : 3 Make Specialist Pool') : tech ? 'vLLM V1-inspired 8× Unified Replicas' : '8 × Independent Press Floor')}
        </div>
        <div class="card-desc">
          ${
            pd
              ? tech
                ? '8 × H200 (40 HBM pages) · Compact 70B Dense<br/>Radix Tree Cache · Prefix-Affinity Router · Isolated Decode'
                : '8 × Glacier 40 · Compact Rudolph-70B<br/>Saved Openings · Opening-Aware Router · Dedicated Stamping Rooms'
              : tech
                ? '8 × H200 (40 HBM pages) · Compact 70B Dense<br/>Continuous · Elastic Paged · Chunked Prefill · Prefix Reuse'
                : '8 × Glacier 40 · Compact Rudolph-70B<br/>Replenishing Trays · Indexed Slots · Measured Feeding · Saved Openings'
          }
        </div>
      </div>
      <button id="btn-ref-charts" class="vbtn" style="width:100%">${iconHtml('hud_calendar')} View performance charts</button>
    `;
    const el = this.setInspector(sname.toUpperCase(), 'hud_trophy', html);
    el.querySelector('#btn-ref-charts')!.addEventListener('click', () => {
      this.host.playClick();
      this.open('charts', null, this.siteKey);
    });
  }

  /** Exact 1:1 port of game/interface.py:906-1027 (show_press). */
  private renderPressPanel(): void {
    const tech = glossary.isTechnical();
    const gpuId = Number(this.data ?? 0);
    const s = this.sim;
    const gpu = s.gpus[gpuId];
    if (!gpu || gpu.status === 'EMPTY') {
      const html = `
        <div class="card-desc">${tech ? 'Empty GPU slot.' : 'Empty press room.'}</div>
        <button id="btn-empty-build" class="vbtn sel" style="width:100%">${iconHtml('hw_H100')} ${tech ? 'Provision a new GPU' : 'Build a new press'}</button>`;
      const el = this.setInspector(tech ? 'GPU WORKER' : 'TOY PRESS', 'hw_H100', html);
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
      whole: tech ? 'Data-Parallel Replica' : 'Independent Press',
      prefill: tech ? 'Prefill Pool (P)' : 'Prepare Press (P)',
      decode: tech ? 'Decode Pool (D)' : 'Make Press (D)',
      moe_main: tech ? 'MoE Main (EP)' : 'MoE Main Press',
      moe_dual: tech ? 'MoE Dual-Role (EP)' : 'MoE Dual-Role Press',
      moe_expert: 'MoE Expert Satellite',
    };
    let roleStr = T > 1 ? (tech ? `Tensor Parallel (TP-${T})` : `Linked TP-${T}`) : roleTags[g.role] ?? g.role;
    if (g.experts && g.experts.length > 0) {
      roleStr += ' · ' + g.experts.map((e) => (tech ? `E${e}` : EXPERT_NAMES[e])).join('/');
    }
    const precLbl = tech ? (g.precision === 'compact' ? 'quantized' : 'fp16/bf16') : g.precision;
    const statusMap = tech
      ? { READY: 'Idle', COMPUTING: 'Running', INSTALLING: 'Deploying', REPAIRING: 'Recovering' }
      : { READY: 'Idle', COMPUTING: 'Crafting', INSTALLING: 'Installing', REPAIRING: 'Repairing' };
    const statusWord = (statusMap as Record<string, string>)[gpu.status] ?? gpu.status;

    const segments: Array<[string, number, string]> = [
      [glossary.label('mould'), m.WEIGHT, '#b88652'],
      [tech ? 'EP Workspace' : 'Workspace', m.FEATURE_WORKSPACE ?? 0, '#c88052'],
      [tech ? 'Live KV' : 'Active', m.LIVE_KV, '#d65e36'],
      [tech ? 'Reserved KV' : 'Reserved', m.RESERVED_KV, '#e8b638'],
      [glossary.label('saved'), m.IDLE_PREFIX, '#2f9658'],
      ['Free', m.FREE, '#c8c2b0'],
    ];

    const hasTray = g.features.includes('tray');
    const trayReason = hasTray
      ? null
      : tech
        ? 'Research Static Batching (press R) to run multiple requests per GPU.'
        : 'Research Adjustable Tray (press R) to serve multiple orders per press.';
    const contReason = g.features.includes('continuous')
      ? null
      : tech
        ? 'Research Continuous Batching (R) first.'
        : 'Research Replenishing Trays (R) first.';
    const pageReason = g.features.includes('paging')
      ? null
      : tech
        ? 'Research PagedAttention (R) first.'
        : 'Research Indexed Addressing (R) first.';
    const chunkReason = g.features.includes('chunking')
      ? null
      : tech
        ? 'Research Chunked Prefill (R) first.'
        : 'Research Measured Feeding (R) first.';
    const nextChunk = settings.mixed_budget === 1 ? 2 : settings.mixed_budget === 2 ? 4 : settings.mixed_budget === 4 ? 8 : 1;

    const upgrades = (Object.entries(C.hardware) as [HardwareKey, (typeof C.hardware)[HardwareKey]][]).filter(
      ([, h]) => h.price - hw.price > 0,
    );

    const html = `
      <div class="card" style="flex-direction:row;align-items:center;gap:10px">
        <img src="./assets/icons/${HW_ICONS[gpu.hardware]}.png" alt="" style="width:40px;height:40px;object-fit:contain" />
        <div style="flex:1;min-width:0">
          <div style="font-size:14px;font-weight:700;color:var(--gold-bright)">${tech ? 'GPU' : 'Room'} ${gpuId + 1} · ${esc(glossary.hwName(gpu.hardware))}</div>
          <div style="font-size:12px;color:var(--cream)">${esc(glossary.modelName(g.model))} (${esc(precLbl)}) · ${esc(roleStr)}</div>
          <div style="font-size:11.5px;color:#b4c7b6">${esc(statusWord)} · ${tech ? 'Requests' : 'Orders'}: ${g.executions.length} / ${settings.B}</div>
        </div>
        <img src="./assets/icons/${MODEL_ICONS[g.model]}.png" alt="" style="width:36px;height:36px;object-fit:contain" />
      </div>

      <div class="section-label">${esc(glossary.label('slots').toUpperCase())} (${hw.capacity} TOTAL)</div>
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

      ${
        this.readOnly
          ? `
        <div class="section-label">FIXED REFERENCE PRESET</div>
        <div class="card-desc">
          ${
            tech
              ? `Max batch (B): ${settings.B} · Decode cap: ${settings.decode_limit} · Chunk cap: ${settings.mixed_budget}<br/>${settings.mode} · ${settings.reservation} · Router: ${esc(glossary.label('router_' + s.router))}`
              : `Orders per press: ${settings.B} · Making batch: ${settings.decode_limit}<br/>${settings.mode} · ${settings.reservation} · Router: ${esc(glossary.label('router_' + s.router))}`
          }
        </div>
        <button id="btn-ro-charts" class="vbtn" style="width:100%">${iconHtml('hud_calendar')} View performance charts</button>`
          : `
        <div class="section-label">${tech ? 'SCHEDULER CONTROLS' : 'PRESS CONTROLS'}</div>
        <button id="btn-auto-tune" class="vbtn ${settings.automatic ? 'sel' : ''}" style="width:100%">
          ${settings.automatic ? 'Automatic tuning: ON (Recommended)' : 'Restore automatic tuning'}
        </button>
        ${
          settings.automatic && (tech ? g.tune_note_tech : g.tune_note)
            ? `<div class="card-desc" style="color:#d9e8cb;font-size:11.5px;background:rgba(213,171,95,0.10);border:1px solid rgba(213,171,95,0.28);border-radius:7px;padding:5px 8px">${esc((tech ? g.tune_note_tech : g.tune_note)!)}</div>`
            : ''
        }
        <div class="btn-row">
          <button id="btn-b-plus" class="vbtn" ${trayReason ? 'disabled' : ''}>${tech ? 'Max Batch (B) +1' : 'Tray +1'}</button>
          ${hasTray ? `<button id="btn-b-minus" class="vbtn">${tech ? 'Max Batch (B) −1' : 'Tray −1'}</button>` : ''}
        </div>
        ${trayReason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(trayReason)}</div>` : ''}

        ${
          hasTray
            ? `
          <button id="btn-fine-toggle" class="vbtn ${this.showFineTuning ? 'sel' : ''}" style="width:100%">
            ${this.showFineTuning ? 'Advanced Fine Tuning [▲]' : 'Advanced Fine Tuning [▼]'}
          </button>
          ${
            this.showFineTuning
              ? `
            <div class="card" style="gap:6px">
              <div class="card-desc" style="color:#c6d6c8">
                ${
                  tech
                    ? `Decode batch cap: ${settings.decode_limit} · Prefill chunk cap: ${settings.mixed_budget}`
                    : `Toys stamped together: ${settings.decode_limit} · Prep chunk: ${settings.mixed_budget}`
                }
              </div>
              <div class="btn-row">
                <button id="btn-dec-plus" class="vbtn">${tech ? 'Decode Batch Cap +1' : 'Making Batch +1'}</button>
                <button id="btn-dec-minus" class="vbtn">${tech ? 'Decode Batch Cap −1' : 'Making Batch −1'}</button>
              </div>
              <button id="btn-mode-toggle" class="vbtn" style="width:100%" ${contReason ? 'disabled' : ''}>
                ${iconHtml('research_continuous')}
                ${
                  tech
                    ? settings.mode === 'STATIC'
                      ? 'Use Continuous Batching'
                      : 'Use Static Batching'
                    : settings.mode === 'STATIC'
                      ? 'Use Continuous Refill'
                      : 'Use Fixed Wave'
                }
              </button>
              ${contReason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(contReason)}</div>` : ''}
              <button id="btn-res-toggle" class="vbtn" style="width:100%" ${pageReason ? 'disabled' : ''}>
                ${iconHtml('research_paging')}
                ${
                  tech
                    ? settings.reservation === 'BOUNDED'
                      ? 'Use Elastic Paging (On-Demand KV)'
                      : 'Use Bounded Reservation (Max-Len KV)'
                    : settings.reservation === 'BOUNDED'
                      ? 'Use Smart Paging (Elastic)'
                      : 'Use Reserved Slots (Bounded)'
                }
              </button>
              ${pageReason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(pageReason)}</div>` : ''}
              <button id="btn-chunk-step" class="vbtn" style="width:100%" ${chunkReason ? 'disabled' : ''}>
                ${iconHtml('research_chunking')}
                ${tech ? 'Prefill Chunk Cap' : 'Prep Chunk Size'} (${settings.mixed_budget} → ${nextChunk})
              </button>
              ${chunkReason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(chunkReason)}</div>` : ''}
            </div>`
              : ''
          }`
            : ''
        }

        <button id="btn-accepting" class="vbtn" style="width:100%">
          ${
            tech
              ? g.accepting
                ? 'Drain / pause intake on this GPU'
                : 'Resume intake on this GPU'
              : g.accepting
                ? 'Pause intake on this press'
                : 'Resume intake on this press'
          }
        </button>
        <button id="btn-goto-assign" class="vbtn" style="width:100%">
          ${iconHtml('topo_moe')} ${tech ? 'Change model / topology (P)' : 'Change blueprint / setup (P)'}
        </button>

        ${
          upgrades.length > 0
            ? `
          <div class="section-label">UPGRADE HARDWARE</div>
          ${
            g.members.length > 1
              ? `<div class="card-desc" style="color:#b8cbb8;font-size:11px">Linked rooms match the smallest room’s ${tech ? 'page' : 'slot'} count — upgrade each linked room to expand the full line.</div>`
              : ''
          }
          ${upgrades
            .map(([hwKey, h]) => {
              const cost = h.price - hw.price;
              const inActiveRo = Boolean(s.rollout && s.rollout.active_gids?.includes(g.id));
              const reason =
                !s.ready(g) || inActiveRo
                  ? 'This press is busy installing / repairing.'
                  : s.cash < cost * 10000
                    ? `Needs ${cost} Bucks.`
                    : null;
              return `
                <button class="vbtn" data-upgrade="${hwKey}" style="width:100%;justify-content:flex-start" ${reason ? 'disabled' : ''}>
                  ${iconHtml(HW_ICONS[hwKey])} ${esc(glossary.hwName(hwKey))} · ${cost} Bucks
                </button>
                ${reason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(reason)}</div>` : ''}`;
            })
            .join('')}`
            : ''
        }

        <div class="section-label">REMOVE PRESS</div>
        ${
          this.confirmUninstallGpu === gpuId
            ? `<div class="card-desc" style="color:var(--gold-bright)">Removes press with no refund. Progress &amp; research stay safe.</div>
               <div class="btn-row">
                 <button id="btn-confirm-rm" class="vbtn red-btn">Confirm removal</button>
                 <button id="btn-cancel-rm" class="vbtn">Cancel</button>
               </div>`
            : `<button id="btn-ask-rm" class="vbtn" style="width:100%">Uninstall press…</button>`
        }`
      }
    `;

    const el = this.setInspector(tech ? 'GPU WORKER' : 'TOY PRESS', 'hw_H200', html);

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

  /** Exact 1:1 port of game/interface.py:1028-1049 (show_tile). */
  private renderTilePanel(): void {
    const [gpuId, index] = this.data as [number, number];
    const s = this.sim;
    const tech = glossary.isTechnical();
    const gpu = s.gpus[gpuId];
    if (!gpu) return;
    const g = s.groups[gpu.group];
    const T = g.members.length;
    const [W, WS] = groupWeightWorkspace(g.model, g.precision, g.role, T, g.experts ?? [], C.hardware[gpu.hardware].capacity);

    let body = '';
    if (index < W) {
      body = `<div class="card"><div class="card-desc">${
        tech
          ? 'Model weight block. Permanently occupies HBM capacity while this model is loaded.'
          : 'Toy mould tooling. Occupies physical cabinet slots even when idle.'
      }</div></div>`;
    } else if (index < W + WS) {
      body = `<div class="card"><div class="card-desc" style="color:var(--gold-bright)">${
        tech
          ? 'MoE Expert-Parallel Workspace. Buffers incoming routed token batches from peer GPUs.'
          : 'Kringle-MoE Specialist Workspace. Buffers incoming specialist batches from partner rooms.'
      }</div></div>`;
    } else {
      const kvI = index - W - WS;
      const pages = g.pages.slice(kvI * T, (kvI + 1) * T);
      body = pages
        .map(
          (p) => `
          <div class="card">
            <div class="card-head">${esc(p.kind.replace(/_/g, ' '))}</div>
            <div class="card-desc">
              Owners: ${esc(p.owners.join(', ') || 'none')}<br/>
              ${tech ? 'Pin leases' : 'Safety catches'}: ${p.pins}<br/>
              ${tech ? 'Tokens' : 'Wish Symbols'}: ${esc(p.values && p.values.length ? p.values.map((v) => EXPERT_NAMES[v % 4]).join(', ') : 'blank')}
            </div>
          </div>`,
        )
        .join('');
    }

    const html = `
      <button id="btn-back-press" class="vbtn" style="width:100%;justify-content:flex-start">
        ${iconHtml(HW_ICONS[gpu.hardware])} ← Back to ${tech ? 'GPU' : 'Press'} (${tech ? 'Slot' : 'Room'} ${gpuId + 1})
      </button>
      <div style="font-size:14px;font-weight:700;color:var(--gold-bright)">${tech ? 'GPU' : 'Room'} ${gpuId + 1} · ${tech ? 'HBM Page' : 'Cabinet Slot'} ${index + 1}</div>
      ${body}
    `;
    const el = this.setInspector(tech ? 'HBM PAGE' : 'CABINET SLOT', 'research_paging', html);
    el.querySelector('#btn-back-press')!.addEventListener('click', () => {
      this.host.playClick();
      this.open('press', gpuId, this.siteKey);
    });
  }

  /** Exact 1:1 port of game/interface.py:1050-1074 (show_build). */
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
    const hwNotes: Record<HardwareKey, string> = {
      A100: tech ? 'Starter GPU · 24 normalized HBM pages · 1.0× compute.' : 'Affordable starter frame · 24 slots · 1.0× crafting speed.',
      H100: tech ? 'High-throughput GPU · 24 normalized HBM pages · 2.1× compute over A100.' : 'Turbo 24-slot frame · 2.1× faster crafting than Snowflake 24!',
      H200: tech ? 'High-memory GPU · 40 normalized HBM pages · fits quantized 70B & large KV batches.' : 'Spacious 40-slot frame · fits Rudolph-70B & large batches cleanly.',
      B200: tech ? 'Flagship GPU · 56 normalized HBM pages · 4.0× compute · fits full-precision 70B & MoE.' : 'Flagship 56-slot powerhouse · 4.0× speed · fits Full Kringle-MoE!',
    };

    const html = `
      <div style="font-size:14px;font-weight:700;color:var(--gold-bright)">
        ${tech ? `Slot ${room + 1} — Select GPU Hardware` : `Room ${room + 1} — Select Press Frame`}
      </div>
      ${(['A100', 'H100', 'H200', 'B200'] as HardwareKey[])
        .map((hw) => {
          const h = C.hardware[hw];
          const hname = glossary.hwName(hw);
          const reason = s.cash < h.price * 10000 ? `Needs ${h.price} Wish Bucks.` : null;
          return `
            <div class="section-label">${esc(hname.toUpperCase())}</div>
            <div class="card">
              <div class="card-desc" style="color:#b8cbb8">${esc(hwNotes[hw])}</div>
              ${statBarHtml(glossary.label('slots'), h.capacity, 56, '#d5ab5f')}
              ${statBarHtml(tech ? 'Compute Throughput' : 'Crafting Speed', h.compute, 4.0, '#2f9658', '×')}
              ${statBarHtml(tech ? 'HBM Bandwidth' : 'Tray Bandwidth', h.bandwidth, 3.9, '#6b96a3', '×')}
              <button class="vbtn ${reason ? '' : 'sel'}" data-buy-hw="${hw}" style="width:100%;justify-content:flex-start" ${reason ? 'disabled' : ''}>
                ${iconHtml(HW_ICONS[hw])} ${tech ? 'Provision' : 'Build'} ${esc(hname)} · ${h.price} Bucks
              </button>
              ${reason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(reason)}</div>` : ''}
            </div>`;
        })
        .join('')}
    `;

    const el = this.setInspector(tech ? 'PROVISION GPU' : 'BUILD NEW PRESS', 'hw_B200', html);
    el.querySelectorAll<HTMLButtonElement>('[data-buy-hw]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.host.playClick();
        if (this.host.transact('buy_gpu', { hardware: btn.dataset.buyHw, room })) this.close();
      });
    });
  }

  /** Exact 1:1 port of game/interface.py:1075-1133 (show_research). */
  private renderResearchPanel(): void {
    const s = this.sim;
    const tech = glossary.isTechnical();
    const units = s.rolloutUnits();
    let topHtml = '';

    if (s.pending_rollouts.length > 0) {
      const feat = s.pending_rollouts[0];
      const canReason = units.length < 2 ? 'Needs 2+ independent units.' : s.rollout ? 'Wait for current rollout.' : null;
      const fleetReason = s.rollout ? 'Wait for current rollout.' : null;
      topHtml += `
        <div class="section-label">${tech ? 'ENGINE UPDATE READY FOR ROLLOUT' : 'WORKS DISK READY FOR ROLLOUT'}</div>
        <div class="card selected">
          <div style="font-weight:700;color:var(--gold-bright)">${esc(glossary.researchName(feat))} ready! Choose rollout strategy:</div>
          <button class="vbtn sel" data-rollout="canary" style="width:100%;justify-content:flex-start" ${canReason ? 'disabled' : ''}>
            ${iconHtml('rollout_canary')} Canary Probe (1 unit · 5s soak · 2× faster fleet fit!)
          </button>
          ${canReason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(canReason)}</div>` : ''}
          <button class="vbtn" data-rollout="rolling" style="width:100%;justify-content:flex-start" ${canReason ? 'disabled' : ''}>
            ${iconHtml('rollout_rolling')} Rolling Wave (accelerating waves · stays online)
          </button>
          <button class="vbtn red-btn" data-rollout="fleet" style="width:100%;justify-content:flex-start" ${fleetReason ? 'disabled' : ''}>
            ${iconHtml('rollout_fleet')} Fleet Big-Bang (All rooms at once · risky)
          </button>
        </div>`;
    }

    if (s.research_job) {
      const prog = Math.max(0, Math.min(20, s.now - s.research_job.start));
      topHtml += `
        <div class="section-label">${tech ? 'BUILDING FEATURE' : 'AT THE BENCH'}</div>
        <div class="card">${statBarHtml(glossary.researchName(s.research_job.feature), Number(prog.toFixed(1)), 20, '#d5ab5f', 's / 20s')}</div>`;
    }

    if (s.rollout) {
      const ro = s.rollout;
      const stageMap: Record<string, string> = {
        canary: 'Canary fitting',
        soaking: 'Canary 5s soak test',
        promote: 'Promoting to fleet',
        rolling: 'Rolling wave',
        fleet: 'Fleet fitting',
        rollback: tech ? 'Rolling back faulty build' : 'Rolling back faulty disk',
      };
      const remS = Math.max(0, (ro.end ?? s.now) - s.now);
      topHtml += `
        <div class="section-label">ACTIVE ROLLOUT</div>
        <div class="card">
          ${statBarHtml(`${glossary.researchName(ro.feature)} (${stageMap[ro.stage] ?? ro.stage})`, ro.done_gids, Math.max(1, ro.total_gids), '#d5ab5f', ` / ${ro.total_gids}`)}
          <div class="card-desc" style="color:#b8cbb8">Current step finishes in ~${remS.toFixed(1)}s. Other idle ${tech ? 'GPUs' : 'presses'} can upgrade hardware freely!</div>
        </div>`;
    }

    const modeHtml = `
      <div class="section-label">ROLLOUT PREFERENCE</div>
      <button id="btn-ro-mode" class="vbtn ${s.manual_rollout ? 'sel' : ''}" style="width:100%;justify-content:flex-start">
        ${iconHtml('rollout_canary')} ${s.manual_rollout ? 'Rollouts: Ask me (Canary/Wave/Fleet)' : 'Rollouts: Automatic Fleet'}
      </button>
      <div class="section-label">${tech ? 'INFERENCE ENGINE FEATURES' : 'WORKS DISK TECHNOLOGIES'}</div>`;

    const itemsHtml = Object.entries(C.research)
      .map(([feature, r]) => {
        const owned = s.researched.includes(feature);
        const groups = Object.values(s.groups);
        const installed = owned && groups.length > 0 && groups.every((g) => g.features.includes(feature));
        const rollingNow = s.rollout?.feature === feature;
        const rebuildingNow = (s.rebuilding_rollouts ?? []).includes(feature);
        const rname = glossary.researchName(feature);
        const tag = glossary.researchTag(feature, RESEARCH_TAGS[feature] ?? r.desc);
        const ic = RESEARCH_ICONS[feature] ?? 'research_tray';
        if (installed) {
          return `
            <div class="card">
              <div class="card-row">
                <div class="card-head">${iconHtml(ic)} ${esc(rname)}</div>
                <span class="badge ok">ACTIVE</span>
              </div>
              <div class="card-desc" style="color:#9fb8a5">${esc(tag)}</div>
            </div>`;
        }
        if (rollingNow) {
          return `
            <div class="card selected">
              <div class="card-row">
                <div class="card-head">${iconHtml(ic)} ${esc(rname)}</div>
                <span class="badge">ROLLING OUT</span>
              </div>
              <div class="card-desc" style="color:#d9e8cb">${esc(tag)}</div>
            </div>`;
        }
        if (rebuildingNow) {
          return `
            <div class="card selected">
              <div class="card-row">
                <div class="card-head">${iconHtml(ic)} ${esc(rname)}</div>
                <span class="badge">REBUILDING</span>
              </div>
              <div class="card-desc" style="color:#f4b08e">${esc(tag)}</div>
            </div>`;
        }
        if (owned) {
          return `
            <div class="card selected">
              <button class="vbtn sel" data-start-ro="${feature}" style="width:100%;justify-content:flex-start" ${s.rollout ? 'disabled' : ''}>
                ${iconHtml(ic)} ${esc(rname)} · Awaiting Rollout
              </button>
              <div class="card-desc" style="color:#a5baa8">${esc(tag)}</div>
            </div>`;
        }
        const reason = glossary.translateReason(s.researchReason(feature));
        return `
          <div class="card">
            <button class="vbtn" data-res-key="${feature}" style="width:100%;justify-content:flex-start" ${reason ? 'disabled' : ''}>
              ${iconHtml(ic)} ${esc(rname)} · ${r.price} Bucks
            </button>
            ${reason ? `<div class="card-desc" style="color:#f4b08e;font-size:11px">${esc(reason)}</div>` : ''}
            <div class="card-desc" style="color:#a5baa8">${esc(tag)}</div>
          </div>`;
      })
      .join('');

    const fullBody = topHtml + modeHtml + itemsHtml;
    const panelTitle = tech ? 'ENGINE & ROLLOUTS' : 'ENGINEERING & ROLLOUTS';
    const sig = `research|${panelTitle}|${fullBody}`;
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

  /** Exact 1:1 port of game/interface.py:1134-1263 (show_assign). */
  private renderAssignPanel(): void {
    const s = this.sim;
    const tech = glossary.isTechnical();
    const slotUnit = tech ? 'pages' : 'slots';

    const ownedGpus = s.gpus.filter((g) => g.status !== 'EMPTY');
    const nextEmpty = [0, 1, 2, 3, 4, 5, 6, 7].find((i) => i >= s.gpus.length || s.gpus[i].status === 'EMPTY');
    const members = Array.from(this.selectedRooms)
      .filter((i) => i < s.gpus.length && s.gpus[i].status !== 'EMPTY')
      .sort((a, b) => a - b);
    const count =
      this.selectedPrefillCount === null
        ? Math.max(1, members.length - 1)
        : Math.max(1, Math.min(this.selectedPrefillCount, Math.max(1, members.length - 1)));

    const compactLbl = tech
      ? this.selectedModel === 'small'
        ? 'Quantized Weights (Smaller HBM footprint · starter default for 8B)'
        : 'Quantized Weights (Smaller HBM footprint · more KV cache)'
      : this.selectedModel === 'small'
        ? 'Compact Tooling (Smaller mould · starter default for Elf-GPT)'
        : 'Compact Tooling (Smaller mould · more free slots)';
    const baseLbl = tech
      ? 'Full-Precision Weights (Larger HBM footprint · highest output quality)'
      : 'Full Base Tooling (Larger mould · highest toy quality)';
    const compactReasonTxt = tech
      ? 'Research Weight-Only Quantization (R) to quantize 70B / MoE.'
      : 'Research Compact Mould Prep (R) to use compact Rudolph / Kringle.';

    const choices: Array<[typeof this.selectedMode, string, string | null, string]> = tech
      ? [
          ['replicas', 'Data-Parallel Replicas', null, 'Each GPU hosts a full model copy independently — simple, fault-isolated, high throughput.'],
          ['tensor', 'Tensor Parallel (TP)', s.researched.includes('tensor') ? null : 'Research Tensor Parallelism (R) first.', 'Shard weights & KV cache across 2+ lockstep GPUs via AllReduce so models too large for one GPU fit.'],
          ['pd', 'P/D Disaggregation', s.researched.includes('pd') ? null : 'Research P/D Disaggregation (R) first.', 'Split GPUs into dedicated Prefill & Decode pools shipping KV over the fabric — protects decode TPOT during bursts.'],
          ['moe_sat', 'MoE Main + Expert Satellites', s.researched.includes('experts') ? null : 'Research Expert Parallelism (R) first.', '1 shared-attention GPU + dedicated Expert GPUs — fits 4-Expert MoE across smaller HBM capacities.'],
          ['moe_dual', 'MoE Dual-Role EP Fleet', s.researched.includes('experts') ? null : 'Research Expert Parallelism (R) first.', 'Every GPU serves requests AND hosts sharded experts via Expert Parallelism — peak late-game throughput.'],
        ]
      : [
          ['replicas', 'Independent Presses', null, 'Every room crafts complete sleds on its own — simple and resilient.'],
          ['tensor', 'Linked Line (TP)', s.researched.includes('tensor') ? null : 'Research Linked presses first.', 'Pool 2+ rooms together so huge blueprints fit across shared cabinets.'],
          ['pd', 'Prepare → Make (P/D)', s.researched.includes('pd') ? null : 'Research Preparation & making lines first.', 'Keeps toy stamping smooth while big letters are prepped separately (watch your Prep:Make ratio during storms!).'],
          ['moe_sat', 'MoE Main + Satellites', s.researched.includes('experts') ? null : 'Research Expert serving first.', '1 Main press + Specialist Satellite rooms — run Kringle-MoE even on smaller presses!'],
          ['moe_dual', 'MoE Dual-Role Fleet', s.researched.includes('experts') ? null : 'Research Expert serving first.', 'Every room runs Kringle-MoE & shares Star/Fir/Bell/Heart specialists — peak output!'],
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
    const redReason = s.researched.includes('redundant')
      ? null
      : tech
        ? 'Research EPLB Hot-Expert Replication (R) first.'
        : 'Research Redundant experts first.';

    const html = `
      <div class="section-label">${tech ? '1 · SELECT GPUS' : '1 · SELECT OWNED ROOMS'}</div>
      ${ownedGpus
        .map((gpu) => {
          const i = gpu.id;
          const sel = this.selectedRooms.has(i);
          const g = s.groups[gpu.group];
          return `<button class="vbtn ${sel ? 'sel' : ''}" data-room="${i}" style="width:100%;justify-content:flex-start">
            ${iconHtml(HW_ICONS[gpu.hardware])} ${sel ? '[x]' : '[ ]'} ${tech ? 'GPU' : 'Room'} ${i + 1} · ${esc(glossary.hwName(gpu.hardware))} (${esc(glossary.modelName(g.model))})
          </button>`;
        })
        .join('')}
      ${
        nextEmpty !== undefined
          ? `<button id="btn-build-next" class="vbtn" style="width:100%;justify-content:flex-start;border-color:#68b384">
              ${iconHtml('hw_A100')} ${tech ? `[+] Provision GPU in Slot ${nextEmpty + 1}` : `[+] Build a New Press in Room ${nextEmpty + 1}`}
            </button>`
          : ''
      }

      <div class="section-label">${tech ? '2 · MODEL & QUANTIZATION' : '2 · TOY MOULD & TOOLING'}</div>
      ${(['small', 'medium', 'large'] as ModelKey[])
        .map((mk) => {
          const m = C.models[mk];
          const owned = s.masters.includes(mk);
          const mname = glossary.modelName(mk);
          if (owned) {
            return `<button class="vbtn ${this.selectedModel === mk ? 'sel' : ''}" data-model="${mk}" style="width:100%;justify-content:flex-start">
              ${iconHtml(MODEL_ICONS[mk])} ${esc(mname)} (${m[this.selectedPrecision]} ${slotUnit})
            </button>`;
          }
          const reason =
            s.completed < m.gate
              ? `Complete ${m.gate} ${tech ? 'requests' : 'sleds'} first (${s.completed}/${m.gate}).`
              : s.cash < m.price * 10000
                ? `Needs ${m.price} Bucks.`
                : null;
          return `
            <button class="vbtn" data-unlock-model="${mk}" style="width:100%;justify-content:flex-start" ${reason ? 'disabled' : ''}>
              ${iconHtml(MODEL_ICONS[mk])} Unlock ${esc(mname)} · ${m.price} Bucks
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

      <div class="section-label">3 · SERVING TOPOLOGY</div>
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
        <div class="section-label">${tech ? 'PREFILL : DECODE SPLIT' : 'PREPARE : MAKE SPLIT'}</div>
        <div class="btn-row" style="flex-wrap:wrap">
          ${Array.from({ length: members.length - 1 }, (_, k) => k + 1)
            .map(
              (n) =>
                `<button class="vbtn ${count === n ? 'sel' : ''}" data-pdsplit="${n}">${
                  tech ? `${n} Prefill : ${members.length - n} Decode` : `${n} prepare : ${members.length - n} make`
                }</button>`,
            )
            .join('')}
        </div>`
          : ''
      }

      ${
        this.selectedMode === 'moe_sat' || this.selectedMode === 'moe_dual'
          ? `
        <div class="section-label">${tech ? 'EPLB HOT-EXPERT REPLICATION' : 'REDUNDANT HOT EXPERTS'}</div>
        <div class="card-desc" style="color:#c6d6c8">
          ${
            tech
              ? `Activations: E0(Star) ${acts[0]} · E1(Fir) ${acts[1]} · E2(Bell) ${acts[2]} · E3(Heart) ${acts[3]}`
              : `Load: Star ${acts[0]} · Fir ${acts[1]} · Bell ${acts[2]} · Heart ${acts[3]}`
          }
        </div>
        ${EXPERT_NAMES.map((en, eid) => {
          const on = this.selectedExtraExperts.includes(eid);
          const lbl = tech ? `${on ? '[x]' : '[+]'} Replicate E${eid} (${en})` : `${on ? '[x]' : '[+]'} Duplicate ${en} Expert`;
          return `<button class="vbtn ${on ? 'sel' : ''}" data-ex="${eid}" style="width:100%;justify-content:flex-start" ${redReason ? 'disabled' : ''}>
            ${iconHtml('research_redundant')} ${esc(lbl)}
          </button>`;
        }).join('')}
        ${redReason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(redReason)}</div>` : ''}`
          : ''
      }

      <div class="section-label">${tech ? 'DEPLOY CONFIGURATION' : 'INSTALL ARRANGEMENT'}</div>
      <button id="btn-deploy" class="vbtn sel" style="width:100%;height:40px;justify-content:flex-start" ${deployReason ? 'disabled' : ''}>
        ${iconHtml('hud_wrench')} ${tech ? 'Deploy model & topology' : 'Carry and install arrangement'}
      </button>
      ${deployReason ? `<div class="card-desc" style="color:#f4b08e;font-size:11.5px">${esc(deployReason)}</div>` : ''}
    `;

    const el = this.setInspector(tech ? 'MODEL & TOPOLOGY' : 'BLUEPRINTS & SETUPS', 'topo_moe', html);

    el.querySelectorAll<HTMLButtonElement>('[data-room]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        const r = Number(b.dataset.room);
        if (this.selectedRooms.has(r)) this.selectedRooms.delete(r);
        else this.selectedRooms.add(r);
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
        this.close();
      }
    });
  }

  /** Exact 1:1 port of game/interface.py:1264-1291 (show_master). */
  private renderMasterPanel(): void {
    const s = this.sim;
    const tech = glossary.isTechnical();
    const baseM = Math.max(1, C.multipliers[3]);

    const html = `
      <div class="card-desc" style="color:#c6d6c8">
        ${
          tech
            ? 'Higher-capacity models generate higher-quality outputs worth more Quality Points and Wish Bucks per request.'
            : 'Higher-tier blueprints craft finer toys worth more Quality Points and Wish Bucks per sled.'
        }
      </div>
      ${(['small', 'medium', 'large'] as ModelKey[])
        .map((model) => {
          const m = C.models[model];
          const mname = glossary.modelName(model);
          const expC = m.quality.compact.reduce((acc, p, idx) => acc + (p * C.multipliers[idx]) / baseM, 0);
          const expB = m.quality.base.reduce((acc, p, idx) => acc + (p * C.multipliers[idx]) / baseM, 0);
          const owned = s.masters.includes(model);
          const reason =
            s.completed < m.gate
              ? `Finish ${m.gate} ${tech ? 'requests' : 'sleds'} first (${s.completed}/${m.gate}).`
              : s.cash < m.price * 10000
                ? `Needs ${m.price} Bucks.`
                : null;
          return `
            <div class="section-label">${esc(mname.toUpperCase())}</div>
            <div class="card">
              ${statBarHtml(tech ? 'Avg Quality (Full-Precision)' : 'Avg Quality (Full Base)', Number(expB.toFixed(2)), 1.6, '#d5ab5f', '×')}
              <div class="card-desc" style="color:#b4c7b6">
                ${
                  tech
                    ? `Full-Precision ${m.base} pages · Quantized ${m.compact} pages · Quantized ${expC.toFixed(2)}×`
                    : `Full Base ${m.base} slots · Compact ${m.compact} slots · Compact ${expC.toFixed(2)}×`
                }
              </div>
              ${
                owned
                  ? `<button class="vbtn sel" data-assign-model="${model}" style="width:100%;justify-content:flex-start">${iconHtml(MODEL_ICONS[model])} ${tech ? 'Deploy' : 'Assign'} ${esc(mname)}</button>`
                  : `<button class="vbtn" data-buy-model="${model}" style="width:100%;justify-content:flex-start" ${reason ? 'disabled' : ''}>${iconHtml(MODEL_ICONS[model])} Unlock ${tech ? 'Model' : 'Blueprint'} · ${m.price} Bucks</button>
                     ${reason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(reason)}</div>` : ''}`
              }
            </div>`;
        })
        .join('')}
    `;
    const el = this.setInspector(tech ? 'MODEL WEIGHTS' : 'TOY BLUEPRINTS', 'model_large', html);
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

  /** Exact 1:1 port of game/interface.py:1292-1303 (show_router). */
  private renderRouterPanel(): void {
    const s = this.sim;
    const tech = glossary.isTechnical();
    const policies: Array<['round' | 'least' | 'affinity', string, string, string]> = [
      [
        'round',
        glossary.label('router_round'),
        'topo_replicas',
        tech ? 'Distribute incoming requests evenly across eligible replicas in rotation' : 'Take turns sending wish letters around every eligible press',
      ],
      [
        'least',
        glossary.label('router_least'),
        'research_least',
        tech ? 'Route to the replica with lowest queued compute time + network hop delay' : 'Send wish letters to the press with the lightest work & shortest ride',
      ],
      [
        'affinity',
        glossary.label('router_affinity'),
        'research_affinity',
        tech ? 'Prefer replicas holding matching Radix prefix KV blocks in HBM' : 'Send wish letters to presses that already saved the same opening',
      ],
    ];
    const html = `
      <div class="section-label">${tech ? 'ROUTING POLICY' : 'DISPATCH POLICY'}</div>
      ${policies
        .map(([pol, name, ic, desc]) => {
          const reason =
            pol === 'round' || s.researched.includes(pol)
              ? null
              : tech
                ? 'Research this router feature first (instant unlock — zero GPU downtime).'
                : 'Research this cassette first (instant unlock — zero press downtime).';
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
    const el = this.setInspector(tech ? 'REQUEST ROUTER' : 'DISPATCH ROUTER', 'research_affinity', html);
    el.querySelectorAll<HTMLButtonElement>('[data-pol]').forEach((b) => {
      b.addEventListener('click', () => {
        this.host.playClick();
        if (this.host.transact('router', { policy: b.dataset.pol })) this.render(true);
      });
    });
  }

  /** Exact 1:1 port of game/interface.py:1304-1315 (show_cutter). */
  private renderCutterPanel(): void {
    const s = this.sim;
    const n = s.tokenizers.length;
    const tech = glossary.isTechnical();
    const reason = n >= 3 ? 'All 3 sockets full.' : s.cash < C.tokenizerPrice * 10000 ? `Needs ${C.tokenizerPrice} Bucks.` : null;
    const html = `
      <div class="section-label">${tech ? 'TOKENIZERS' : 'LETTER CUTTERS'}</div>
      <div class="card">
        ${statBarHtml(tech ? 'Installed Tokenizers' : 'Installed Cutters', n, 3, '#d5ab5f', ' / 3')}
        <button id="btn-add-cut" class="vbtn ${reason ? '' : 'sel'}" style="width:100%;justify-content:flex-start" ${reason ? 'disabled' : ''}>
          ${iconHtml('hud_wrench')} ${tech ? 'Add Tokenizer' : 'Install Cutter'} · ${C.tokenizerPrice} Bucks
        </button>
        ${reason ? `<div class="card-desc" style="color:#b6c2ae;font-size:11px">${esc(reason)}</div>` : ''}
      </div>
    `;
    const el = this.setInspector(tech ? 'TOKENIZERS' : 'LETTER CUTTERS', 'hud_wrench', html);
    el.querySelector('#btn-add-cut')?.addEventListener('click', () => {
      this.host.playClick();
      if (this.host.transact('tokenizer')) this.render(true);
    });
  }

  /** Exact 1:1 port of game/interface.py:1316-1326 (show_order). */
  private renderOrderPanel(): void {
    const tech = glossary.isTechnical();
    const o = this.sim.orders[String(this.data)];
    if (!o) {
      this.setInspector(tech ? 'REQUEST' : 'WISH LETTER', 'hud_calendar', '<div class="card-desc">Delivery elf has departed with the sled.</div>');
      return;
    }
    const syms = o.symbols.map((v) => EXPERT_NAMES[v % 4]).join(' · ');
    const rem = Math.max(0, o.overall_deadline - this.sim.now);
    const barCol = rem > 65 ? '#2f9658' : rem > 28 ? '#d5ab5f' : '#ad4e43';
    const html = `
      <div class="section-label">WISH ORDER #${o.number}</div>
      <div class="card">
        <div class="card-desc" style="color:var(--cream)">
          Symbols: ${esc(syms)}<br/>
          Collected: ${populated(o.delivered)} / ${o.required}<br/>
          Stage: ${esc(o.phase.replace(/_/g, ' '))}
        </div>
        ${statBarHtml('Patience Left', Number(rem.toFixed(1)), 225, barCol, 's')}
      </div>
    `;
    this.setInspector(tech ? 'REQUEST' : 'WISH LETTER', 'hud_calendar', html);
  }

  /** Exact 1:1 port of game/interface.py:1361-1389 (show_factory_charts). */
  private renderChartsPanel(): void {
    const season = this.host.season;
    const st = season.stats(this.siteKey);
    const sim = season.factories[this.siteKey];
    const sname = this.siteKey === 'player' ? this.host.workshopName() : SITES[this.siteKey].name;
    const srv = st.serve_first_p95 !== null ? `${st.serve_first_p95.toFixed(2)}s` : '—';
    const tot = st.first_p95 !== null ? `${st.first_p95.toFixed(2)}s` : '—';
    const gap = st.gap_p95 !== null ? `${st.gap_p95.toFixed(2)}s` : '—';
    const satStr = `${(st.season_satisfaction ?? st.satisfaction ?? 100).toFixed(0)}%`;
    const acts = sim.metrics.expert_activations ?? [0, 0, 0, 0];
    const maxAct = Math.max(1, ...acts);

    const plots: Array<[string, keyof SiteStats, string, string]> = [
      ['Toys Delivered to Santa', 'delivered', '', '#f4c76b'],
      [glossary.label('first_toy'), 'serve_first_p95', 's', '#5ce09e'],
      [glossary.label('between_toys'), 'gap_p95', 's', '#78ccf0'],
      ['Complete Sled · P95', 'bundle_p95', 's', '#ff8c7a'],
      ['Toys Made / Second', 'throughput', '/s', '#6ee8a8'],
      ['Letters Waiting', 'queue', '', '#f7a563'],
      [glossary.label('satisfied'), 'satisfaction', '%', '#78ccf0'],
    ];

    const html = `
      <div class="section-label">${esc(sname.toUpperCase())}</div>
      <div class="card">
        <div class="card-desc" style="color:var(--cream);line-height:1.5">
          Quality Points: <b>${Math.round(st.score).toLocaleString()} pts</b> · Delivered: <b>${st.delivered.toLocaleString()} toys</b><br/>
          ${esc(glossary.label('first_toy'))}: ${srv} · Total Wait: ${tot}<br/>
          ${esc(glossary.label('between_toys'))}: ${gap} · ${esc(glossary.label('satisfied'))}: ${satStr}
        </div>
      </div>

      ${
        acts.some((x) => x > 0)
          ? `
        <div class="section-label">MOE EXPERT LOAD</div>
        <div class="card">
          ${EXPERT_NAMES.map((en, eid) => statBarHtml(en, acts[eid], maxAct, EXPERT_COLORS[eid])).join('')}
        </div>`
          : ''
      }

      <div class="section-label">SEASON TRENDS</div>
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

      <button id="btn-ch-season" class="vbtn" style="width:100%;justify-content:flex-start">${iconHtml('hud_trophy')} Gift Crafting Season</button>
      ${!this.readOnly ? `<button id="btn-ch-save" class="vbtn" style="width:100%">Save Season</button>` : ''}
    `;

    const el = this.setInspector('PERFORMANCE LEDGER', 'hud_calendar', html);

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
      const maxV = unit === '%' ? 100 : Math.max(1, ...series, 1);

      ctx.strokeStyle = 'rgba(213, 171, 95, 0.24)';
      ctx.lineWidth = 1;
      ctx.fillStyle = '#c5d8c5';
      ctx.font = '600 10px "Segoe UI", sans-serif';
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
      if (series.length > 1) {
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
        ctx.fillStyle = '#9fb3a5';
        ctx.font = '12px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Collecting samples…', padL + plotW * 0.5, padT + plotH * 0.5);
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

  /** Exact 1:1 port of game/interface.py:1414-1438 (show_season). */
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
      <div class="section-label">${season.finished ? 'CHRISTMAS MORNING!' : `${season.days_left} DAYS UNTIL CHRISTMAS`}</div>
      <div class="card-desc" style="color:#c6d6c8">Ranked by Quality Points (Toys Delivered × Toy Grade). Better toy moulds earn more points per toy!</div>
      ${ranked
        .map((k, idx) => {
          const st = stats[k];
          const sname = k === 'player' ? this.host.workshopName() : SITES[k].name;
          return `
            <div class="card ${k === 'player' ? 'selected' : ''}">
              <button class="vbtn ${k === 'player' ? 'sel' : ''}" data-visit="${k}" style="width:100%;justify-content:flex-start">
                ${iconHtml(idx === 0 ? 'hud_trophy' : 'hud_calendar')} #${idx + 1} · Inspect ${esc(sname)}
              </button>
              ${statBarHtml(sname, Math.round(st.score), topScore, SITE_COLORS[k], ' pts')}
              <div class="card-desc" style="color:#b4c7b6">${st.delivered.toLocaleString()} toys · ${st.sleds.toLocaleString()} complete sleds · ${st.failed.toLocaleString()} partial</div>
            </div>`;
        })
        .join('')}
      ${
        season.finished
          ? `<button id="btn-s-ending" class="vbtn red-btn" style="width:100%;justify-content:flex-start">${iconHtml('hud_trophy')} Open Christmas Morning Report</button>`
          : ''
      }
      <button id="btn-s-lb" class="vbtn" style="width:100%;justify-content:flex-start">${iconHtml('hud_trophy')} Hall of Fame &amp; Awards</button>
      <button id="btn-s-save" class="vbtn" style="width:100%">Save Season</button>
    `;
    const el = this.setInspector('GIFT CRAFTING SEASON', 'hud_trophy', html);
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

  /** Exact 1:1 port of game/interface.py:1439-1442 (show_wrapping). */
  private renderWrappingPanel(): void {
    const tech = glossary.isTechnical();
    const html = `
      <div class="section-label">WRAPPING BENCH</div>
      <div class="card">
        <div class="card-desc" style="color:var(--cream)">
          Wraps each toy to express its order quality finish onto the collection belt.
        </div>
      </div>
    `;
    this.setInspector(tech ? 'DETOKENIZER' : 'WRAPPING BENCH', 'hud_trophy', html);
  }
}
