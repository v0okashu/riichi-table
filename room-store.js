const { DatabaseSync } = require('node:sqlite');

function openRoomStore(file) {
 const db=new DatabaseSync(file);
 db.exec(`
  PRAGMA foreign_keys=ON;
  PRAGMA journal_mode=WAL;
  PRAGMA busy_timeout=4000;
  CREATE TABLE IF NOT EXISTS notice_reads (
   account_id INTEGER PRIMARY KEY, notice_id TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS practice_saves (
   account_id INTEGER PRIMARY KEY, match_id TEXT NOT NULL, snapshot TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS lan_rooms (
   code TEXT PRIMARY KEY, address TEXT NOT NULL, group_code TEXT NOT NULL,
   seats TEXT NOT NULL, match_id TEXT, dealer INTEGER
  );
  CREATE TABLE IF NOT EXISTS lan_events (
   seq INTEGER PRIMARY KEY, code TEXT NOT NULL REFERENCES lan_rooms(code) ON DELETE CASCADE,
   kind TEXT NOT NULL, data TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS lan_room_rules (
   code TEXT PRIMARY KEY REFERENCES lan_rooms(code) ON DELETE CASCADE, ruleset TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS lan_room_bot_styles (
   code TEXT PRIMARY KEY REFERENCES lan_rooms(code) ON DELETE CASCADE,
   styles TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS lan_events_room ON lan_events(code,seq);
 `);
 const rooms=db.prepare(`SELECT r.*,m.ruleset,b.styles FROM lan_rooms r
  LEFT JOIN lan_room_rules m USING(code) LEFT JOIN lan_room_bot_styles b USING(code) ORDER BY r.rowid`);
 const events=db.prepare('SELECT kind,data FROM lan_events WHERE code=? ORDER BY seq');
 const upsert=db.prepare(`INSERT INTO lan_rooms VALUES(?,?,?,?,?,?)
  ON CONFLICT(code) DO UPDATE SET seats=excluded.seats,match_id=excluded.match_id,dealer=excluded.dealer`);
 const append=db.prepare('INSERT INTO lan_events(code,kind,data) VALUES(?,?,?)');
 const remove=db.prepare('DELETE FROM lan_rooms WHERE code=?');
 const readNotice=db.prepare('SELECT notice_id FROM notice_reads WHERE account_id=?');
 const markNotice=db.prepare('INSERT OR REPLACE INTO notice_reads VALUES(?,?)');
 const practice=db.prepare('SELECT snapshot FROM practice_saves WHERE account_id=?');
 const savePractice=db.prepare(`INSERT INTO practice_saves VALUES(?,?,?)
  ON CONFLICT(account_id) DO UPDATE SET match_id=excluded.match_id,snapshot=excluded.snapshot`);
 const clearPractice=db.prepare('DELETE FROM practice_saves WHERE account_id=? AND match_id=?');
 const clearEvents=db.prepare('DELETE FROM lan_events WHERE code=?');
 const saveRules=db.prepare('INSERT OR IGNORE INTO lan_room_rules VALUES(?,?)');
 const saveBotStyles=db.prepare(`INSERT INTO lan_room_bot_styles VALUES(?,?)
  ON CONFLICT(code) DO UPDATE SET styles=excluded.styles`);
 function writeRoom(room){
  upsert.run(room.code,room.address,room.groupCode,
   JSON.stringify(room.seats.map(({name,accountId,token})=>({name,accountId,token}))),room.matchId??null,room.dealer??null);
  if(room.ruleset==='saikouisen')saveRules.run(room.code,room.ruleset);
  if(room.botStyles)saveBotStyles.run(room.code,JSON.stringify(room.botStyles));
 }
 function transaction(write){
  db.exec('BEGIN IMMEDIATE');
  try{
   write();
   db.exec('COMMIT');
  }catch(error){
   db.exec('ROLLBACK');
   throw error;
  }
 }
 return {
  noticeRead:(id,noticeId)=>readNotice.get(id)?.notice_id===noticeId,
  markNotice:(id,noticeId)=>markNotice.run(id,noticeId),
  practice:id=>JSON.parse(practice.get(id)?.snapshot??'null'),
  savePractice(id,room){
   const {matchId,dealer,botStyles,ruleset,events}=room;
   const seats=room.seats.map(({name,accountId})=>({name,accountId}));
   savePractice.run(id,matchId,JSON.stringify({matchId,dealer,botStyles,ruleset,events,seats}));
  },
  clearPractice:(id,matchId)=>clearPractice.run(id,matchId),
  load:()=>rooms.all().map(row=>({code:row.code,address:row.address,groupCode:row.group_code,
   seats:JSON.parse(row.seats),botStyles:JSON.parse(row.styles??'[]'),matchId:row.match_id,dealer:row.dealer,ruleset:row.ruleset??'mleague',
   events:events.all(row.code).map(({kind,data})=>[kind,JSON.parse(data)])})),
  save:room=>transaction(()=>writeRoom(room)),
  finish(room){
   transaction(()=>{
    writeRoom({...room,matchId:null,dealer:null});
    clearEvents.run(room.code);
   });
  },
  append:(code,kind,data)=>append.run(code,kind,JSON.stringify(data)),
  remove:code=>remove.run(code)
 };
}

module.exports={openRoomStore};
