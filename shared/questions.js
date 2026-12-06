/*
 * Builds Jev questions from the catalog. Keys are dotted paths:
 *   scene.<section>.<control>   scenery (sections as in docs/SCENERY.md: place, lighting, camera, fog…)
 *   cast.<category>.<control>   casting: is the page about anything of a catalog category, and which model best shows it
 *   cast.unlisted               something the catalog has no model for
 *   <subject id>.<control>      one subject's presence and details
 * The same builders run on the server (to ask) and in the browser (to label the readings panel).
 *
 * Request plan (server/scene-decision.js): the scene questions and one question per catalog
 * category are always asked; the models of a category are asked about only when the page
 * may be about something of that kind; a subject's detail questions only while it is on
 * stage or has just been cast, and the place's land questions only when the place changes.
 */
import { settings, subjects, byId, CATEGORIES, UNSTATED, CONTACT_RIGS } from './catalog/index.js';
import {assetStateQuestions} from './asset-state.js';

const noul = (instructions, criteria) => ({ type: 'noul', instructions, ...(criteria && { criteria }) });
const choice = (instructions, criteria) => ({ type: 'choice', instructions, criteria });
const score = (instructions, criteria) => ({ type: 'score', instructions, criteria });

// Sent once per request as part of the state, so guidance shared by many questions is not repeated in each.
export const STATE_TASK = 'A live 3D scene illustrates one page of a children\'s storybook while it is typed, using only a catalog of 3D models. ' +
  '"page" is the page being drawn; "story" holds the earlier pages, as context only. Questions about "the text" or "the final scene" mean this page\'s scene. ' +
  'Use the earlier pages to resolve what the page refers to (who "she" or "the dog" is, their colors) and keep the place, time and weather unless the page changes them. ' +
  'A character from earlier pages is in this scene only if the page includes or implies it. Later words can revise, replace or remove earlier ones. ' +
  'Something introduced as new ("a flamingo" after "a bird") is a separate one; it is the same only when the text refers back to it ("the bird", "it", a name) or says so. ' +
  'When asked whether the scene includes a model, answer no if it is absent, removed, negated, only a metaphor, or a different kind of thing was asked for. ' +
  'Models are cast only for who and what the page is about: characters, and things they use or touch or that the text singles out. Whatever only makes up the place (a forest\'s trees, plants on the ground, rocks, the sea) is scenery, drawn from the questions about the place: answer no for it in cast and presence questions. ' +
  'Words about how the scene is filmed (the camera, lens, shot, angle, zoom) describe the view, not an object in the scene. ' +
  'For the camera, lighting, atmosphere and scenery of the place, choose what a film director would to make this moment look its best and most lively: infer from the tone, setting and action, and follow the text wherever it states them. ' +
  'Everything chosen must be believable for this place, time of day and weather; a good director adds atmosphere, not clutter. ' +
  'When the text does not state the place, time or weather, infer the most likely ones from who is there and what they are doing, and fill the scene in as that place would look (weather, particles, things in the sky), keeping only what is believable there. ' +
  'How far an action sends an object is separate from how near or far that object stands in the picture. ' +
  'Film whatever moves from the side, so it crosses the picture rather than coming toward or away from the lens.';

// Jev sees the most recent earlier pages that fit in STORY_CHARS; the browser sends only those.
export const PAGE_CHARS = 1500;
export const STORY_CHARS = 6000;
export function recentPages(pages) {
  let used = 0, start = pages.length;
  while (start > 0 && (used += pages[start - 1].length + 1) <= STORY_CHARS) start--;
  return pages.slice(start);
}
export const storyContext = pages => recentPages(pages).map(page => '- ' + page).join('\n');

export const EMOTIONS = {
  neutral: 'Flat, calm or matter-of-fact; no emotional charge.',
  happy: 'Pleased, warm, amused, affectionate or relieved.',
  sad: 'Hurt, disappointed, lonely or let down.',
  angry: 'Irritated, offended, accusatory or hostile.',
  surprised: 'Caught off guard by something unexpected, good or bad.',
  fear: 'Anxious, threatened, dreading what comes next.',
  disgust: 'Repulsed, grossed out or morally revolted.',
  contempt: 'Looking down on someone, mocking or dismissive.',
};
export const INTENSITY = ['Barely registers', 'A slight flicker of the feeling', 'Clearly felt', 'Strongly felt', 'Overwhelming'];

