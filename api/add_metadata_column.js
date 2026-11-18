const {Pool}=require('pg');
(async()=>{
  const pool=new Pool({host:process.env.POSTGRES_HOST||'localhost',port:process.env.POSTGRES_PORT||55432,user:process.env.POSTGRES_USER||'admin',password:process.env.POSTGRES_PASS||'secret',database:process.env.POSTGRES_DB||'taskqueue'});
  const sql=`
ALTER TABLE fl_clients ADD COLUMN IF NOT EXISTS metadata JSONB; 
`;
  try{await pool.query(sql); console.log('metadata column added');}
  catch(e){console.error('Error adding metadata column',e); process.exit(1);} 
  finally{await pool.end();}
})();

