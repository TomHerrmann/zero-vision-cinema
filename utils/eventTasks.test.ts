import { describe, it, expect } from 'vitest';
import { tasksForEventType, taskDueDate } from './eventTasks';

describe('tasksForEventType', () => {
  it('gives a film event all 11 tasks', () => {
    expect(tasksForEventType('zvc')).toHaveLength(11);
  });
  it('skips the trailer reel and feature for book club', () => {
    const keys = tasksForEventType('bookclub').map((t) => t.key);
    expect(keys).toHaveLength(9);
    expect(keys).not.toContain('trailer-reel');
    expect(keys).not.toContain('secure-feature');
  });
});

describe('taskDueDate', () => {
  it('counts back from the New York date', () => {
    // 7:30pm ET Wed 2026-10-07
    expect(taskDueDate('2026-10-07T23:30:00.000Z', 7)).toBe('2026-09-30');
  });
  it('uses the ET date even when UTC has rolled over', () => {
    // 9pm ET on 2026-10-07 is 01:00Z on 10-08
    expect(taskDueDate('2026-10-08T01:00:00.000Z', 0)).toBe('2026-10-07');
  });
});