export const SKIES = {
  light: 'Light: a daytime sky',
  sunset: 'Sunset or sunrise: a warm, low sun',
  dark: 'Dark: night, dusk, or a dark storm sky even by day',
};
export const LIGHT_DIRECTIONS = {
  front: 'From in front: even and clear', side: 'From one side: shape and long shadows',
  back: 'From behind: glowing outlines and silhouettes', top: 'From straight overhead: harsh midday light',
};
export const SHOTS = {
  wide: 'Wide shot showing the whole scene with space around it',
  medium: 'Medium shot of the subjects',
  close: 'Close-up on the main subject',
  extreme_close: 'Extreme close-up on a face or small detail',
  low: 'Low angle looking up, making the subjects grand or threatening',
  high: 'High angle or bird\'s-eye view looking down, making them small or showing the layout',
  ground: 'At ground level, as a small creature would see it',
};
export const CAMERA_SIDES = {
  front: 'From the front', left: 'From the left side', right: 'From the right side', behind: 'From behind the subjects',
  over_shoulder: 'Over one character\'s shoulder, looking at another',
};
export const CAMERA_MOVES = {
  still: 'Still: most moments, unless one below clearly fits', follow: 'Follows a moving character: chases, journeys',
  push_in: 'Slowly pushes in: tension, emotion, discovery', pull_back: 'Slowly pulls back to reveal the scene: endings, scale, loneliness',
  orbit: 'Circles around the scene: celebration, wonder', pan: 'Pans slowly across the scene: calm, establishing a place',
  handheld: 'Shaky and handheld: chaos, panic, action',
};
export const GRADES = { neutral: 'Natural colours', warm: 'Warm, golden', cool: 'Cool, blue', green: 'Sickly green', pink: 'Soft pink, dreamy', purple: 'Purple, magical' };
// What falls from the sky, each its own yes/no asking what is happening, not what would look good (a jungle is
// not rainy unless the text makes it so).
export const PRECIPITATION = { rain: 'Is it raining?', snow: 'Is it snowing?', hail: 'Is it hailing?' };
// Water beside the stage, behind it as the camera first sees it (client/scene/land.js).
export const WATERS = { none: 'Away from water', river: 'On the bank of a river or stream', shore: 'On the shore of the sea or a lake (a beach, harbour or lakeside)' };
// Ambient particles, each its own yes/no so several can show at once, asked as what is happening.
export const PARTICLES = {
  fireflies: 'Are fireflies glowing in the air?', leaves: 'Are autumn leaves (red, orange or yellow) falling or blowing around?', greenLeaves: 'Are green leaves falling or blowing around?', petals: 'Are flower petals or blossoms falling?',
  bubbles: 'Are bubbles floating in the air?', sparkles: 'Are magic sparkles or glitter in the air?', confetti: 'Is confetti falling?',
};
// What a subject on stage gives off: light, and particles from itself.
export const SUBJECT_LIGHTS = {
  none: 'No light', fire: 'Flickering firelight (fire, candle, torch)', warm: 'Steady warm light (lamp, bulb)',
  white: 'Bright white light', cool: 'Cool blue light (screen, moonlight)', magic: 'Coloured or magical glow',
};
export const SUBJECT_EMISSIONS = { none: 'Nothing', smoke: 'Smoke', sparks: 'Sparks', sparkles: 'Magic sparkles', bubbles: 'Bubbles' };
// Surroundings height score → metres where the place's sky begins.
export const COLORS = {
  original: 'Its own original color (no color stated for it)', white: 'White', black: 'Black', red: 'Red', orange: 'Orange',
  yellow: 'Yellow', green: 'Green', blue: 'Blue', purple: 'Purple', pink: 'Pink', brown: 'Brown', gray: 'Grey or silver', gold: 'Gold',
};

