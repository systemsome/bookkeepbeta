import express from 'express';
import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDb, pool } from './db';
import { createSession, destroySession, getSessionUser, hashSecret, verifySecret, publicUser } from './auth';

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(cookieParser());

const SESSION_COOKIE = 'bookkeeping_session';
const isProd = process.env.NODE_ENV === 'production';

function setSessionCookie(res: express.Response, id: string) {
  res.cookie(SESSION_COOKIE, id, {
    httpOnly: true,
    sameSite: isProd ? 'lax' : 'lax',
    secure: isProd,
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}
function clearSessionCookie(res: express.Response) {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure: isProd, path: '/' });
}
async function auth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const user = await getSessionUser(req.cookies?.[SESSION_COOKIE]);
  if (!user) return res.status(401).json({ message: '登录状态已失效，请重新登录', code: 'UNAUTHENTICATED' });
  (req as any).user = user;
  next();
}
function normalizeUsername(v: any) {
  return String(v || '').trim().toLowerCase();
}
function safeUserPayload(row: any, includePin = false) {
  const u = publicUser(row);
  if (includePin) {
    // PIN is only returned after successful authentication and only for local quick unlock.
    // The server stores a hash; this value is intentionally omitted, so new devices should use
    // password login once before setting a new PIN.
    u.pinCode = undefined;
  }
  return u;
}

app.get('/api/health', (_req,res)=>res.json({ok:true, service:'bookkeepingbeta-api'}));

app.post('/api/auth/register', async (req,res) => {
  const { username, displayName, password, pinCode='123456' } = req.body || {};
  const name = normalizeUsername(username);
  if (!/^[a-zA-Z0-9_.-]{3,80}$/.test(name)) return res.status(400).json({message:'用户名需为 3-80 位字母、数字、下划线、点或横线'});
  if (String(password || '').length < 6) return res.status(400).json({message:'密码长度不能少于 6 位'});
  if (!/^\d{6}$/.test(String(pinCode))) return res.status(400).json({message:'PIN 必须为 6 位数字'});
  const exists = await pool.query(`SELECT 1 FROM users WHERE LOWER(username)=LOWER($1)`,[name]);
  if (exists.rowCount) return res.status(409).json({message:'该账号已存在，请直接登录或换一个账号名'});
  const id = crypto.randomUUID();
  const row = await pool.query(`
    INSERT INTO users(id,username,display_name,password_hash,pin_hash,auto_lock_minutes,privacy_mode,last_login_time)
    VALUES($1,$2,$3,$4,$5,15,false,NOW()) RETURNING *
  `,[id,name,String(displayName||name).trim()||name,await hashSecret(password),await hashSecret(pinCode)]);
  await pool.query(`INSERT INTO user_data(user_id) VALUES($1)`,[id]);
  const sid=await createSession(id); setSessionCookie(res,sid);
  res.json({user:safeUserPayload(row.rows[0]),accounts:[],transactions:[]});
});

app.post('/api/auth/login', async (req,res) => {
  const name=normalizeUsername(req.body?.username), password=String(req.body?.password||'');
  const r=await pool.query(`SELECT * FROM users WHERE LOWER(username)=LOWER($1)`,[name]);
  if (!r.rowCount || !(await verifySecret(password,r.rows[0].password_hash))) return res.status(401).json({message:'账号或密码不正确，请重新输入'});
  const user=r.rows[0];
  await pool.query(`UPDATE users SET last_login_time=NOW(),updated_at=NOW() WHERE id=$1`,[user.id]);
  const d=await pool.query(`SELECT accounts,transactions FROM user_data WHERE user_id=$1`,[user.id]);
  const sid=await createSession(user.id); setSessionCookie(res,sid);
  res.json({user:safeUserPayload({...user,last_login_time:new Date()}),data:d.rows[0]||{accounts:[],transactions:[]}});
});

app.post('/api/auth/demo', async (_req,res) => {
  const name='demo';
  let r=await pool.query(`SELECT * FROM users WHERE username=$1`,[name]);
  let user;
  if (!r.rowCount) {
    const id='00000000-0000-4000-8000-000000000888';
    r=await pool.query(`
      INSERT INTO users(id,username,display_name,password_hash,pin_hash,last_login_time)
      VALUES($1,$2,$3,$4,$5,NOW()) RETURNING *
    `,[id,name,'财务管理官 (体验号)',await hashSecret('demo123456'),await hashSecret('123456')]);
    await pool.query(`INSERT INTO user_data(user_id) VALUES($1)`,[id]);
    user=r.rows[0];
  } else user=r.rows[0];
  const d=await pool.query(`SELECT accounts,transactions FROM user_data WHERE user_id=$1`,[user.id]);
  const sid=await createSession(user.id); setSessionCookie(res,sid);
  res.json({user:safeUserPayload(user),accounts:d.rows[0]?.accounts||[],transactions:d.rows[0]?.transactions||[]});
});

