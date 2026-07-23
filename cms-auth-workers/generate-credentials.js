// Usage: node generate-credentials.js [password]
// If no password is given, generates a strong random one.
// Prints the password (give this to the customer) and the PBKDF2 hash
// string to store as the AUTH_PASSWORD_HASH Worker secret.
const crypto = require('crypto');

const ITERATIONS = 100000;

function randomPassword(len = 16) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  return Array.from(crypto.randomBytes(len), (b) => chars[b % chars.length]).join('');
}

const password = process.argv[2] || randomPassword();
const salt = crypto.randomBytes(16);
const hash = crypto.pbkdf2Sync(password, salt, ITERATIONS, 32, 'sha256');

const stored = `pbkdf2$${ITERATIONS}$${salt.toString('base64')}$${hash.toString('base64')}`;

console.log('Password (give this to the customer):', password);
console.log('AUTH_PASSWORD_HASH secret value:');
console.log(stored);