export const COUNTS = { 1: 'One', 2: 'Two', 3: 'Three', 4: 'Four', 6: 'Several (five to seven)', 8: 'Many: a group, herd, flock, crowd or field of them' };
export const SIDES = { left: 'On the left side', center: 'In the center', right: 'On the right side', unspecified: 'No left or right position is stated' };
export const DEPTHS = { front: 'In the foreground, close to the viewer', middle: 'In the middle distance', back: 'In the background, far away', unspecified: 'No near or far position is stated' };
export const FACINGS = { viewer: 'Facing the viewer', left: 'Facing or heading to the left', right: 'Facing or heading to the right', away: 'Facing away from the viewer', unspecified: 'No direction is stated' };
export const SIZES = ['Tiny, toy-sized', 'Smaller than usual', 'Its normal real-world size', 'Bigger than usual', 'Giant, towering over everything'];
export const PACES = ['Very slow, sluggish', 'Slow and relaxed', 'Normal speed', 'Fast and energetic', 'Very fast, frantic'];

export function sceneQuestions() {
  return {
    'scene.place.setting': choice('What kind of place is this scene in? When the text does not say, infer it from who is there and what they are doing.',
      Object.fromEntries(settings.map(s => [s.id, s.label + ': ' + s.describe]))),
    'scene.lighting.sky': choice('How light is the sky? When the text does not say, infer the most likely.', SKIES),
    'scene.lighting.direction': choice('Where should the main light come from?', LIGHT_DIRECTIONS),
    'scene.lighting.spotlight': noul('Should a theatre-style spotlight pick out the main subject, with the rest darker? Only for a stage, a show or a dramatic reveal; sunlight, moonlight and lamps are not spotlights.'),
    'scene.camera.shot': choice('Which shot best tells this moment? Choose the most dramatic one: when something is powerful, huge, fast or dangerous (a storm, a giant, a chase), film it from low. Go wide only when the place itself has much to show (a forest, mountains, a beach, snowy land, a town); in an open, empty place frame the subjects closer.', SHOTS),
    'scene.camera.side': choice('From which side would a director film this moment?', CAMERA_SIDES),
    'scene.camera.lens': score('Which lens suits this moment?', ['Very wide angle, distorted', 'Wide angle', 'Normal lens', 'Zoomed in, telephoto', 'Strongly zoomed in, flattened']),
    'scene.camera.move': choice('How does the camera move? Keep it still unless the moment needs movement.', CAMERA_MOVES),
    'scene.look.glow': score('How much should lights and bright things glow?', ['No glow', 'Subtle', 'Soft glow', 'Strong glow', 'Dreamy, blooming']),
    'scene.look.vignette': score('How much should the picture\'s edges darken?', ['Not at all', 'Barely', 'Gently', 'Clearly', 'Heavily, like a spyglass']),
    'scene.look.grade': choice('Which colour tone suits this moment?', GRADES),
    'scene.look.miniature': noul('Should the scene have a tiny toy-world (tilt-shift) look?'),
    'scene.fog.density': score('How foggy or hazy is the air? Clear unless the text says or clearly implies fog, mist, haze or smoke.', ['Clear air', 'Slight haze', 'Misty', 'Foggy', 'Dense fog']),
    'scene.fog.ground': noul('Does the text say or clearly imply low mist lying on the ground (a misty morning, a foggy moor)?'),
    'scene.sky.clouds': score('How cloudy should the visible sky be (clear when no sky is visible)?', ['Clear sky', 'A few clouds', 'Partly cloudy', 'Mostly cloudy', 'Completely overcast']),
    'scene.sky.stars': noul('Should stars show in the visible sky?'),
    'scene.sky.shooting_stars': noul('Should shooting stars cross the visible sky?'),
    ...Object.fromEntries(Object.entries(PRECIPITATION).map(([name, ask]) => ['scene.precipitation.' + name, noul(ask)])),
    'scene.precipitation.amount': score('How heavy is the rain, snow or hail?', ['None', 'Light', 'Moderate', 'Heavy', 'Downpour or blizzard']),
    'scene.precipitation.lightning': noul('Is there thunder and lightning?'),
    'scene.wind.strength': score('How windy should it be?', ['Still air', 'Light breeze', 'Steady wind', 'Strong wind', 'Storm or gale']),
    ...Object.fromEntries(Object.entries(PARTICLES).map(([name, ask]) => ['scene.particles.' + name, noul(ask)])),
    'scene.ground.snow': score('How much snow should lie on the ground?', ['None', 'A light dusting', 'Patchy snow', 'Snow-covered', 'Deep snow']),
    'scene.ground.puddles': score('How wet should the ground be?', ['Dry', 'Damp', 'A few puddles', 'Many puddles', 'Flooded']),
    'scene.ground.current': score('If there is a river or stream, how fast does it flow?', ['Still', 'Slow', 'Gently flowing', 'Fast', 'Rushing rapids']),
    'cast.unlisted': noul('Does the text name a person, creature or object to show that none of these models could stand for: ' +
      subjects.map(s => s.label).join(', ') + '? The place, ground, water, sky (sun, moon, stars, clouds), light and weather don\'t count.'),
  };
}

