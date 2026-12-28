'use client';

import { useEffect } from 'react';

import { forgetDeletedAccount } from '../watchlist/first-steps';

/** Clears what this browser kept for the account that was just deleted. */
export function ForgetAccount() {
  useEffect(forgetDeletedAccount, []);

  return null;
}
