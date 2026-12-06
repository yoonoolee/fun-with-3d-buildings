import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { byId } from '/shared/catalog/index.js';
import { sure } from '/shared/interpret.js';
import { Subject, setupLoader, prefetch, trackRadius } from './subject.js';
import {updateInteractions} from './interaction.js';
import {placeParticipant,releaseTool} from './sentence-loop.js';
import {continuingParticipants, layoutSubjects, rideAlong} from './layout.js';
import { WIND_DIRECTION, windSpeed, GUST, LIGHT_PRESETS, SUN_LUX, SHOT_PRESETS, SHOT_FLOOR, LENS_FOV, GRADE_TINTS, blendPresets, blendColors, motionUniforms } from './effects.js';
import { createPost } from './post.js';
import { Sky, generateStarCatalog } from '@pmndrs/sky';
import { createParticles } from './particles.js';
import { createRain } from './rain.js';
import { createClouds } from './clouds.js';
import { createPlace } from './place.js';
import { createIntro, INTRO_VIEW, CLOSE_VIEW } from './intro.js';

const damp = THREE.MathUtils.damp;
const STUDIO_BACKDROP = new THREE.Color(0x3b424b);
const PROP_LIGHTS = 4;
const SPOT_LUX = 3;
// Camera azimuth for each side, turned from the way the main subject faces (0 looks at its front);
// key-light azimuth relative to the camera.
const CAMERA_AZIMUTH = { front: .18, left: -Math.PI / 2, right: Math.PI / 2, behind: Math.PI, over_shoulder: Math.PI };
const LIGHT_AZIMUTH = { front: .45, side: Math.PI / 2, back: Math.PI, top: .64, unspecified: .64 };
// Camera steadiness: another subject becomes the main one only when it outranks the
// current one by MAIN_MARGIN; a framing change larger than CUT (share of the viewing
// distance, in one frame) is a cut, taken once the framing has held for SETTLE seconds;
// a new page's framing waits up to CAST_WAIT seconds for its cast to load.
const SKY_EXPOSURE = 24;
// The sky's blue: @pmndrs/sky's Rayleigh scattering per km (red, green, blue). Earth's is
// (5.802e-3, 13.558e-3, 33.1e-3). Far less red and green (and less in all, so the horizon doesn't
// wash out white) is a deep storybook blue; sunsets stay golden.
const SKY_RAYLEIGH = [.8e-3, 5e-3, 35e-3];
const MAIN_MARGIN = .15, CUT = .12, SETTLE = .35, CAST_WAIT = 6;
// The camera eases toward a change of framing at this rate (per second).
const CAMERA_EASE = 2;
// The least size (metres) a shot frames, so a tiny subject isn't filled edge to edge.
const LEAST_FRAMED = .6;
const DRAFT = [.1, .3, 2];  // how deep water a floating model needs: this share of its height, within these metres
const draft = height => THREE.MathUtils.clamp(DRAFT[0] * height, DRAFT[1], DRAFT[2]);
// An orbit turns this far round the scene (radians, about 70°), easing in and out like the push-in.
const ORBIT_ARC = 1.2;
// The sun's shadows reach at least this far (metres) each way round the stage, so the trees and
// buildings round it cast them too; SHADOW_MAP pixels across keep them sharp at that size.
const SHADOW_REACH = 50, SHADOW_MAP = 4096;
const EXPOSURE = .87;  // all light presets' exposure scaled by this
// Under a completely overcast sky: the share of the sun's light that gets through, and of the sky's
// own light (on the models, and in the water's reflections).
const OVERCAST_SUN = .25, OVERCAST_SKY = .4;
// The night sky's own glow (@pmndrs/sky's moonlit sky grade): it scales it by `skyBrightness`
// times the moonlight's overall intensity, so it is set as NIGHT_GLOW over that intensity (the
// scene's light doesn't brighten the sky); under a completely overcast sky, OVERCAST_GLOW of it.
const NIGHT_GLOW = 16.8, OVERCAST_GLOW = .15;
// Rain, snow and hail are sized for a camera this far (metres) from what it looks at; from
// farther away they grow with the distance (area, drops and fall speed), so a wide shot
// still shows them as it would a close one (rain.js, particles.js).
const WEATHER_NEAR = 10;
// Fog (the sky's own, sky-coloured): metres seen through clear air and through the densest fog;
// the height the air thins over (metres: high haze, and low mist lying on the ground); ground
// mist's density at full mist (per km: half-hides the ground 20 m off).
const FAR_SIGHT = 10000, NEAR_SIGHT = 12, HAZE_HEIGHT = 300, MIST_HEIGHT = 1.2, MIST = 35;
// Stars (the sky's own) for a storybook sky: brightness at a sure stars answer, blur (pixels: small,
// soft stars are a wide blur, dim, as the package grows bright stars' blur up to 4×), how much darker
// than them the sky must be before they show, how much fainter the faint ones are (1 true to life,
// lower evens them out), how much they twinkle (0–1; most near the horizon) and the Milky Way's glow.
// Package defaults 1, .7, 40, .75, .25, .25.
const STARS = { intensity: 4, size: 1.5, contrast: 2, magnitudeContrast: .5, twinkle: .6, milkyWay: 0 };
// The Milky Way is off (milkyWay 0), so the sky gets a blank map (its `milkyWayTexture` option)
// rather than drawing its own procedural one (~0.1 s) the first time stars show.
const NO_MILKY_WAY = Object.assign(new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType), { needsUpdate: true });
// STAR_COUNT white stars spread evenly over the sky: the package's catalog (brightnesses and the
// bright named stars) with its faint stars, which it crowds along the Milky Way, moved to even places,
// and every star's tone (0 warm, 1 cool; past 1 bluer still) at STAR_TONE: white once the air has
// dimmed their blue (the sky's strong blue scattering yellows starlight).
const STAR_COUNT = 28000, STAR_TONE = 1.8;
function evenStars() {
  const catalog = generateStarCatalog({ count: STAR_COUNT }), direction = new THREE.Vector3();
  for (let i = 0; i < STAR_COUNT; i++) catalog.directions.set(direction.randomDirection().toArray(), i * 3);
  catalog.tones.fill(STAR_TONE);
  return catalog;
}
// The night sky's colour (the moonlight's sky grade, @pmndrs/sky): near black overhead, deep blue
// at the horizon (the package's #0b1836 and #243e67 are a bright navy).
const NIGHT_SKY = { zenith: '#020308', horizon: '#0a1428' };
// The reader can fly the camera: arrows or WASD move along the ground, Space or E rises,
// Shift or Q sinks (FLY_SPEED m/s, faster the higher it flies).
const FLY_KEYS = { forward: ['ArrowUp', 'KeyW'], back: ['ArrowDown', 'KeyS'], left: ['ArrowLeft', 'KeyA'], right: ['ArrowRight', 'KeyD'], up: ['Space', 'KeyE'], down: ['ShiftLeft', 'ShiftRight', 'KeyQ'] };
const FLY_SPEED = 4;
// However it moves (flying, dragging, zooming, or the automatic framing easing between shots),
// the camera stays CLEARANCE metres above the ground or water within CLEARANCE_REACH of it,
// so the near plane never cuts into a slope; what it looks at stays TARGET_CLEARANCE above it.
const CLEARANCE = .3, CLEARANCE_REACH = .5, TARGET_CLEARANCE = .05;
const WAVE_REACH = [.5, 5, 12, 20];  // metres round the camera it looks for the highest wave, near the sea
// Resolution follows the frame rate: while frames take longer than SLOW_FRAME seconds it
// steps down toward one pixel per screen point, and back up (to at most 2) once they are
// quicker than FAST_FRAME. A step up waits RAISE_WAIT seconds after a step down.
const SLOW_FRAME = 1 / 45, FAST_FRAME = 1 / 58, RESOLUTION_STEP = .25, RESOLUTION_WAIT = 1.5, RAISE_WAIT = 10;

