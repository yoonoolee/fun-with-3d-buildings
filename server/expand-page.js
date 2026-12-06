import {readFile,appendFile,mkdir} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {PAGE_CHARS,recentPages} from '../shared/questions.js';

export const PROMPT = 'Expand ONLY page into ordered steps. If story is empty, perform EVERY page event from first to last, including ongoing actions. If story is not empty, its events have ALREADY PLAYED: NEVER output them again. One action per sentence, one sentence per line. Name the actor and target in each step. Add only necessary transitions; stop an incompatible action and free occupied hands before a new task. Preserve the background and unrelated objects. Do not invent scenery or objects. Keep simple actions unchanged. Return only story sentences, under 1500 characters.';
export const EXAMPLES = [
  {role:'user',content:JSON.stringify({story:['A fox stands beside a horse in a meadow.'],page:'An oak tree is in the background.'})},
  {role:'assistant',content:'An oak tree stands in the background.'},
  {role:'user',content:JSON.stringify({story:[],page:'A farmer is cutting an oak tree. He picks up an apple.'})},
  {role:'assistant',content:'The farmer cuts the oak tree.\nThe farmer stops cutting.\nThe farmer puts down the axe.\nThe farmer walks to the apple.\nThe farmer picks up the apple.'},
  {role:'user',content:JSON.stringify({story:['A farmer is cutting an oak tree.'],page:'He picks up an apple.'})},
  {role:'assistant',content:'The farmer stops cutting.\nThe farmer puts down the axe.\nThe farmer walks to the apple.\nThe farmer picks up the apple.'},
];

// The only new step: plain story text in, expanded story text out; Jev stays unchanged.
export async function expandPage(input,{request=fetch,key,logFile=new URL('../logs/expansions.jsonl',import.meta.url)}={}){
  if(typeof input?.page!=='string'||!input.page.trim()||input.page.length>PAGE_CHARS||!Array.isArray(input.story??[])||(input.story??[]).some(p=>typeof p!=='string'||p.length>PAGE_CHARS))
    throw Object.assign(Error('Enter a valid story page of up to 1500 characters.'),{status:400});
  const model=process.env.EXPANSION_MODEL??'nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-BF16';
  const messages=[{role:'system',content:PROMPT},...EXAMPLES,{role:'user',content:JSON.stringify({story:recentPages(input.story??[]),page:input.page})}];
  const started=performance.now(),entry={at:new Date().toISOString(),model,messages};
  try{
    key??=process.env.TINKER_API_KEY;
    if(!key){try{const credentials=JSON.parse(await readFile(join(homedir(),'.tinker/credentials.json'),'utf8'));key=credentials.keys[credentials.default].key;}catch{throw Error('Set TINKER_API_KEY or sign in to Tinker.');}}
    const response=await request('https://tinker.thinkingmachines.dev/services/tinker-prod/oai/api/v1/chat/completions',{
      method:'POST',signal:AbortSignal.timeout(30000),headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({model,messages,temperature:0,max_completion_tokens:384,stream:false,reasoning_effort:false}),
    });
    if(!response.ok)throw Error('Expansion LLM returned HTTP '+response.status+'.');
    const result=await response.json(),output=result.choices?.[0]?.message?.content?.trim();
    if(result.choices?.[0]?.finish_reason!=='stop'||!output||output.length>PAGE_CHARS)throw Error('Expansion LLM returned incomplete or oversized text.');
    Object.assign(entry,{output,ms:Math.round(performance.now()-started),usage:result.usage});
    return {input:input.page,output,model,ms:entry.ms};
  }catch(error){entry.error=error.name==='TimeoutError'?'Expansion LLM timed out.':error.message;entry.ms=Math.round(performance.now()-started);throw Error(entry.error);}
  finally{await mkdir(new URL('./',logFile),{recursive:true});await appendFile(logFile,JSON.stringify(entry)+'\n');}
}
