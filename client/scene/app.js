import { subjects } from '/shared/catalog/index.js';
import { interpret, upgradePlan, remember } from '/shared/interpret.js';
import { recentPages } from '/shared/questions.js';
import { compileWorkPlan } from '/shared/work-plan.js';
import Stats from 'three/addons/libs/stats.module.js';
import { createStage } from './stage.js';
import {playSentences,waitForStep,continueScene,currentStepAnswers} from './sentence-loop.js';
import { createPanel } from './panel.js';
import { createGallery } from './gallery.js';
import { loadStories, saveStory, deleteStory, deleteAllStories, newStoryId, storybookFile, storybookFileName, parseStorybook, importStories, MAX_IMPORT_BYTES } from './stories.js';
import { createStoryAgent } from './story-agent.js';
import { prepareWork } from './prepare-work.js';
import { loadFile } from './subject.js';
import { storySceneBody, workParticipants, fixtureFor, WORK_FIXTURES } from './story-work.js';

const DEBOUNCE_MS = 500;
// The first scene of a story comes in behind a blank page (#veil): milliseconds for the page to
// cover the screen, then, once the scene is built and framed, the least and most it stays while
// frames settle.
const VEIL = { in: 250, least: 350, most: 3000 };
const EMPTY_PLAN = interpret({});

const input = document.querySelector('#input');
const send = document.querySelector('#send');
const status = document.querySelector('#status');
// Noted when Jev is this sure the page names something no model can show.
const missing = document.querySelector('#missing'), UNLISTED = .75;
const examples = document.querySelector('#examples');
const strip = document.querySelector('#story');
const library = document.querySelector('#library');
const panelElement = document.querySelector('#panel');
const toggle = document.querySelector('#panel-toggle');
const stage = await createStage(document.querySelector('#stage'));
// Frame rate (three.js's Stats; click it for frame time and memory), bottom left.
const stats = new Stats();
Object.assign(stats.dom.style, { top: 'auto', bottom: '12px', left: '12px' });
document.body.append(stats.dom);
(function count() { stats.update(); requestAnimationFrame(count); })();
const panel = createPanel(panelElement);
createGallery(document.querySelector('#gallery'));
// Once the reader moves the camera it stays put; this button hands it back to the automatic camera.
const follow = document.querySelector('#camera-follow');
stage.onCameraHeld(held => { follow.hidden = !held; });
follow.addEventListener('click', () => stage.followCamera());
// The drawing style the picture is shown in, picked from a menu and kept between visits.
const styleToggle = document.querySelector('#style-toggle'), styleMenu = document.querySelector('#styles');
const styleOptions = [...styleMenu.querySelectorAll('[data-style]')];
function drawIn(style) {
  for (const option of styleOptions) option.setAttribute('aria-checked', option.dataset.style === style);
  styleToggle.classList.toggle('styled', style !== 'none');
  stage.setStyle(style);
  localStorage.setItem('style', style);
}
drawIn(styleOptions.some(option => option.dataset.style === localStorage.getItem('style')) ? localStorage.getItem('style') : 'none');
styleMenu.addEventListener('click', event => {
  const option = event.target.closest('[data-style]');
  if (!option) return;
  drawIn(option.dataset.style);
  styleMenu.hidePopover();
});
let pendingIntent = null;
const workAgent = createStoryAgent({
  prepare: intent => prepareWork(intent, loadFile),
  loop: true,
  mount(rig) {
    stage.mountWork(rig, { hide: workParticipants(pendingIntent), anchor: pendingIntent?.targetId ?? null });
  },
  // A sit the seat cannot hold (too narrow for them all, or a failed fit): they stand beside it.
  onState(state) {
    const intent = state.plan?.intent;
    if (state.phase === 'blocked' && intent?.profile === 'support')
      stage.standAside([intent.actorId, ...(intent.companions ?? []).map(c => c.actorId)], intent.targetId);
  },
});
stage.setWorkTick(dt => workAgent.tick(dt));
let configured = false;

