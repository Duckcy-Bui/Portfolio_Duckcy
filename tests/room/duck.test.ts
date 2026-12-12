import { AnimationClip, AnimationMixer, Group, NumberKeyframeTrack } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDuckController, nextDuckState, pickClip, type DuckEvent, type DuckState } from '../../src/room/duck';

const states = ['idle', 'wave', 'think'] as const;
const transitions: { event: DuckEvent; expected: DuckState[] }[] = [
  { event: { type: 'click' }, expected: ['wave', 'wave', 'think'] },
  { event: { type: 'waveDone' }, expected: ['idle', 'idle', 'think'] },
  { event: { type: 'chatBusy', busy: true }, expected: ['think', 'think', 'think'] },
  { event: { type: 'chatBusy', busy: false }, expected: ['idle', 'wave', 'idle'] },
];

afterEach(() => vi.restoreAllMocks());

describe('duck states', () => {
  it.each(transitions.flatMap(({ event, expected }) => states.map((state, index) => ({ state, event, expected: expected[index] }))))
  ('transitions $state on $event to $expected', ({ state, event, expected }) => {
    expect(nextDuckState(state, event)).toBe(expected);
  });

  it('matches Idle, Wave and Thinking case-insensitively and returns the original clip', () => {
    const clips = [{ name: 'Idle' }, { name: 'wAvE' }, { name: 'Thinking' }];
    states.forEach((state, index) => expect(pickClip(clips, state)).toBe(clips[index]));
    const think = { name: 'THINK' };
    expect(pickClip([think], 'think')).toBe(think);
  });

  it.each(states)('returns null for missing and unknown %s clips', (state) => {
    expect(pickClip([], state)).toBeNull();
    expect(pickClip([{ name: 'Idle Preview' }, { name: 'BigWave' }, { name: 'Pondering' }], state)).toBeNull();
  });
});

