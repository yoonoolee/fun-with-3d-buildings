import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {playSentences,sentences,waitForStep,continueScene,currentStepAnswers,placeParticipant,releaseTool} from '../client/scene/sentence-loop.js';
import {compileWorkPlan} from '../shared/work-plan.js';
import {createStoryAgent} from '../client/scene/story-agent.js';
import {prepareWork} from '../client/scene/prepare-work.js';
import {loadModel} from './helpers/load-model.js';

test('sentences run strictly in order and completed context excludes future actions',async()=>{
  const events=[],controller=new AbortController();let finish;
  const pending=playSentences('A farmer cuts an oak tree.\nThe farmer stops.\nThe farmer picks up an apple.',async(text,{index,completed})=>{
    events.push({text,completed});if(index===0)await new Promise(resolve=>{finish=resolve;});
  },controller.signal);
  assert.equal(events.length,1);finish();await pending;
  assert.equal(events.length,3);assert.deepEqual(events[2].completed,events.slice(0,2).map(e=>e.text));
  assert.deepEqual(sentences('One step. Two steps.\nThird step.'),['One step.','Two steps.','Third step.']);
});

test('edits cancel the remaining sequence and failures never skip a prerequisite',async()=>{
  const controller=new AbortController(),seen=[];
  await assert.rejects(playSentences('First. Second.',async text=>{seen.push(text);controller.abort();},controller.signal),{name:'AbortError'});
  assert.deepEqual(seen,['First.']);
  await assert.rejects(playSentences('First. Second.',async()=>{throw Error('Fit failed');},new AbortController().signal),/Fit failed/);
  await assert.rejects(waitForStep(()=>false,new AbortController().signal,{timeout:-1}),/did not finish/);
});

test('unrelated participants, sizes and background survive each sentence',()=>{
  const farmer={id:'farmer',scale:1,count:1,side:0,depth:0},tree={id:'oak_tree'},old={setting:'grassland',subjects:[farmer,tree],lighting:{day:1}};
  const next={setting:'coast',subjects:[{id:'farmer',scale:2,count:2,clips:{walk:1}},{id:'apple'}]};
  const kept=continueScene(old,next,{'sequence.change.farmer':{noul:1}});
  assert.equal(kept.setting,'grassland');assert.equal(kept.lighting,old.lighting);assert.equal(kept.subjects[1],tree);assert.equal(kept.subjects[0].scale,1);assert.equal(kept.subjects[0].count,1);assert.ok(kept.subjects.some(s=>s.id==='apple'));
});

test('real chopping stops, hands become idle, and real pickup finishes held instead of looping',async()=>{
  const cache=new Map(),load=file=>{if(!cache.has(file))cache.set(file,loadModel(file));return cache.get(file);};
  let mounted;const agent=createStoryAgent({prepare:intent=>prepareWork(intent,load),mount:rig=>{mounted=rig;},loop:true});
  const scene={subjects:['farmer','oak_tree','apple','axe'].map(id=>({id,count:1,scale:1,pace:1,...(id==='oak_tree'?{form:'summer'}:{})}))};
  const answers=action=>({'farmer.work':{choice:action},'farmer.work_target':{choice:action==='chop'?'oak_tree':'apple'}});
  await agent.apply({...compileWorkPlan(scene,answers('chop')),repeat:false},agent.invalidate());
  assert.equal(agent.state.phase,'acting');const chop=mounted;
  for(let i=0;i<120;i++)agent.tick(.1);
  assert.ok(agent.progress.elapsed>=agent.progress.duration);agent.stop();const elapsed=agent.progress.elapsed;agent.tick(.1);assert.equal(agent.progress.elapsed,elapsed);
  assert.equal(chop.actor.actions.chop.getEffectiveWeight(),0);assert.equal(chop.actor.actions.idle.getEffectiveWeight(),1);
  // Handoff copies the actual fitted position, not its original layout slot.
  const subject={home:new THREE.Vector3(),state:{},instances:[{pivot:new THREE.Group()}]};
  chop.root.position.set(2,0,3);placeParticipant(subject,chop.actor.pivot);
  assert.ok(subject.home.distanceTo(chop.actor.pivot.getWorldPosition(new THREE.Vector3()).setY(0))<1e-8);
  subject.def={id:'axe'};const grip=chop.grip.getWorldPosition(new THREE.Vector3()).setY(0);releaseTool(chop,subject);
  assert.equal(chop.grip.visible,false);assert.ok(subject.home.distanceTo(grip)<1e-8);assert.throws(()=>releaseTool(chop,{def:{id:'apple'}}),/no release adapter/);
  const stop=compileWorkPlan(scene,answers('stop'));assert.equal(stop.status,'control');
  const release=compileWorkPlan(scene,{...answers('put_down'),'farmer.work_target':{choice:'axe'}});assert.equal(release.intent.targetId,'axe');
  agent.clear();await agent.apply({...compileWorkPlan(scene,answers('pick_up')),repeat:false},agent.invalidate());
  for(let i=0;i<120;i++)agent.tick(.1);
  assert.equal(agent.progress.completed,true);assert.equal(agent.progress.held,true);const time=agent.progress.elapsed;agent.tick(.1);assert.equal(agent.progress.elapsed,time);agent.clear();
});

test('an unrelated inferred fallen tree cannot override an explicitly selected pickup',()=>{
  const scene={subjects:['farmer','oak_tree','apple'].map(id=>({id,count:1,scale:1,pace:1,form:'summer'}))};
  const answers={'farmer.work':{choice:'pick_up'},'farmer.work_target':{choice:'apple'},'oak_tree.state.posture':{choice:'fallen'},'sequence.change.oak_tree':{noul:0}};
  assert.equal(compileWorkPlan(scene,answers).worldState,'fallen');
  assert.equal(compileWorkPlan(scene,currentStepAnswers(scene,answers)).intent.action,'pick_up');
  assert.equal(compileWorkPlan(scene,currentStepAnswers(scene,{...answers,'sequence.change.oak_tree':{noul:1}})).worldState,'fallen');
});
