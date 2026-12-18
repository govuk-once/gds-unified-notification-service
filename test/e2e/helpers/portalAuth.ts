import { AuthenticationDetails, CognitoUser, CognitoUserPool } from 'amazon-cognito-identity-js';
import { generate, NobleCryptoPlugin, ScureBase32Plugin } from 'otplib';
import type { PortalUserCredentials } from '@shared/credentials';

export type { PortalUserCredentials };

const generateTOTP = (secret: string): Promise<string> =>
  generate({ secret, crypto: new NobleCryptoPlugin(), base32: new ScureBase32Plugin(), strategy: 'totp' });

class MemoryStorage {
  private store = new Map<string, string>();
  setItem(key: string, value: string) {
    this.store.set(key, value);
  }
  getItem(key: string) {
    return this.store.get(key) ?? null;
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  clear() {
    this.store.clear();
  }
}

export const authenticatePortalUser = (
  credentials: PortalUserCredentials,
  userPoolId: string,
  clientId: string
): Promise<{ idToken: string; sub: string }> => {
  const storage = new MemoryStorage();
  const pool = new CognitoUserPool({ UserPoolId: userPoolId, ClientId: clientId, Storage: storage });
  const user = new CognitoUser({ Username: credentials.email, Pool: pool, Storage: storage });
  const authDetails = new AuthenticationDetails({ Username: credentials.email, Password: credentials.password });

  return new Promise((resolve, reject) => {
    user.authenticateUser(authDetails, {
      onSuccess: (session) => {
        resolve({
          idToken: session.getIdToken().getJwtToken(),
          sub: session.getIdToken().payload.sub as string,
        });
      },
      onFailure: reject,
      totpRequired: () => {
        void generateTOTP(credentials.totpSecret).then((code) => {
          user.sendMFACode(
            code,
            {
              onSuccess: (session) => {
                resolve({
                  idToken: session.getIdToken().getJwtToken(),
                  sub: session.getIdToken().payload.sub as string,
                });
              },
              onFailure: reject,
            },
            'SOFTWARE_TOKEN_MFA'
          );
        }, reject);
      },
    });
  });
};
