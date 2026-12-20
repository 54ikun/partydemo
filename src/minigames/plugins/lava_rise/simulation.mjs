import { createRunnerState, finishMinigame, seededRandom } from '../../../domain/minigame-simulation.mjs';
import { advanceTimer, eliminateRunner, frameIntent, moveRunner } from '../../../domain/minigame-gameplay.mjs';
import manifest from './manifest.json' with {type:'json'};
import track from './terraces.json' with {type:'json'};

// Items use X/Z center, top height, width, depth, yaw, paint and optional board rise.
const {start}=track;
const idle={moveX:0,moveZ:0,primary:false,secondary:false};
const physics={run:6.65,speed:11.65,gravity:24,groundAccel:65,airAccel:30,airBrake:24,
  leeway:.12,maxJumps:1,boundary:{halfWidth:17,halfDepth:20}};
const knocked={...physics,airBrake:4};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const delta=(p,q)=>[q.x-p.x,q.z-p.z];
const objects=track.items.map(([kind,x,z,y,w,d,yaw,,rise=0],id)=>({
  id,kind,x,z,y,w:w/2,d:d/2,rise,c:Math.cos(yaw*Math.PI/180),s:Math.sin(yaw*Math.PI/180),
  round:['drum','spool','tire'].includes(kind),
})).sort((a,b)=>b.y-a.y);
const summit=objects[0];
function nearest(o,x,z,inset=0) {
  const u=(x-o.x)*o.c+(z-o.z)*o.s,v=(z-o.z)*o.c-(x-o.x)*o.s;
  const k=Math.min(1,(o.w-inset)/(Math.hypot(u,v)||1));
  const a=o.round ? u*k : clamp(u,inset-o.w,o.w-inset);
  const b=o.round ? v*k : clamp(v,inset-o.d,o.d-inset);
  return {x:o.x+o.c*a-o.s*b,z:o.z+o.s*a+o.c*b,d:Math.hypot(a-u,b-v)};
}
export function surface(x,z) {
  let best=null;
  for (const o of objects) {
    if (best && o.y<=best.y) break;
    const dx=x-o.x,dz=z-o.z;
    if (Math.abs(dx)>o.w+o.d || Math.abs(dz)>o.w+o.d) continue;
    const u=dx*o.c+dz*o.s,v=dz*o.c-dx*o.s;
    if (o.round ? u*u+v*v>o.w*o.w : Math.abs(u)>o.w || Math.abs(v)>o.d) continue;
    const slope=o.rise/(2*o.d);
    const y=o.y-(v+o.d)*slope;
    if (!best || y>best.y) best={i:o.id,y,slope,angle:-Math.atan2(o.s,o.c)};
  }
  return best;
}

// Sample only exposed, stable landing spots. Several routes can share the same object.
const spots=[];
for (const o of objects) {
  for(const a of [-.66,0,.66]) for(const b of [-.63,0,.63]) {
    const x=o.x+a*o.w*o.c-b*o.d*o.s,z=o.z+a*o.w*o.s+b*o.d*o.c;
    const h=surface(x,z);
    if (h?.i!==o.id || (o.round && a && b)) continue;
    spots.push({x,z,y:h.y,id:o.id,cost:o===summit?0:Infinity});
  }
}
function clear(p,q) {
  for(let i=1;i<=5;i++) {
    const t=i/6,h=surface(p.x+(q.x-p.x)*t,p.z+(q.z-p.z)*t);
    if (h && h.i!==q.id && h.y>p.y+2.85) return false;
  }
  return true;
}
for (const p of spots) {
  for (const q of spots) {
    if (q.y<=p.y+.24 || q.y>p.y+3.58 || !Number.isFinite(q.cost)) continue;
    const d=Math.hypot(...delta(p,q));
    if (d<5.25 && clear(p,q)) p.cost=Math.min(p.cost,q.cost+1+d*.1);
  }
}

export function createMinigame(options) {
  const s=createRunnerState(manifest,options),n=s.players.length;
  const random=options.random??seededRandom(options.seed);
  s.top=summit.y;s.lava=start;s.teams=false;s.voteUntil=n>=4 && n%2===0 ? 120 : 0;
  const spawns=n===2 ? [-.75,.75] : [0,-3.7,3.95,-6.7,6.85,-1.94,2.06,5.52];
  s.players.forEach((p,i)=>{
    Object.assign(p,{x:spawns[i],z:10.75,yaw:Math.PI,team:i,votes:0,best:0,floor:0,stand:0,slope:0,angle:0,
      score:0,secondaryHeld:false,jumpUntil:-1,punchAt:-100,hitAt:-100,grab:null});
    if (p.ai) Object.assign(p,{pace:.7+random()*.24,delay:19+Math.floor(random()*33),
      next:13+i*3,route:-1,routeRow:-1,tx:p.x,tz:8});
  });
  return s;
}

