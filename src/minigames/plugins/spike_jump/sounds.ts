import type { SoundClip } from '../../sdk';

// One short mono buffer per cue. All layers share a clock, including the soft echoes.
const rate = 32000;
const tone = (at: number, length: number, level: number, from: number, to = from, attack = .004) =>
  ({ at, length, level, from, to, attack, noise: false });
const brush = (at: number, length: number, level: number, from: number, to: number, attack: number) =>
  ({ at, length, level, from, to, attack, noise: true });

function clip(...layers: ReturnType<typeof tone>[]): SoundClip {
  return ctx => {
    const duration = Math.max(...layers.map(l => l.at + l.length));
    const buffer = ctx.createBuffer(1, Math.ceil(duration * rate), rate);
    const samples = buffer.getChannelData(0);
    let seed = 21;
    for (const { at, length, level, from, to, attack, noise } of layers) {
      const offset = Math.round(at * rate), n = Math.round(length * rate);
      let phase = 0, low = 0, band = 0;
      for (let i = 0; i < n; i++) {
        const t = i / rate, u = i / n;
        const envelope = Math.min(1, t / attack, (n - 1 - i) / (rate * .008))
          * Math.exp(-5 * Math.max(0, t - attack) / (length - attack));
        let sample: number;
        if (noise) {
          // Sweep a resonant band through seeded noise for cloth, metal and steam.
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          const f = 2 * Math.sin(Math.PI * (from + u * (to - from)) / rate);
          low += f * band;
          band += f * (seed / 2147483648 - 1 - low - .72 * band);
          sample = band;
        } else {
          phase += 2 * Math.PI * (to + (from - to) * (1 - u) ** 3) / rate;
          sample = Math.sin(phase);
        }
        samples[offset + i] += level * envelope * sample;
      }
    }
    return buffer;
  };
}

// A struck bar with a short, slightly inharmonic attack and a quieter answering note.
function bell(hz: number) {
  return clip(
    tone(0,.34,.11,hz), tone(0,.14,.038,hz*2.01), tone(0,.065,.023,hz*3.96),
    tone(.068,.35,.066,hz*1.5), tone(.068,.13,.019,hz*3.02), tone(.143,.26,.017,hz),
  );
}

export const fx = {
  silver: clip(
    brush(0,.42,.073,340,950,.17), tone(0,.14,.085,225,153),
    tone(.073,.16,.064,318,253), tone(.073,.09,.027,940,760),
  ),
  gold: clip(
    brush(0,.4,.036,1750,490,.12), tone(0,.22,.058,880), tone(0,.12,.023,2220),
    tone(.075,.26,.054,659), tone(.075,.17,.02,1658),
  ),
  jump: clip(
    tone(0,.20,.132,245,720,.009), tone(.008,.135,.038,490,1440),
    brush(0,.18,.06,610,2700,.038), tone(.049,.18,.034,554,784,.018),
  ),
  duck: clip(
    brush(0,.19,.096,2450,290,.044), tone(0,.15,.104,490,145,.012),
    tone(.056,.13,.095,238,102), brush(.058,.078,.04,950,480,.005),
  ),
  land: clip(tone(0,.12,.09,177,89), tone(.021,.083,.056,286,170), brush(0,.10,.06,810,330,.007)),
  score: [523.25,659.25,784,880,1046.5,880,784,659.25].map(bell),
  hit: clip(
    tone(0,.24,.20,226,71), tone(.004,.18,.093,365,144), brush(0,.16,.15,2180,440,.006),
    tone(0,.25,.057,725,590), tone(.012,.19,.029,1191,1054), tone(.052,.19,.085,128,81),
  ),
  fall: clip(tone(0,.56,.095,605,85,.036), brush(0,.51,.055,1200,260,.17)),
  splash: clip(
    brush(0,.41,.14,620,220,.018), brush(.012,.43,.062,3350,690,.067),
    tone(0,.23,.16,196,68), tone(.064,.14,.08,190,390), tone(.14,.14,.072,243,535),
    tone(.224,.13,.063,170,339), tone(.292,.112,.042,308,631),
  ),
};
