import { afterEach, describe, expect, it, vi } from 'vitest';

function createAudioContext(state: AudioContextState = 'running') {
  const oscillator = {
    type: '',
    frequency: { setValueAtTime: vi.fn() },
    connect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    disconnect: vi.fn(),
    onended: null as (() => void) | null
  };
  const gain = {
    gain: {
      setValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn()
    },
    connect: vi.fn(),
    disconnect: vi.fn()
  };
  const context = {
    state,
    currentTime: 1,
    destination: {},
    resume: vi.fn(async () => undefined),
    createOscillator: vi.fn(() => oscillator),
    createGain: vi.fn(() => gain)
  };
  return { context, oscillator, gain };
}

describe('medicine reminder audio', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('starts an audible oscillator after resuming the shared audio context', async () => {
    const audio = createAudioContext();
    const constructor = vi.fn(function () {
      return audio.context;
    });
    vi.stubGlobal('window', { AudioContext: constructor });

    const { playReminderTone } = await import('../utils/reminderAudio');
    await expect(playReminderTone(true)).resolves.toBe(true);

    expect(constructor).toHaveBeenCalledOnce();
    expect(audio.context.resume).toHaveBeenCalledOnce();
    expect(audio.context.createOscillator).toHaveBeenCalledOnce();
    expect(audio.oscillator.frequency.setValueAtTime).toHaveBeenCalledWith(
      880,
      audio.context.currentTime
    );
    expect(audio.oscillator.start).toHaveBeenCalledOnce();
    expect(audio.oscillator.stop).toHaveBeenCalledOnce();
    expect(audio.gain.gain.exponentialRampToValueAtTime).toHaveBeenCalled();

    await expect(playReminderTone(true)).resolves.toBe(true);
    expect(constructor).toHaveBeenCalledOnce();
  });

  it('does not create audio when sound is off or the browser blocks playback', async () => {
    const constructor = vi.fn();
    vi.stubGlobal('window', { AudioContext: constructor });
    const { playReminderTone } = await import('../utils/reminderAudio');

    await expect(playReminderTone(false)).resolves.toBe(false);
    expect(constructor).not.toHaveBeenCalled();

    const blockedAudio = createAudioContext('suspended');
    vi.stubGlobal('window', {
      AudioContext: vi.fn(function () {
        return blockedAudio.context;
      })
    });
    await expect(playReminderTone(true)).resolves.toBe(false);
    expect(blockedAudio.context.createOscillator).not.toHaveBeenCalled();
  });
});
