import { otpauthUri } from '../src/utils/totp.js';

/** Shows a new TOTP setup key in the operator's own terminal (never logged or stored plain). */
export function printMfaSetup(secret: string, email: string): void {
  const grouped = secret.match(/.{1,4}/g)?.join(' ') ?? secret;
  console.log('');
  console.log('Two-factor sign-in (required). In your authenticator app, add an account:');
  console.log(`  Setup key:  ${grouped}`);
  console.log(`  Or open:    ${otpauthUri(secret, email)}`);
  console.log('This key is shown once. Clear the terminal after adding it.');
}
