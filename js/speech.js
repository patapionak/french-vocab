// Text-to-speech with a French voice (Web Speech API).

let voices = [];

function loadVoices() {
  if (!('speechSynthesis' in window)) return;
  voices = speechSynthesis.getVoices().filter((v) => /^fr/i.test(v.lang));
}

if ('speechSynthesis' in window) {
  loadVoices();
  speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
}

export function frenchVoices() {
  loadVoices();
  return voices;
}

export function canSpeak() {
  return 'speechSynthesis' in window;
}

export function speak(text, { voiceURI = '', rate = 0.95 } = {}) {
  if (!canSpeak() || !text) return;
  loadVoices();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'fr-FR';
  u.rate = rate;
  const pick = voices.find((v) => v.voiceURI === voiceURI) ||
    voices.find((v) => v.lang === 'fr-FR') || voices[0];
  if (pick) u.voice = pick;
  speechSynthesis.speak(u);
}