function showWork(work, revision) {
  if (revision !== workAgent.revision) return;
  if (work?.status !== 'ready') {
    pendingIntent = null;
    if (workAgent.state.phase !== 'idle') workAgent.clear();
    else stage.mountWork(null);
    return;
  }
  // A new sentence replaces the previous interaction, including one still holding a prop.
  if (workAgent.state.plan?.key && workAgent.state.plan.key !== work.key) {
    workAgent.clear();
    revision = workAgent.revision;
  }
  pendingIntent = work.intent;
  return workAgent.apply(work, revision);
}

function setStatus(state, text) {
  status.className = state;
  status.querySelector('#status-text').textContent = text;
}
// The scene centres in the space left by the readings panel and the composer.
function updateInsets() {
  const open = !panelElement.classList.contains('hidden');
  stage.setInsets(open ? panelElement.getBoundingClientRect().width : 0, innerHeight - document.querySelector('#composer').getBoundingClientRect().top);
}
function setPanel(open) {
  panelElement.classList.toggle('hidden', !open);
  document.body.classList.toggle('panel-open', open);
  toggle.setAttribute('aria-expanded', open);
  updateInsets();
}
toggle.addEventListener('click', () => setPanel(panelElement.classList.contains('hidden')));
addEventListener('resize', updateInsets);
setPanel(false);

/*
 * A story is a list of pages. The draft in the box is drawn as it is typed,
 * with the earlier pages sent as context; Enter or Send adds it as a page and
 * starts the next one. Each page keeps the plan it was drawn with, so any page
 * can be shown again, and every story is saved in this browser (stories.js).
 */
let story = { id: null, created: 0, pages: [] };   // pages: { text, plan }
let viewing = null;   // index of a page picked with the pager, or null to follow the draft / latest page
let generation = 0;   // bumped when another story opens, so late answers about the old one are dropped
// The previous plan feeds hysteresis (who stays on stage, which setting holds) and keeps the place's background models.
let previous = remember(EMPTY_PLAN);
// The queue holds at most one request per page index: the latest draft, or an added page still waiting to be drawn.
let inFlight = false, queue = [], requested = null, drawn = null, debounce, prefetch, startScreen = false, veiling = null, playback = null;

const pages = () => story.pages;
const draft = () => input.value.trim();
const job = (text, index = pages().length) =>
  ({ text, index, story: recentPages(pages().slice(0, index).map(p => p.text)), generation });
const sameJob = (a, b) => a && b && a.text === b.text && a.index === b.index && a.generation === b.generation;
const pageCount = n => n === 1 ? '1 page' : n + ' pages';
// The page on stage: the one picked, else the draft while there is one, else the latest page.
const shownIndex = () => viewing ?? (draft() ? pages().length : pages().length - 1);

