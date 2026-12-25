/**
 * Web Audio API festive music loop (OGG Vorbis + MP3 Safari fallback with exact loop trim)
 * and debounced diegetic SFX controller. Ports `game/audio.py`.
 */
import * as glossary from './sim/glossary';
import type { Simulation } from './sim/simulation';

const SFX_SPEC: Record<string, { file: string; vol: number; cooldown: number }> = {
  coin: { file: 'sfx_coin.mp3', vol: 0.21, cooldown: 0.14 },
  click: { file: 'sfx_click.mp3', vol: 0.34, cooldown: 0.04 },
  stamp: { file: 'sfx_stamp.mp3', vol: 0.16, cooldown: 0.22 },
  research: { file: 'sfx_research.mp3', vol: 0.50, cooldown: 0.40 },
  rollout_ok: { file: 'sfx_rollout_ok.mp3', vol: 0.52, cooldown: 0.40 },
  fault: { file: 'sfx_fault.mp3', vol: 0.50, cooldown: 0.50 },
  storm_bell: { file: 'sfx_storm_bell.mp3', vol: 0.46, cooldown: 2.00 },
  victory: { file: 'sfx_victory.mp3', vol: 0.62, cooldown: 1.50 },
};

export class WorkshopAudio {
  muted = false;
  musicVolume: number;
  private ctx: AudioContext | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicBuffer: AudioBuffer | null = null;
  private musicSource: AudioBufferSourceNode | null = null;
  private musicDuration = 117.504;
  private musicLoading = false;
  private musicStarted = false;
  private sfxBuffers = new Map<string, AudioBuffer>();
  private lastPlayed = new Map<string, number>();
  private lastLogAt = -1;
  private lastCompleted = 0;
  private wasStorm = false;

  constructor() {
    this.musicVolume = glossary.getMusicVolume();
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.muted ? 0 : this.musicVolume;
      this.musicGain.connect(this.ctx.destination);
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.muted ? 0 : 1.0;
      this.sfxGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (!this.musicStarted && !this.musicLoading) {
      this.loadAndStartMusic();
    }
    if (this.sfxBuffers.size === 0) {
      this.preloadSfx();
    }
  }

  private async preloadSfx(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;
    await Promise.all(
      Object.entries(SFX_SPEC).map(async ([key, spec]) => {
        try {
          const res = await fetch(`./assets/audio/${spec.file}`);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const buf = await ctx.decodeAudioData(arr);
          this.sfxBuffers.set(key, buf);
        } catch {
          // ignore decode error
        }
      }),
    );
  }

  private async loadAndStartMusic(): Promise<void> {
    if (this.musicLoading || this.musicStarted) return;
    this.musicLoading = true;
    const ctx = this.ctx;
    if (!ctx) return;
    try {
      const metaRes = await fetch('./assets/audio/audio_meta.json').catch(() => null);
      if (metaRes && metaRes.ok) {
        const meta = await metaRes.json();
        if (meta?.music?.duration) this.musicDuration = meta.music.duration;
      }
      // Prefer OGG Vorbis (sample-accurate seamless loop) where supported, fallback to MP3
      const probe = document.createElement('audio');
      const canOgg = probe.canPlayType('audio/ogg; codecs="vorbis"') !== '';
      const urls = canOgg
        ? ['./assets/audio/InferenceCheer.ogg', './assets/audio/InferenceCheer.mp3']
        : ['./assets/audio/InferenceCheer.mp3', './assets/audio/InferenceCheer.ogg'];
      for (const url of urls) {
        try {
          const res = await fetch(url);
          if (!res.ok) continue;
          const arr = await res.arrayBuffer();
          this.musicBuffer = await ctx.decodeAudioData(arr);
          this.startLoop();
          break;
        } catch {
          continue;
        }
      }
    } finally {
      this.musicLoading = false;
    }
  }

  private startLoop(): void {
    if (!this.ctx || !this.musicGain || !this.musicBuffer || this.musicStarted) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.musicBuffer;
    src.loop = true;
    src.loopStart = 0;
    src.loopEnd = Math.min(this.musicBuffer.duration, this.musicDuration);
    src.connect(this.musicGain);
    src.start(0);
    this.musicSource = src;
    this.musicStarted = true;
  }

  setMusicVolume(v: number): void {
    this.musicVolume = glossary.setMusicVolume(Math.max(0, Math.min(0.60, v)));
    if (this.musicVolume > 0.001 && this.muted) this.muted = false;
    this.applyGain();
  }

  toggleMute(): void {
    this.muted = !this.muted;
    this.applyGain();
  }

  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private applyGain(): void {
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(this.muted ? 0 : this.musicVolume, this.ctx.currentTime, 0.04);
    }
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.muted ? 0 : 1.0, this.ctx.currentTime, 0.02);
    }
  }

  play(key: string, nowSec = performance.now() / 1000): void {
    if (this.muted) return;
    const spec = SFX_SPEC[key];
    if (!spec) return;
    const last = this.lastPlayed.get(key) ?? -99;
    if (nowSec - last < spec.cooldown) return;
    const ctx = this.ctx;
    const buf = this.sfxBuffers.get(key);
    if (!ctx || !buf || !this.sfxGain || ctx.state !== 'running') return;
    this.lastPlayed.set(key, nowSec);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = spec.vol;
    src.connect(g);
    g.connect(this.sfxGain);
    src.start(0);
  }

  syncSim(sim: Simulation, nowSec: number): void {
    if (sim.completed > this.lastCompleted) {
      this.lastCompleted = sim.completed;
      this.play('coin', nowSec);
    }
    if (sim.is_storm && !this.wasStorm) {
      this.play('storm_bell', nowSec);
    }
    this.wasStorm = sim.is_storm;

    for (const entry of sim.log) {
      if (entry.at > this.lastLogAt) {
        this.lastLogAt = entry.at;
        if (entry.kind === 'fault') this.play('fault', nowSec);
        else if (entry.kind === 'research') this.play('research', nowSec);
        else if (entry.kind === 'rollout') this.play('rollout_ok', nowSec);
      }
    }
  }

  resetSync(sim: Simulation): void {
    this.lastCompleted = sim.completed;
    this.wasStorm = sim.is_storm;
    this.lastLogAt = sim.log.length > 0 ? sim.log[sim.log.length - 1].at : -1;
  }
}