function bot(s,p,random) {
  if (p.grab || s.tick-p.hitAt<14) return idle;
  const danger=p.y-s.lava<1.5,atTop=p.floor===summit.id;
  const foe=s.players.find(q=>q.alive && q.team!==p.team && Math.abs(q.y-p.y)<1 && Math.hypot(...delta(p,q))<1.85);
  if (foe && s.tick>Math.max(58,s.voteUntil) && s.tick-p.punchAt>61 && !danger && random()<(atTop ? .054 : .021)) {
    const [dx,dz]=delta(p,foe),d=Math.hypot(dx,dz)||1;
    return {...idle,moveX:dx/d,moveZ:dz/d,secondary:true};
  }
  let jump=false;
  if (p.grounded) {
    if (atTop) {p.tx=summit.x;p.tz=summit.z;}
    else {
      if (p.routeRow!==p.floor || p.route<0 || s.tick>p.planUntil) {
        let cost=Infinity;
        for (const [idx,q] of spots.entries()) {
          const dy=q.y-p.y,d=Math.hypot(...delta(p,q));
          if (dy<.32 || dy>3.62 || d>7.2 || !clear(p,q)) continue;
          const busy=s.players.filter(r=>r.alive && r!==p && r.team===p.team && r.route===idx).length;
          const c=d*.44+Math.max(0,d-4.15)*3+Math.min(16,q.cost)*.82+Math.max(0,dy-2.64)*.88+random()*.78+busy*1.55;
          if (c<cost) {cost=c;p.route=idx;p.tx=q.x;p.tz=q.z;}
        }
        p.routeRow=p.floor;p.planUntil=s.tick+52;
      }
      const d=Math.hypot(p.tx-p.x,p.tz-p.z);
      if (d<4.75 && !danger && s.tick<p.next) return idle;
      jump=d<4.75 || danger || s.tick>p.planUntil-20;
    }
  }
  const dx=p.tx-p.x-p.vx*.094,dz=p.tz-p.z-p.vz*.094;
  const k=(danger || jump || !p.grounded ? 1 : p.pace)/Math.max(.55,Math.hypot(dx,dz));
  return {...idle,moveX:dx*k,moveZ:dz*k,primary:jump};
}

function land(s,p,h) {
  if(p.ai && !p.grounded && (p.floor!==h.i || p.grab)) p.next=s.tick+Math.round(p.delay*(s.durationSec<10 ? .3 : 1));
  p.y=p.stand=h.y;p.slope=h.slope;p.angle=h.angle;p.floor=h.i;p.best=Math.max(p.best,h.y);
  p.vy=0;p.grounded=true;p.jumpsUsed=0;p.lastGroundedTick=s.tick;p.grab=null;
}

function catchLip(s,p,input) {
  if (s.tick-p.hitAt<25 || s.tick-p.lastGroundedTick<7) return;
  for (const o of objects) {
    const dy=o.y-p.y;
    if (dy<-.001 || dy>1.28 || o.rise || o.y<=s.lava) continue;
    const lip=nearest(o,p.x,p.z);
    if (lip.d<.001 || lip.d>.75) continue;
    const dot=((lip.x-p.x)*input.moveX+(lip.z-p.z)*input.moveZ)/lip.d;
    if (dot<-.1 || (o.id===p.floor && dot<.15)) continue;
    const to=nearest(o,p.x,p.z,.48);
    if (surface(to.x,to.z)?.i!==o.id) continue;
    p.grab={at:s.tick,i:o.id,x:p.x,y:Math.min(p.y,o.y-.97),z:p.z,top:o.y,tx:to.x,tz:to.z};
    p.y=p.grab.y;p.yaw=Math.atan2(lip.x-p.x,lip.z-p.z);p.vx=p.vy=p.vz=0;
    return;
  }
}

function move(s,p,input) {
  const tick=s.tick,stunned=tick-p.hitAt<14;
  p.primaryHeld=input.primary;p.secondaryHeld=input.secondary;
  if (!stunned && input.primaryPressed) p.jumpUntil=tick+7;
  if (p.grab) {
    const g=p.grab,t=clamp((tick-g.at-4)/18,0,1);
    p.y=g.y+(g.top-g.y)*Math.sin(t*Math.PI/2);
    p.x=g.x+(g.tx-g.x)*t*t;p.z=g.z+(g.tz-g.z)*t*t;
    if (t===1) land(s,p,surface(g.tx,g.tz));
    return;
  }
  if (!stunned && tick-p.punchAt>9 && Math.hypot(input.moveX,input.moveZ)>.09) p.yaw=Math.atan2(input.moveX,input.moveZ);
  if (!stunned && input.secondaryPressed && tick-p.punchAt>=43 && tick>s.voteUntil) p.punchAt=tick;
  const {x,y,z,grounded,jumpSerial}=p;
  moveRunner(p,{...(stunned?idle:input),primaryPressed:!stunned && tick<=p.jumpUntil},stunned?knocked:physics,tick);
  p.primaryHeld=input.primary;
  if (p.jumpSerial!==jumpSerial) p.jumpUntil=-1;
  p.slope=0;
  let h=surface(p.x,p.z);
  const step=grounded ? .17 : 0;
  const reach=Math.max(y+step,p.y+.001);
  if (h && h.y>reach) {
    const side=surface(p.x,z),back=surface(x,p.z);
    if (p.x!==x && (!side || side.y<=reach)) {p.z=z;p.vz=0;h=side;}
    else if (p.z!==z && (!back || back.y<=reach)) {p.x=x;p.vx=0;h=back;}
    else {p.x=x;p.z=z;p.vx=p.vz=0;h=surface(x,z);}
  }
  if (p.vy<=0 && h && h.y<=y+step && p.y<=h.y+step) land(s,p,h);
  else {
    p.grounded=false;
    if (p.vy<=0) catchLip(s,p,input);
  }
}