function show(saved, preserveLayout=false) {
  const plan = upgradePlan(saved);
  previous = remember(plan);
  missing.hidden = plan.unlisted < UNLISTED;
  const draw = () => { stage.setIntro(false); stage.apply(plan, { story, index: shownIndex() }, {preserveLayout}); };
  if (veiling) return void (veiling.draw = draw);
  if (!startScreen) return draw();
  // Leaving the start screen (the camera is close on the book's pages): a blank page covers
  // the screen, the scene is built behind it and the camera cuts to it, and
  // the page gives way once frames run smoothly again.
  startScreen = false;
  veiling = { draw };
  document.body.classList.add('veiled');
  setTimeout(async () => {
    const framed = stage.leaveIntro();
    veiling.draw();
    veiling = null;
    await framed;
    await framesSettle();
    document.body.classList.remove('veiled');
  }, VEIL.in);
}
// Resolves once several frames in a row have come quickly (VEIL.least–VEIL.most milliseconds on).
const framesSettle = () => new Promise(resolve => {
  const start = performance.now();
  let last = start, quick = 0;
  const frame = now => {
    quick = now - last < 50 ? quick + 1 : 0;
    last = now;
    if ((quick >= 6 && now - start > VEIL.least) || now - start > VEIL.most) resolve();
    else requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
});

function persist() {
  if (!pages().length) return;
  story.id ??= newStoryId();
  story.created ||= Date.now();
  if (!saveStory(story)) setStatus('error', 'Could not save the story: browser storage is full or disabled');
  if (!library.classList.contains('hidden')) renderLibrary();
}

const wanted = next => next.generation===generation && (pages()[next.index]?.text===next.text || sameJob(job(draft()),next));
async function post(url,body,signal){
  const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});
  if(response.status===404)throw Error('The running server is out of date. Restart it in Terminal, then reload this page.');
  let result;
  try{result=await response.json();}catch{throw Error(`The server returned an empty or invalid response (HTTP ${response.status}).`);}
  if(!response.ok)throw Error(result.error??response.statusText);return result;
}
async function evaluate(next) {
  if(!wanted(next))return;
  requested=next;
  if(inFlight){queue=[...queue.filter(j=>j.index!==next.index),next];return;}
  inFlight=true;
  const controller=new AbortController(),signal=controller.signal,started=performance.now();
  playback={next,controller};workAgent.invalidate();
  let plan=drawn?.plan??pages().at(-1)?.plan??null;
  const trace=[];
  try{
    setStatus('pending','LLM expanding…');
    const canned=!configured&&fixtureFor(next.text);
    const expansion=canned?{input:next.text,output:next.text}:await post('/api/expand',{page:next.text,story:next.story},signal);
    await playSentences(expansion.output,async(sentence,{index,total,completed})=>{
      setStatus('pending',`Step ${index+1}/${total} · Jev: ${sentence}`);
      const body=canned?{answers:canned.answers}:await post('/api/scene',{
        ...storySceneBody({...next,text:sentence,story:recentPages([...next.story,...completed])},previous),sequence:true,
      },signal);
      signal.throwIfAborted();
      const stepAnswers=currentStepAnswers(plan,body.answers);
      plan=continueScene(plan,interpret(body.answers,previous),body.answers);
      const work={...compileWorkPlan(plan,stepAnswers),repeat:false};
      if(work.status==='blocked')throw Error(work.reason);
      const entry={sentence,action:work.intent?.action??'scene',status:'playing',started:performance.now()};trace.push(entry);
      drawn={...next,plan,work};show(plan,true);
      const report={...body,expansion,sequence:trace};panel.render(report,plan,performance.now()-started);
      // Newly cast objects must exist before the controller can approach or release them.
      await waitForStep(()=>plan.subjects.every(p=>stage.participantState(p.id)?.count===p.count)&&!veiling,signal);
      const version=workAgent.invalidate();
      if(work.status==='control'){
        workAgent.stop(work.intent.actorId);
        if(work.intent.action==='put_down')stage.releaseTool(work.intent.targetId);
      }else await showWork(work,version);
      if(workAgent.state.phase==='blocked')throw Error(workAgent.state.message);
      await waitForStep(()=>stage.workVisible,signal);
      setStatus('pending',`Step ${index+1}/${total} · Playing: ${sentence}`);
      const began=workAgent.progress?.elapsed??0;
      const approaches=plan.subjects.filter(p=>p.interaction?.kind==='approach'&&(body.answers['sequence.change.'+p.id]?.noul??1)>=.5);
      if(approaches.length)await waitForStep(()=>approaches.every(p=>stage.participantState(p.id)?.interaction?.arrived),signal);
      if(work.status==='ready')await waitForStep(()=>workAgent.progress?.completed||workAgent.progress?.elapsed>=began+workAgent.progress?.duration,signal);
      else await waitForStep(()=>performance.now()-entry.started>=650,signal,{frame:()=>new Promise(requestAnimationFrame)});
      entry.status='completed';entry.elapsedMs=Math.round(performance.now()-started);
      entry.result={held:workAgent.progress?.held??false,participants:plan.subjects.map(p=>({id:p.id,...stage.participantState(p.id)}))};
      // Keep only the final plan in the existing saved-page format.
      const page=pages()[next.index];if(page?.text===next.text){page.plan=plan;page.work=work.status==='ready'?work:null;persist();}
      panel.render(report,plan,performance.now()-started);
    },signal);
    prefetch??=stage.prefetch(subjects);
    setStatus('done',`${trace.length} steps played · ${Math.round(performance.now()-started)} ms`);
  }catch(error){
    if(signal.aborted)return;
    workAgent.cancel();
    if(next.generation===generation&&next.index===shownIndex()){panel.fail(error.message);setStatus('error',error.message);}
  }finally{
    if(playback?.controller===controller)playback=null;
    inFlight=false;queue=queue.filter(wanted);if(queue.length)void evaluate(queue.shift());
  }
}

