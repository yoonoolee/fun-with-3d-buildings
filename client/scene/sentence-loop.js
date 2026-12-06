export function sentences(text){
  return [...new Intl.Segmenter('en',{granularity:'sentence'}).segment(text)]
    .flatMap(s=>s.segment.split('\n')).map(s=>s.trim()).filter(Boolean);
}

// Interpret only after the preceding action has actually finished playing.
export async function playSentences(text,play,signal){
  const steps=sentences(text),completed=[];
  if(!steps.length||steps.length>12)throw Error('Expansion must contain 1–12 short sentences.');
  for(const [index,sentence] of steps.entries()){
    signal.throwIfAborted();
    await play(sentence,{index,total:steps.length,completed:[...completed]});
    signal.throwIfAborted();completed.push(sentence);
  }
  return completed;
}

export async function waitForStep(check,signal,{frame=()=>new Promise(requestAnimationFrame),timeout=45000}={}){
  const start=performance.now();
  while(true){signal.throwIfAborted();if(check())return;if(performance.now()-start>timeout)throw Error('The scene did not finish this step.');await frame();}
}

// Jev explicitly decides changes; unrelated participants and scenery keep their plans.
export function continueScene(old,next,answers){
  if(!old)return next;
  const incoming=new Map(next.subjects.map(p=>[p.id,p]));
  const subjects=old.subjects.map(p=>{
    const n=incoming.get(p.id);incoming.delete(p.id);
    return n&&(answers['sequence.change.'+p.id]?.noul??0)>=.5?{...n,count:p.count,scale:p.scale,side:p.side,depth:p.depth}:p;
  });
  subjects.push(...incoming.values());
  return {...((answers['sequence.environment']?.noul??0)>=.5?next:old),subjects,unlisted:next.unlisted};
}

// A stale inferred tree outcome must not preempt the current actor's action.
export function currentStepAnswers(old,answers){
  const current={...answers};
  for(const p of old?.subjects??[])if((answers['sequence.change.'+p.id]?.noul??0)<.5)delete current[p.id+'.state.posture'];
  return current;
}

// Return from a fitted rig to the ordinary model at the same ground position.
export function placeParticipant(subject,node){
  if(!subject||!node)return;
  const point=node.getWorldPosition(node.position.clone()),direction=node.getWorldDirection(node.position.clone());
  subject.home.set(point.x,0,point.z);subject.heading=Math.atan2(direction.x,direction.z);
  Object.assign(subject.state,{x:point.x,y:0,z:point.z,yaw:subject.heading,travel:0});
  subject.travelled=0;subject.interaction=null;
  for(const instance of subject.instances)instance.pivot.position.set(point.x,0,point.z);
}

export function releaseTool(rig,subject){
  if(subject?.def?.id!=='axe'||!rig?.grip)throw Error('This held object has no release adapter.');
  placeParticipant(subject,rig.grip);rig.grip.visible=false;
}
