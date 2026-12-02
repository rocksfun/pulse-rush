import { afterEach, describe, expect, it, vi } from 'vitest';
import { SoundEngine } from '../../src/audio/index.ts';

describe('audio', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is completely safe in headless Node without AudioContext or navigator.vibrate', () => {
    const sound = new SoundEngine();
    expect(sound.isMuted()).toBe(false);
    expect(() => {
      sound.unlock();
      sound.playDash();
      sound.playPerfect(1);
      sound.playPerfect(5);
      sound.playGood();
      sound.playGraze();
      sound.playMiss();
      sound.playRevive();
      sound.toggleMute();
      sound.playPerfect(2);
    }).not.toThrow();
    expect(sound.isMuted()).toBe(true);
  });

  it('triggers Web Audio oscillators across all 6 voices and respects mute state', () => {
    const startMock = vi.fn();
    const stopMock = vi.fn();

    class FakeAudioContext {
      public state: AudioContextState = 'running';
      public currentTime = 0;
      public sampleRate = 44100;
      public destination = {};
      public resume = vi.fn().mockResolvedValue(undefined);
      public createOscillator = vi.fn(() => ({
        type: 'sine',
        frequency: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        start: startMock,
        stop: stopMock,
      }));
      public createGain = vi.fn(() => ({
        gain: {
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      }));
      public createBiquadFilter = vi.fn(() => ({
        type: 'bandpass',
        frequency: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      }));
      public createBuffer = vi.fn((_ch: number, len: number) => ({
        getChannelData: () => new Float32Array(len),
      }));
      public createBufferSource = vi.fn(() => ({
        buffer: null,
        connect: vi.fn(),
        start: startMock,
        stop: stopMock,
      }));
    }

    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      AudioContext: FakeAudioContext,
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
      },
    });
    vi.stubGlobal('navigator', {
      vibrate: vi.fn(),
    });

    const sound = new SoundEngine();
    expect(sound.unlock()).toBe(true);

    sound.playDash();
    sound.playPerfect(3);
    sound.playGood();
    sound.playGraze();
    sound.playMiss();
    sound.playRevive();

    const callsWhenUnmuted = startMock.mock.calls.length;
    expect(callsWhenUnmuted).toBeGreaterThanOrEqual(9);

    expect(sound.toggleMute()).toBe(true);
    expect(store.get('pulse_rush_muted_v1')).toBe('1');

    sound.playDash();
    sound.playPerfect(4);
    expect(startMock.mock.calls.length).toBe(callsWhenUnmuted);
  });

  it('survives throwing localStorage cleanly', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('blocked');
        },
      },
    });

    const sound = new SoundEngine();
    expect(sound.isMuted()).toBe(false);
    expect(() => sound.toggleMute()).not.toThrow();
    expect(sound.isMuted()).toBe(true);
  });

  it('recreates AudioContext when existing context enters closed state', () => {
    const startMock = vi.fn();
    let ctorCount = 0;
    const instances: Array<{ state: AudioContextState }> = [];

    class RecoverableAudioContext {
      public state: AudioContextState = 'running';
      public currentTime = 0;
      public sampleRate = 44100;
      public destination = {};
      public resume = vi.fn().mockResolvedValue(undefined);
      public createOscillator = vi.fn(() => ({
        type: 'sine',
        frequency: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        start: startMock,
        stop: vi.fn(),
      }));
      public createGain = vi.fn(() => ({
        gain: {
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      }));
      constructor() {
        ctorCount += 1;
        instances.push(this);
      }
    }

    vi.stubGlobal('window', { AudioContext: RecoverableAudioContext });
    const sound = new SoundEngine(false);
    expect(sound.unlock()).toBe(true);
    expect(ctorCount).toBe(1);

    // Simulate OS/hardware closing the AudioContext
    instances[0]!.state = 'closed';

    expect(sound.unlock()).toBe(true);
    expect(ctorCount).toBe(2);
    sound.playDash();
    expect(startMock).toHaveBeenCalledTimes(1);
  });
});