// Shows a page that was already added; one drawn before (or saved) needs no request.
function showPage(index) {
  const page = pages()[index];
  if (!page) return;
  if (page.plan) {
    show(page.plan);
    showWork(page.work, workAgent.revision);
    const last = index === pages().length - 1;
    setStatus('done', `page ${index + 1} of ${pages().length}` + (last && !draft() ? ' · write what happens next' : ''));
  } else {
    const redraw = job(page.text, index);
    if (!sameJob(requested, redraw)) evaluate(redraw);
    setStatus('pending', 'Jev is deciding…');
  }
}

function renderStrip() {
  const count = pages().length, shown = shownIndex();
  strip.hidden = !count;
  const list = strip.querySelector('#pages');
  list.replaceChildren(...pages().map((page, i) => {
    const item = document.createElement('li');
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: page.text, title: 'Show page ' + (i + 1) });
    button.addEventListener('click', () => goTo(i));
    if (i === shown) { item.className = 'shown'; item.setAttribute('aria-current', 'page'); }
    item.append(button);
    return item;
  }));
  const item = list.querySelector('.shown');
  list.scrollTop = item ? item.offsetTop - (list.clientHeight - item.offsetHeight) / 2 : list.scrollHeight;
  strip.querySelector('#page-label').textContent = shown >= count ? `Draft · page ${count + 1}` : `Page ${shown + 1} of ${count}`;
  strip.querySelector('#prev').disabled = shown <= 0;
  strip.querySelector('#next').disabled = shown >= count - (draft() ? 0 : 1);
  input.placeholder = count ? `Page ${count + 1}: what happens next?` : 'Once upon a time… write the first page';
}

// Pager: moves the stage to page `index`; past the last page it returns to the draft.
function goTo(index) {
  const count = pages().length;
  if (index < 0 || index > count || (index === count && !draft())) return;
  clearTimeout(debounce);
  viewing = index < count && !(index === count - 1 && !draft()) ? index : null;
  if (index < count) showPage(index);
  else drawDraft();
  renderStrip();
}

function drawDraft() {
  const current = job(draft());
  // Same text, but the action was cleared by a failed edit (the period was removed, then put back).
  const replay = sameJob(drawn, current) && drawn.work?.status === 'ready' && workAgent.state.phase === 'idle';
  if (sameJob(drawn, current) && !replay) { show(drawn.plan); setStatus('done', 'draft · page ' + (current.index + 1)); return; }
  if (replay) {
    show(drawn.plan);
    setStatus('pending', 'Jev is deciding…');
    Promise.resolve(showWork(drawn.work, workAgent.revision)).then(() => {
      if (draft() !== current.text) return;
      setStatus('done', configured ? `draft · page ${current.index + 1}` : 'offline fit · no API key');
    });
    return;
  }
  setStatus('pending', 'Jev is deciding…');
  debounce = setTimeout(() => evaluate(job(draft())), DEBOUNCE_MS);
}

