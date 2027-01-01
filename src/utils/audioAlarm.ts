/**
 * Web Audio API Emergency Siren Controller — LanSia IoT
 * Generates crisp piezo-style beep pulses without external audio assets.
 * Respects browser autoplay policies and clean teardown on stop/mute.
 */

export type AlarmToneMode = 'OFF' | 'PRE_ALARM' | 'CRITICAL' | 'CANCELLED_CHIME';

class EmergencyAudioController {
  private ctx: AudioContext | null = null;
  private intervalId: number | null = null;
  private currentMode: AlarmToneMode = 'OFF';
  private muted = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {
        // Browser autoplay policy may wait for user gesture.
      });
    }
    return this.ctx;
  }

  private playPulse(frequency: number, durationSec: number, gainPeak: number): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(frequency, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.stopLoop();
    } else if (this.currentMode === 'PRE_ALARM' || this.currentMode === 'CRITICAL') {
      this.startLoop(this.currentMode);
    }
  }

  public setMode(mode: AlarmToneMode): void {
    if (mode === this.currentMode && mode !== 'CANCELLED_CHIME') return;

    this.stopLoop();
    this.currentMode = mode;

    if (mode === 'OFF') return;

    if (mode === 'CANCELLED_CHIME') {
      this.playPulse(523.25, 0.12, 0.12);
      window.setTimeout(() => this.playPulse(659.25, 0.16, 0.12), 140);
      return;
    }

    if (!this.muted) {
      this.startLoop(mode);
    }
  }

  private startLoop(mode: 'PRE_ALARM' | 'CRITICAL'): void {
    this.stopLoop();
    const fire = () => {
      if (this.muted) return;
      if (mode === 'PRE_ALARM') {
        this.playPulse(880, 0.16, 0.14);
      } else {
        this.playPulse(1180, 0.14, 0.18);
        window.setTimeout(() => {
          if (!this.muted && this.currentMode === 'CRITICAL') {
            this.playPulse(920, 0.14, 0.18);
          }
        }, 180);
      }
    };

    fire();
    this.intervalId = window.setInterval(fire, mode === 'CRITICAL' ? 700 : 1000);
  }

  private stopLoop(): void {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  public dispose(): void {
    this.stopLoop();
    this.currentMode = 'OFF';
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export const emergencyAudio = new EmergencyAudioController();
