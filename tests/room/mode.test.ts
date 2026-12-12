import { describe, expect, it, vi } from 'vitest';
import { createModeMachine } from '../../src/room/mode';

describe('room mode machine', () => {
  it('starts in Overview and exits the old mode before entering the new one', () => {
    const events: unknown[][] = [];
    const machine = createModeMachine({
      onEnter: (mode, from, entry) => { events.push(['enter', mode, from, entry, machine.mode(), machine.transitioning()]); },
      onExit: (mode) => { events.push(['exit', mode, machine.mode(), machine.transitioning()]); },
    });

    expect(machine.mode()).toBe('overview');
    expect(machine.transitioning()).toBe(false);
    machine.request('overview');
    expect(events).toEqual([]);

    machine.request('walk', { room: 'duckcy' });
    machine.request('overview');
    expect(events).toEqual([
      ['exit', 'overview', 'overview', true],
      ['enter', 'walk', 'overview', { room: 'duckcy' }, 'walk', true],
      ['exit', 'walk', 'walk', true],
      ['enter', 'overview', 'walk', { room: null }, 'overview', true],
    ]);
    expect(machine.transitioning()).toBe(false);
  });

  it('uses the last request and room from onExit before entering the next mode', () => {
    const onEnter = vi.fn();
    const onExit = vi.fn(() => {
      machine.request('overview');
      machine.request('walk', { room: 'projects' });
      expect(onEnter).not.toHaveBeenCalled();
    });
    const machine = createModeMachine({ onEnter, onExit });

    machine.request('walk', { room: 'duckcy' });
    expect(onExit).toHaveBeenCalledExactlyOnceWith('overview');
    expect(onEnter).toHaveBeenCalledExactlyOnceWith('walk', 'overview', { room: 'projects' });
    expect(machine.mode()).toBe('walk');
  });

  it('re-enters the exited mode when a request during onExit cancels the original entry', () => {
    const onEnter = vi.fn();
    const onExit = vi.fn(() => machine.request('overview', { room: 'hall' }));
    const machine = createModeMachine({ onEnter, onExit });

    machine.request('walk');
    expect(onExit).toHaveBeenCalledExactlyOnceWith('overview');
    expect(onEnter).toHaveBeenCalledExactlyOnceWith('overview', 'overview', { room: 'hall' });
    expect(machine.mode()).toBe('overview');
  });

  it('waits for onEnter to finish and applies only its last queued request', () => {
    const events: unknown[][] = [];
    const machine = createModeMachine({
      onEnter(mode, from, entry) {
        events.push(['start', mode, from, entry]);
        if (mode === 'walk') {
          machine.request('overview', { room: 'experience' });
          machine.request('walk');
          machine.request('overview', { room: 'skills' });
          expect(machine.mode()).toBe('walk');
        }
        events.push(['end', mode]);
      },
      onExit(mode) { events.push(['exit', mode]); },
    });

    machine.request('walk', {});
    expect(events).toEqual([
      ['exit', 'overview'],
      ['start', 'walk', 'overview', { room: null }],
      ['end', 'walk'],
      ['exit', 'walk'],
      ['start', 'overview', 'walk', { room: 'skills' }],
      ['end', 'overview'],
    ]);
    expect(machine.mode()).toBe('overview');
    expect(machine.transitioning()).toBe(false);
  });

  it('lets a final same-mode request cancel an earlier queued switch', () => {
    const onExit = vi.fn();
    const onEnter = vi.fn(() => {
      machine.request('overview');
      machine.request('walk');
    });
    const machine = createModeMachine({ onEnter, onExit });

    machine.request('walk');
    expect(onEnter).toHaveBeenCalledExactlyOnceWith('walk', 'overview', { room: null });
    expect(onExit).toHaveBeenCalledExactlyOnceWith('overview');
    expect(machine.mode()).toBe('walk');
  });

  it.each(['overview', 'walk'] as const)('disposes %s once and ignores later requests', (mode) => {
    const onEnter = vi.fn();
    const onExit = vi.fn();
    const machine = createModeMachine({ onEnter, onExit });
    machine.request(mode);
    onEnter.mockClear();
    onExit.mockClear();

    machine.dispose();
    machine.dispose();
    machine.request(mode === 'walk' ? 'overview' : 'walk');
    expect(onExit).toHaveBeenCalledExactlyOnceWith(mode);
    expect(onEnter).not.toHaveBeenCalled();
    expect(machine.transitioning()).toBe(false);
  });

  it('cancels an entry without exiting twice when disposed inside onExit', () => {
    const onEnter = vi.fn();
    const onExit = vi.fn(() => machine.dispose());
    const machine = createModeMachine({ onEnter, onExit });

    machine.request('walk');
    expect(onExit).toHaveBeenCalledExactlyOnceWith('overview');
    expect(onEnter).not.toHaveBeenCalled();
    expect(machine.transitioning()).toBe(false);
  });

  it('finishes the enter hook before disposing its mode and drops pending switches', () => {
    const events: string[] = [];
    const machine = createModeMachine({
      onEnter(mode) {
        events.push('enter ' + mode);
        machine.request('overview');
        machine.dispose();
        events.push('ready ' + mode);
      },
      onExit(mode) { events.push('exit ' + mode); },
    });

    machine.request('walk');
    expect(events).toEqual(['exit overview', 'enter walk', 'ready walk', 'exit walk']);
  });

  it('clears the pending request and transition flag if an exit hook throws', () => {
    const failure = new Error('exit failed');
    const onEnter = vi.fn();
    const onExit = vi.fn().mockImplementationOnce(() => {
      machine.request('overview', { room: 'experience' });
      throw failure;
    });
    const machine = createModeMachine({ onEnter, onExit });

    expect(() => machine.request('walk')).toThrow(failure);
    expect(machine.transitioning()).toBe(false);
    expect(machine.mode()).toBe('overview');
    machine.request('walk', { room: 'hall' });
    expect(onExit).toHaveBeenCalledTimes(2);
    expect(onEnter).toHaveBeenCalledExactlyOnceWith('walk', 'overview', { room: 'hall' });
  });
});