/*
 * The live scene. apply(plan) sets targets from interpret(); every frame the
 * lights, fog, weather, sky, ground, particles, subjects and camera ease toward
 * those targets, and the finishing effects draw the frame.
 */
export async function createStage(canvas) {
  // three.js's WebGPU renderer (WebGL 2 where the browser has no WebGPU).
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true });
  await renderer.init();
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  setupLoader(renderer);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, .05, 3000);
  camera.position.set(0, 1.6, 7);
  // OrbitControls zooms (scroll) and pans (right drag); dragging turns the view (below).
  const orbit = new OrbitControls(camera, canvas);
  orbit.enableDamping = true;
  orbit.enableRotate = false;
  orbit.target.set(0, .9, 0);
  // A view the reader moves with the mouse (position, aim and lens) stays until a different page is shown.
  // Until the reader asks for the automatic camera back (`followCamera`).
  let shown = null, held = null, onHold = () => {};
  const hold = next => { if (!held !== !next) onHold(!!next); held = next; };
  orbit.addEventListener('start', () => hold(shown ?? {}));
  // Dragging turns the camera where it stands, as if grabbing the picture: everything on screen,
  // near and far, moves with the cursor by as much as it moved, in every scene; drag down to look
  // up at the sky (up to nearly overhead). Orbiting the subject instead (OrbitControls' rotate,
  // with either sign) moves things nearer than the subject one way and things beyond it the
  // other, so it feels reversed in whichever scenes those dominate; OrbitControls has no
  // turn-in-place mode, so the turn is done here.
  const look = new THREE.Spherical(), gaze = new THREE.Vector3();
  let dragging = null;
  // The start screen's camera is its own: it can't be turned, zoomed, panned or flown (below).
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || intro.active) return;
    dragging = { x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (!dragging || !event.isPrimary) return;
    const perPixel = THREE.MathUtils.degToRad(camera.fov) / canvas.clientHeight;
    look.setFromVector3(gaze.subVectors(orbit.target, camera.position));
    look.theta += (event.clientX - dragging.x) * perPixel;
    look.phi = THREE.MathUtils.clamp(look.phi - (event.clientY - dragging.y) * perPixel, .05, Math.PI - .05);
    orbit.target.copy(camera.position).add(gaze.setFromSpherical(look));
    dragging = { x: event.clientX, y: event.clientY };
    hold(shown ?? {});
  });
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => { dragging = null; });
  // Keys fly the camera while no text box has focus (click the scene to leave the page's text).
  const keys = new Set(), flying = Object.values(FLY_KEYS).flat();
  const typing = event => event.target.closest?.('input, textarea, select, [contenteditable]') || event.metaKey || event.ctrlKey || event.altKey;
  addEventListener('keydown', event => {
    if (!flying.includes(event.code) || typing(event)) return;
    keys.add(event.code);
    event.preventDefault();
  });
  addEventListener('keyup', event => keys.delete(event.code));
  addEventListener('blur', () => keys.clear());
  const ahead = new THREE.Vector3(), across = new THREE.Vector3(), step = new THREE.Vector3();
  function fly(dt) {
    const pressed = name => FLY_KEYS[name].some(code => keys.has(code)) ? 1 : 0;
    camera.getWorldDirection(ahead).setY(0).normalize();
    across.crossVectors(ahead, camera.up).normalize();
    step.copy(ahead).multiplyScalar(pressed('forward') - pressed('back')).addScaledVector(across, pressed('right') - pressed('left'));
    step.y = pressed('up') - pressed('down');
    if (!step.lengthSq() || intro.active) return;
    hold(shown ?? {});
    const above = camera.position.y - place.heightAt(camera.position.x, camera.position.z);
    step.normalize().multiplyScalar(FLY_SPEED * Math.max(1, above / 5) * dt);
    camera.position.add(step);
    orbit.target.add(step);
    const floor = cameraFloor(camera.position);
    if (camera.position.y < floor) { orbit.target.y += floor - camera.position.y; camera.position.y = floor; }
  }
  // Height of the ground or water at a point, the sea's waves as they stand now included.
  const surfaceAt = (x, z) => place.heightAt(x, z) + (place.seaAt(x, z) ? place.waveAt(x, z) : 0);
  // The lowest height the camera may have at a point: the highest ground or water near it, plus
  // CLEARANCE. Near the sea that is the highest wave within WAVE_REACH, so the camera rises as a
  // crest comes by and none rises in front of it.
  const cameraFloor = ({ x, z }) => {
    let top = surfaceAt(x, z);
    for (const reach of place.crest ? WAVE_REACH : [CLEARANCE_REACH])
      for (let i = 0; i < 8; i++) top = Math.max(top, surfaceAt(x + reach * Math.cos(i * Math.PI / 4), z + reach * Math.sin(i * Math.PI / 4)));
    return top + CLEARANCE;
  };
  // Lifts the automatic camera's aim and then the camera above the ground (the orbit reads both
  // next frame); the camera keeps its aim. A view the reader holds may look down into the ground,
  // so only its camera is kept up: one zoomed, panned or flown below the ground (or under a
  // passing wave) rises with its aim, so it keeps looking the way it was turned, and sinks again
  // by as much as it rose (`lifted`) once there is room.
  let lifted = 0;
  function keepAboveGround() {
    const aim = surfaceAt(orbit.target.x, orbit.target.z) + TARGET_CLEARANCE;
    if (!held && orbit.target.y < aim) orbit.target.y = aim;
    const floor = cameraFloor(camera.position);
    if (!held) lifted = 0;
    else if (camera.position.y < floor || lifted > 0) {
      const shift = camera.position.y < floor ? floor - camera.position.y : -Math.min(lifted, camera.position.y - floor);
      camera.position.y += shift; orbit.target.y += shift; lifted += shift;
      return;
    }
    if (camera.position.y >= floor) return;
    camera.position.y = floor;
    camera.lookAt(orbit.target);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const studio = pmrem.fromScene(new RoomEnvironment(), .04).texture;
  scene.environment = studio;
  scene.background = STUDIO_BACKDROP.clone();
  // The sky outdoors (@pmndrs/sky): the background, and soft light from it on the models
  // (its environment map, at the light preset's `environment` strength).
  // Its exposure (the package's default is 40) sets how bright the sky, its sunlight and its light
  // on the models are: lower is a deeper blue and a softer sun.
  const sky = new Sky(renderer, { exposure: SKY_EXPOSURE, atmosphere: { rayleighScattering: SKY_RAYLEIGH }, sunDirection: { elevation: 50, azimuth: 0, raw: true } });
  sky.attach(scene, { background: false, environment: false });
  sky.compileAsync().catch(error => console.error('Could not prepare the sky', error));
  const skyShown = { sun: NaN, azimuth: NaN, haze: NaN, disc: null, outdoors: false, stars: 0, fog: '', glow: NaN };
  // The finishing effects, and over the picture the sky's fog (outdoors only).
  const post = createPost(renderer, scene, camera, sky);
  let style = 'none';   // the drawing style the picture is shown in (post.js)

  // Lights: the sun (key), sky fill, a spotlight for the
  // main subject, and a fixed pool of point lights for switched-on props (a fixed
  // count, because adding lights recompiles every material); the first, the
  // brightest prop's, casts shadows too.
  // The key is the sky's sunlight (@pmndrs/sky): it follows the sky's sun and takes its colour
  // and strength from the sky, dimmer and redder as the sun sets, out once it has set; the light
  // preset scales and tints it. At night outdoors the sky's moonlight (a moon in the sky, its
  // light and a night fill; the package's full moon, placed as the key would be) takes over. It stays in the scene,
  // dark indoors: adding or removing a light changes every material's shader, so all would recompile.
  const sunlight = sky.createSun({ physical: true, castShadow: true, shadowMapSize: SHADOW_MAP, shadowNormalBias: .02, target: new THREE.Object3D() });
  const key = sunlight.light;
  // A storybook night: a dark sky (its glow: NIGHT_GLOW) over a moonlit scene: a bright night fill
  // (overall `intensity`, default 1) and the moon's directional light (`moonIntensity`, default 1.2,
  // times `intensity`: 14) like a dim sun; the fill stays whole without a moon (`moonlessFloor`).
  const moonlight = sky.createMoonlight({ castShadow: true, intensity: 21, moonIntensity: 14 / 21, skyBrightness: NIGHT_GLOW / 21, moonlessFloor: 1 });
  moonlight.grade.updateKey(0, { fill: NIGHT_SKY });
  const MOONLIGHT = moonlight.intensity;
  const fill = new THREE.HemisphereLight(0xdde8ff, 0x3a3328, .4);
  const spot = new THREE.SpotLight(0xfff4e0, 0, 14, .32, .6, 1.5);
  const propLights = Array.from({ length: PROP_LIGHTS }, () => new THREE.PointLight(0xffffff, 0, 7, 2));
  // The first always casts shadows (switching that rebuilds every material's shader); its shadow
  // map is drawn only while a prop lights it (three.js's `shadow.autoUpdate`).
  propLights[0].castShadow = true;
  propLights[0].shadow.autoUpdate = false;
  propLights[0].shadow.mapSize.set(1024, 1024);
  propLights[0].shadow.normalBias = .02;
  sunlight.attach(scene);
  moonlight.attach(scene);
  moonlight.setIntensity(0);
  scene.add(key.target, fill, spot, spot.target, ...propLights);
  // Shadow catcher for when there is no built ground: draws only shadows and writes no depth.
  const shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ opacity: .32, depthWrite: false }));
  shadowCatcher.rotation.x = -Math.PI / 2;
  shadowCatcher.position.y = .001;
  shadowCatcher.receiveShadow = true;
  scene.add(shadowCatcher);
  const intro = createIntro(scene);
  const particles = createParticles(scene);
  const rain = createRain(scene, renderer);
  const clouds = createClouds(scene, { camera, skyTexture: sky.texture });
  const place = createPlace(scene, { camera, sun: key, environment: sky.environmentTexture, renderer, compile: post.compile, inTurn: post.inTurn });

  // Targets set by apply(); `now` eases toward them.
  const light = blendPresets(LIGHT_PRESETS, { light: 1 });
  const target = { light, grade: new THREE.Color(1, 1, 1), fov: 38 };
  const now = { ...blendPresets(LIGHT_PRESETS, { light: 1 }), grade: new THREE.Color(1, 1, 1), fov: 38, spot: 0, glow: 0, vignette: 0, flash: 0, wind: .1, rain: 0, snow: 0, hail: 0, fog: 0, mist: 0, stars: 0, clouds: 0 };
  const subjects = new Map();
  // waveAt(x, z): the sea's wave height there (see place.js), which subjects afloat on the sea ride.
  const stage = { pathLength: 6, circleRadius: 4, extent: 4, lanes: [], heightAt: (x, z) => place.heightAt(x, z), waveAt: (x, z) => place.waveAt(x, z) };
  let plan = null, order = [], anchors = new Set();
  // A fitted interaction rig replaces the catalog copies of its participants.
  let workRoot = null, workAnchor = null, workRig = null, workTick = () => {};
  const workHidden = new Set();
  function syncWork() {
    for (const [id, subject] of subjects) if (subject?.root) subject.root.visible = !workHidden.has(id);
    const anchor = workAnchor && subjects.get(workAnchor);
    // The rig stands in for its anchor (the seat sat on), so it goes and turns where that would.
    if (workRoot && anchor?.home) {
      // Standing fits keep their feet on the ground. The rig already raises an object
      // onto a pedestal; adding that height again lifts the person onto the table.
      // Sitting uses the seat's own height, including a seat that itself rests on something.
      const seated = workRig?.scenario?.profile === 'support';
      const y = (anchor.root?.position.y ?? 0) + (seated ? anchor.state.y : 0);
      workRoot.position.set(anchor.state.x, y, anchor.state.z);
      workRoot.rotation.y = anchor.state.yaw;
      const place = workRig?.scenario?.destination && subjects.get(workRig.scenario.destination);
      if (place?.home && workRig.placeDestination) {
        workRoot.updateMatrixWorld(true);
        const local = workRoot.worldToLocal(new THREE.Vector3(place.state.x, workRoot.position.y, place.state.z));
        workRig.placeDestination(local.x, local.z);
      }
    }
  }

  // Loads a subject (or a new form of one on stage, which then replaces the old
  // form as it shrinks away). `loading` stops a second load of the same thing.
  // Who stands aside rather than doing an interaction that failed (see standAside), and beside what.
  let aside = null;
  function asideOf(subjectPlan) {
    if (!aside?.ids.includes(subjectPlan.id) || subjectPlan.id === aside.target || !plan?.subjects.some(s => s.id === aside.target)) return subjectPlan;
    const clips = Object.fromEntries(Object.keys(subjectPlan.clips ?? {}).map(name => [name, name === 'idle' ? 1 : 0]));
    const { on, ...rest } = subjectPlan;
    return { ...rest, clips, by: { target: aside.target, side: 'right', toward: false }, faces: undefined, travel: 0 };
  }
  const retiring = [], loading = new Set();
  async function addSubject(subjectPlan) {
    const def = byId.get(subjectPlan.id), key = def.id + ':' + (subjectPlan.form ?? '');
    if (loading.has(key)) return;
    loading.add(key);
    const previous = subjects.get(def.id);
    if (!previous) subjects.set(def.id, null);
    try {
      const subject = await Subject.create(def, subjectPlan.form);
      const wanted = () => {
        const current = plan?.subjects.find(s => s.id === def.id);
        return current && (current.form ?? null) === (subjectPlan.form ?? null) ? current : null;
      };
      // It joins the scene once its shaders are compiled (one copy shows what they all need),
      // so its first frame doesn't stall.
      if (wanted()) {
        if (!subject.instances.length) subject.addInstance();
        await post.compile(subject.root);
      }
      const current = wanted();
      if (!current) { subject.dispose(); if (!subjects.get(def.id)) subjects.delete(def.id); return; }
      const old = subjects.get(def.id);
      if (old) { old.leaving = true; retiring.push(old); subject.state.scale = old.state.scale; subject.home.copy(old.home); }
      subject.setPlan(asideOf(current));
      subjects.set(def.id, subject);
      subject.root.visible = !workHidden.has(def.id);
      scene.add(subject.root);
      layout();
    } catch (error) {
      if (!subjects.get(def.id)) subjects.delete(def.id);
      console.error('Could not load', def.id, error);
    } finally { loading.delete(key); }
  }

  // `page` identifies what is shown ({ story, index }); the reader's view holds while it stays the same.
  function apply(next, page = null, {preserveLayout=false} = {}) {
    // A saved page may name models the catalog no longer has; they are left out.
    next = { ...next, subjects: next.subjects.filter(s => byId.has(s.id)) };
    const samePage = shown?.story === page?.story && shown?.index === page?.index;
    if (!samePage) for (const subject of subjects.values()) if (subject) subject.interaction = null;
    anchors = preserveLayout ? new Set(subjects.keys()) : samePage ? continuingParticipants(subjects, next) : new Set();
    plan = next;
    shown = page;
    aside = null;
    if (held && (held.story !== page?.story || held.index !== page?.index)) hold(null);
    // The likeliest sky (the answer's other options are doubt, not a mix: half sunset, half
    // light would be neither); a change of light still eases in.
    const skies = next.lighting.sky, sky = Object.keys(skies).reduce((a, b) => skies[b] > skies[a] ? b : a);
    target.light = blendPresets(LIGHT_PRESETS, { [sky]: 1 });
    target.grade = blendColors(GRADE_TINTS, next.look.grade);
    // Lens: the score (0–1) steps through the field-of-view table.
    const lens = next.camera.lens * (LENS_FOV.length - 1), low = Math.floor(lens);
    target.fov = THREE.MathUtils.lerp(LENS_FOV[low], LENS_FOV[Math.min(low + 1, LENS_FOV.length - 1)], lens - low);
    const move = Object.entries(next.camera.move).sort((a, b) => b[1] - a[1])[0][0];
    if (move !== target.move) { target.move = move; moveStarted = clock.getElapsed(); }
    castFrom = clock.getElapsed();
    order = next.subjects.map(s => s.id);
    for (const subjectPlan of next.subjects) {
      const subject = subjects.get(subjectPlan.id);
      if (subject === undefined) addSubject(subjectPlan);
      else if (subject) {
        subject.leaving = false;
        subject.setPlan(subjectPlan);
        if (subject.def.forms && subjectPlan.form !== subject.form) addSubject(subjectPlan);
      }
    }
    for (const [id, subject] of subjects) if (subject && !order.includes(id)) subject.leaving = true;
    layout();
  }

  // Each subject stands where it fits on the land (land.js `settle`): one afloat on water,
  // the rest on dry ground. Subjects an interaction or rig holds in place keep their spot.
  let placedFor = -1;
  function layout() {
    layoutSubjects(subjects, order, stage, {anchors});
    placedFor = place.version;
    for (const subject of subjects.values()) {
      if (!subject || subject.leaving) continue;
      const pinned = subject.interaction || anchors.has(subject.def.id), floats = Boolean(subject.def.bob) && (subject.plan.afloat ?? 1) > .5;
      const spot = pinned ? null : place.settle(subject.home.x, subject.home.z, { floats, draft: draft(subject.footprint.height) });
      if (spot) subject.home.set(spot.x, 0, spot.z);
      subject.root.position.y = spot ? spot.y : place.heightAt(subject.home.x, subject.home.z);
      subject.onWater = floats && Boolean(spot);
      subject.onSea = subject.onWater && place.seaAt(spot.x, spot.z);
    }
    const present = [...subjects.values()].filter(s => s && !s.leaving);
    stage.extent = Math.max(4, ...present.map(s => s.home.length() + Math.max(s.footprint.width, s.footprint.depth) / 2));
    stage.lanes = present.filter(travels).map(laneOf);
  }
  // The ground travellers walk: x, z (the middle), dx, dz (the heading), length (each way), width (each side).
  // Each walks out along its heading and back one lane over to its left, turning round
  // at the ends (subject.js), so its ground is centred one turn's radius to the left.
  const travels = s => s.def.travel === 'line' && !s.interaction && s.plan.travel > .1;
  function laneOf(s) {
    const radius = trackRadius(s.footprint), dx = Math.sin(s.heading), dz = Math.cos(s.heading);
    return {
      x: s.home.x + dz * radius, z: s.home.z - dx * radius, dx, dz,
      length: (s.layoutPathLength ?? stage.pathLength) + radius, width: Math.max(s.footprint.width, s.footprint.depth) / 2 + radius,
    };
  }

  /*
   * Camera: every shot measures what it frames as drawn now (the whole cast, or its main subject)
   * and stands as far off as makes that fill the shot's share of the visible picture (effects.js
   * SHOT_PRESETS), from the chosen side; the answers' shots are blended by their chances. So the
   * camera keeps whatever it frames in the picture wherever it goes: walking, flying, afloat, up
   * a slope. The moves (push in, orbit…) play over time on top.
   * right/bottom: pixels covered by the readings panel and the composer.
   */
  const view = { width: 1, height: 1, right: 0, bottom: 0 };
  function offsetView() {
    camera.aspect = view.width / Math.max(1, view.height);
    camera.setViewOffset(view.width, view.height, view.right / 2, view.bottom / 2, view.width, view.height);
    camera.updateProjectionMatrix();
  }
  // spot: where the shot stands with its main subject back where it stands (so a shot that keeps
  // up with a traveller is one view for the plants to keep clear); sweep: that traveller's lane.
  // anchor: the middle of the main subject as drawn now, which the camera moves with.
  const goal = { position: new THREE.Vector3(0, 1.6, 7), target: new THREE.Vector3(0, .9, 0), anchor: new THREE.Vector3(), azimuth: .18, side: .18, main: null, shoulder: null, spot: new THREE.Vector3(0, 1.6, 7), sweep: null };
  let moveStarted = 0, easeUntil = 0, castFrom = 0;
  // The last frame's framing (relative to its anchor), anchor and main subject, and when a pending cut is taken (0 for none).
  const cut = { position: new THREE.Vector3(), target: new THREE.Vector3(), anchor: new THREE.Vector3(), main: null, at: 0, now: null };
  // What a shot measures of a subject: its copies as drawn now, or inside the fitted rig when the
  // rig stands in for it. Null when the rig draws it as part of another (a held tool).
  const boundsOf = s => {
    if (!workHidden.has(s.def.id)) { const box = s.bounds(); return box.isEmpty() ? null : box; }
    let part = null;
    workRoot?.traverse(node => { if (!part && node.userData.subjectId === s.def.id) part = node; });
    const box = part && new THREE.Box3().setFromObject(part);
    return box && !box.isEmpty() && Number.isFinite(box.min.x) ? box : null;
  };
  function frame(time) {
    const cam = plan?.camera ?? { shot: { medium: 1 }, side: { front: 1 }, move: { still: 1 } };
    const cast = [...subjects.values()].filter(s => s && !s.leaving);
    // The main subject: the one the story is about; presence only breaks ties. The
    // current one stays until another clearly outranks it.
    const rank = s => (s.plan.focus ?? 0) + .1 * s.plan.presence;
    const ranked = [...cast].sort((a, b) => rank(b) - rank(a));
    if (goal.main && ranked.includes(goal.main) && rank(ranked[0]) < rank(goal.main) + MAIN_MARGIN) ranked.splice(0, 0, ...ranked.splice(ranked.indexOf(goal.main), 1));
    const main = ranked[0] ?? null;
    const castBox = new THREE.Box3();
    for (const s of cast) { const box = boundsOf(s); if (box) castBox.union(box); }
    if (castBox.isEmpty()) castBox.set(new THREE.Vector3(-1.5, 0, -1), new THREE.Vector3(1.5, 1.8, 1));
    const mainBox = (main && boundsOf(main)) ?? castBox.clone();

    // A move plays only as far as Jev is sure of it; otherwise the camera holds still.
    const t = time - moveStarted, ease = THREE.MathUtils.smoothstep(t, 0, 12);
    const m = Object.fromEntries(Object.entries(cam.move).map(([name, w]) => [name, sure(w)]));
    // Side: the likeliest side answer, round the way the main subject faces (left and right are
    // opposite, so a mean of the answers would cancel them out), then orbit and pan turn it over time.
    const [side] = Object.entries(cam.side).reduce((a, b) => (b[1] > a[1] ? b : a), ['front', 0]);
    goal.side = (main?.heading ?? 0) + CAMERA_AZIMUTH[side];
    const azimuth = goal.side + (m.orbit ?? 0) * ORBIT_ARC * ease + (m.pan ?? 0) * .4 * Math.sin(t * .2);
    const reach = 1 + (m.push_in ?? 0) * (THREE.MathUtils.lerp(1.2, .7, ease) - 1) + (m.pull_back ?? 0) * (THREE.MathUtils.lerp(.75, 1.35, ease) - 1);

    // How far off a box fills `share` of the visible picture (its height or width, whichever is
    // larger on screen), and the point a shot aims at in it.
    const visible = 1 - view.bottom / Math.max(1, view.height), aspect = (view.width - view.right) / Math.max(1, view.height - view.bottom);
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const distanceToFill = (box, share) => {
      const size = box.getSize(new THREE.Vector3());
      return Math.max(size.y / (2 * tan * visible), size.x / (2 * tan * aspect * visible), LEAST_FRAMED / (2 * tan * visible)) / share + size.z / 2;
    };
    const aimIn = (box, aim) => box.getCenter(new THREE.Vector3()).setY(THREE.MathUtils.lerp(box.min.y, box.max.y, aim));
    goal.position.set(0, 0, 0); goal.target.set(0, 0, 0);
    let total = 0;
    for (const [name, w] of Object.entries(cam.shot)) {
      if (w < .01) continue;
      const shot = SHOT_PRESETS[name], box = shot.main ? mainBox : castBox;
      let distance = distanceToFill(box, shot.fill) * reach;
      const look = aimIn(box, shot.aim);
      // Come closer, turning toward the main subject, when the cast would leave it too small.
      const near = shot.least ? distanceToFill(mainBox, shot.least) * reach : Infinity;
      if (near < distance) { look.lerp(aimIn(mainBox, shot.aim), 1 - near / distance); distance = near; }
      const elevation = THREE.MathUtils.degToRad(shot.elevation);
      const position = look.clone().add(new THREE.Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation)).multiplyScalar(distance));
      position.y = Math.max(position.y, place.heightAt(position.x, position.z) + (shot.floor ?? SHOT_FLOOR));
      goal.position.addScaledVector(position, w); goal.target.addScaledVector(look, w); total += w;
    }
    goal.position.divideScalar(total || 1); goal.target.divideScalar(total || 1);
    goal.anchor.copy(mainBox.getCenter(new THREE.Vector3()));
    // The plants keep off the ground between the shot and the cast, and along a traveller's lane as the shot keeps up with it.
    const away = main ? mainBox.getCenter(new THREE.Vector3()).sub(main.home).setY(0) : new THREE.Vector3();
    goal.spot.copy(goal.position).sub(away);
    const lane = main && travels(main) && laneOf(main);
    goal.sweep = lane ? { ...lane, x: lane.x - main.home.x, z: lane.z - main.home.z } : null;

    // Over the shoulder: from just behind a second character, looking at the main one.
    const shoulder = cam.side.over_shoulder ?? 0;
    const other = shoulder > .01 && ranked.length > 1 ? boundsOf(ranked[1]) : null;
    goal.shoulder = other ? ranked[1] : null;
    if (goal.shoulder) {
      const at = other.getCenter(new THREE.Vector3()), to = mainBox.getCenter(new THREE.Vector3());
      const back = at.clone().sub(to).setY(0).normalize(), across = new THREE.Vector3(-back.z, 0, back.x);
      const position = at.clone().addScaledVector(back, 1.8 + other.getSize(new THREE.Vector3()).z / 2).addScaledVector(across, .9).setY(other.max.y);
      goal.position.lerp(position, shoulder);
      goal.target.lerp(aimIn(mainBox, .6), shoulder);
    }
    // Handheld: a small wandering shake.
    const shake = (m.handheld ?? 0) * .06;
    goal.position.add(new THREE.Vector3(Math.sin(time * 1.7) + Math.sin(time * 3.1), Math.sin(time * 2.3), Math.cos(time * 1.9)).multiplyScalar(shake));
    // The start screen frames its floating book, stepping back on narrow screens so it keeps about 2 m of width in view.
    // While writing the first page it moves in close on the pages.
    const close = intro.close;
    if (intro.active) {
      const visibleWidth = 2 * INTRO_VIEW.position.distanceTo(INTRO_VIEW.target) * tan * (view.width - view.right) / Math.max(1, view.height);
      goal.target.copy(INTRO_VIEW.target).lerp(CLOSE_VIEW.target, close);
      goal.position.copy(INTRO_VIEW.position).sub(INTRO_VIEW.target).multiplyScalar(Math.max(1, 2 / visibleWidth)).add(INTRO_VIEW.target)
        .lerp(CLOSE_VIEW.position, close);
    }
    // The shoulder and shake moves can carry the framing over higher ground.
    if (!intro.active) goal.position.y = Math.max(goal.position.y, cameraFloor(goal.position));
    goal.azimuth = azimuth;
    goal.main = main;
    return castBox;
  }

  // While the start screen shows, the land is made and then every shader the scene can draw is
  // compiled in the background (the sky's parts and stars, the sea, the ground, the effects),
  // indoors and outdoors (under the sky's light and background), so the first page doesn't
  // stall on them. The stars are made then too, dark, and put away once compiled (unless a
  // page has called for them meanwhile).
  const starCatalog = evenStars();
  const ready = new Promise(resolve => (globalThis.requestIdleCallback ?? setTimeout)(async () => {
    try {
      await sky.enableStars({ ...STARS, milkyWayTexture: NO_MILKY_WAY, catalog: starCatalog, intensity: 0 });
      await place.prepare();
      await post.compile(scene);
      await post.compile(scene, { environment: sky.environmentTexture, background: sky.texture });
      if (!skyShown.stars) sky.disableStars();
    } catch (error) { console.error('Could not prepare the scene', error); }
    resolve();
  }));

  new ResizeObserver(() => {
    const { width, height } = canvas.getBoundingClientRect();
    view.width = width; view.height = height;
    renderer.setSize(width, height, false);
    post.setSize(width, height);
    offsetView();
  }).observe(canvas);

  // Gives each of the brightest light-giving subjects a pool light; the rest only glow.
  // The brightest casts shadows, starting just outside its own glowing part (a light
  // inside a flame or bulb would otherwise be shadowed by it).
  function lightProps(sources) {
    const lit = sources.filter(s => s.light > .01).sort((a, b) => b.light - a.light);
    propLights.forEach((light, i) => {
      const source = lit[i];
      light.intensity = source ? 6 * source.light * source.flicker : 0;
      if (i === 0) light.shadow.autoUpdate = !!source;
      if (!source) return;
      light.position.copy(source.position);
      light.color.copy(source.color);
      if (i === 0 && Math.abs(light.shadow.camera.near - Math.max(.05, source.radius)) > 1e-3) {
        light.shadow.camera.near = Math.max(.05, source.radius);
        light.shadow.camera.updateProjectionMatrix();
      }
    });
  }

  // Lightning: bright flashes at random intervals while the answer is yes.
  let nextFlash = 0;
  function lightning(dt, time, amount) {
    if (amount > .05 && time > nextFlash) {
      now.flash = 1;
      nextFlash = time + .15 + (Math.random() < .4 ? 0 : 2 + Math.random() * 6 / amount);
    }
    now.flash = damp(now.flash, 0, 9, dt);
  }

  const sharpest = Math.min(devicePixelRatio, 2), pace = { frame: 1 / 60, changed: 0, lowered: -Infinity };
  function adaptResolution(dt, time) {
    pace.frame += (dt - pace.frame) * .05;
    if (time - pace.changed < RESOLUTION_WAIT) return;
    const ratio = renderer.getPixelRatio();
    let next = ratio;
    if (pace.frame > SLOW_FRAME) next = Math.max(1, ratio - RESOLUTION_STEP);
    else if (pace.frame < FAST_FRAME && time - pace.lowered > RAISE_WAIT) next = Math.min(sharpest, ratio + RESOLUTION_STEP);
    if (next === ratio) return;
    if (next < ratio) pace.lowered = time;
    pace.changed = time;
    renderer.setPixelRatio(next);
  }

  const clock = new THREE.Timer();
  clock.connect(document);
  const white = new THREE.Color(1, 1, 1), tint = new THREE.Color();
  // Plants' far impostors bake and shaders compile through this renderer while the scene
  // keeps drawing (place.js, post.js): each frame draws to the screen with the stage's own
  // settings, then hands back the render target, MRT and clear settings it found.
  const own = { color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha() };
  const found = { color: new THREE.Color() };
  renderer.setAnimationLoop(() => {
    Object.assign(found, { target: renderer.getRenderTarget(), mrt: renderer.getMRT(), autoClear: renderer.autoClear, alpha: renderer.getClearAlpha() });
    renderer.getClearColor(found.color);
    renderer.setRenderTarget(null);
    renderer.setMRT(null);
    renderer.autoClear = true;
    renderer.setClearColor(own.color, own.alpha);
    try { drawFrame(); } finally {
      renderer.setRenderTarget(found.target);
      renderer.setMRT(found.mrt);
      renderer.autoClear = found.autoClear;
      renderer.setClearColor(found.color, found.alpha);
    }
  });
  function drawFrame() {
    clock.update();
    const dt = Math.min(clock.getDelta(), .1), time = clock.getElapsed();
    adaptResolution(dt, time);
    const p = plan;
    for (const field of ['keyIntensity', 'elevation', 'fill', 'exposure', 'environment', 'skySun', 'skyHaze', 'rainLight']) now[field] = damp(now[field], target.light[field], 2.5, dt);
    for (const field of ['key', 'tint', 'foam']) now[field].lerp(target.light[field], 1 - Math.exp(-2.5 * dt));
    now.grade.lerp(target.grade, 1 - Math.exp(-2.5 * dt));
    for (const [field, value] of Object.entries({ glow: p?.look.glow ?? 0, vignette: p?.look.vignette ?? 0 })) now[field] = damp(now[field], value, 2.5, dt);
    const weatherNow = { wind: p?.wind ?? .1, rain: p?.precipitation.rain ?? 0, snow: p?.precipitation.snow ?? 0, hail: p?.precipitation.hail ?? 0, fog: p?.fog.density ?? 0, mist: p?.fog.ground ?? 0, stars: p?.sky.stars ?? 0, clouds: p?.sky.clouds ?? 0 };
    for (const [field, value] of Object.entries(weatherNow)) now[field] = damp(now[field], value, 2, dt);
    now.fov = damp(now.fov, target.fov, 2, dt);
    now.spot = damp(now.spot, p?.lighting.spotlight ?? 0, 3, dt);
    lightning(dt, time, p?.precipitation.lightning ?? 0);
    // Gusts: the wind rises and falls, more strongly the windier it is; everything it moves
    // (but the sea's waves) takes its speed, `blowing` m/s.
    const gust = 1 + GUST * now.wind * Math.max(0, Math.sin(time * .43) * Math.sin(time * 1.3 + 1));
    const blowing = windSpeed(now.wind) * gust;
    motionUniforms.uTime.value = time;
    motionUniforms.uWind.value = .08 + now.wind * 1.4 * gust;

    updateInteractions(subjects, dt, stage);
    workTick(dt);
    syncWork();
    const stageBox = frame(time);
    const center = stageBox.getCenter(new THREE.Vector3()), size = Math.max(8, stageBox.getSize(new THREE.Vector3()).length());

    // Key light: its height from the time of day, its direction relative to the camera.
    let lx = 0, lz = 0;
    const direction = p?.lighting.direction ?? { front: 1 };
    for (const [name, w] of Object.entries(direction)) { lx += w * Math.sin(LIGHT_AZIMUTH[name]); lz += w * Math.cos(LIGHT_AZIMUTH[name]); }
    const lightAzimuth = goal.azimuth + Math.atan2(lx, lz);
    const elevation = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(now.elevation, 80, direction.top ?? 0));
    const reach = Math.max(size * .6, SHADOW_REACH);
    // The sky's sun: outdoors as high as the time of day's sky sun, indoors as high as its key light.
    // Moving it re-bakes the sky, so only when it has moved.
    const sunHeight = skyShown.outdoors ? now.skySun : THREE.MathUtils.radToDeg(elevation);
    if (!(Math.abs(sunHeight - skyShown.sun) <= .1 && Math.abs(angleBetween(THREE.MathUtils.degToRad(skyShown.azimuth), lightAzimuth)) <= .002)) {
      sky.setSunDirection({ elevation: sunHeight, azimuth: THREE.MathUtils.radToDeg(lightAzimuth), raw: true });
      // The moon lights from the same side (the lighting answer is the key's, sun or moon) and
      // stands as high as the sun is low, so it is up at night and down by day. Its azimuth is a
      // compass bearing, the sun's raw one negated (the sky's north is 0).
      moonlight.setDirection({ elevation: -sunHeight, azimuth: -THREE.MathUtils.radToDeg(lightAzimuth) });
      skyShown.sun = sunHeight; skyShown.azimuth = THREE.MathUtils.radToDeg(lightAzimuth);
    }
    key.target.position.copy(center);
    sunlight.setDistance(reach * 2);
    const shadowBox = new THREE.Box3(center.clone().subScalar(reach), center.clone().addScalar(reach));
    sunlight.fitShadowToBox(shadowBox);
    // A spotlight darkens the rest; clouds (outdoors) dim the sun and the sky's light, to OVERCAST_SUN
    // and OVERCAST_SKY under a covered sky.
    const overcast = skyShown.outdoors ? now.clouds : 0;
    const dim = (1 - .75 * now.spot) * (1 - (1 - OVERCAST_SUN) * overcast), skyLight = 1 - (1 - OVERCAST_SKY) * overcast;
    sunlight.setColor(now.key);
    sunlight.setIntensity((now.keyIntensity * dim + now.flash * 8) / SUN_LUX);
    // Indoors the fill lights the room; outdoors the sky does (moonlight's fill at night), and
    // the fill only carries lightning.
    fill.intensity = (skyShown.outdoors ? 0 : now.fill * dim) + now.flash;
    const focusBox = goal.main && boundsOf(goal.main);
    if (focusBox) {
      const top = focusBox.getCenter(new THREE.Vector3());
      spot.target.position.copy(top);
      spot.position.copy(top).add(new THREE.Vector3(Math.sin(goal.azimuth) * 2, focusBox.max.y + 4, Math.cos(goal.azimuth) * 2));
    }
    // As bright at the subject as a daylight key light, however high the spot hangs.
    spot.intensity = now.spot * SPOT_LUX * spot.position.distanceTo(spot.target.position) ** spot.decay;
    renderer.toneMappingExposure = EXPOSURE * now.exposure + now.flash * .5;
    scene.environmentIntensity = now.environment * (1 - .6 * now.spot) * skyLight;

    // The place, built from the answers (land, water, plants).
    tint.copy(white).lerp(now.tint, .7).multiplyScalar(1 + now.flash);
    const shown = intro.weight < .5 && p?.setting;
    const outdoors = place.update(dt, {
      setting: shown ? byId.get(p.setting) ?? null : null, build: p?.build ?? null,
      ground: { snow: p?.ground.snow ?? 0, puddles: p?.ground.puddles ?? 0, current: p?.ground.current ?? 0 },
      wind: now.wind * gust, seaWind: p?.wind ?? .1, key: moonlight.moon.light.intensity > key.intensity ? moonlight.moon.light : key, skyLight, foam: now.foam, side: goal.side, extent: stage.extent, lanes: stage.lanes, view: goal.spot, sweep: goal.sweep,
    });
    // Outdoors the sky fills the background, its sun where the key light comes from; it re-bakes
    // only when its sun or haze has moved; it also lights the models softly.
    if (outdoors !== skyShown.outdoors) {
      moonlight.setIntensity(outdoors ? MOONLIGHT : 0);
      skyShown.outdoors = outdoors;
    }
    if (outdoors) {
      if (!(Math.abs(now.skyHaze - skyShown.haze) <= .02)) sky.setTurbidity(skyShown.haze = now.skyHaze);
      // The sky re-bakes when its glow changes, so only by 2% or more.
      const glow = NIGHT_GLOW / MOONLIGHT * (1 - (1 - OVERCAST_GLOW) * overcast);
      if (!(Math.abs(glow / skyShown.glow - 1) <= .02)) moonlight.setSkyBrightness(skyShown.glow = glow);
      moonlight.fitShadowToBox(shadowBox);
    }
    // Fog: seen to about 10 km in clear air, 12 m in the densest fog (95% hidden there); ground
    // mist lowers it onto the ground and thickens it there. None indoors.
    const sight = FAR_SIGHT * (NEAR_SIGHT / FAR_SIGHT) ** (now.fog ** 2);
    const fogNow = {
      density: Math.max(3000 / sight, MIST * now.mist), heightFalloff: HAZE_HEIGHT * (MIST_HEIGHT / HAZE_HEIGHT) ** now.mist,
      baseHeight: place.heightAt(center.x, center.z), maxOpacity: outdoors ? 1 : 0,
    };
    const fogKey = Object.values(fogNow).map(v => v.toFixed(3)).join();
    if (fogKey !== skyShown.fog) { sky.setFog(fogNow); skyShown.fog = fogKey; }
    // Stars: as bright as the stars answer is sure; they come out through twilight by themselves.
    // None indoors.
    const stars = outdoors ? Math.round(now.stars * 100) / 100 : 0;
    if (stars !== skyShown.stars) {
      if (!stars) sky.disableStars();
      else if (!skyShown.stars) sky.enableStars({ ...STARS, milkyWayTexture: NO_MILKY_WAY, catalog: starCatalog, intensity: STARS.intensity * stars });
      else sky.setStarsIntensity(STARS.intensity * stars);
      skyShown.stars = stars;
    }
    sky.update(camera);
    clouds.update(dt, { amount: outdoors ? now.clouds : 0, wind: blowing, direction: WIND_DIRECTION, lights: [key, moonlight.moon.light], fill: moonlight.ambient.light, skyTexture: sky.texture });
    if (skyShown.disc !== outdoors) sky.setSunDisc(skyShown.disc = outdoors);
    scene.environment = outdoors ? sky.environmentTexture : studio;
    scene.background = outdoors ? sky.texture : STUDIO_BACKDROP.clone().multiply(tint);
    // The start screen's sky sits in front of the backdrop; the floating book casts no ground shadow.
    intro.update(dt, time, camera, view);
    shadowCatcher.visible = !outdoors && intro.weight < .5;
    if (place.version !== placedFor) layout();

    const sources = [];
    for (const [id, subject] of subjects) {
      if (!subject) continue;
      subject.update(dt, time, stage);
      sources.push(...subject.sources());
      if (subject.gone) { subject.dispose(); subjects.delete(id); layout(); }
    }
    rideAlong(subjects);
    // Anything standing between the camera and the main subject turns see-through
    // (except the shoulder an over-the-shoulder shot looks past), and anything the
    // camera is inside disappears.
    if (goal.main?.instances.length) {
      // Rays to the middle and near the top of each of its first few copies.
      const points = goal.main.instances.slice(0, 3).flatMap(instance => {
        const own = goal.main.instanceBox(instance), middle = own.getCenter(new THREE.Vector3());
        return own.isEmpty() ? [] : [middle, middle.clone().setY(own.max.y * .9)];
      });
      const rays = points.map(point => [new THREE.Ray(camera.position, point.clone().sub(camera.position).normalize()), camera.position.distanceTo(point), point]);
      const hit = new THREE.Vector3(), bounds = new THREE.Box3();
      for (const subject of subjects.values()) {
        if (!subject || subject === goal.main) continue;
        subject.updateFade(subject.instances.map(instance => {
          subject.instanceBox(instance, bounds);
          if (bounds.isEmpty()) return 0;
          if (bounds.containsPoint(camera.position)) return 1;
          return subject !== goal.shoulder && rays.some(([ray, far, point]) => !bounds.containsPoint(point) && ray.intersectBox(bounds, hit) && camera.position.distanceTo(hit) < far) ? .8 : 0;
        }), dt);
      }
    }
    for (const old of [...retiring]) {
      old.update(dt, time, stage);
      if (old.gone) { old.dispose(); retiring.splice(retiring.indexOf(old), 1); }
    }
    lightProps(sources);

    // Around the stage: particles (weather, ambient effects, props').
    const floor = new THREE.Vector3(orbit.target.x, 0, orbit.target.z);
    const wanted = Object.entries(p?.particles ?? {}).map(([effect, amount]) => ({ key: effect, effect, amount, position: floor }));
    wanted.push({ key: 'shootingStars', effect: 'shootingStars', amount: p?.sky.shootingStars ?? 0, position: floor });
    const weatherScale = Math.max(1, camera.position.distanceTo(orbit.target) / WEATHER_NEAR);
    for (const effect of ['snow', 'hail']) wanted.push({ key: effect, effect, amount: now[effect], position: floor, scale: weatherScale });
    rain.update({ amount: now.rain, light: now.rainLight, center: floor, scale: weatherScale, wind: blowing, direction: WIND_DIRECTION, place });
    for (const source of sources) for (const { effect, amount } of source.emit) wanted.push({ key: source.key + ':' + effect, effect, amount, position: source.position });
    particles.update(dt, wanted, blowing);

    // The camera moves with its anchor (the main subject as it walks, flies or floats), so it never
    // trails behind; the framing round the anchor eases toward a change, and a jump in it (larger
    // than CUT of the viewing distance in one frame: a new shot) is a cut once the new framing
    // holds still. The start screen's moves always ease.
    if (intro.active) easeUntil = time + 2.5;
    orbit.enabled = !intro.active;
    if (intro.active && held) hold(null);
    const carried = goal.main === cut.main ? goal.anchor.clone().sub(cut.anchor) : new THREE.Vector3();
    const framed = goal.position.clone().sub(goal.anchor), aimed = goal.target.clone().sub(goal.anchor);
    const jump = framed.distanceTo(cut.position) + aimed.distanceTo(cut.target) > CUT * goal.position.distanceTo(goal.target);
    cut.position.copy(framed); cut.target.copy(aimed); cut.anchor.copy(goal.anchor); cut.main = goal.main;
    if (jump && time > easeUntil) cut.at = time + SETTLE;
    // Cut once to a new page, rather than reframing as each of its models arrives.
    const castReady = order.every(id => subjects.get(id) !== null) || time - castFrom > CAST_WAIT;
    if (castReady && !held) {
      if (cut.now) {
        camera.position.copy(goal.position);
        orbit.target.copy(goal.target);
        cut.at = 0;
        cut.now();
        cut.now = null;
      } else if (cut.at && time >= cut.at) {
        camera.position.copy(goal.position);
        orbit.target.copy(goal.target);
        cut.at = 0;
      } else if (!cut.at) {
        camera.position.add(carried).lerp(goal.position, 1 - Math.exp(-CAMERA_EASE * dt));
        orbit.target.add(carried).lerp(goal.target, 1 - Math.exp(-CAMERA_EASE * dt));
      }
    }
    if (!held) camera.fov = now.fov;
    fly(dt);
    offsetView();
    orbit.update();
    keepAboveGround();
    // The sky's night fill hides itself while it is dark (by day, indoors) and @pmndrs/sky has no
    // option to keep it; a light coming or going rebuilds every material's shader, so it stays (dark).
    moonlight.ambient.light.visible = true;
    post.render({
      bloom: now.glow * 1.5, miniature: p?.look.miniature ?? 0, focus: camera.position.distanceTo(orbit.target), tint: now.grade, darkEdges: now.vignette + .4 * now.spot, style,
    });
  }

  return {
    apply,
    // Resolves once the land is made and the scene's shaders are compiled (or that failed).
    ready,
    // Those who could not do the interaction (a seat too narrow for them all) stand
    // beside its target instead: their idle clip, at its side rather than on it.
    standAside(ids, target) {
      aside = { ids, target };
      for (const subjectPlan of plan?.subjects ?? []) subjects.get(subjectPlan.id)?.setPlan(asideOf(subjectPlan));
      layout();
    },
    // Shows a fitted rig (or removes it) and hides the catalog models it stands in for.
    // The rig shows once its shaders are compiled, so its first frame doesn't stall; until
    // then the models it stands in for stay in view.
    mountWork(rig, { hide = [], anchor = null } = {}) {
      if(workRig&&!rig){
        placeParticipant(subjects.get(workRig.scenario.actorId),workRig.actor?.pivot);
        placeParticipant(subjects.get(workRig.scenario.targetId),workRig.target);
      }
      if (workRoot) workRoot.removeFromParent();
      const root = workRoot = rig?.root ?? null;
      workRig = rig ?? null;
      workAnchor = anchor;
      workHidden.clear();
      syncWork();
      if (!root) return;
      const show = () => {
        if (workRoot !== root) return;
        root.visible = true;
        for (const id of hide) workHidden.add(id);
        syncWork();
      };
      root.visible = false;
      scene.add(root);
      post.compile(root).then(show, show);
    },
    setWorkTick(fn) { workTick = fn; },
    participantState(id) {
      const s=subjects.get(id),shown=workHidden.has(id)&&(id===workRig?.scenario.actorId?workRig.actor?.pivot:id===workRig?.scenario.targetId?workRig.target:null);
      return s?{count:s.instances.length,position:(shown||s.instances[0]?.pivot)?.getWorldPosition(new THREE.Vector3()).toArray(),interaction:s.interaction}:null;
    },
    get workVisible(){return !workRoot||workRoot.visible;},
    releaseTool(id){
      const subject=subjects.get(id);
      releaseTool(workRig,subject);workHidden.delete(id);subject.root.visible=true;anchors.add(id);
    },
    // Shows or hides the start screen (the floating book and its sky).
    setIntro: on => intro.setActive(on),
    // Moves the start screen's camera into the book's pages (the first page is being written) or back out.
    zoomIntro: on => intro.setZoom(on),
    // Ends the start screen at once and cuts to the scene's framing once its cast has loaded
    // (or CAST_WAIT has passed); resolves then.
    leaveIntro() {
      intro.setActive(false);
      return new Promise(resolve => { cut.now = resolve; });
    },
    // Pixels covered on the right (panel) and bottom (composer); the view centres on the rest.
    setInsets(right, bottom) {
      Object.assign(view, { right, bottom });
      offsetView();
    },
    // Gives the camera back to the scene's own framing after the reader moved it; it eases back.
    followCamera: () => hold(null),
    // Shows the picture in a drawing style ('none', 'pencil' or 'ghibli').
    setStyle(name) { style = name; },
    // Called with true when the reader takes the camera, false when the automatic camera returns.
    onCameraHeld(fn) { onHold = fn; },
    // Downloads every model in the background so later subjects appear instantly.
    async prefetch(defs) { for (const def of defs) await prefetch(def).catch(() => {}); },
  };
}

const angleBetween = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