app.post('/api/auth/migrate', async (req,res) => {
  const b=req.body||{}, name=normalizeUsername(b.username), password=String(b.password||'');
  if (!name || password.length<6) return res.status(400).json({message:'旧数据迁移参数不完整'});
  const existing=await pool.query(`SELECT * FROM users WHERE LOWER(username)=LOWER($1)`,[name]);
  if (existing.rowCount && !(await verifySecret(password,existing.rows[0].password_hash))) return res.status(409).json({message:'服务器已有同名账号，但密码不匹配'});
  let user;
  if (!existing.rowCount) {
    const id=crypto.randomUUID();
    const r=await pool.query(`
      INSERT INTO users(id,username,display_name,password_hash,pin_hash,auto_lock_minutes,privacy_mode,monthly_budget,last_login_time)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,NOW()) RETURNING *
    `,[id,name,String(b.displayName||name),await hashSecret(password),await hashSecret(String(b.pinCode||'123456')),
       Number(b.autoLockMinutes)||15,!!b.privacyMode,b.monthlyBudget ?? null]);
    user=r.rows[0];
    await pool.query(`INSERT INTO user_data(user_id,accounts,transactions) VALUES($1,$2::jsonb,$3::jsonb)`,
      [id,JSON.stringify(Array.isArray(b.accounts)?b.accounts:[]),JSON.stringify(Array.isArray(b.transactions)?b.transactions:[])]);
  } else {
    user=existing.rows[0];
    await pool.query(`UPDATE user_data SET accounts=$2::jsonb,transactions=$3::jsonb,updated_at=NOW() WHERE user_id=$1`,
      [user.id,JSON.stringify(Array.isArray(b.accounts)?b.accounts:[]),JSON.stringify(Array.isArray(b.transactions)?b.transactions:[])]);
  }
  const d=await pool.query(`SELECT accounts,transactions FROM user_data WHERE user_id=$1`,[user.id]);
  const sid=await createSession(user.id); setSessionCookie(res,sid);
  res.json({user:safeUserPayload(user),data:d.rows[0]});
});

app.get('/api/auth/me',auth,async(req,res)=>{
  const u=(req as any).user; const d=await pool.query(`SELECT accounts,transactions FROM user_data WHERE user_id=$1`,[u.id]);
  res.json({user:safeUserPayload(u),data:d.rows[0]||{accounts:[],transactions:[]}});
});
app.post('/api/auth/logout',async(req,res)=>{await destroySession(req.cookies?.[SESSION_COOKIE]);clearSessionCookie(res);res.json({ok:true})});
app.post('/api/auth/verify-password',auth,async(req,res)=>{
  if (!(await verifySecret(String(req.body?.password||''),(req as any).user.password_hash))) return res.status(401).json({message:'密码验证失败'});
  res.json({ok:true});
});
app.post('/api/auth/change-password',auth,async(req,res)=>{
  const {oldPassword,newPassword}=req.body||{};
  if(String(newPassword||'').length<6) return res.status(400).json({message:'新密码长度不能少于 6 位'});
  if(!(await verifySecret(String(oldPassword||''),(req as any).user.password_hash))) return res.status(401).json({message:'原密码不正确'});
  await pool.query(`UPDATE users SET password_hash=$2,updated_at=NOW() WHERE id=$1`,[(req as any).user.id,await hashSecret(newPassword)]);
  res.json({ok:true});
});
app.post('/api/auth/change-pin',auth,async(req,res)=>{
  const pin=String(req.body?.pinCode||'');
  if(!/^\d{6}$/.test(pin)) return res.status(400).json({message:'PIN 必须为 6 位数字'});
  await pool.query(`UPDATE users SET pin_hash=$2,updated_at=NOW() WHERE id=$1`,[(req as any).user.id,await hashSecret(pin)]);
  res.json({ok:true});
});
app.patch('/api/auth/profile',auth,async(req,res)=>{
  const u=(req as any).user, b=req.body||{};
  await pool.query(`
    UPDATE users SET display_name=COALESCE($2,display_name),auto_lock_minutes=COALESCE($3,auto_lock_minutes),
    privacy_mode=COALESCE($4,privacy_mode),monthly_budget=COALESCE($5,monthly_budget),updated_at=NOW() WHERE id=$1
  `,[u.id,b.displayName ?? null,b.autoLockMinutes ?? null,b.privacyMode ?? null,b.monthlyBudget ?? null]);
  const r=await pool.query(`SELECT * FROM users WHERE id=$1`,[u.id]);
  res.json({user:safeUserPayload(r.rows[0])});
});

app.get('/api/data',auth,async(req,res)=>{
  const r=await pool.query(`SELECT accounts,transactions,updated_at FROM user_data WHERE user_id=$1`,[(req as any).user.id]);
  res.json(r.rows[0]||{accounts:[],transactions:[]});
});
app.put('/api/data/accounts',auth,async(req,res)=>{
  const a=Array.isArray(req.body?.accounts)?req.body.accounts:[];
  await pool.query(`INSERT INTO user_data(user_id,accounts) VALUES($1,$2::jsonb)
    ON CONFLICT(user_id) DO UPDATE SET accounts=EXCLUDED.accounts,updated_at=NOW()`,
    [(req as any).user.id,JSON.stringify(a)]);
  res.json({ok:true});
});
app.put('/api/data/transactions',auth,async(req,res)=>{
  const t=Array.isArray(req.body?.transactions)?req.body.transactions:[];
  await pool.query(`INSERT INTO user_data(user_id,transactions) VALUES($1,$2::jsonb)
    ON CONFLICT(user_id) DO UPDATE SET transactions=EXCLUDED.transactions,updated_at=NOW()`,
    [(req as any).user.id,JSON.stringify(t)]);
  res.json({ok:true});
});
app.delete('/api/data',auth,async(req,res)=>{
  await pool.query(`INSERT INTO user_data(user_id,accounts,transactions) VALUES($1,'[]','[]')
    ON CONFLICT(user_id) DO UPDATE SET accounts='[]',transactions='[]',updated_at=NOW()`,[(req as any).user.id]);
  res.json({ok:true});
});

// Production: serve the Vite build from the same process.
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const dist=path.resolve(__dirname,'../dist');
app.use(express.static(dist));
app.get('*',(req,res,next)=>{
  if(req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(dist,'index.html'));
});

const port=Number(process.env.PORT||8787);
initDb().then(()=>{
  app.listen(port,()=>console.log(`bookkeepingbeta server listening on :${port}`));
}).catch(err=>{console.error(err);process.exit(1)});
