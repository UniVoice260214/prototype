import { PriorityLimiter } from '../priority-limiter';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('PriorityLimiter', () => {
  it('never runs more tasks than the limit', async () => {
    const limiter = new PriorityLimiter(2);
    let active = 0;
    let maxActive = 0;
    const task = async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
    };
    await Promise.all(
      Array.from({ length: 6 }, () => limiter.run('low', task)),
    );
    expect(maxActive).toBe(2);
  });

  it('starts waiting high-priority tasks before low-priority ones', async () => {
    const limiter = new PriorityLimiter(1);
    const gate = deferred();
    const order: string[] = [];
    const first = limiter.run('low', async () => {
      await gate.promise;
      order.push('running');
    });
    const low = limiter.run('low', async () => {
      order.push('low');
    });
    const high = limiter.run('high', async () => {
      order.push('high');
    });
    gate.resolve();
    await Promise.all([first, low, high]);
    expect(order).toEqual(['running', 'high', 'low']);
  });

  it('propagates task errors and keeps processing', async () => {
    const limiter = new PriorityLimiter(1);
    await expect(
      limiter.run('high', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await expect(limiter.run('low', async () => 'ok')).resolves.toBe('ok');
  });
});
