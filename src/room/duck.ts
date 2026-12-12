import { AnimationMixer, LoopOnce, LoopRepeat, type AnimationAction, type AnimationClip, type Group } from 'three';

export type DuckState = 'idle' | 'wave' | 'think';
export type DuckEvent = { type: 'click' } | { type: 'waveDone' } | { type: 'chatBusy'; busy: boolean };

interface DuckSnapshot {
  state: DuckState;
  elapsed: number;
}

export function nextDuckState(state: DuckState, ev: DuckEvent): DuckState {
  switch (ev.type) {
    case 'click': return state === 'idle' ? 'wave' : state;
    case 'waveDone': return state === 'wave' ? 'idle' : state;
    case 'chatBusy': return ev.busy ? 'think' : state === 'think' ? 'idle' : state;
  }
}

export function pickClip<T extends { name: string }>(clips: T[], state: DuckState): T | null {
  return clips.find(({ name }) => {
    const lower = name.toLowerCase();
    return lower === state || (state === 'think' && lower === 'thinking');
  }) ?? null;
}

const waveDuration = 1.2;

export function createDuckController(
  group: Group, clips: AnimationClip[], reduced: () => boolean, initial: DuckSnapshot = { state: 'idle', elapsed: 0 },
  animateIdle = true,
): {
  send(ev: DuckEvent): boolean;
  isAnimating(): boolean;
  update(dt: number): boolean;
  snapshot(): DuckSnapshot;
  playback(): { name: string; duration: number; time: number } | null;
  dispose(): void;
} {
  const basePosition = group.position.clone();
  const baseRotation = group.rotation.clone();
  const usableClips = clips.filter(({ duration }) => Number.isFinite(duration) && duration > 0);
  const byState = {
    idle: animateIdle ? pickClip(usableClips, 'idle') : null,
    wave: pickClip(usableClips, 'wave'), think: pickClip(usableClips, 'think'),
  };
  const mixer = byState.idle || byState.wave || byState.think ? new AnimationMixer(group) : undefined;
  let { state, elapsed } = initial;
  let sampledTime = 0;
  let stateChanged = true;
  let hasAnimated = false;
  let disposed = false;
  let action: AnimationAction | undefined;

  const send = (ev: DuckEvent) => {
    if (disposed) return false;
    const next = nextDuckState(state, ev);
    if (next === state) return false;
    state = next;
    elapsed = 0;
    stateChanged = true;
    return true;
  };
  const onFinished = (event: { action: AnimationAction }) => {
    if (state === 'wave' && event.action === action) send({ type: 'waveDone' });
  };
  mixer?.addEventListener('finished', onFinished);

  const restorePose = () => {
    group.position.copy(basePosition);
    group.rotation.copy(baseRotation);
  };
  const syncPose = () => {
    if (!stateChanged) return;
    stateChanged = false;
    action?.stop();
    restorePose();
    sampledTime = 0;
    const clip = byState[state];
    action = clip && mixer ? mixer.clipAction(clip).reset() : undefined;
    if (action) {
      action.setLoop(state === 'wave' ? LoopOnce : LoopRepeat, state === 'wave' ? 1 : Infinity);
      action.clampWhenFinished = state === 'wave';
      action.play();
    }
  };

  return {
    send,
    isAnimating: () => !disposed && (state !== 'idle' || (animateIdle && !reduced())),
    snapshot: () => ({ state, elapsed }),
    playback: () => {
      if (!action) return null;
      const { name, duration } = action.getClip();
      return { name, duration, time: action.time };
    },
    update(dt) {
      if (disposed || !Number.isFinite(dt) || dt < 0) return false;
      if (animateIdle || state !== 'idle') elapsed += dt;
      const paused = reduced();
      const wave = byState.wave;
      if (state === 'wave' && (paused || !wave) && elapsed >= (wave?.duration ?? waveDuration)) {
        send({ type: 'waveDone' });
      }
      if (paused) return false;
      hasAnimated = true;
      const changed = stateChanged;
      syncPose();
      if (action && mixer) {
        // Giới hạn thời điểm lấy mẫu clip, giữ nguyên đồng hồ trạng thái để chuyển model.
        const waveEnd = state === 'wave' ? wave?.duration : undefined;
        const playbackTime = Math.min(elapsed, waveEnd ?? elapsed);
        const delta = playbackTime - sampledTime;
        sampledTime = playbackTime;
        mixer.update(delta);
        if (waveEnd !== undefined && elapsed >= waveEnd) send({ type: 'waveDone' });
        // Chuyển action sau khi mixer cập nhật xong.
        if (stateChanged) {
          syncPose();
          mixer.update(0);
          return true;
        }
        return changed || delta !== 0;
      }
      if (animateIdle && state === 'idle') group.position.y = basePosition.y + 0.035 * (1 - Math.cos(elapsed * Math.PI / 1.2)) / 2;
      if (state === 'wave') group.rotation.y = baseRotation.y + 0.32 * Math.sin(Math.PI * elapsed / waveDuration);
      if (state === 'think') group.rotation.z = baseRotation.z + 0.09 * Math.sin(elapsed * Math.PI / 1.6);
      return mixer !== undefined && changed;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mixer?.removeEventListener('finished', onFinished);
      mixer?.stopAllAction();
      mixer?.uncacheRoot(group);
      if (hasAnimated) restorePose();
    },
  };
}
