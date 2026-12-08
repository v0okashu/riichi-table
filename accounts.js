const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {gzipSync,gunzipSync} = require('node:zlib');
const { promisify } = require('node:util');
const { DatabaseSync } = require('node:sqlite');
const { summarizeStatistics } = require('./statistics');

const rankRules = [
 {name:'小小狗', promoteAt:0, demoteBelow:null},
 {name:'小狗', promoteAt:50, demoteBelow:-100},
 {name:'狗狗的', promoteAt:100, demoteBelow:-150},
 {name:'狗完了', promoteAt:150, demoteBelow:-180},
 {name:'狗王', promoteAt:200, demoteBelow:-180},
 {name:'最狗位', promoteAt:null, demoteBelow:-150}
];
const rankRulesByRuleset = {
 mleague:rankRules,
 saikouisen:[
  {name:'D', promoteAt:0, demoteBelow:null},
  {name:'C', promoteAt:30, demoteBelow:-100},
  {name:'B2', promoteAt:50, demoteBelow:-100},
  {name:'B1', promoteAt:100, demoteBelow:-120},
  {name:'A2', promoteAt:150, demoteBelow:-150},
  {name:'A1', promoteAt:180, demoteBelow:-150},
  {name:'最高位', promoteAt:null, demoteBelow:-150}
 ]
};
const windowSize = 10;
function nextRank(ruleset,rank,count,points){
 if(count!==windowSize)return rank;
 const {promoteAt,demoteBelow}=rankRulesByRuleset[ruleset][rank];
 if(promoteAt!==null&&points>=promoteAt*10)return rank+1;
 if(demoteBelow!==null&&points<demoteBelow*10)return rank-1;
 return rank;
}
const sessionLifetime = 30 * 24 * 60 * 60;
const scrypt = promisify(crypto.scrypt);
const digest = token => crypto.createHash('sha256').update(token).digest('hex');
const validUsername = username => typeof username==='string'&&/^[a-z0-9_]{3,24}$/.test(username);
const validNickname = nickname => typeof nickname==='string'&&nickname.trim()===nickname&&nickname.length>0
 &&Array.from(nickname).length<=12&&!/[\x00-\x1f\x7f]/.test(nickname);
const lanPayload = ({code,challenge,audience,publicKey,username,nickname}) => Buffer.from(JSON.stringify([
 'wangwang-lan-v1',code,challenge,audience,publicKey,username,nickname
]));
const profilePayload = ({ruleset,publicKey,nickname,rank,points,recentPoints,recentCount,revision}) => Buffer.from(JSON.stringify([
 ...(ruleset?['wangwang-rank-profile-v2',ruleset,recentPoints]:['wangwang-rank-profile-v1']),
 publicKey,nickname,rank,points,recentCount,revision
]));

function verifyLanProof(proof){
 return validUsername(proof.username)&&validNickname(proof.nickname)&&verifyLanSignature(proof,lanPayload);
}

function verifyLanSignature(signed,payload){
 if(typeof signed.publicKey!=='string'||!/^[\w-]{59}$/.test(signed.publicKey)||
    typeof signed.signature!=='string'||!/^[\w-]{86}$/.test(signed.signature))return false;
 try{
  const key=crypto.createPublicKey({key:Buffer.from(signed.publicKey,'base64url'),format:'der',type:'spki'});
  return key.asymmetricKeyType==='ed25519'&&key.export({format:'der',type:'spki'}).toString('base64url')===signed.publicKey
   &&crypto.verify(null,payload(signed),key,Buffer.from(signed.signature,'base64url'));
 }catch{return false;}
}

function validLanProfile(snapshot,ruleset){
 return snapshot&&(snapshot.ruleset??'mleague')===ruleset&&validNickname(snapshot.nickname)&&
  Number.isInteger(snapshot.rank)&&rankRulesByRuleset[ruleset][snapshot.rank]&&
  (ruleset==='mleague'||Number.isFinite(snapshot.recentPoints))&&
  Number.isFinite(snapshot.points)&&Number.isInteger(snapshot.recentCount)&&snapshot.recentCount>=0&&snapshot.recentCount<=windowSize&&Number.isSafeInteger(snapshot.revision)&&
  snapshot.revision>=0&&verifyLanSignature(snapshot,profilePayload);
}

