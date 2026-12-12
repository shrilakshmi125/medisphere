let reminderAudioContext: AudioContext | null = null;

function getReminderAudioContext(): AudioContext | null {
  const browserWindow = window as Window & { webkitAudioContext?: typeof AudioContext };
  const AudioContextConstructor = window.AudioContext ?? browserWindow.webkitAudioContext;
  if (!AudioContextConstructor) return null;
  if (!reminderAudioContext || reminderAudioContext.state === 'closed') {
    reminderAudioContext = new AudioContextConstructor();
  }
  return reminderAudioContext;
}

export async function playReminderTone(enabled: boolean): Promise<boolean> {
  if (!enabled) return false;
  try {
    const context = getReminderAudioContext();
    if (!context) return false;
    await context.resume();
    if (context.state !== 'running') return false;

    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(880, context.currentTime);
    gain.gain.setValueAtTime(0.08, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.45);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.45);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
    return true;
  } catch {
    return false;
  }
}