function separate(s,alive) {
  const shifts=alive.map(p=>{
    let x=0,z=0;
    if (p.grounded) for (const q of alive) {
      if (q===p || !q.grounded || Math.abs(q.y-p.y)>.7) continue;
      const [dx,dz]=delta(q,p),d=Math.hypot(dx,dz);
      if (d>=1.06) continue;
      const k=.22*(1.06-d);
      x+=k*(d ? dx/d : Math.sign(p.id-q.id)); z+=k*(d ? dz/d : 0);
    }
    return [clamp(x,-.045,.045),clamp(z,-.045,.045)];
  });
  alive.forEach((p,i)=>{
    const [dx,dz]=shifts[i];if (!dx && !dz) return;
    const x=p.x+dx,z=p.z+dz,h=surface(x,z);
    if (h && h.y>s.lava && Math.abs(h.y-p.y)<.08) {p.x=x;p.z=z;land(s,p,h);}
  });
}

function combat(s,alive) {
  // Collect impulses first. A second punch in the same direction adds a bounded assist.
  const hits=new Map();
  for (const p of alive) {
    if (s.tick-p.punchAt!==5 || s.tick-p.hitAt<14 || p.grab) continue;
    const fx=Math.sin(p.yaw),fz=Math.cos(p.yaw);
    for (const q of alive) {
      if (p.team===q.team || Math.abs(p.y-q.y)>1.3 || s.tick-q.hitAt<35) continue;
      const [dx,dz]=delta(p,q),d=Math.hypot(dx,dz);
      if (d>2.22 || (d>.22 && fx*dx+fz*dz<d*.38)) continue;
      const h=hits.get(q)??{x:0,z:0};h.x+=fx;h.z+=fz;hits.set(q,h);
    }
  }
  for (const [p,h] of hits) {
    const d=Math.hypot(h.x,h.z), k=(9.55+1.65*clamp(d-1,0,2))/Math.max(1,d);
    p.hitAt=s.tick;p.grab=null;p.grounded=false;p.jumpsUsed=1;p.jumpUntil=-1;p.routeRow=-1;
    p.vx=h.x*k;p.vz=h.z*k;p.vy=3.65;
  }
}

function score(s) {
  if (s.practice) {s.players[0].score=Math.floor(s.players[0].best/2);return;}
  const sides=new Map();
  for (const p of s.players) {
    const y=Math.max(0,Math.round(Math.min(p.y,p.stand)*100)/100);
    const value=p.alive ? s.durationSec+1+y : p.eliminatedAt;
    sides.set(p.team,Math.max(value,sides.get(p.team)??0));
  }
  for (const p of s.players) p.score=[...sides.values()].filter(v=>v<sides.get(p.team)).length;
}

export function stepMinigame(s,inputs=new Map(),random=seededRandom(s.tick)) {
  if (s.ended) return false;
  const timeout=advanceTimer(s),t=Math.min(1,s.elapsed/s.durationSec);
  const limit=s.durationSec<10 ? 4.1 : s.top-2.38;
  s.lava=start+(limit-start)*(.84*t+.16*t*t);
  const living=s.players.filter(p=>p.alive);
  const intents=living.map(p=>frameIntent(p.ai?bot(s,p,random):inputs.get(p.id)??idle,p.primaryHeld,p.secondaryHeld));
  if (s.tick<=s.voteUntil) {
    living.forEach((p,i)=>{if (!p.ai && intents[i].secondaryPressed) p.votes++;});
    if (s.tick===s.voteUntil) {
      const humans=s.players.filter(p=>!p.ai);
      s.teams=humans.filter(p=>p.votes>=2).length>humans.length/2;
      if (s.teams) s.players.forEach((p,i)=>{p.team=i%2;});
    }
  }
  living.forEach((p,i)=>{
    if (p.y>s.lava) move(s,p,intents[i]);
    if (p.y<=s.lava) eliminateRunner(p,s.elapsed);
  });
  const alive=living.filter(p=>p.alive);
  separate(s,alive);combat(s,alive);score(s);
  if (timeout || (s.practice ? alive.length===0 : new Set(alive.map(p=>p.team)).size<=1)) {
    finishMinigame(s,manifest.scoring);
  }
  return true;
}
