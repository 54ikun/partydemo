import field from './field.json' with { type: 'json' };
import { cellAt, centerX, centerZ } from './grid.mjs';

const {columns,rows} = field;
const directions = [[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,1],[-1,-1],[1,-1]];

// Look down short lanes on the current board, preferring steals and new ground to backtracking.
function choose(s, slot, random) {
  const p=s.players[slot], here=cellAt(p.x,p.z);
  const col=here%columns, row=Math.floor(here/columns);
  const expand=(Math.floor(s.tick/150)+slot)%3!==0;
  let best=-Infinity, target=here;
  for (const [dx,dz] of directions) {
    const x=col+dx, z=row+dz;
    if (x<0 || x>=columns || z<0 || z>=rows) continue;
    const length=Math.hypot(dx,dz);
    let value=random() - .1*length + (p.vx*dx+p.vz*dz)*.045/length;
    const next=z*columns+x;
    for (const other of s.players) {
      if (other===p) continue;
      const distance=Math.hypot(other.x-centerX(next),other.z-centerZ(next));
      value-=Math.max(0,1.8-distance/field.size)*.85;
    }
    for (let k=1;k<=4;k++) {
      const x=col+dx*k, z=row+dz*k;
      if (x<0 || x>=columns || z<0 || z>=rows) break;
      const owner=s.owners[z*columns+x];
      const gain=owner===slot ? -.45 : owner<0 ? (expand?1.85:1) : (expand?1:1.8);
      value+=gain/(length*k);
    }
    if (value>best) {
      best=value;
      target=next;
    }
  }
  return target;
}

export function steer(s,slot,random) {
  const p=s.players[slot];
  if (p.target<0 || Math.hypot(centerX(p.target)-p.x,centerZ(p.target)-p.z)<.24) {
    p.target=choose(s,slot,random);
  }
  const x=centerX(p.target)-p.x, z=centerZ(p.target)-p.z;
  const scale=p.pace/Math.hypot(x,z);
  return {moveX:x*scale,moveZ:z*scale};
}