// The main subject, chosen among the cast (catalog ids) when there is more than one.
export function mainQuestion(ids) {
  if (ids.length < 2) return {};
  return { 'scene.camera.main': choice('Each option is a model standing in for someone or something in the text. Which one is the story about at this moment, the character the camera should feature?', Object.fromEntries(ids.map(id => [id, 'the ' + byId.get(id).label]))) };
}

/*
 * How the land of a new place lies, asked only when the place changes and only for a
 * place on land: whether water is beside it, how hilly the land is and whether
 * mountains rise in the distance. Its climate and what grows there are its biome's own
 * (shared/catalog/settings.js).
 */
// Asked when the story has earlier pages: whether this page stays where the last one was. If
// so the place is kept as built (see chooseSetting in interpret.js) rather than chosen afresh.
export const samePlaceQuestion = () => ({ 'scene.place.same': noul('Does this page take place in the same place as the previous page?') });

export function placeQuestions(setting) {
  const place = byId.get(setting);
  if (!place?.biome || place.land === false) return {};
  return {
    'scene.place.water': choice('Is the scene beside water?', WATERS),
    'scene.place.hills': score('How hilly is the land around the scene?', ['Flat', 'Gently rolling', 'Hilly', 'Steep hills', 'Mountainous']),
    'scene.place.mountains': noul('Do mountains rise in the distance?'),
  };
}

/*
 * Casting, in two rounds. First, for every catalog category, whether the page is about
 * anything of that kind. Then, for each category that may be: one yes/no per model (any
 * number can be yes: a dog and a wolf); how many different things of that kind the page
 * is about, as two models can both fit one thing ("her dog" is a husky and a shiba); and
 * which model fits best, which ranks the yeses and shows a thing named only by its general
 * word ("a bird").
 */
export const CATEGORY_IDS = Object.keys(CATEGORIES);
export const membersOf = category => subjects.filter(s => s.category === category);
const HOW_MANY = ['One', 'Two', 'Three', 'Four', 'Five or more'];

// A kind the text may leave unstated (UNSTATED) is asked about apart: "is anyone whose gender
// the text doesn't give on the page?", and its kinds' own questions leave that one out.
export function categoryQuestions() {
  const unstated = category => Object.values(UNSTATED).find(group => group.kinds.includes(category));
  return {
    ...Object.fromEntries(CATEGORY_IDS.map(category => ['cast.' + category + '.any', noul(
      `Is any ${CATEGORIES[category]} (such as ${membersOf(category).map(s => s.label).join(', ')}) one of who or what the page is about, not only part of the place?` +
      (unstated(category) ? ` Only one the text gives as a ${CATEGORIES[category]}, not one whose ${unstated(category).aspect} it does not give.` : ''))])),
    ...Object.fromEntries(Object.entries(UNSTATED).map(([group, { word, aspect, examples, kinds }]) => ['cast.' + group + '.unstated', noul(
      `Is any ${word} whose ${aspect} the text does not give (${examples}) one of who or what the page is about? ` +
      `Not one these models show by what they are, whatever their ${aspect}: ${kinds.flatMap(membersOf).map(s => s.label).join(', ')}.`)])),
  };
}

export function presenceQuestion(subject) {
  const group = Object.values(UNSTATED).find(g => g.kinds.includes(subject.category));
  let text = `Is the ${subject.label} (model: ${subject.describe}) the closest model for one of who or what the page is about? Yes even when details differ (breed, clothing, species).` +
    (group ? ` Not for one whose ${group.aspect} the text does not give.` : '');
  if (subject.reacts) text += ` Also yes when the text is a personal message to someone; the ${subject.label} then shows its recipient's reaction.`;
  return { [subject.id + '.present']: noul(text) };
}