function onInput() {
  clearTimeout(debounce);
  const text = draft();
  if(playback&&!wanted(playback.next)){playback.controller.abort();workAgent.cancel();}
  send.disabled = !text;
  examples.hidden = Boolean(text) || pages().length > 0;
  stage.zoomIntro(Boolean(text));
  // Typing returns the stage to the draft, continuing from the latest page.
  if (viewing !== null) {
    viewing = null;
    const latest = pages().at(-1)?.plan;
    if (latest) previous = remember(upgradePlan(latest));
  }
  renderStrip();
  if (text) return drawDraft();
  queue = queue.filter(j => j.index < pages().length);
  if (pages().length) return showPage(pages().length - 1);
  // The fitted farmer stays in the scene unless the rig is cleared; the book is a separate layer.
  // Forget the draft too, so pasting the same sentence plays it again.
  drawn = null;
  workAgent.clear();
  pendingIntent = null;
  previous = remember(EMPTY_PLAN);
  missing.hidden = true;
  if (veiling) veiling.draw = () => {};
  stage.apply(EMPTY_PLAN);
  stage.setIntro(true);
  startScreen = true;
  panel.clear();
  setStatus('', 'waiting for the first page');
}

// Adds the draft as a page. Its scene stays on stage until the next page is typed.
function addPage() {
  const text = draft();
  if (!text || input.disabled) return;
  clearTimeout(debounce);
  const current = job(text);
  if (!sameJob(requested, current)) evaluate(current);
  const drawnNow = sameJob(drawn, current) ? drawn : null;
  pages().push({ text, plan: drawnNow?.plan ?? null, work: drawnNow?.work?.status === 'ready' ? drawnNow.work : null });
  persist();
  input.value = '';
  onInput();
}

// Opens a saved story at its latest page, or a blank one.
function openStory(saved, keepLibrary = false) {
  generation++;
  queue = [];
  requested = drawn = null;
  viewing = null;
  story = saved ? structuredClone(saved) : { id: null, created: 0, pages: [] };
  input.value = '';
  onInput();
  if (keepLibrary) renderLibrary();
  else { setLibrary(false); input.focus(); }
}

function renderLibrary() {
  const stories = loadStories();
  const list = library.querySelector('#stories');
  library.querySelector('#no-stories').hidden = stories.length > 0;
  library.querySelector('#delete-all').hidden = !stories.length;
  library.querySelector('#export-all').hidden = !stories.length;
  list.replaceChildren(...stories.map(saved => {
    const item = document.createElement('li');
    if (saved.id === story.id) item.className = 'current';
    item.style.setProperty('--hue', [...saved.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0));
    const open = Object.assign(document.createElement('button'), { type: 'button', className: 'open' });
    const when = new Date(saved.updated).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    open.append(Object.assign(document.createElement('span'), { className: 'title', textContent: saved.pages[0]?.text ?? 'Untitled' }),
      Object.assign(document.createElement('span'), { className: 'meta', textContent: `${pageCount(saved.pages.length)} · ${when}` }));
    open.addEventListener('click', () => openStory(saved));
    const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'delete', textContent: '×', title: 'Delete this story' });
    remove.setAttribute('aria-label', 'Delete story: ' + (saved.pages[0]?.text ?? 'Untitled'));
    remove.addEventListener('click', () => {
      deleteStory(saved.id);
      if (saved.id === story.id) openStory(null);
      setLibrary(true);
    });
    const exportOne = Object.assign(document.createElement('button'), { type: 'button', className: 'export', title: 'Export this story' });
    exportOne.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>';
    exportOne.setAttribute('aria-label', 'Export story: ' + (saved.pages[0]?.text ?? 'Untitled'));
    exportOne.addEventListener('click', () => exportStories([saved]));
    item.append(open, exportOne, remove);
    return item;
  }));
}

function libraryNote(text, error = false) {
  const note = library.querySelector('#library-note');
  note.textContent = text ?? '';
  note.classList.toggle('error', error);
  note.hidden = !text;
}

