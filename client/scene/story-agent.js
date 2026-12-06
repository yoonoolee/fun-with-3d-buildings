// A bounded planner/executor. Jev supplies a typed intent; prepare runs the
// geometry tools. Model output never becomes JavaScript or unchecked transforms.
export function createStoryAgent({prepare,mount=()=>{},onState=()=>{},loop=false}) {
  let revision=0,current=null,paused=true,state={phase:'idle',message:'Waiting for a story.'};
  const emit=(phase,message,extra={})=>{state={phase,message,...extra};onState(state);};
  const invalidate=()=>{revision++;paused=true;emit('planning','Waiting for the latest story interpretation.');return revision;};
  const cancel=()=>{revision++;paused=true;emit('cancelled','Action paused; the last safe pose and held prop are preserved.');};
  async function apply(plan,version=revision) {
    if(version!==revision)return;
    if(plan.status!=='ready'){paused=true;emit(plan.status==='none'?'cancelled':'blocked',plan.reason);return;}
    if(plan.worldState&&current?.rig.fall&&current.rig.scenario.targetId===plan.intent.targetId&&
      current.rig.scenario.targetScale===plan.intent.targetScale&&current.rig.scenario.actorId===plan.intent.actorId&&
      (current.rig.scenario.actorScale??1)===(plan.intent.actorScale??1)&&
      (current.rig.scenario.form??'summer')===(plan.intent.form??'summer')){
      current.rig.fall.set(plan.worldState);current.completed=current.rig.fall.done;current.posture=true;current.key=plan.key;current.plan=plan;current.pace=plan.pace;paused=false;
      const actions=current.rig.actor?.actions;if(actions?.chop){actions.chop.setEffectiveWeight(0);actions.idle?.setEffectiveWeight(1);}
      emit(current.rig.fall.done?'completed':'acting','Applying the requested tree state.',{plan,result:current.result});return;
    }
    if(current?.key===plan.key){current.pace=plan.pace;current.plan=plan;paused=false;emit(current.completed?'completed':'acting','Continuing the same interaction without restarting.',{plan,result:current.result});return;}
    emit('preparing','Loading assets, fitting contact and checking profile constraints.',{plan});
    let rig;
    try{
      rig=await prepare(plan.intent);
      if(version!==revision){rig.dispose();return;}
      if(rig.result?.status!=='pass'){
        const result=rig.result;rig.dispose();paused=true;
        emit('blocked','The proposed fit failed profile checks. The previous safe scene is held.',{plan,result});return;
      }
      const old=current;
      current={key:plan.key,plan,rig,result:rig.result,pace:plan.pace,elapsed:0,completed:false,posture:Boolean(plan.worldState)};paused=false;
      if(plan.worldState)rig.fall?.set(plan.worldState);
      rig.pose(0);mount(rig,old?.rig);old?.rig.dispose();
      emit('acting','Executing the validated profile component.',{plan,result:rig.result});
    }catch(error){rig?.dispose();if(version===revision){paused=true;emit('blocked','Could not prepare the interaction: '+error.message,{plan});}}
  }
  function tick(dt) {
    if(paused||!current||current.completed)return;
    if(!Number.isFinite(dt)||dt<0)return;
    current.elapsed+=Math.min(dt,.1)*current.pace;
    const once=current.rig.once===true||current.rig.scenario.profile==='grasp',duration=current.rig.duration;
    current.rig.pose(once?Math.min(current.elapsed,duration):current.elapsed%duration);
    if(current.posture){
      current.rig.fall.tick(Math.min(dt,.1));
      if(current.rig.fall.done){current.completed=true;emit('completed',current.rig.fall.desired==='fallen'?'The tree is down and stays down.':'The tree is standing.',{plan:current.plan,result:current.result});}
      return;
    }
    if(once&&current.elapsed>=duration){
      // The story page keeps playing the action, the way a ship keeps sailing, while that sentence is on stage.
      if(loop&&current.plan.repeat!==false){current.elapsed=0;current.rig.pose(0);return;}
      const finished={
        carry:current.rig.destination?'The prop is on the destination and the hand has let go.':'The object stays in the hand.',
        kick:'The foot meets the object and it slides away.',water:'The hand is aimed at the object.',
        push:'The object slides with the push.',throw:'The object leaves the hand.',
        give:'The object reaches whoever it was given to.',hug:'The two hold each other.',open:'The hand has met the thing.',
      };
      current.completed=true;emit('completed',finished[current.rig.scenario.profile]??'Pickup clip completed; the prop remains attached.',{plan:current.plan,result:current.result});
    }
  }
  function clear(){revision++;paused=true;const old=current;current=null;mount(null,old?.rig);old?.rig.dispose();emit('idle','Waiting for a story.');}
  function stop(actorId){
    if(actorId&&current&&current.rig.scenario.actorId!==actorId)throw Error('This participant has no active fitted action to stop.');
    paused=true;const actor=current?.rig.actor;
    if(actor?.actions.idle){for(const [name,action] of Object.entries(actor.actions))action.setEffectiveWeight(name==='idle'?1:0);actor.mixer.setTime(0);current.rig.root.updateMatrixWorld(true);}
  }
  return {invalidate,apply,tick,cancel,clear,stop,get progress(){return current?{elapsed:current.elapsed,duration:current.rig.duration,completed:current.completed,held:current.rig.held??false,paused}:null;},get state(){return state;},get revision(){return revision;}};
}