// The model questions of the given categories.
export function castQuestions(categories) {
  return Object.assign({}, ...categories.map(category => {
    const members = membersOf(category), word = CATEGORIES[category];
    return Object.assign(members.length > 1 ? {
      ['cast.' + category + '.count']: score(`How many different kinds of ${word} is the page about? A group of one kind (three dogs, a flock of geese) counts as one.`, HOW_MANY.slice(0, members.length)),
      ['cast.' + category + '.best']: choice(`Which of these models best shows the ${word} the page is about?`, Object.fromEntries(members.map(s => [s.id, s.label]))),
    } : {}, ...members.map(presenceQuestion));
  }));
}

const clipNames = subject => Object.keys(subject.clips ?? {});
export const moves = subject => Boolean(subject.clips || subject.travel || subject.spin || subject.rock);

// The object interaction questions. cast: the ids drawn on this page, so the target
// is chosen among them (default: the whole catalog, for the debug panel).
export function workQuestions(subject, cast = subjects.map(s => s.id)) {
  const id = subject.id, name = 'the ' + subject.label, q = {};
  if (!(subject.actions === 'humanoid' && CONTACT_RIGS.includes(subject.rig))) return q;
  q[id + '.work'] = choice(`Which current object interaction does ${name} perform? Later words override earlier ones. Use stop for an explicit stop, put_down for releasing a held tool, and none for absent or negated actions; unsupported for a different object interaction.`, {
    none: 'No current object interaction', stop: 'Explicitly stop the current action', put_down: 'Put down the tool currently held', chop: 'Chop a tree with an axe', pick_up: 'Pick up an object and keep holding it', sit: 'Sit on a seat', carry: 'Carry an object to a place the text names, or keep holding it', kick: 'Kick an object', water: 'Water a plant or aim the hand at an object', push: 'Push an object', throw: 'Throw an object', give: 'Give an object to someone or something', hug: 'Hug someone or hold them close', open: 'Open or close something', unsupported: 'Another object interaction',
  });
  const others = cast.filter(c => c !== id && byId.has(c));
  const named = Object.fromEntries(others.map(c => [c, byId.get(c).label]));
  const surfaces = Object.fromEntries(others.map(c => [c, 'On the ' + byId.get(c).label]));
  q[id + '.work_target'] = choice(`Which model does ${name} act on: the seat, the plant, the person being hugged, or the loose object in the hand, being kicked, pushed, thrown, given, or opened? Never the surface that object rests on or is carried to.`,
    {none:'No target',...named});
  q[id + '.work_support'] = choice(`What is that object resting on before it is moved? Ground unless the text says it is already on a surface. A place it is carried to is not this.`, {
    ground:'On the ground, or no surface named',...surfaces,unsupported:'On a surface that is not one of these models',
  });
  q[id + '.work_destination'] = choice(`Where does the object end up? None unless the text names a place it is carried to, set down on, given to, or kicked, pushed, or thrown toward. The object being acted on is not that place.`, {
    none:'No place named',...surfaces,
  });
  q[id + '.work_distance'] = score(`How far does the action send or carry the object? Normal unless the text says it barely moves, goes a short way, goes far, or crosses the scene. A gentle action stays closer; a hard one sends it farther.`, [
    'Barely moves, stays by the hand or foot', 'A short way', 'A normal distance', 'Far', 'Across the scene',
  ]);
  q[id + '.work_height'] = choice(`How high does the action send the object? Level unless the text says it stays low or goes up high.`, {
    level: 'Level, along the ground or a normal arc', low: 'Low, skimming the ground', high: 'High into the air',
  });
  q[id + '.work_bearing'] = choice(`Which way does the object go when no place is named? Forward unless the text says left, right, or back.`, {
    forward: 'Forward, the way the action faces', left: 'To the left', right: 'To the right', back: 'Back the other way',
  });
  return q;
}

// Where a subject stands relative to the rest of the cast (the ids drawn on this page):
// on top of one, right beside one, turned toward one. Asked only when there is another.
export const BESIDE = { front: 'At its front: the side it faces or is used from', back: 'At its back', left: 'At its left side', right: 'At its right side' };
export function placementQuestions(subject, cast = []) {
  const id = subject.id, name = 'the ' + subject.label;
  const others = cast.filter(c => c !== id && byId.has(c)).map(c => [c, 'the ' + byId.get(c).label]);
  if (!others.length) return {};
  return {
    [id + '.on']: choice(`What is ${name} on or in? The ground, unless they are on something or riding in it. A place an object is only carried to is not this.`, { ground: 'The ground or floor, or nothing (it flies, swims or hangs)', ...Object.fromEntries(others.map(([c, label]) => [c, 'On top of ' + label])) }),
    [id + '.by']: choice(`Which model is ${name} right beside? None unless the text puts them together or they belong together (a chair at a desk).`, { none: 'None', ...Object.fromEntries(others) }),
    [id + '.by_side']: choice(`On which side of that model is ${name}?`, BESIDE),
    [id + '.faces']: choice(`Which model does ${name} face or turn toward? None unless the text or the action says so.`, { none: 'None', ...Object.fromEntries(others) }),
  };
}