function openAccounts(file) {
 fs.mkdirSync(path.dirname(file), {recursive:true});
 const db = new DatabaseSync(file);
 db.exec(`
  PRAGMA foreign_keys=ON;
  PRAGMA journal_mode=WAL;
  PRAGMA busy_timeout=4000;
  CREATE TABLE IF NOT EXISTS accounts (
   id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, nickname TEXT NOT NULL,
   salt BLOB NOT NULL, password_hash BLOB NOT NULL,
   rank INTEGER NOT NULL DEFAULT 0, stage INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS sessions (
   hash TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id),
   expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ranked_matches (
   seq INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id),
   match_id TEXT NOT NULL, stage INTEGER NOT NULL, points INTEGER NOT NULL,
   UNIQUE(account_id, match_id)
  );
  CREATE TABLE IF NOT EXISTS completed_matches (
   id TEXT PRIMARY KEY, played_at TEXT NOT NULL, account_ids TEXT NOT NULL,
   names TEXT NOT NULL, final TEXT NOT NULL, round_count INTEGER NOT NULL,
   replay BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS completed_match_rules (
   match_id TEXT PRIMARY KEY REFERENCES completed_matches(id) ON DELETE CASCADE, ruleset TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS exhibition_replays (
   account_id INTEGER NOT NULL REFERENCES accounts(id), viewer INTEGER NOT NULL CHECK(viewer BETWEEN 0 AND 3),
   match_id TEXT NOT NULL REFERENCES completed_matches(id) ON DELETE CASCADE,
   PRIMARY KEY(account_id,match_id)
  );
  CREATE TABLE IF NOT EXISTS removed_replays (
   account_id INTEGER NOT NULL REFERENCES accounts(id),
   match_id TEXT NOT NULL REFERENCES completed_matches(id) ON DELETE CASCADE,
   PRIMARY KEY(account_id,match_id)
  );
  CREATE TABLE IF NOT EXISTS saikouisen_ranks (
   account_id INTEGER PRIMARY KEY REFERENCES accounts(id), rank INTEGER NOT NULL, stage INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ranked_recent ON ranked_matches(account_id, stage, seq DESC);
  CREATE TABLE IF NOT EXISTS drill_progress (
   account_id INTEGER NOT NULL REFERENCES accounts(id), mode TEXT NOT NULL, solved INTEGER NOT NULL,
   PRIMARY KEY(account_id,mode)
  );
  CREATE TABLE IF NOT EXISTS drill_solved (
   account_id INTEGER NOT NULL REFERENCES accounts(id), mode TEXT NOT NULL, bank_index INTEGER NOT NULL,
   PRIMARY KEY(account_id,mode,bank_index)
  );
  CREATE TABLE IF NOT EXISTS drill_favorites (
   account_id INTEGER NOT NULL REFERENCES accounts(id), mode TEXT NOT NULL, bank_index INTEGER NOT NULL,
   PRIMARY KEY(account_id,mode,bank_index)
  );
  CREATE TABLE IF NOT EXISTS drill_misses (
   account_id INTEGER NOT NULL REFERENCES accounts(id), mode TEXT NOT NULL, bank_index INTEGER NOT NULL, misses INTEGER NOT NULL,
   PRIMARY KEY(account_id,mode,bank_index)
  );
  CREATE TABLE IF NOT EXISTS japanese_quiz_scores (
   account_id INTEGER NOT NULL REFERENCES accounts(id), topic TEXT NOT NULL, best INTEGER NOT NULL,
   PRIMARY KEY(account_id,topic)
  );
  CREATE TABLE IF NOT EXISTS japanese_mistakes (
   account_id INTEGER NOT NULL REFERENCES accounts(id), entry TEXT NOT NULL, kind TEXT NOT NULL,
   PRIMARY KEY(account_id,entry)
  );
  CREATE TABLE IF NOT EXISTS lan_player_keys (
   account_id INTEGER PRIMARY KEY REFERENCES accounts(id), public_key TEXT NOT NULL UNIQUE, private_key TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS lan_identities (
   public_key TEXT PRIMARY KEY, account_id INTEGER NOT NULL UNIQUE REFERENCES accounts(id)
  );
  CREATE TABLE IF NOT EXISTS lan_ranked_matches (
   account_id INTEGER NOT NULL, match_id TEXT NOT NULL, hosted INTEGER NOT NULL, seat INTEGER NOT NULL,
   PRIMARY KEY(account_id,match_id),
   FOREIGN KEY(account_id,match_id) REFERENCES ranked_matches(account_id,match_id)
  );
  CREATE TABLE IF NOT EXISTS lan_profile_cache (
   viewer INTEGER NOT NULL REFERENCES accounts(id), public_key TEXT NOT NULL,
   revision INTEGER NOT NULL, snapshot TEXT NOT NULL,
   PRIMARY KEY(viewer,public_key)
  );
  CREATE TABLE IF NOT EXISTS lan_saikouisen_profile_cache (
   viewer INTEGER NOT NULL REFERENCES accounts(id), public_key TEXT NOT NULL,
   revision INTEGER NOT NULL, snapshot TEXT NOT NULL,
   PRIMARY KEY(viewer,public_key)
  );
  CREATE TABLE IF NOT EXISTS lan_sync_cursors (
   account_id INTEGER NOT NULL REFERENCES accounts(id), source TEXT NOT NULL, seq INTEGER NOT NULL,
   PRIMARY KEY(account_id,source)
  );
  CREATE TABLE IF NOT EXISTS lan_metadata (name TEXT PRIMARY KEY,value TEXT NOT NULL);
 `);
 db.prepare("INSERT OR IGNORE INTO lan_metadata VALUES('source',?)").run(crypto.randomUUID());
 const lanSource=db.prepare("SELECT value FROM lan_metadata WHERE name='source'").get().value;

 const byId = db.prepare('SELECT id, username, nickname, rank, stage FROM accounts WHERE id=?');
 const allAccounts = db.prepare(`SELECT a.id,a.nickname,a.rank,a.stage,p.public_key FROM accounts a
  LEFT JOIN lan_player_keys p ON p.account_id=a.id
  WHERE NOT EXISTS(SELECT 1 FROM lan_identities i WHERE i.account_id=a.id) ORDER BY a.id`);
 const lookup = db.prepare('SELECT id, salt, password_hash FROM accounts WHERE username=?');
 const insertAccount = db.prepare(`
  INSERT INTO accounts(username,nickname,salt,password_hash) VALUES(?,?,?,?)
  ON CONFLICT(username) DO NOTHING RETURNING id
 `);
 const removeExpired = db.prepare('DELETE FROM sessions WHERE expires<=?');
 const insertSession = db.prepare('INSERT INTO sessions VALUES(?,?,?)');
 const findSession = db.prepare('SELECT account_id FROM sessions WHERE hash=? AND expires>?');
 const removeSession = db.prepare('DELETE FROM sessions WHERE hash=?');
 const history = db.prepare(`
  SELECT count(*) AS count, coalesce(sum(points),0) AS points FROM (
   SELECT r.points FROM ranked_matches r LEFT JOIN completed_match_rules q USING(match_id)
   WHERE r.account_id=? AND r.stage=? AND COALESCE(q.ruleset,'mleague')=? ORDER BY r.seq DESC LIMIT ?
  )
 `);
 const stageTotal = db.prepare(`SELECT coalesce(sum(r.points),0) AS points FROM ranked_matches r
  LEFT JOIN completed_match_rules q USING(match_id) WHERE r.account_id=? AND r.stage=? AND COALESCE(q.ruleset,'mleague')=?`);
 const insertResult = db.prepare(`
  INSERT INTO ranked_matches(account_id,match_id,stage,points) VALUES(?,?,?,?)
  ON CONFLICT(account_id,match_id) DO NOTHING
 `);
 const insertArchive = db.prepare(`INSERT INTO completed_matches VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`);
 const saveMatchRules = db.prepare('INSERT OR IGNORE INTO completed_match_rules VALUES(?,?)');
 const readMatchRules = db.prepare('SELECT ruleset FROM completed_match_rules WHERE match_id=?');
 const replayAccess=`(SELECT account_id,match_id,seq,NULL AS viewer,0 AS exhibition FROM ranked_matches
  UNION ALL SELECT account_id,match_id,0,viewer,1 FROM exhibition_replays)`;
 const mayReadArchive = `FROM ${replayAccess} r JOIN completed_matches m ON m.id=r.match_id
  LEFT JOIN completed_match_rules q ON q.match_id=m.id
  WHERE r.account_id=? AND NOT EXISTS(SELECT 1 FROM removed_replays d WHERE d.account_id=r.account_id AND d.match_id=m.id)`;
 const archiveList = db.prepare(`SELECT m.id,m.played_at,m.account_ids,m.names,m.final,m.round_count,q.ruleset,r.viewer,r.exhibition
  ${mayReadArchive} AND COALESCE(q.ruleset,'mleague')=? ORDER BY m.played_at DESC,r.seq DESC`);
 const archiveById = db.prepare(`SELECT m.*,q.ruleset,r.viewer,r.exhibition ${mayReadArchive} AND m.id=?`);
 const insertExhibition=db.prepare('INSERT INTO exhibition_replays(account_id,match_id,viewer) VALUES(?,?,?) ON CONFLICT DO NOTHING');
 const removeReplay=db.prepare(`INSERT INTO removed_replays(account_id,match_id)
  SELECT r.account_id,r.match_id FROM ${replayAccess} r
  JOIN completed_matches m ON m.id=r.match_id LEFT JOIN completed_match_rules q ON q.match_id=m.id
  WHERE r.account_id=? AND m.id=? AND COALESCE(q.ruleset,'mleague')=?
  ON CONFLICT(account_id,match_id) DO UPDATE SET match_id=excluded.match_id RETURNING match_id`);
 const removedReplays=db.prepare(`SELECT d.match_id FROM removed_replays d LEFT JOIN completed_match_rules q USING(match_id)
  WHERE d.account_id=? AND COALESCE(q.ruleset,'mleague')=?`);
 const archiveStatistics = db.prepare(`SELECT m.played_at,m.account_ids,m.final,m.replay,r.points,l.seat
  FROM ranked_matches r JOIN completed_matches m ON m.id=r.match_id
  LEFT JOIN lan_ranked_matches l ON l.account_id=r.account_id AND l.match_id=r.match_id
  LEFT JOIN completed_match_rules q ON q.match_id=m.id
  WHERE r.account_id=? AND COALESCE(q.ruleset,'mleague')=? ORDER BY m.played_at DESC,r.seq DESC`);
 const saikouisenRank = db.prepare('SELECT rank,stage FROM saikouisen_ranks WHERE account_id=?');
 const writeRank = {
  mleague:db.prepare('UPDATE accounts SET rank=?,stage=? WHERE id=?'),
  saikouisen:db.prepare(`INSERT INTO saikouisen_ranks(rank,stage,account_id) VALUES(?,?,?)
   ON CONFLICT(account_id) DO UPDATE SET rank=excluded.rank,stage=excluded.stage`)
 };
 const readDrills = db.prepare('SELECT mode,solved FROM drill_progress WHERE account_id=?');
 const readSolvedDrills = db.prepare('SELECT mode,bank_index FROM drill_solved WHERE account_id=?');
 const japaneseScores=db.prepare('SELECT topic,best FROM japanese_quiz_scores WHERE account_id=?');
 const japaneseMistakes=db.prepare('SELECT entry,kind FROM japanese_mistakes WHERE account_id=?');
 const saveJapaneseScore=db.prepare(`INSERT INTO japanese_quiz_scores VALUES(?,?,?)
  ON CONFLICT(account_id,topic) DO UPDATE SET best=max(best,excluded.best)`);
 const saveJapaneseMistake=db.prepare(`INSERT INTO japanese_mistakes VALUES(?,?,?)
  ON CONFLICT(account_id,entry) DO UPDATE SET kind=excluded.kind`);
 const clearJapaneseMistake=db.prepare('DELETE FROM japanese_mistakes WHERE account_id=? AND entry=?');
 const saveDrill = db.prepare('INSERT INTO drill_solved VALUES(?,?,?) ON CONFLICT DO NOTHING');
 const addDrillMiss = db.prepare(`INSERT INTO drill_misses VALUES(?,?,?,1)
  ON CONFLICT(account_id,mode,bank_index) DO UPDATE SET misses=MIN(misses+1,?) RETURNING misses`);
 const clearDrillMisses = db.prepare('DELETE FROM drill_misses WHERE account_id=? AND mode=? AND bank_index=?');
 const readDrillFavorites = db.prepare('SELECT mode,bank_index FROM drill_favorites WHERE account_id=? ORDER BY mode,bank_index');
 const readDrillFavorite = db.prepare('SELECT 1 FROM drill_favorites WHERE account_id=? AND mode=? AND bank_index=?');
 const addDrillFavorite = db.prepare('INSERT INTO drill_favorites VALUES(?,?,?) ON CONFLICT DO NOTHING');
 const removeDrillFavorite = db.prepare('DELETE FROM drill_favorites WHERE account_id=? AND mode=? AND bank_index=?');
 const playerKey = db.prepare('SELECT public_key,private_key FROM lan_player_keys WHERE account_id=?');
 const savePlayerKey = db.prepare('INSERT INTO lan_player_keys VALUES (?,?,?)');
 const localIdentity = db.prepare('SELECT account_id FROM lan_player_keys WHERE public_key=?');
 const linkedIdentity = db.prepare('SELECT account_id FROM lan_identities WHERE public_key=?');
 const linkIdentity = db.prepare('INSERT INTO lan_identities VALUES (?,?)');
 const legacyIdentity = db.prepare(`SELECT id FROM accounts WHERE id=? AND username=?
  AND NOT EXISTS(SELECT 1 FROM lan_identities WHERE account_id=?)
  AND NOT EXISTS(SELECT 1 FROM lan_player_keys WHERE account_id=?)`);
 const linkedKey = db.prepare('SELECT public_key FROM lan_identities WHERE account_id=?');
 const saveLanResult = db.prepare(`INSERT INTO lan_ranked_matches VALUES (?,?,?,?)
  ON CONFLICT(account_id,match_id) DO UPDATE SET hosted=MAX(hosted,excluded.hosted)`);
 const lanSeat = db.prepare('SELECT seat FROM lan_ranked_matches WHERE account_id=? AND match_id=?');
 const rankRevision = db.prepare('SELECT count(*) AS count FROM ranked_matches WHERE account_id=?');
 const profileCaches=Object.fromEntries(Object.entries({
  mleague:'lan_profile_cache',saikouisen:'lan_saikouisen_profile_cache'
 }).map(([ruleset,table])=>[ruleset,{
  save:db.prepare(`INSERT INTO ${table} VALUES(?,?,?,?)
   ON CONFLICT(viewer,public_key) DO UPDATE SET revision=excluded.revision,snapshot=excluded.snapshot
   WHERE excluded.revision>${table}.revision`),
  read:db.prepare(`SELECT snapshot FROM ${table} WHERE viewer=? AND public_key=?`),
  peers:db.prepare(`SELECT snapshot FROM ${table} WHERE viewer=?`)
 }]));
 const lanCursor = db.prepare('SELECT seq FROM lan_sync_cursors WHERE account_id=? AND source=?');
 const saveLanCursor = db.prepare(`INSERT INTO lan_sync_cursors VALUES(?,?,?)
  ON CONFLICT(account_id,source) DO UPDATE SET seq=MAX(seq,excluded.seq)`);
 const nextLanArchive = db.prepare(`SELECT r.seq,m.*,q.ruleset FROM ranked_matches r
  JOIN lan_ranked_matches l ON r.account_id=l.account_id AND r.match_id=l.match_id
  JOIN completed_matches m ON r.match_id=m.id
  LEFT JOIN completed_match_rules q ON q.match_id=m.id
  WHERE r.account_id=? AND r.seq>? AND l.hosted=1 ORDER BY r.seq LIMIT 1`);
 migrateSharedRanks();

 function migrateSharedRanks(){
  const key='separate-rule-ranks-v1';
  const done=db.prepare('SELECT 1 FROM lan_metadata WHERE name=?');
  if(done.get(key))return;
  db.exec('BEGIN IMMEDIATE');
  try{
   if(!done.get(key)){
    const affected=db.prepare(`SELECT DISTINCT account_id FROM ranked_matches
     JOIN completed_match_rules USING(match_id) WHERE ruleset='saikouisen'`).all();
    const results=db.prepare(`SELECT r.seq,r.points,COALESCE(q.ruleset,'mleague') AS ruleset,l.hosted
     FROM ranked_matches r LEFT JOIN completed_match_rules q ON q.match_id=r.match_id
     LEFT JOIN lan_ranked_matches l ON l.account_id=r.account_id AND l.match_id=r.match_id
     WHERE r.account_id=? ORDER BY r.seq`);
    const place=db.prepare('UPDATE ranked_matches SET stage=? WHERE seq=?');
    for(const {account_id:id} of affected){
     const stages={mleague:{rank:0,stage:0,recent:[]},saikouisen:{rank:0,stage:0,recent:[]}};
     const guest=Boolean(linkedKey.get(id));
     for(const {seq,points,ruleset,hosted} of results.all(id)){
      const current=stages[ruleset];
      place.run(current.stage,seq);
      if(guest&&hosted)continue;
      current.recent.push(points);
      if(current.recent.length>windowSize)current.recent.shift();
      const rank=nextRank(ruleset,current.rank,current.recent.length,current.recent.reduce((sum,p)=>sum+p,0));
      if(rank!==current.rank){
       current.rank=rank;
       current.stage++;
       current.recent=[];
      }
     }
     for(const [ruleset,{rank,stage}] of Object.entries(stages))writeRank[ruleset].run(rank,stage,id);
    }
    db.prepare("INSERT INTO lan_metadata VALUES(?,'1')").run(key);
   }
   db.exec('COMMIT');
  }catch(error){
   db.exec('ROLLBACK');
   throw error;
  }
 }

 function rankState(account,ruleset){
  return ruleset==='mleague'?account:saikouisenRank.get(account.id)??{rank:0,stage:0};
 }
 function profile(id,ruleset='mleague') {
  const account=byId.get(id), ladder=rankRulesByRuleset[ruleset];
  const remote=linkedKey.get(id);
  if(remote){
   const saved=profileCaches[ruleset].read.get(id,remote.public_key);
   if(saved){
    const value=JSON.parse(saved.snapshot);
    return {id,nickname:value.nickname,rank:ladder[value.rank].name,recentCount:value.recentCount,
     recentPoints:ruleset==='mleague'?value.points:value.recentPoints,
     ...(value.rank===ladder.length-1?{topPoints:value.points}:{})};
   }
   return {id,nickname:account.nickname,rank:ladder[0].name,recentCount:0,recentPoints:0};
  }
  return accountProfile(account,ruleset);
 }
 const profiles=id=>({mleague:profile(id),saikouisen:profile(id,'saikouisen')});

 function accountProfile(account,ruleset) {
  const {id}=account;
  const {rank,stage}=rankState(account,ruleset);
  const ladder=rankRulesByRuleset[ruleset];
  const recent = history.get(id,stage,ruleset,windowSize);
  const {name,promoteAt}=ladder[rank];
  const nextPromotion=recent.count===windowSize&&promoteAt!==null
   ?{nextPromotionPoints:(promoteAt*10-history.get(id,stage,ruleset,windowSize-1).points)/10}
   :{};
  return {id,nickname:account.nickname,rank:name,recentCount:recent.count,
   recentPoints:recent.points/10,
   ...nextPromotion,
   ...(rank===ladder.length-1?{topPoints:stageTotal.get(id,stage,ruleset).points/10}:{})};
 }

 function leaderboard(viewerId,ruleset='mleague') {
  const ladder=rankRulesByRuleset[ruleset];
  const accounts=allAccounts.all();
  const keys=new Set(accounts.map(account=>account.public_key));
  const locals=accounts.map(account=>{
   const current=accountProfile(account,ruleset);
   return {rankIndex:rankState(account,ruleset).rank,nickname:current.nickname,rank:current.rank,
    points:current.topPoints??current.recentPoints,isSelf:account.id===viewerId};
  });
  const selfKey=linkedKey.get(viewerId)?.public_key;
  const peers=profileCaches[ruleset].peers.all(viewerId).map(row=>JSON.parse(row.snapshot)).filter(peer=>!keys.has(peer.publicKey)).map(peer=>({
   rankIndex:peer.rank,rank:ladder[peer.rank].name,nickname:peer.nickname,points:peer.points,
   isSelf:selfKey===peer.publicKey
  }));
  return locals.concat(peers).sort((a,b)=>b.rankIndex-a.rankIndex||b.points-a.points)
   .map(({nickname,rank,points,isSelf})=>({nickname,rank,points,isSelf}));
 }

 function session(id) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Math.floor(Date.now()/1000);
  removeExpired.run(now);
  insertSession.run(digest(token),id,now+sessionLifetime);
  return {token,profile:profile(id)};
 }

 async function authenticate(op, body) {
  const username = typeof body.username==='string'?body.username.trim().toLowerCase():'';
  const password = typeof body.password==='string'?body.password:'';
  const validPassword = password.length>=8 && password.length<=128;
  if(op==='register'){
   const nickname = typeof body.nickname==='string'?body.nickname.trim():'';
   if(!validUsername(username))throw Error('账号须为 3～24 位字母、数字或下划线');
   if(!validPassword)throw Error('密码长度须为 8～128 个字符');
   if(!validNickname(nickname))throw Error('昵称须为 1～12 个字符');
   const salt = crypto.randomBytes(16);
   const passwordHash = await scrypt(password,salt,64);
   const account = insertAccount.get(username,nickname,salt,passwordHash);
   if(!account)throw Error('这个账号已被注册');
   return session(account.id);
  }
  if(!validUsername(username)||!validPassword)throw Error('账号或密码错误');
  const account = lookup.get(username);
  const passwordHash = await scrypt(password,account?.salt??Buffer.alloc(16),64);
  if(!account || !crypto.timingSafeEqual(passwordHash,account.password_hash))throw Error('账号或密码错误');
  return session(account.id);
 }

 function ensurePlayerKey(id){
  let key=playerKey.get(id);
  if(!key){
   const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
   key={public_key:publicKey.export({type:'spki',format:'der'}).toString('base64url'),
    private_key:privateKey.export({type:'pkcs8',format:'pem'})};
   savePlayerKey.run(id,key.public_key,key.private_key);
  }
  return key;
 }

 function signLanProof(id,code,challenge,audience){
  const {username,nickname}=byId.get(id);
  if(!validUsername(username))throw Error('请在本机登录后加入房间');
  const key=ensurePlayerKey(id);
  const proof={username,nickname,publicKey:key.public_key,code,challenge,audience};
  return {...proof,signature:crypto.sign(null,lanPayload(proof),key.private_key).toString('base64url'),stats:lanProfileBundle(id)};
 }

 function acceptLanProof(proof,legacyId,canEnter){
  const {publicKey,username,nickname}=proof;
  const known=localIdentity.get(publicKey)??linkedIdentity.get(publicKey);
  const legacy=legacyId&&legacyIdentity.get(legacyId,username,legacyId,legacyId);
  let id=known?.account_id??legacy?.id;
  canEnter(id);
  if(known){publishLanProfile(id,proof.stats);return session(id);}
  db.exec('BEGIN IMMEDIATE');
  try{
   // Guest records are keyed by identity and never authenticate with a password on this host.
   id??=insertAccount.get('~lan-'+digest(publicKey),nickname,crypto.randomBytes(16),crypto.randomBytes(64)).id;
   linkIdentity.run(publicKey,id);
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  publishLanProfile(id,proof.stats);
  return session(id);
 }

 function lanProfile(id,ruleset,createKey){
  const remote=linkedKey.get(id);
  if(remote){
   const saved=profileCaches[ruleset].read.get(id,remote.public_key);
   return saved?JSON.parse(saved.snapshot):null;
  }
  const key=createKey?ensurePlayerKey(id):playerKey.get(id);
  if(!key)return null;
  const account=byId.get(id),current=accountProfile(account,ruleset);
  const snapshot={publicKey:key.public_key,nickname:current.nickname,rank:rankState(account,ruleset).rank,
   points:current.topPoints??current.recentPoints,recentCount:current.recentCount,
   // The first separated snapshot must replace pre-split caches even when no new game was played.
   revision:rankRevision.get(id).count+1,
   ...(ruleset==='saikouisen'?{ruleset,recentPoints:current.recentPoints}:{})};
  return {...snapshot,signature:crypto.sign(null,profilePayload(snapshot),key.private_key).toString('base64url')};
 }
 function lanProfileBundle(id,createKey=true){
  const mleague=lanProfile(id,'mleague',createKey);
  const saikouisen=lanProfile(id,'saikouisen',false);
  return mleague||saikouisen?{...mleague,publicKey:(mleague??saikouisen).publicKey,saikouisen}:null;
 }

 function publishLanProfile(id,snapshot){
  const remote=linkedKey.get(id);
  if(remote&&snapshot?.publicKey===remote.public_key)rememberLanPeers(id,[snapshot]);
 }

 function rememberLanPeers(viewer,snapshots){
  for(const bundle of snapshots){
   if(typeof bundle?.publicKey!=='string')continue;
   const {saikouisen,...mleague}=bundle;
   for(const [ruleset,snapshot] of Object.entries({mleague,saikouisen})){
    if(snapshot?.publicKey===bundle.publicKey&&validLanProfile(snapshot,ruleset))
     profileCaches[ruleset].save.run(viewer,snapshot.publicKey,snapshot.revision,JSON.stringify(snapshot));
   }
  }
 }

 function lanFeed(id,after){
  const row=nextLanArchive.get(id,after);
  if(!row)return null;
  return {seq:row.seq,player:(linkedKey.get(id)??playerKey.get(id))?.public_key,
   match:{...matchSummary(row,id),...JSON.parse(gunzipSync(row.replay).toString('utf8'))}};
 }

 function importLanMatch(id,source,entry){
  if(ensurePlayerKey(id).public_key!==entry?.player)throw Error('组网牌谱与本机账号不匹配');
  const {seq,match}=entry;
  if(!Number.isSafeInteger(seq)||seq<1||!match||typeof match.id!=='string'||
     !Number.isInteger(match.viewer)||match.viewer<0||match.viewer>3||
     !Array.isArray(match.final)||match.final.length!==4||!match.final.every(Number.isFinite)||
     !Array.isArray(match.record?.player)||match.record.player.length!==4||
     !Array.isArray(match.record.log)||!match.record.log.length||!Array.isArray(match.walls)||
     match.walls.length!==match.record.log.length||typeof match.at!=='string')throw Error('组网牌谱数据无效');
  const accountIds=Array(4).fill(null);
  accountIds[match.viewer]=id;
  const result=applyMatch(match.id,[{id,points:match.final[match.viewer]}],{...match,accountIds,lan:true})[id];
  saveLanCursor.run(id,source,seq);
  return {id:match.id,result,stats:lanProfileBundle(id)};
 }

 function accountId(token) {
  return token ? findSession.get(digest(token),Math.floor(Date.now()/1000))?.account_id : undefined;
 }

 function logout(token) {
  if(token)removeSession.run(digest(token));
 }

 function matchSummary(row,id){
  const viewer=row.viewer??lanSeat.get(id,row.id)?.seat??JSON.parse(row.account_ids).indexOf(id);
  return {id:row.id,at:row.played_at,viewer,
   names:JSON.parse(row.names),final:JSON.parse(row.final),roundCount:row.round_count,ruleset:row.ruleset??'mleague',
   ...(row.exhibition?{exhibition:true}:{})};
 }

 function matches(id,ruleset='mleague'){
  return archiveList.all(id,ruleset).map(row=>matchSummary(row,id));
 }

 function savedMatch(id,matchId){
  const row=archiveById.get(id,matchId);
  if(!row)return null;
  return {...matchSummary(row,id),...JSON.parse(gunzipSync(row.replay).toString('utf8'))};
 }

 function saveExhibition(id,archive) {
  const {record,walls,styles,viewer}=archive;
  if(!/^[0-9a-f-]{36}$/.test(archive.id??'')||!['mleague','saikouisen'].includes(archive.ruleset)
     ||!Number.isFinite(Date.parse(archive.at))||!Number.isInteger(viewer)||viewer<0||viewer>3
     ||!Array.isArray(record?.player)||record.player.length!==4
     ||!Array.isArray(record.log)||!record.log.length||!Array.isArray(walls)||walls.length!==record.log.length
     ||!walls.every(wall=>Array.isArray(wall)&&wall.length===136)
     ||!Array.isArray(archive.final)||archive.final.length!==4||!archive.final.every(Number.isFinite))
   throw Error('AI 表演赛牌谱不完整');
  const packed=gzipSync(JSON.stringify({record,walls,styles}));
  db.exec('BEGIN IMMEDIATE');
  try{
   const inserted=insertArchive.run(archive.id,archive.at,'[null,null,null,null]',
    JSON.stringify(record.player),JSON.stringify(archive.final),record.log.length,packed);
   if(!inserted.changes){
    const existing=archiveById.get(id,archive.id);
    if(!existing?.exhibition)throw Error('牌谱编号已存在');
   }
   if(archive.ruleset==='saikouisen')saveMatchRules.run(archive.id,archive.ruleset);
   insertExhibition.run(id,archive.id,viewer);
   db.exec('COMMIT');
  }catch(error){
   db.exec('ROLLBACK');
   throw error;
  }
 }

 function statistics(id,mode,limit,ruleset='mleague'){
  function* selectedMatches(){
   let count=0;
   for(const row of archiveStatistics.iterate(id,ruleset)){
    const seats=JSON.parse(row.account_ids);
    const kind=row.seat!=null?'lan':seats.filter(Number.isInteger).length===1?'practice':'online';
    if(mode!=='all'&&mode!==kind)continue;
    const {record}=JSON.parse(gunzipSync(row.replay));
    yield {record,viewer:row.seat??seats.indexOf(id),final:JSON.parse(row.final),point:row.points,at:row.played_at};
    if(++count===limit)break;
   }
  }
  return summarizeStatistics(selectedMatches());
 }

 function applyMatch(matchId, participants, archive) {
  const packed=archive && gzipSync(JSON.stringify({record:archive.record,walls:archive.walls}));
  const changes = {};
  db.exec('BEGIN IMMEDIATE');
  try {
   if(archive){
    const inserted=insertArchive.run(matchId,archive.at,JSON.stringify(archive.accountIds),
     JSON.stringify(archive.record.player),JSON.stringify(archive.final),archive.record.log.length,packed);
    if(inserted.changes&&archive.ruleset==='saikouisen')saveMatchRules.run(matchId,archive.ruleset);
   }
   const ruleset=readMatchRules.get(matchId)?.ruleset??'mleague';
   for(const {id,points} of participants){
    const {rank,stage}=rankState(byId.get(id),ruleset);
    const {name}=rankRulesByRuleset[ruleset][rank];
    const inserted = insertResult.run(id,matchId,stage,Math.round(points*10));
    if(archive?.lan)saveLanResult.run(id,matchId,archive.hosted?1:0,archive.accountIds.indexOf(id));
    // The host keeps this guest's replay and result, while the guest's own account settles its rank.
    if(archive?.hosted&&linkedKey.get(id)){
     const current=profile(id,ruleset);
     changes[id]={profile:current,previousRank:current.rank,windowPoints:current.recentPoints};
     continue;
    }
    const recent=history.get(id,stage,ruleset,windowSize);
    const next=inserted.changes?nextRank(ruleset,rank,recent.count,recent.points):rank;
    if(next!==rank)writeRank[ruleset].run(next,stage+1,id);
    changes[id]={profile:profile(id,ruleset),previousRank:name,windowPoints:recent.points/10};
   }
   db.exec('COMMIT');
   return changes;
  }catch(error){
   db.exec('ROLLBACK');
   throw error;
  }
 }

 function drillProgress(id){
  return {
   // Older versions recorded a prefix because players had to solve questions in order.
   prefixes:Object.fromEntries(readDrills.all(id).map(({mode,solved})=>[mode,solved])),
   solved:readSolvedDrills.all(id)
  };
 }
 function solveDrill(id,mode,bankIndex){
  db.exec('BEGIN IMMEDIATE');
  try{
   saveDrill.run(id,mode,bankIndex);
   clearDrillMisses.run(id,mode,bankIndex);
   db.exec('COMMIT');
  }catch(error){
   db.exec('ROLLBACK');
   throw error;
  }
 }

 return {authenticate,accountId,logout,profile,profiles,leaderboard,applyMatch,matches,savedMatch,saveExhibition,
  deleteReplay:(id,matchId,ruleset)=>Boolean(removeReplay.get(id,matchId,ruleset)),
  deletedReplayIds:(id,ruleset)=>removedReplays.all(id,ruleset).map(row=>row.match_id),
  statistics,drillProgress,solveDrill,
  japaneseProgress:id=>({best:Object.fromEntries(japaneseScores.all(id).map(({topic,best})=>[topic,best])),
   wrong:Object.fromEntries(japaneseMistakes.all(id).map(({entry,kind})=>[entry,kind]))}),
  recordJapaneseScore:(id,topic,score)=>saveJapaneseScore.run(id,topic,score),
  recordJapaneseAnswer:(id,entry,kind,correct)=>correct?clearJapaneseMistake.run(id,entry):saveJapaneseMistake.run(id,entry,kind),
  recordDrillMiss:(id,mode,bankIndex,limit)=>addDrillMiss.get(id,mode,bankIndex,limit).misses,
  drillFavorites:id=>readDrillFavorites.all(id),
  isDrillFavorite:(id,mode,bankIndex)=>Boolean(readDrillFavorite.get(id,mode,bankIndex)),
  setDrillFavorite:(id,mode,bankIndex,favorite)=>(favorite?addDrillFavorite:removeDrillFavorite).run(id,mode,bankIndex),
  signLanProof,acceptLanProof,lanProfileBundle,publishLanProfile,rememberLanPeers,lanFeed,lanSource,importLanMatch,
  lanCursor:(id,source)=>lanCursor.get(id,source)?.seq??0};
}

module.exports = {openAccounts,sessionLifetime,rankRules,rankRulesByRuleset,verifyLanProof};
