import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {expandPage,PROMPT,EXAMPLES} from '../server/expand-page.js';

test('one plain-text expansion receives context and examples, preserves input and logs the exact output without credentials',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'expand-page-'));
  try{
    const logFile=pathToFileURL(join(dir,'expansions.jsonl')),input={page:'He picks up an apple.',story:['A farmer is chopping a tree.'],active:['farmer']};
    let sent;
    const result=await expandPage(input,{key:'secret-test-key',logFile,request:async(url,options)=>{
      sent=JSON.parse(options.body);assert.equal(sent.messages.length,EXAMPLES.length+2);assert.ok(PROMPT.length<750);
      assert.deepEqual(JSON.parse(sent.messages.at(-1).content),{story:input.story,page:input.page});
      return Response.json({choices:[{message:{content:'The farmer puts down his axe, walks to the apple and picks it up.'},finish_reason:'stop'}]});
    }});
    assert.equal(result.input,input.page);assert.equal(result.output,'The farmer puts down his axe, walks to the apple and picks it up.');assert.deepEqual(input.active,['farmer']);
    const text=await readFile(logFile,'utf8'),entry=JSON.parse(text);assert.equal(entry.output,result.output);assert.deepEqual(entry.messages,sent.messages);assert.ok(!text.includes('secret-test-key'));
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('failed and truncated expansions are logged and never forwarded as story text',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'expand-page-'));
  try{
    const logFile=pathToFileURL(join(dir,'expansions.jsonl'));
    for(const response of [new Response('',{status:429}),Response.json({choices:[{message:{content:'Partial'},finish_reason:'length'}]})]){
      await assert.rejects(expandPage({page:'A fox arrives.'},{key:'test',logFile,request:async()=>response}),/Expansion LLM/);
    }
    const entries=(await readFile(logFile,'utf8')).trim().split('\n').map(JSON.parse);assert.equal(entries.length,2);assert.ok(entries.every(e=>e.error&&!e.output));
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('invalid pages never contact the LLM',async()=>{
  for(const input of [null,{}, {page:'x'.repeat(1501)}, {page:'fox',story:[{}]}])
    await assert.rejects(expandPage(input,{request:()=>{throw Error('must not call');}}),{status:400});
});