// Downloads stories as a storybook file (stories.js describes the format).
function exportStories(stories) {
  if (!stories.length) return;
  const url = URL.createObjectURL(new Blob([storybookFile(stories)], { type: 'application/json' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: storybookFileName(stories) });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importFile(file) {
  if (!file) return;
  try {
    if (file.size > MAX_IMPORT_BYTES) throw new Error('This file is too large to be a storybook.');
    const { stories, skipped } = parseStorybook(await file.text());
    const result = importStories(stories);
    if (!result) throw new Error('Could not save the imported stories: browser storage is full or disabled.');
    const { added, unchanged } = result;
    const parts = [];
    if (added.length) parts.push(`Imported ${added.length === 1 ? '1 story' : added.length + ' stories'}.`);
    if (unchanged) parts.push(`${unchanged === 1 ? '1 story was' : unchanged + ' stories were'} already here.`);
    if (skipped.length) parts.push(`Skipped ${skipped.length} that could not be read (${skipped[0]}).`);
    renderLibrary();
    libraryNote(parts.join(' '));
    if (added.length === 1 && !pages().length) openStory(added[0], true);
  } catch (error) {
    libraryNote(error.message || 'Could not read this file.', true);
  }
}

function setLibrary(open) {
  if (open) renderLibrary(); else libraryNote(null);
  library.classList.toggle('hidden', !open);
  document.querySelector('#library-toggle').setAttribute('aria-expanded', open);
}

input.addEventListener('input', onInput);
input.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); addPage(); }
});
document.querySelector('#field').addEventListener('submit', event => { event.preventDefault(); addPage(); input.focus(); });
document.querySelector('#prev').addEventListener('click', () => goTo(shownIndex() - 1));
document.querySelector('#next').addEventListener('click', () => goTo(shownIndex() + 1));
for (const button of document.querySelectorAll('.new-story')) button.addEventListener('click', () => openStory(null));
document.querySelector('#library-toggle').addEventListener('click', () => setLibrary(library.classList.contains('hidden')));
document.querySelector('#library-close').addEventListener('click', () => setLibrary(false));
document.querySelector('#delete-all').addEventListener('click', () => {
  deleteAllStories();
  openStory(null);
  setLibrary(true);
});
document.querySelector('#export-all').addEventListener('click', () => exportStories(loadStories()));
const importInput = document.querySelector('#import-file');
document.querySelector('#import-stories').addEventListener('click', () => importInput.click());
importInput.addEventListener('change', () => { importFile(importInput.files[0]); importInput.value = ''; });
addEventListener('keydown', event => { if (event.key === 'Escape') setLibrary(false); });
// A press anywhere outside the drawer (other than its own toggle) closes it.
addEventListener('pointerdown', event => {
  if (!library.classList.contains('hidden') && !event.target.closest('#library, #library-toggle')) setLibrary(false);
});
// The composer changes size as it grows, and moves (the opening, the panel) by a CSS transition.
new ResizeObserver(updateInsets).observe(document.querySelector('#composer'));
document.querySelector('#composer').addEventListener('transitionend', updateInsets);

stage.apply(EMPTY_PLAN);
// The opening (opening.js) types the bar's first words while the stage prepares; then the bar
// moves to its place and the start screen fades in. Every visit starts on a new story (the
// start screen); saved stories open from Stories.
await Promise.all([stage.ready, window.openingTyped]);
document.body.classList.remove('opening');
onInput();
try {
  configured = Boolean((await (await fetch('/api/status')).json()).configured);
  if (!configured) {
    setStatus('', 'no API key: the interaction examples run offline');
    for (const fixture of WORK_FIXTURES) {
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: fixture.text });
      button.addEventListener('click', () => { input.value = fixture.text; onInput(); input.focus(); });
      examples.append(button);
    }
  }
} catch { setStatus('error', 'server unavailable, reload to reconnect'); }
input.disabled = false;
input.focus();
