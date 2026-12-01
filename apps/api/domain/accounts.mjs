import {randomBytes,scrypt as derive,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
const scrypt=promisify(derive);
export const validEmail=e=>typeof e==='string'&&e.length<=254&&/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(e);
export async function passwordHash(password){if(typeof password!=='string'||password.length<12||password.length>256)throw Error('Senha deve ter de 12 a 256 caracteres');const salt=randomBytes(16);const hash=await scrypt(password,salt,64);return salt.toString('hex')+':'+hash.toString('hex');}
export async function passwordMatches(password,encoded){if(typeof password!=='string'||password.length>256||typeof encoded!=='string'||!(/^[a-f0-9]{32}:[a-f0-9]{128}$/).test(encoded))return false;const [salt,expected]=encoded.split(':').map(x=>Buffer.from(x,'hex'));const result=await scrypt(password,salt,64);return timingSafeEqual(result,expected);}
export function scopedConnection(row,owner){return !!row&&row.owner_id===owner;}