export function detailQuestions(subject, {work = false, cast} = {}) {
  const id = subject.id, name = 'the ' + subject.label, q = {};
  Object.assign(q, assetStateQuestions(subject, {work}));
  if (!subject.single) q[id + '.count'] = choice(`How many of ${subject.label} does the scene show? One unless the text says otherwise.`, COUNTS);
  q[id + '.side'] = choice(`Where is ${name} placed horizontally in the picture?`, SIDES);
  q[id + '.depth'] = choice(`How near or far is ${name}?`, DEPTHS);
  q[id + '.size'] = score(`How big is ${name} compared with its normal real-world size?`, SIZES);
  q[id + '.facing'] = choice(`Which way is ${name} facing or heading?`, FACINGS);
  if (clipNames(subject).length > 1) q[id + '.motion'] = choice(`What is ${name} doing?`,
    Object.fromEntries(Object.entries(subject.clips).map(([clip, spec]) => [clip, spec.describe])));
  if (moves(subject)) q[id + '.pace'] = score(`How fast or energetically does ${name} move?`, PACES);
  if (subject.travel === 'line') q[id + '.travel'] = noul(`Is ${name} moving through the scene from place to place (walking, running, swimming, driving along), rather than staying in one spot?`);
  if (subject.travel === 'line' && Object.values(subject.clips ?? {}).some(c => c.speed > 0)) {
    q[id + '.interaction'] = choice(`What is the current movement instruction for ${name}? Walking up to something and then stopping is approach. Following a moving target is follow. Use none if absent, negated or later cancelled.`, {
      none: 'No approach or follow instruction', approach: 'Walk up to another object, then stop beside it', follow: 'Keep following another object as it moves',
    });
    q[id + '.target'] = choice(`Which object does ${name} approach or follow? Choose none if it does neither.`,
      { none: 'No target', ...Object.fromEntries(subjects.filter(s => s.id !== id).map(s => [s.id, s.label])) });
  }
  if (work) Object.assign(q, workQuestions(subject, cast));
  if (cast) Object.assign(q, placementQuestions(subject, cast));
  if (subject.gestures) q[id + '.gesture'] = choice(`Which gesture or posture does ${name} add?`, { none: 'No particular gesture', ...subject.gestures });
  if (subject.colors) q[id + '.color'] = choice(`What color does the text ask for ${name}? Use original when no color is stated for this ${subject.label}, even if other things have colors.`, COLORS);
  if (subject.variants) q[id + '.variant'] = choice(`Which color scheme fits ${name}?`, subject.variants);
  if (subject.toggle) q[id + '.toggle'] = noul(subject.toggle.ask);
  q[id + '.light'] = choice(`Does ${name} give off light (lit, switched on, burning, glowing)?`, SUBJECT_LIGHTS);
  q[id + '.emit'] = choice(`Does ${name} give anything off?`, SUBJECT_EMISSIONS);
  if (subject.spin) q[id + '.spin'] = noul(subject.spin.ask);
  if (subject.rock) q[id + '.rock'] = noul(subject.rock.ask);
  if (subject.bob) q[id + '.afloat'] = noul(subject.bob.ask);
  if (subject.forms) q[id + '.form'] = choice(`Which version of ${name} fits the scene (season, state)?`,
    Object.fromEntries(Object.entries(subject.forms).map(([form, spec]) => [form, spec.describe])));
  if (subject.emotions) {
    q[id + '.emotion'] = choice(`Which emotion does ${name} express?` +
      (subject.reacts ? ' If the text is a personal message to someone, the emotion its recipient would feel reading it.' : ''), EMOTIONS);
    q[id + '.intensity'] = score(`How strongly does ${name} show that emotion?`, INTENSITY);
  }
  return q;
}
