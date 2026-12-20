/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it } from 'vitest';
import { OPERATOR_SESSION_KEY, useOperatorAuthStore } from './operatorAuthStore';

const user = { id: 'u1', email: 'agent@example.com', role: 'travel_agent', firstName: 'Agent' };

describe('operator auth store session isolation', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    useOperatorAuthStore.getState().clearSession();
  });

  it('uses only its own sessionStorage key', () => {
    localStorage.setItem('token', 'staff-token-sentinel');
    useOperatorAuthStore
      .getState()
      .setSession({ token: 'operator-token', refreshToken: 'operator-refresh', user });
    expect(useOperatorAuthStore.getState().token).toBe('operator-token');
    expect(sessionStorage.getItem(OPERATOR_SESSION_KEY)).toBeTruthy();
    expect(localStorage.getItem('token')).toBe('staff-token-sentinel');
    expect(localStorage.getItem(OPERATOR_SESSION_KEY)).toBeNull();
  });

  it('clears only operator session data on logout', () => {
    localStorage.setItem('token', 'staff-token-sentinel');
    useOperatorAuthStore
      .getState()
      .setSession({ token: 'operator-token', refreshToken: 'operator-refresh', user });
    useOperatorAuthStore.getState().clearSession();
    expect(useOperatorAuthStore.getState().token).toBeNull();
    expect(sessionStorage.getItem(OPERATOR_SESSION_KEY)).toBeNull();
    expect(localStorage.getItem('token')).toBe('staff-token-sentinel');
  });
});
