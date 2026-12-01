import { create } from 'zustand';
import type { AuthResponse, PublicUser } from '@medicycle/shared';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

export interface AuthState {
  status: AuthStatus;
  user: PublicUser | null;
  /** Kept in memory only - never written to localStorage/sessionStorage. */
  accessToken: string | null;
  /** Message shown on the sign-in page after a forced or explicit sign-out. */
  notice: string | null;
  setSession: (auth: AuthResponse) => void;
  setUser: (user: PublicUser) => void;
  clear: (notice?: string | null) => void;
  dismissNotice: () => void;
}

export const useAuthStore = create<AuthState>()((set) => ({
  status: 'loading',
  user: null,
  accessToken: null,
  notice: null,
  setSession: (auth) =>
    set({ status: 'authenticated', user: auth.user, accessToken: auth.accessToken, notice: null }),
  setUser: (user) => set({ user }),
  clear: (notice = null) => set({ status: 'anonymous', user: null, accessToken: null, notice }),
  dismissNotice: () => set({ notice: null }),
}));
