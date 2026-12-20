import type { MinigamePresentationContext } from '../../sdk';
import layout from './layout.json';
import './choices.css';

export function choicePanel(ctx:MinigamePresentationContext) {
  const element=document.createElement('div');
  element.className='gc-panel';
  element.innerHTML='<div class="gc-turn"><span></span><b role="timer"></b></div>';
  const heading=element.querySelector('span')!,timer=element.querySelector('b')!;
  const direction={moveX:0,moveZ:0};
  let selected=-1,round=0,active=false;
  const paths=layout.directions.map(([x,z],i)=>{
    const button=document.createElement('button');
    button.type='button';
    button.className='gc-path';
    button.dataset.route=String(i);
    const badge=document.createElement('span');
    badge.className='gc-value';
    button.addEventListener('click',()=>{
      if(!active) return;
      selected=i;
      direction.moveX=x;direction.moveZ=z;
      ctx.sfx('click');
    });
    element.append(button,badge);
    return {button,badge,x,z};
  });
  ctx.onDispose(()=>element.remove());
  let lastHeight=0,lastAspect=0;
  return {
    element,direction,
    // cqmin tracks the short edge even when the UI stage clamps the long edge.
    project(height:number,aspect:number,z0:number,slope:number){
      if(height===lastHeight && aspect===lastAspect) return;
      lastHeight=height;lastAspect=aspect;
      const unit=100/height/Math.min(1,aspect);
      element.style.setProperty('--gc-unit',unit+'cqmin');
      const cos=1/Math.hypot(1,slope);
      function place(node:HTMLElement,x:number,z:number,y:number){
        node.style.left='calc(50% + '+x*unit+'cqmin)';
        node.style.top='calc(50% + '+(z-z0-y*slope)*cos*unit+'cqmin)';
      }
      for(const {button,badge,x,z} of paths){
        place(button,x*layout.marker,z*layout.marker,.5);
        place(badge,x*layout.radius+(z?Math.sign(x)*3.14:0),z*layout.radius-(z?0:2.75),.15);
      }
    },
    update(turn:number,coins:readonly number[],remaining:number,walking:boolean){
      active=remaining>0;
      if(turn!==round){
        round=turn;selected=-1;
        heading.textContent='第 '+turn+' / '+layout.rounds+' 轮';
        paths.forEach(({button,badge},i)=>{
          button.setAttribute('aria-label','路线 '+(i+1)+'，'+coins[i]+' 枚金币');
          badge.textContent=String(coins[i]);
        });
      }
      if(!active || selected<0) direction.moveX=direction.moveZ=0;
      const label=active?Math.ceil(remaining)+'s':walking?'出发':'结算';
      if(timer.textContent!==label) timer.textContent=label;
      timer.classList.toggle('urgent',active && remaining<=3);
      paths.forEach(({button,badge},i)=>{
        button.hidden=!active;
        const pressed=String(selected===i);
        if(button.getAttribute('aria-pressed')!==pressed) button.setAttribute('aria-pressed',pressed);
        badge.hidden=!coins[i] || !active;
      });
      return selected;
    },
  };
}
