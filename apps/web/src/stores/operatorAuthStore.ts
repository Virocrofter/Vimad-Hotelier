import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export const OPERATOR_SESSION_KEY = 'vimad_operator_auth_v1';

export interface OperatorUser {
  id: string;
  email: string;
  role: string;
  firstName?: string;
  lastName?: string;
}

export interface OperatorSessionInput {
  token: string;
  refreshToken: string;
  user: OperatorUser;
}

interface OperatorAuthState {
  user: OperatorUser | null;
  token: string | null;
  refreshToken: string | null;
  setSession: (session: OperatorSessionInput) => void;
  setTokens: (token: string, refreshToken?: string) => void;
  clearSession: () => void;
}

export const useOperatorAuthStore = create<OperatorAuthState>()(
  persist(
    (set) => ({
      user: null,
      token: null,
      refreshToken: null,
      setSession: ({ token, refreshToken, user }) => set({ token, refreshToken, user }),
      setTokens: (token, refreshToken) =>
        set((state) => ({ token, refreshToken: refreshToken ?? state.refreshToken })),
      clearSession: () => {
        set({ token: null, refreshToken: null, user: null });
        if (typeof window !== 'undefined') {
          window.sessionStorage.removeItem(OPERATOR_SESSION_KEY);
        }
      },
    }),
    {
      name: OPERATOR_SESSION_KEY,
      storage: createJSONStorage(() => window.sessionStorage),
      partialize: (state) => ({
        token: state.token,
        refreshToken: state.refreshToken,
        user: state.user,
      }),
    }
  )
);