describe('duck controller', () => {
  it('bobs at idle, turns for 1.2 seconds, then tilts only while chat is busy', () => {
    const group = new Group();
    group.position.set(1, 2, 3);
    group.rotation.y = 0.4;
    const duck = createDuckController(group, [], () => false);
    duck.update(0.2);
    expect(group.position.y).toBeGreaterThan(2);

    duck.send({ type: 'click' });
    duck.update(0.8);
    expect(group.rotation.y).not.toBeCloseTo(0.4);
    duck.send({ type: 'click' });
    duck.update(0.5);
    expect(group.rotation.y).toBeCloseTo(0.4);
    duck.update(0.3);
    expect(group.position.y).toBeGreaterThan(2);

    duck.send({ type: 'click' });
    duck.update(0.2);
    duck.send({ type: 'chatBusy', busy: true });
    duck.update(0.4);
    expect(group.rotation.y).toBeCloseTo(0.4);
    expect(group.rotation.z).not.toBeCloseTo(0);
    duck.send({ type: 'click' });
    duck.update(0.2);
    expect(group.rotation.y).toBeCloseTo(0.4);
    expect(group.rotation.z).not.toBeCloseTo(0);
    duck.send({ type: 'chatBusy', busy: false });
    duck.update(0.3);
    expect(group.rotation.z).toBeCloseTo(0);

    duck.dispose();
    duck.send({ type: 'click' });
    duck.update(0.3);
    expect(group.position.toArray()).toEqual([1, 2, 3]);
    expect(group.rotation.y).toBeCloseTo(0.4);
  });

  it.each([false, true])('keeps position, rotation and scale fixed with reduced motion (clips=%s)', (withClips) => {
    const group = new Group();
    group.position.set(1, 2, 3);
    group.rotation.set(0.1, 0.2, 0.3);
    group.scale.setScalar(1.5);
    const clip = new AnimationClip('Wave', 0.4, [new NumberKeyframeTrack('.position[x]', [0, 0.4], [1, 3])]);
    const duck = createDuckController(group, withClips ? [clip] : [], () => true);
    const before = [group.position.toArray(), group.quaternion.toArray(), group.scale.toArray()];
    duck.update(0.4);
    duck.send({ type: 'click' });
    duck.update(0.2);
    duck.update(1.3);
    duck.send({ type: 'chatBusy', busy: true });
    duck.update(0.7);
    duck.dispose();
    expect([group.position.toArray(), group.quaternion.toArray(), group.scale.toArray()]).toEqual(before);
  });

  it('leaves a reduced wave logically complete and resumes in idle', () => {
    const group = new Group();
    let reduced = true;
    const duck = createDuckController(group, [], () => reduced);
    duck.send({ type: 'click' });
    duck.update(1.3);
    expect(group.rotation.y).toBe(0);
    reduced = false;
    duck.update(0.3);
    expect(group.rotation.y).toBe(0);
    expect(group.position.y).toBeGreaterThan(0);
    reduced = true;
    const y = group.position.y;
    duck.send({ type: 'chatBusy', busy: true });
    duck.update(0.5);
    expect(group.position.y).toBe(y);
    expect(group.rotation.z).toBe(0);
    duck.dispose();
  });

  it('uses the mixer, completes a short Wave at clip end and releases the mixer on dispose', () => {
    const group = new Group();
    const add = vi.spyOn(AnimationMixer.prototype, 'addEventListener');
    const remove = vi.spyOn(AnimationMixer.prototype, 'removeEventListener');
    const uncache = vi.spyOn(AnimationMixer.prototype, 'uncacheRoot');
    const clips = [
      new AnimationClip('Idle', 1, [new NumberKeyframeTrack('.position[x]', [0, 1], [2, 2])]),
      new AnimationClip('Wave', 0.4, [new NumberKeyframeTrack('.position[x]', [0, 0.4], [4, 6])]),
      new AnimationClip('Thinking', 1, [new NumberKeyframeTrack('.position[x]', [0, 1], [8, 8])]),
    ];
    const duck = createDuckController(group, clips, () => false);
    duck.update(0.1);
    expect(group.position.x).toBeCloseTo(2);
    duck.send({ type: 'click' });
    duck.update(0.2);
    expect(group.position.x).toBeCloseTo(5);
    duck.update(0.25);
    duck.update(0.1);
    expect(group.position.x).toBeCloseTo(2);

    duck.send({ type: 'click' });
    duck.update(0.1);
    duck.send({ type: 'chatBusy', busy: true });
    duck.update(0.5);
    expect(group.position.x).toBeCloseTo(8);
    duck.send({ type: 'chatBusy', busy: false });
    duck.update(0.1);
    expect(group.position.x).toBeCloseTo(2);

    const listener = add.mock.calls.find(([event]) => event === 'finished')?.[1];
    expect(listener).toBeTypeOf('function');
    duck.dispose();
    duck.dispose();
    duck.update(0.1);
    expect(remove).toHaveBeenCalledExactlyOnceWith('finished', listener);
    expect(uncache).toHaveBeenCalledExactlyOnceWith(group);
    expect(group.position.x).toBeCloseTo(0);
  });

  it('falls back to a procedural wave when only Idle is available', () => {
    const group = new Group();
    const idle = new AnimationClip('Idle', 1, [new NumberKeyframeTrack('.position[x]', [0, 1], [2, 2])]);
    const duck = createDuckController(group, [idle], () => false);
    duck.update(0.1);
    expect(group.position.x).toBeCloseTo(2);
    duck.send({ type: 'click' });
    duck.update(0.4);
    expect(group.position.x).toBeCloseTo(0);
    expect(group.rotation.y).not.toBe(0);
    duck.update(0.9);
    duck.update(0.1);
    expect(group.position.x).toBeCloseTo(2);
    expect(group.rotation.y).toBe(0);
    duck.dispose();
  });

  it('keeps the carried wave clock and clamps only the mixer playback to the new clip duration', () => {
    const group = new Group();
    const mixerUpdate = vi.spyOn(AnimationMixer.prototype, 'update');
    const wave = new AnimationClip('Wave', 0.4, [new NumberKeyframeTrack('.position[x]', [0, 0.4], [0, 1])]);
    const initial = { state: 'wave', elapsed: 0.9 } as const;
    const duck = createDuckController(group, [wave], () => false, initial);
    expect.soft(duck.snapshot()).toEqual(initial);
    expect(mixerUpdate).not.toHaveBeenCalled();
    duck.update(0);
    expect(mixerUpdate).toHaveBeenNthCalledWith(1, 0.4);
    expect(duck.snapshot()).toEqual({ state: 'idle', elapsed: 0 });
    expect(group.position.x).toBe(0);
    duck.dispose();
  });
});
