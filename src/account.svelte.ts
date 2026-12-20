import { secrets } from '@frameplayer/plugin';
import { api, ApiError, errorKey, type User } from './api';

const secretKey = 'anime365.access';
export const account = $state({
  user: null as User | null,
  saved: false,
  /** Whether there is a saved sign-in is known. */
  read: false,
  busy: false,
  error: '',
  listVersion: 0,
});

// Changing accounts invalidates any personal request that is still in flight.
let generation = 0;
async function keychain<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch {
    throw new ApiError('error.keychain');
  }
}

async function change(action: () => Promise<User | null>) {
  if (account.busy) return;
  generation++;
  account.busy = true;
  account.error = '';
  try {
    account.user = await action();
    account.listVersion++;
  } catch (error) {
    account.error = errorKey(error);
    if (account.error === 'error.session') account.user = null;
  } finally {
    account.read = true;
    account.busy = false;
  }
}

/** The saved sign-in was looked at, whatever came of it. */
export let ready: Promise<void> = Promise.resolve();

export function refresh() {
  return ready = change(async () => {
    const token = await keychain(secrets.get(secretKey));
    account.saved = !!token;
    account.read = true;
    return token ? api.me(token) : null;
  });
}

export function signIn(credentials: { email: string; password: string } | { token: string }) {
  return change(async () => {
    const token = 'token' in credentials
      ? credentials.token.trim()
      : await api.login(credentials.email.trim(), credentials.password);
    const user = await api.me(token);
    await keychain(secrets.set(secretKey, token));
    account.saved = true;
    return user;
  });
}

export function signOut() {
  return change(async () => {
    await keychain(secrets.remove(secretKey));
    account.saved = false;
    return null;
  });
}

export async function authenticated<T>(action: (token: string) => Promise<T>): Promise<T> {
  const started = generation;
  const checkSession = () => {
    if (started !== generation) throw new ApiError('error.session');
  };
  try {
    const token = await keychain(secrets.get(secretKey));
    checkSession();
    if (!token) throw new ApiError('error.session');
    const data = await action(token);
    checkSession();
    return data;
  } catch (error) {
    if (started === generation && errorKey(error) === 'error.session') {
      account.user = null;
      account.error = 'error.session';
      generation++;
    }
    throw error;
  }
}

export async function subscriber<T>(source: string | undefined, action: (token: string, user: User) => Promise<T>) {
  const started = generation;
  return authenticated(async token => {
    const user = await api.me(token);
    if (started !== generation || (source && source !== String(user.id))) throw new ApiError('error.account');
    account.user = user;
    if (!user.isPremium) throw new ApiError('error.premium');
    return action(token, user);
  });
}
