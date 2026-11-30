// Usage: npm run admin -- grant|revoke <email>   |   npm run admin -- reset-password <email>
import { randomBytes } from 'node:crypto';
import { get, run } from '../server/db.js';
import { hashPassword } from '../server/auth.js';

const [cmd, email] = process.argv.slice(2);
const user = email && get('SELECT id FROM users WHERE email=?', email.toLowerCase());
if (!user) { console.error('Usage: npm run admin -- grant|revoke|reset-password <registered email>'); process.exit(1); }
if (cmd === 'grant' || cmd === 'revoke') { run('UPDATE users SET role=? WHERE id=?', cmd === 'grant' ? 'admin' : 'user', user.id); console.log('Done.'); }
else if (cmd === 'reset-password') {
  const pw = randomBytes(12).toString('base64url');
  run('UPDATE users SET pass=? WHERE id=?', await hashPassword(pw), user.id);
  run('DELETE FROM sessions WHERE user_id=?', user.id);
  console.log('Temporary password:', pw);
} else { console.error('Unknown command.'); process.exit(1); }
