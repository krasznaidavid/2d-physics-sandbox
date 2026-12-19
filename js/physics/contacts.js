// The things touching just now, and how hard things hit as they meet. This is the one place the rest of the
// game reads them from, so it doesn't depend on how the physics engine keeps them (Box2D's events, read in
// box2d/contacts.js).
import { contactPointsOf, eachBox2DContact, onBox2DImpact, pushOnBody, someTouching } from './box2d/contacts.js';
import { PER_SECOND, b2 } from './box2d/world.js';
import { eachParticleTouch, onParticleImpact, particleTouchPoint, someParticleTouching } from './drops/particles.js';

// fn(a, b, contact) for each two things touching after the last step. a and b are whole bodies, never a
// part of one. contact.depth: how far they overlap (px); contact.point: a point where they touch, or null;
// contact.sensor: one of them only senses, and lets the other through. The order is the engine's, the
// same on every run. The record is reused for every pair: read it during the call, don't keep it.
// A drop (physics/drops/particles.js) touching a body comes after the engine's pairs, the drop first.
export function eachContact(fn) {
    eachBox2DContact(fn);
    eachParticleTouch(fn);
}

// Every point (up to two) where the two things of the contact eachContact's fn was just handed touch, into out as
// [x0, y0, x1, y1]; returns how many. Costs a read from the engine: for the few contacts that need it.
export function contactPoints(contact, out) {
    if (contact.particle >= 0) return particleTouchPoint(contact, out);
    return contactPointsOf(contact, out);
}

// fn(other) for each thing touching body now, until fn returns true; returns whether one did. For a few bodies: it asks
// the engine about each one (a walk over every contact costs less once there are many)
export function touchingAny(body, fn) {
    if (someParticleTouching(body, fn)) return true;
    if (body.isParticle) return false;
    return someTouching(body, fn);
}

// fn(a, b, impact) each time two things start to touch, with the speeds they had going in. a and b are whole
// bodies, never a part of one.
// - impact.point: where they touch, or null
// - impact.speed: how fast they closed in on each other, in any direction (px/step)
// - impact.approach: how fast they closed in along the contact, so a glancing slide counts for little
// - impact.mass: the mass that took the blow: the lighter of the two, or the loose one when the other is
//   fixed in place
// - impact.speedA, impact.speedB: how fast a and b were going
// Speed and mass are those of the part of a body that hit, as they were under Matter, where a part of a body
// made of several never had a speed of its own: a stroke counts as standing still (box2d/contacts.js).
// The record is reused for every hit: read it during the call, don't keep it (impact.point may be kept).
export function onImpact(fn) {
    onBox2DImpact(fn);
    onParticleImpact(fn);
}

// How much weight rested on body in the last step, as the mass that would press on it that hard under the gravity there
// is now (a pressure plate's load: docs/level-elements.md): the push on its contacts, so a stack counts its whole
// weight, and a thing that hits it counts for more while it lands. 0 with no gravity.
export function weightOn(body) {
    const g = Math.hypot(b2.gravityX, b2.gravityY); // (px a second², the world's: box2d/world.js)
    if (!(g > 0)) return 0;
    return pushOnBody(body) / (g / PER_SECOND);
}
