// Agentic Office · tiny voice box (Web Speech API, zero dependencies).
// When an agent is selected, their speech bubbles are spoken aloud. You also
// hear their current chat partner, and the presenter while they sit in standup,
// so conversations make sense. Each agent gets a distinct pitch and pace.

const PURE_EMOJI = {
  '🤖': 'beep boop', '🤖🤖': 'beep beep boop', '👍': 'yep', '🙌': 'woo!',
  '+1': 'plus one', '💡': 'idea!', '🤔': 'hmmm', '…': 'hmm', '🧠': 'big think',
  '⚙️': 'processing', '📝': 'noted', '🍜🍜': 'ramen ramen', '🎵': 'la la la',
};

// gentle, near-normal pitch/rate per agent id: Mochi, Byte, Pixel, Tofu, Nova, Beep.
// distinctiveness mostly comes from each agent using a different system voice
const PROFILES = [
  { pitch: 1.12, rate: 1.04 },
  { pitch: 0.96, rate: 1.0 },
  { pitch: 1.08, rate: 1.06 },
  { pitch: 1.0, rate: 0.98 },
  { pitch: 1.1, rate: 1.05 },
  { pitch: 0.92, rate: 1.0 },
];

// natural-sounding voices to prefer, in rough order of quality
const PREFERRED = [
  'samantha', 'karen', 'daniel', 'moira', 'rishi', 'tessa', 'fiona', 'veena', 'alex',
  'google us english', 'google uk english female', 'google uk english male',
  'aria', 'jenny', 'guy', 'zira', 'david', 'mark', 'sonia', 'libby',
];
// macOS ships many novelty voices that sound like sound effects: never use these
const BLOCKED = [
  'albert', 'bad news', 'bahh', 'bells', 'boing', 'bubbles', 'cellos', 'good news',
  'jester', 'organ', 'superstar', 'trinoids', 'whisper', 'wobble', 'zarvox',
  'grandma', 'grandpa', 'rocko', 'shelley', 'eddy', 'flo', 'reed', 'sandy', 'ralph',
  'fred', 'junior', 'kathy',
];

export function createVoice() {
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  let enabled = true;
  let voices = [];
  const lastKey = new Map();

  function score(v) {
    const n = v.name.toLowerCase();
    const idx = PREFERRED.findIndex((p) => n.includes(p));
    if (idx >= 0) return 100 - idx;
    if (n.includes('natural')) return 60; // e.g. Microsoft ... Online (Natural)
    if (v.localService) return 10;
    return 1;
  }
  function loadVoices() {
    voices = speechSynthesis.getVoices()
      .filter((v) => v.lang && v.lang.toLowerCase().startsWith('en'))
      .filter((v) => !BLOCKED.some((b) => v.name.toLowerCase().includes(b)))
      .sort((p, q) => score(q) - score(p));
  }
  if (supported) {
    loadVoices();
    speechSynthesis.onvoiceschanged = loadVoices;
  }

  // a hand-picked voice per agent (first available wins), fallback to best remaining
  const AGENT_VOICE = [
    ['samantha', 'google us english', 'aria', 'zira'],          // Mochi
    ['daniel', 'google uk english male', 'guy', 'david'],       // Byte
    ['karen', 'libby', 'google uk english female', 'jenny'],    // Pixel
    ['moira', 'sonia', 'samantha'],                             // Tofu
    ['tessa', 'aria', 'fiona', 'samantha'],                     // Nova
    ['alex', 'rishi', 'mark', 'daniel'],                        // Beep
  ];
  function voiceFor(id) {
    if (!voices.length) return null;
    for (const want of AGENT_VOICE[id % AGENT_VOICE.length]) {
      const v = voices.find((vv) => vv.name.toLowerCase().includes(want));
      if (v) return v;
    }
    return voices[id % voices.length];
  }

  function clean(text) {
    const mapped = PURE_EMOJI[text.trim()];
    if (mapped) return mapped;
    return text
      .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function speak(agent, text) {
    const t = clean(text);
    if (!t) return;
    speechSynthesis.cancel(); // talk over the previous line instead of queueing up
    const u = new SpeechSynthesisUtterance(t);
    const p = PROFILES[agent.id % PROFILES.length];
    u.pitch = p.pitch;
    u.rate = p.rate;
    u.volume = 1.0;
    const v = voiceFor(agent.id);
    if (v) u.voice = v;
    speechSynthesis.speak(u);
  }

  return {
    supported,
    get enabled() { return enabled; },
    setEnabled(v) {
      enabled = v;
      if (!v && supported) speechSynthesis.cancel();
    },
    // call once per frame
    tick(sim, selectedId) {
      if (!supported || !enabled || selectedId < 0) {
        if (lastKey.size) lastKey.clear();
        return;
      }
      const sel = sim.agents[selectedId];
      const speakers = new Set([selectedId]);
      if (sel.partner >= 0) speakers.add(sel.partner);
      if ((sel.state === 'meeting' || sel.state === 'meetingWait') && sim.meeting.presenter >= 0) {
        speakers.add(sim.meeting.presenter);
      }
      for (const id of speakers) {
        const ag = sim.agents[id];
        const b = ag.bubble;
        if (!b) { lastKey.delete(id); continue; }
        // key by birth time so a repeated line still speaks again
        const key = b.text + '|' + (sim.time - b.age).toFixed(1);
        if (lastKey.get(id) !== key && b.age < 0.5) {
          lastKey.set(id, key);
          speak(ag, b.text);
        }
      }
    },
  };
}
