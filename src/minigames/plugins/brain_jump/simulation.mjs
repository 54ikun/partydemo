import { createRunnerState, finishMinigame, seededRandom } from '../../../domain/minigame-simulation.mjs';
import { advanceTimer, durationTicks, frameIntent, moveRunner, resolveLanding } from '../../../domain/minigame-gameplay.mjs';
import manifest from './manifest.json' with { type: 'json' };
import layout from './layout.json' with { type: 'json' };

const jump = {
  speed: 7.45, gravity: 27, maxJumps: 1, leeway: 0, run: 0,
  groundAccel: 0, airAccel: 0, airBrake: 0, boundary: { halfWidth: 2 * layout.width, halfDepth: 1 },
};
const idle = { moveX: 0, moveZ: 0, primary: false, secondary: false };
const operations = {
  '+': (a,b) => a+b, '-': (a,b) => a-b, '*': (a,b) => a*b, '/': (a,b) => a/b,
};

// Sample parity before operands: uniformly picking factors would heavily favor even products.
const pools = {};
for (const [op, calculate] of Object.entries(operations)) {
  const choices = pools[op] = [[], []];
  for (let a=-10; a<=10; a++) for (let b=-10; b<=10; b++) {
    if (op==='/' && (b===0 || a%b!==0)) continue;
    choices[Math.abs(calculate(a,b)%2)].push({a, b, op});
  }
}

function nextQuestion(s, random) {
  if (!s.operators.length) s.operators = Object.keys(operations);
  const [op] = s.operators.splice(Math.floor(random()*s.operators.length),1);
  const even = random() < s.evensLeft / (s.count - s.number);
  if (even) s.evensLeft--;
  const choices = pools[op][even ? 0 : 1];
  let index = Math.floor(random()*choices.length);
  const last = s.question;
  if (last?.op===op && last.a===choices[index].a && last.b===choices[index].b) index = (index+1)%choices.length;
  s.question = { ...choices[index], start: s.tick, end: Math.min(s.tick + layout.questionTicks, durationTicks(s.durationSec)) };
  s.number++;
  for (const p of s.players) {
    p.answered = false;
    if (p.ai) p.thinkUntil = s.tick + Math.ceil((.34 + .55*random())*(s.question.end-s.tick));
  }
}

export function createMinigame(options) {
  const s = createRunnerState(manifest, options);
  const random = options.random ?? seededRandom(options.seed);
  const seats = layout.seats[s.players.length-1];
  for (const [i,p] of s.players.entries()) {
    const floor = seats[i]<4 ? layout.height : 0;
    Object.assign(p, { x: (seats[i]%4-1.5)*layout.width, y: floor, z: 0, floor,
      score: 0, queued: false, delta: 0 });
  }
  s.count = Math.ceil(durationTicks(s.durationSec)/layout.questionTicks);
  s.number = 0;
  s.operators = [];
  s.evensLeft = Math.floor(s.count/2) + (s.count%2 && random()<.5 ? 1 : 0);
  nextQuestion(s,random);
  return s;
}

function isEven({a,b,op}) {
  return operations[op](a,b)%2===0;
}

function botPress(p, s, random) {
  if (s.tick !== p.thinkUntil) return false;
  const hard = s.question.op==='/' || s.question.b<0;
  const error = .1 + .045*(p.id%4) + (hard ? .07 : 0);
  return isEven(s.question) !== (random()<error);
}

export function stepMinigame(s, inputs = new Map(), random) {
  if (s.ended) return false;
  const timeout = advanceTimer(s);
  for (const p of s.players) {
    const input = p.ai ? { ...idle, primary: botPress(p,s,random) } : inputs.get(p.id) ?? idle;
    const pressed = frameIntent(input,p.primaryHeld,false).primaryPressed;
    if (!p.answered && pressed) {
      p.answered = true;
      p.queued = true;
    }
    // A late jump must not consume the next question's press while still in the air.
    const takeoff = p.queued && p.grounded;
    if (takeoff) p.queued = false;
    p.y -= p.floor;
    moveRunner(p, { ...idle, primary: input.primary, primaryPressed: takeoff }, jump, s.tick);
    resolveLanding(p,true,s.tick);
    p.y += p.floor;
  }
  // Close after the last allowed input. Nobody can copy a score change before the deadline.
  if (s.tick === s.question.end) {
    const change = isEven(s.question) ? 1 : -1;
    for (const p of s.players) {
      p.delta = p.answered ? change : 0;
      p.score += p.delta;
    }
    if (timeout) finishMinigame(s,manifest.scoring);
    else nextQuestion(s,random);
  }
  return true;
}
