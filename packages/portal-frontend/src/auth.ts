// TODO: review whether Amplify or oidc-client-ts is worth adopting for full token lifecycle
// management (refresh, expiry, multi-tab sync) before this reaches production.

const CONFIG_CACHE_KEY = 'uns_auth_config';
const TOKENS_KEY = 'uns_tokens';
const VERIFIER_KEY = 'uns_pkce_verifier';

interface AuthConfig {
  cognitoDomain: string;
  clientId: string;
}

interface Tokens {
  access_token: string;
  id_token: string;
  refresh_token?: string;
  expires_in: number;
  token_type: string;
}

export interface Session {
  expiresAt: Date;
  isExpired: boolean;
  sub: string;
  email?: string;
  givenName?: string;
  familyName?: string;
}

function base64urlEncode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
}

function generateVerifier(): string {
  return base64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
}

async function generateChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64urlEncode(new Uint8Array(digest));
}

async function getConfig(): Promise<AuthConfig> {
  const cached = sessionStorage.getItem(CONFIG_CACHE_KEY);
  if (cached) return JSON.parse(cached) as AuthConfig;
  const res = await fetch('/auth-config.json');
  if (!res.ok) throw new Error(`Failed to load auth config: ${res.status}`);
  const config = (await res.json()) as AuthConfig;
  sessionStorage.setItem(CONFIG_CACHE_KEY, JSON.stringify(config));
  return config;
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const payload = token.split('.')[1] ?? '';
  return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>;
}

function getTokens(): Tokens | null {
  const stored = localStorage.getItem(TOKENS_KEY);
  return stored ? (JSON.parse(stored) as Tokens) : null;
}

export function getSession(): Session | null {
  const tokens = getTokens();
  if (!tokens) return null;
  const claims = decodeJwtPayload(tokens.id_token);
  const expiresAt = new Date((claims.exp as number) * 1000);
  return {
    expiresAt,
    isExpired: Date.now() > expiresAt.getTime(),
    sub: claims.sub as string,
    email: claims.email as string | undefined,
    givenName: claims.given_name as string | undefined,
    familyName: claims.family_name as string | undefined,
  };
}

export async function requireAuth(): Promise<void> {
  const session = getSession();
  if (session && !session.isExpired) return;
  const { cognitoDomain, clientId } = await getConfig();
  const verifier = generateVerifier();
  const challenge = await generateChallenge(verifier);
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: `${window.location.origin}/callback`,
    scope: 'email openid profile',
    code_challenge_method: 'S256',
    code_challenge: challenge,
  });
  window.location.href = `${cognitoDomain}/oauth2/authorize?${params}`;
}

export async function signOut(): Promise<void> {
  // Fetch config before clearing storage — getConfig() would otherwise re-populate the cache.
  const { cognitoDomain, clientId } = await getConfig();
  localStorage.removeItem(TOKENS_KEY);
  sessionStorage.removeItem(CONFIG_CACHE_KEY);
  sessionStorage.removeItem(VERIFIER_KEY);
  const params = new URLSearchParams({
    client_id: clientId,
    logout_uri: `${window.location.origin}/`,
  });
  window.location.replace(`${cognitoDomain}/logout?${params}`);
}

export async function handleCallback(): Promise<void> {
  const code = new URLSearchParams(window.location.search).get('code');
  const verifier = sessionStorage.getItem(VERIFIER_KEY);
  if (!code || !verifier) throw new Error('Missing code or PKCE verifier');
  const { cognitoDomain, clientId } = await getConfig();
  const res = await fetch(`${cognitoDomain}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: `${window.location.origin}/callback`,
      code_verifier: verifier,
    }),
  });
  if (!res.ok) throw new Error(`Token exchange failed: ${res.status}`);
  const tokens = (await res.json()) as Tokens;
  localStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
  sessionStorage.removeItem(VERIFIER_KEY);
  window.location.replace('/');
}
