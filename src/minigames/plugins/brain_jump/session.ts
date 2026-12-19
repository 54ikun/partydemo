import * as T from 'three';
import { definePresentation, type CharacterMotion } from '../../sdk';
import { spawnRunners, runnerPosition } from '../../kit/runner';
import { boothLights, quizBoard, type Question } from './display';
import { buildStage } from './stage';
import layout from './layout.json';

type Arena = {
  question: Question;
  players: { floor:number; answered:boolean; delta:number }[];
};

export default definePresentation<Arena>(ctx => {
  ctx.root.name = 'brain_jump';
  buildStage(ctx);
  const board = quizBoard(ctx);
  const runners = spawnRunners(ctx,0);
  const seats = layout.seats[runners.length-1];
  const lights = runners.map((r,i)=>{
    r.rig.setHighlight(false);
    r.rig.root.scale.setScalar(1.06);
    r.x = (seats[i]%4-1.5)*layout.width;
    r.y = seats[i]<4 ? layout.height : 0;
    r.rig.root.position.set(r.x,r.y,0);
    return boothLights(ctx,i);
  });
  const view = {position:new T.Vector3(), lookAt:new T.Vector3(), orthographicHeight:16};
  let prev = -1;
  return {
    preview(_dt,time) {
      board(null,0);
      runners.forEach((r,i)=>{
        r.rig.updateMotion(time+i,'idle');
        lights[i](0,false,0,0);
      });
    },
    present(dt,time,{state:s}) {
      const age = s.tick-s.question.start;
      board(s.question,s.tick);
      runners.forEach((r,i)=>{
        const p = s.players[i];
        const local = r.player.control==='local';
        const jump = p.jumpSerial!==r.presentedJump;
        const sound = local && (prev>=0 || s.tick<10);
        if (sound && jump) ctx.sfx('jump');
        if (sound && p.delta && s.question.start>prev) ctx.sfx(p.delta>0?'keyPickup':'hit');
        if (r.wasAirborne && p.grounded) r.landUntil = time+.14;
        r.wasAirborne = !p.grounded;
        r.presentedJump = p.jumpSerial;
        r.y = ctx.networked && prev>=0 ? T.MathUtils.damp(r.y,p.y,36,dt) : p.y;
        const motion:CharacterMotion = !p.grounded ? p.vy>0?'jump':'fall' : time<r.landUntil?'land':'idle';
        r.rig.updateMotion(time+i,motion,0,1,jump,.075);
        r.rig.root.position.y = r.y;
        lights[i](r.y-p.floor,p.answered,p.delta,age);
      });
      prev = s.tick;
    },
    getCameraPose(aspect,preview) {
      // Practice has a wider toolbar; full matches need more room for the score popups below.
      const side = preview && aspect>1;
      const solo = runners.length===1;
      const topInset = solo || aspect<1.92;
      const height = preview ? Math.max(17.3,(side?36:21.6)/aspect)
        : Math.max(21.6/aspect,solo?18.2:topInset?19.5:17.5);
      const x = side ? -.185*height*aspect : 0;
      const y = side ? 4.15-.065*height : preview ? 4.15+.125*height
        : solo ? 5.14 : topInset ? 4.72 : 3.5;
      view.orthographicHeight = height;
      view.lookAt.set(x,y,0);
      view.position.set(x,y+3.45,40);
      return view;
    },
    getPlayerPosition: id=>runnerPosition(runners,id),
  };
});
