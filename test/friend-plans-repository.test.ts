import { describe, expect, it, vi } from 'vitest';

import { createSupabaseFriendPlansRepository } from '../src/lib/supabase/friend-plans';

function repositoryWith(...codes: Array<string | null>) {
  const rpc = vi.fn();
  for (const code of codes) {
    rpc.mockResolvedValueOnce({ data: null, error: code && { code, message: 'secret detail' } });
  }

  return {
    plans: createSupabaseFriendPlansRepository({
      adminClient: {} as never, userClient: { rpc } as never,
    }),
    rpc,
  };
}

const refusal = (promise: Promise<unknown>) => promise.then(
  () => null,
  (error: { code?: string; message: string }) => {
    expect(error.message).not.toContain('secret');

    return error.code ?? error.message;
  },
);

describe('the plans repository', () => {
  it('tries again when someone was leaving at that moment', async () => {
    const { plans, rpc } = repositoryWith('55P03', '40P01', null);
    await plans.cancel('plan');
    expect(rpc).toHaveBeenCalledTimes(3);
    expect(await refusal(repositoryWith('55P03', '55P03', '55P03').plans.cancel('plan')))
      .toBe('try_again');
  });

  it.each([
    ['42501', 'plan_not_found'],
    ['22023', 'invalid_input'],
    ['MC003', 'too_many_times'],
    ['MC004', 'time_picked'],
    ['MC005', 'picked_time_changed'],
    ['XX000', 'Supabase request failed.'],
  ])('turns %s into %s without trying again', async (code, expected) => {
    const { plans, rpc } = repositoryWith(code);
    expect(await refusal(plans.answer('plan', [], true))).toBe(expected);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('refuses a start by someone in no circle in the circle’s words', async () => {
    const start = { id: 'plan', memberIds: ['member'], movieId: 1, times: [] };
    expect(await refusal(repositoryWith('42501').plans.start(start))).toBe('access_denied');
  });
});
